import type { TurnToolEvent } from "../core/index.js";

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : undefined;

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Tool summary for one Pi session event. Shared by the Node and browser sessions. */
export const summarizeSessionEvent = (event: unknown): TurnToolEvent | undefined => {
  const record = asObject(event);
  const type = asString(record?.type);
  if (!record || !type || type === "turn_end") {
    return undefined;
  }

  const tool = asObject(record.tool) ?? asObject(record.toolCall) ?? asObject(record.call);
  const name =
    asString(record.tool_name) ??
    asString(record.toolName) ??
    asString(record.name) ??
    asString(tool?.name) ??
    "session_event";

  return {
    durationMs: asNumber(record.durationMs) ?? asNumber(record.duration_ms),
    kind: "session",
    name,
    status: asString(record.status),
    type
  };
};

/** Reply text of a `turn_end` event: its message's text content, joined. */
export const turnEndReplyText = (event: { type: string; message?: unknown }): string | undefined => {
  const message = asObject(event.message);
  if (event.type !== "turn_end" || message === undefined || !("content" in message)) return undefined;
  const { content } = message;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  return content
    .filter((entry): entry is { type: "text"; text: string } => asObject(entry)?.type === "text")
    .map((entry) => entry.text).join("");
};
