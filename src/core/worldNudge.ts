import type { HashPort, WorldTurnContext } from "./ports.js";
import type { WakeEvent } from "./types.js";

export const WORLD_NUDGE_VERSION = "simfile.world-nudge.v1" as const;

export type { WorldTurnContext } from "./ports.js";

/** Which world tools an agent holds: the raw world protocol tools, or the fixed verbs over them. */
export type WorldToolSurface = "protocol" | "verbs";

export interface WorldToolContextRef {
  current?: WorldTurnContext;
  /** Fixed for the agent's life; "protocol" when unset. */
  surface?: WorldToolSurface;
}

const exactKeys = (value: Record<string, unknown>, expected: readonly string[]): boolean => {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === [...expected].sort()[index]);
};

const validText = (value: unknown, maximum: number): value is string =>
  typeof value === "string"
  && value.length > 0
  && value.length <= maximum
  && value === value.trim();

/**
 * Recognizes the versioned world nudge envelope and converts transport
 * authority into a turn-local binding. The opaque token never enters the
 * model prompt or tool schema.
 */
export const worldTurnContext = (event: WakeEvent, hash: HashPort): WorldTurnContext | undefined => {
  if (event.kind !== "message" || event.delivery === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(event.transportText ?? event.text) as unknown;
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  if (!exactKeys(record, ["decision_token", "run_id", "tick", "version"])
    || record.version !== WORLD_NUDGE_VERSION
    || !validText(record.decision_token, 512)
    || !validText(record.run_id, 256)
    || !Number.isSafeInteger(record.tick)
    || (record.tick as number) < 0) return undefined;
  const requestId = `daimon-${hash.sha256Hex(`${event.id}\0${record.decision_token}`)}`;
  return Object.freeze({
    decisionToken: record.decision_token,
    requestId,
    runId: record.run_id,
    tick: record.tick as number,
    wakeId: event.id
  });
};

/** Creates claimable turn-local identity for every organization-owned wake. */
export const worldWakeContext = (event: WakeEvent, hash: HashPort): WorldTurnContext =>
  worldTurnContext(event, hash) ?? Object.freeze({
    requestId: `daimon-${hash.sha256Hex(event.id)}`,
    wakeId: event.id,
  });

export const formatWorldWakePrompt = (context: WorldTurnContext, surface: WorldToolSurface = "protocol"): string => [
  context.decisionToken === undefined ? "World-capable organization wake:" : "World decision wake:",
  ...(context.runId === undefined ? [] : [`- run_id: ${context.runId}`]),
  ...(context.tick === undefined ? [] : [`- tick: ${context.tick}`]),
  "",
  ...(surface === "verbs"
    ? ["The harness holds this wake's world authority for your verbs.", "This wake lists everything in reach. Do one thing now with a verb; use read only for what it says is new."]
    : [
      context.decisionToken === undefined
        ? "Call world_claim before using the other world tools. The harness keeps authority private."
        : "The harness already bound this wake's authority to the world tools.",
      "Observe current state and perform one allowed action now."
    ])
].join("\n");
