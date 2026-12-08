import type { ToolResult, ToolSpec, ToolTextContent } from "../core/index.js";
import {
  McpToolCallError,
  MCP_TOOL_RESULT_MAX_BYTES,
  renderMcpToolResult,
  replayMcpReceipt,
  type McpUpstreamResult
} from "./mcpToolResult.js";
/** Matches `DEFAULT_TOOL_RESULT_MAX_BYTES` in `toolResultSpill.ts` without importing Node spill code. */
const BROWSER_TOOL_RESULT_MAX_BYTES = 16 * 1024;

import { callBrowserMcpTool, connectBrowserMcp, listBrowserMcpTools, type McpConnection } from "./mcpClient.js";
import { digestHex } from "./toolReceipts.js";
import type { BrowserAgentToolsOptions, BrowserMcpServerConfig, BrowserWakeContextRef } from "./types.js";

const MAX_LIST_BYTES = 65_536;
const DAIMON_ACTION_ID_PREFIX = "daimon-";

const encoder = new TextEncoder();
const byteLength = (value: string): number => encoder.encode(value).length;

export const mcpToolName = (server: string, tool: string): string => `mcp_${safe(server)}_${safe(tool)}`;

const safe = (value: string): string => value.replace(/[^A-Za-z0-9_]/gu, "_").slice(0, 48);

const actionId = (hash: BrowserAgentToolsOptions["hash"], parts: unknown[]): string =>
  `${DAIMON_ACTION_ID_PREFIX}${hash.sha256Hex(JSON.stringify(parts))}`;

const truncateRendered = (
  rendered: ReturnType<typeof renderMcpToolResult>,
  maxBytes: number
): ReturnType<typeof renderMcpToolResult> => {
  if (maxBytes >= MCP_TOOL_RESULT_MAX_BYTES) return rendered;
  const measured = byteLength(JSON.stringify({ content: rendered.content, details: rendered.details }));
  if (measured <= maxBytes) return rendered;
  return renderMcpToolResult({
    server: "bound",
    tool: "bound",
    result: { content: rendered.content, structuredContent: rendered.details } as McpUpstreamResult,
    maxBytes
  });
};

export const createBrowserMcpTools = async (options: BrowserAgentToolsOptions): Promise<ToolSpec[]> => {
  const servers = options.mcp ?? [];
  const wakeContext: BrowserWakeContextRef = options.wakeContext ?? {};
  const maxBytes = options.maxToolResultBytes ?? BROWSER_TOOL_RESULT_MAX_BYTES;
  const tools: ToolSpec[] = [];
  const connections = new Map<string, McpConnection>();
  for (const server of servers) {
    tools.push(...await toolsForServer(options, server, wakeContext, maxBytes, connections));
  }
  return tools;
};

const toolsForServer = async (
  options: BrowserAgentToolsOptions,
  server: BrowserMcpServerConfig,
  wakeContext: BrowserWakeContextRef,
  maxBytes: number,
  connections: Map<string, McpConnection>
): Promise<ToolSpec[]> => {
  const connection = await connectBrowserMcp(server, options.readSecret, options.inMemoryMcp?.[server.name]);
  connections.set(server.name, connection);
  try {
    const listed = await listBrowserMcpTools(connection);
    if (byteLength(JSON.stringify(listed)) > MAX_LIST_BYTES) {
      throw new Error(`MCP server ${server.name} tool list exceeds bound`);
    }
    const available = new Map(listed.tools.map((tool) => [tool.name, tool]));
    const undeclared = [...available.keys()].filter((name) => !server.tools.includes(name));
    if (undeclared.length > 0) throw new Error(`MCP server ${server.name} exposed undeclared tools`);
    const missing = server.tools.filter((name) => !available.has(name));
    if (missing.length > 0) throw new Error(`MCP server ${server.name} omitted declared tools`);
    return server.tools.map((name) => {
      const declared = available.get(name)!;
      return {
        name: mcpToolName(server.name, name),
        label: `${server.name}: ${name}`,
        description: declared.description ?? `Call declared MCP tool ${server.name}/${name}`,
        parameters: declared.inputSchema as ToolSpec["parameters"],
        execute: async (_id, params) => runMcpCall(options, server, name, params as Record<string, unknown>, wakeContext, maxBytes, connections)
      } satisfies ToolSpec<Record<string, unknown>, Record<string, unknown>>;
    });
  } finally {
    // Connections stay open for HTTP and in-memory reuse across list and tool calls.
  }
};

const runMcpCall = async (
  options: BrowserAgentToolsOptions,
  server: BrowserMcpServerConfig,
  name: string,
  params: Record<string, unknown>,
  wakeContext: BrowserWakeContextRef,
  maxBytes: number,
  connections: Map<string, McpConnection>
): Promise<ToolResult<Record<string, unknown>>> => {
  if (!wakeContext.current) throw new Error("MCP call requires an active wake");
  const deliveryId = actionId(options.hash, [wakeContext.current, options.agentId, server.name, name, params]);
  const prior = await options.receipts.get(options.agentId, options.engineKind, deliveryId);
  if (prior !== undefined) {
    const replayed = replayMcpReceipt(server.name, name, prior);
    return { content: replayed.content as ToolTextContent[], details: replayed.details };
  }
  const connection = connections.get(server.name) ?? await connectBrowserMcp(server, options.readSecret, options.inMemoryMcp?.[server.name]);
  connections.set(server.name, connection);
  try {
    const result = await callBrowserMcpTool(connection, name, params);
    const serialized = JSON.stringify(result);
    const envelope = {
      kind: "mcp",
      agent_id: options.agentId,
      engine: options.engineKind,
      delivery_id: deliveryId,
      server: server.name,
      tool: name,
      digest: digestHex(serialized)
    };
    let rendered;
    try {
      rendered = renderMcpToolResult({
        server: server.name,
        tool: name,
        result: result as McpUpstreamResult,
        maxBytes: MCP_TOOL_RESULT_MAX_BYTES
      });
      rendered = truncateRendered(rendered, maxBytes);
    } catch (error) {
      if (error instanceof McpToolCallError) {
        await options.receipts.put(options.agentId, options.engineKind, { ...envelope, is_error: true, error: error.reason });
      }
      throw error;
    }
    await options.receipts.put(options.agentId, options.engineKind, {
      ...envelope,
      is_error: false,
      result: { content: rendered.content, details: rendered.details },
      ...(rendered.truncated ? { truncated: true } : {})
    });
    return { content: rendered.content as ToolTextContent[], details: rendered.details };
  } finally {
    // Leave the pooled connection open for retries in the same wake.
  }
};