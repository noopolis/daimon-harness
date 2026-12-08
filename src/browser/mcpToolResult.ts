/**
 * Browser-safe lowering of upstream MCP `CallToolResult` values onto Pi tool results.
 * Mirrors `src/runtime/mcpToolResult.ts` without Node `Buffer`.
 */

const MAX_RECEIPT_BYTES = 65_536;

export const MCP_RECEIPT_ENVELOPE_RESERVE_BYTES = 4_096;

export const MCP_TOOL_RESULT_MAX_BYTES = MAX_RECEIPT_BYTES - MCP_RECEIPT_ENVELOPE_RESERVE_BYTES;

export const MCP_EMPTY_RESULT_TEXT = "[daimon: the MCP server returned a result with no content]";

export const MCP_ERROR_WITHOUT_DETAIL = "the MCP server reported an error and gave no reason";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

const utf8ByteLength = (value: string): number => utf8Encoder.encode(value).length;

export class McpToolCallError extends Error {
  public readonly server: string;
  public readonly tool: string;
  public readonly reason: string;

  public constructor(server: string, tool: string, reason: string) {
    super(`${server}/${tool} failed: ${reason}`);
    this.name = "McpToolCallError";
    this.server = server;
    this.tool = tool;
    this.reason = reason;
  }
}

export interface McpUpstreamResult {
  readonly content?: unknown;
  readonly structuredContent?: unknown;
  readonly isError?: unknown;
}

export interface RenderedMcpToolResult {
  readonly content: readonly unknown[];
  readonly details: Record<string, unknown>;
  readonly truncated: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function mcpContentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (!isRecord(part)) return "";
      if (part.type === "text" && typeof part.text === "string") return part.text;
      return `[${typeof part.type === "string" ? part.type : "unknown"} content part]`;
    })
    .filter((text) => text.length > 0)
    .join("\n");
}

export function truncateUtf8(value: string, maxBytes: number): { text: string; truncated: boolean; originalBytes: number } {
  const bytes = utf8Encoder.encode(value);
  if (bytes.byteLength <= maxBytes) return { text: value, truncated: false, originalBytes: bytes.byteLength };
  let end = Math.max(0, maxBytes);
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1;
  return { text: utf8Decoder.decode(bytes.subarray(0, end)), truncated: true, originalBytes: bytes.byteLength };
}

const truncationMarker = (resultBytes: number, boundBytes: number): string =>
  `\n[daimon: truncated — the MCP tool result was ${resultBytes} bytes, above the ${boundBytes}-byte tool result bound]`;

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "[daimon: the MCP server returned a value that is not JSON-serialisable]";
  }
}

export function mcpErrorReason(result: McpUpstreamResult, maxBytes: number): string {
  const text = mcpContentText(result.content);
  const structured = result.structuredContent === undefined ? "" : safeStringify(result.structuredContent);
  const reason = [text, structured].filter((piece) => piece.length > 0).join(" ");
  if (reason.length === 0) return MCP_ERROR_WITHOUT_DETAIL;
  const bounded = truncateUtf8(reason, maxBytes);
  return bounded.truncated ? `${bounded.text}${truncationMarker(bounded.originalBytes, maxBytes)}` : bounded.text;
}

function otherFields(result: McpUpstreamResult): Record<string, unknown> | undefined {
  if (!isRecord(result)) return undefined;
  const rest = Object.fromEntries(Object.entries(result).filter(([key]) => key !== "content" && key !== "structuredContent" && key !== "isError"));
  return Object.keys(rest).length === 0 ? undefined : rest;
}

const measure = (content: readonly unknown[], details: Record<string, unknown>): number =>
  utf8ByteLength(safeStringify({ content, structuredContent: details }));

export function renderMcpToolResult(input: {
  readonly server: string;
  readonly tool: string;
  readonly result: McpUpstreamResult;
  readonly maxBytes?: number;
}): RenderedMcpToolResult {
  const maxBytes = input.maxBytes ?? MCP_TOOL_RESULT_MAX_BYTES;
  if (input.result.isError === true) {
    throw new McpToolCallError(input.server, input.tool, mcpErrorReason(input.result, Math.floor(maxBytes / 2)));
  }
  const upstreamContent = Array.isArray(input.result.content) ? input.result.content : undefined;
  const legacy = upstreamContent === undefined && !isRecord(input.result.structuredContent) ? otherFields(input.result) : undefined;
  const structured = isRecord(input.result.structuredContent) ? input.result.structuredContent : legacy;
  const content: readonly unknown[] = upstreamContent !== undefined && upstreamContent.length > 0
    ? upstreamContent
    : structured !== undefined
      ? [{ type: "text", text: safeStringify(structured) }]
      : [{ type: "text", text: MCP_EMPTY_RESULT_TEXT }];
  const details: Record<string, unknown> = structured ?? { content: upstreamContent ?? [] };
  if (measure(content, details) <= maxBytes) return { content, details, truncated: false };
  return degrade(input.result, measure(content, details), maxBytes);
}

function degrade(result: McpUpstreamResult, resultBytes: number, maxBytes: number): RenderedMcpToolResult {
  const serialized = safeStringify({
    ...(result.content === undefined ? {} : { content: result.content }),
    ...(result.structuredContent === undefined ? {} : { structured_content: result.structuredContent })
  });
  const marker = truncationMarker(resultBytes, maxBytes);
  const build = (head: string): RenderedMcpToolResult => ({
    content: [{ type: "text", text: `${head}${marker}` }],
    details: { daimon_truncated: true, bound_bytes: maxBytes, result_bytes: resultBytes, result_json_head: head },
    truncated: true
  });
  let budget = Math.max(0, Math.floor(maxBytes / 2));
  let candidate = build(truncateUtf8(serialized, budget).text);
  for (let attempt = 0; attempt < 8 && budget > 0; attempt += 1) {
    const size = measure(candidate.content, candidate.details);
    if (size <= maxBytes) return candidate;
    budget = Math.max(0, budget - Math.ceil((size - maxBytes) / 2) - 16);
    candidate = build(truncateUtf8(serialized, budget).text);
  }
  return candidate;
}

export interface McpReceiptResult {
  readonly content: readonly unknown[];
  readonly details: Record<string, unknown>;
}

export function replayMcpReceipt(server: string, tool: string, receipt: Record<string, unknown>): RenderedMcpToolResult {
  if (typeof receipt.error === "string") throw new McpToolCallError(server, tool, receipt.error);
  const stored = receipt.result;
  if (isRecord(stored) && Array.isArray(stored.content) && isRecord(stored.details)) {
    return { content: stored.content, details: stored.details, truncated: receipt.truncated === true };
  }
  throw new McpToolCallError(
    server,
    tool,
    "an identical earlier call in this wake was recorded without its result, so it cannot be replayed; change the arguments to make a new call"
  );
}