import { isWorldVerbName, type HashPort, type RuntimeHomeFilesPort } from "../core/index.js";

import type { PiTurnTraceModel } from "./turnTrace.js";
import { redactTraceText, sanitizeTraceFileId } from "./turnTrace.js";
import type { PiWorldTurnContext } from "./worldNudge.js";

export const WORLD_TRAJECTORY_SCHEMA = "daimon.world_trajectory.v1" as const;
export const WORLD_TRAJECTORY_DIRECTORY = "telemetry/world-trajectories";
export const WORLD_TRAJECTORY_LOG = "telemetry/world-trajectories.ndjson";

/**
 * Pi's SessionManager remains the private raw session recorder. This module
 * derives a minimized public/evaluation projection from the same subscribed
 * session events. Raw training capture is deliberately separate; see
 * docs/observability.md.
 */

export interface PiWorldTrajectoryToolCall {
  arguments?: unknown;
  completed_at?: string;
  duration_ms?: number;
  name: string;
  result?: unknown;
  sequence: number;
  started_at?: string;
  status: "running" | "completed" | "failed";
  tool_call_id: string;
}

export interface PiWorldTrajectoryCapture {
  readonly calls: PiWorldTrajectoryToolCall[];
  readonly starts: Map<string, number>;
  /** The agent holds the fixed world verbs: their calls are world calls too. */
  readonly verbs?: boolean;
}

export interface PiWorldTrajectoryIdentity {
  readonly instructions: string;
  readonly thinkingLevel: string;
  readonly surface?: "verbs";
}

export interface BuildPiWorldTrajectoryInput {
  agentId: string;
  capture: PiWorldTrajectoryCapture;
  completedAt: Date;
  context: PiWorldTurnContext;
  instructions: string;
  model: PiTurnTraceModel;
  promptText: string;
  startedAt: Date;
  status: "completed" | "failed";
  thinkingLevel: string;
  totalMs: number;
  turnId: string;
}

export interface PersistPiWorldTrajectoryInput extends BuildPiWorldTrajectoryInput {
  files: RuntimeHomeFilesPort;
  hash: HashPort;
}

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;

const forbiddenKey = /(?:authorization|bearer|credential|memory|password|prompt|reasoning|secret|thinking|token)/iu;
const maxArrayItems = 256;
const maxObjectKeys = 256;
const maxStringChars = 32_768;
const maxDepth = 12;

/**
 * Keeps the scoped world projection exact while removing authority, hidden
 * reasoning, private memory, credentials, and host diagnostics.
 */
export const redactWorldTrajectoryValue = (
  value: unknown,
  depth = 0
): unknown => {
  if (depth > maxDepth) return "[TRUNCATED]";
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "string") {
    const redacted = redactTraceText(value);
    return redacted.length > maxStringChars
      ? `${redacted.slice(0, maxStringChars)}...[TRUNCATED]`
      : redacted;
  }
  if (Array.isArray(value)) {
    return value.slice(0, maxArrayItems)
      .map((entry) => redactWorldTrajectoryValue(entry, depth + 1));
  }
  const record = asObject(value);
  if (record === undefined) return String(value);
  return Object.fromEntries(
    Object.entries(record)
      .filter(([key]) => !forbiddenKey.test(key))
      .slice(0, maxObjectKeys)
      .map(([key, nested]) => [key, redactWorldTrajectoryValue(nested, depth + 1)])
  );
};

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

export const createPiWorldTrajectoryCapture = (verbs = false): PiWorldTrajectoryCapture => ({
  calls: [],
  starts: new Map(),
  ...(verbs ? { verbs: true } : {})
});

const isWorldCall = (capture: PiWorldTrajectoryCapture, name: string): boolean =>
  name.startsWith("world_") || (capture.verbs === true && isWorldVerbName(name));

export const capturePiWorldTrajectoryEvent = (
  capture: PiWorldTrajectoryCapture,
  event: unknown,
  now = new Date()
): void => {
  const record = asObject(event);
  const type = text(record?.type);
  if (type !== "tool_execution_start" && type !== "tool_execution_end") return;
  const name = text(record?.toolName);
  const toolCallId = text(record?.toolCallId);
  if (name === undefined || toolCallId === undefined || !isWorldCall(capture, name)) return;
  if (type === "tool_execution_start") {
    capture.starts.set(toolCallId, now.getTime());
    capture.calls.push({
      arguments: redactWorldTrajectoryValue(record?.args),
      name,
      sequence: capture.calls.length,
      started_at: now.toISOString(),
      status: "running",
      tool_call_id: toolCallId
    });
    return;
  }
  const call = capture.calls.findLast((candidate) => candidate.tool_call_id === toolCallId);
  const resultRecord = asObject(record?.result);
  const result = record?.isError === true
    ? record?.result
    : resultRecord?.details ?? record?.result;
  const startedAt = capture.starts.get(toolCallId);
  const completed = call ?? {
    name,
    sequence: capture.calls.length,
    status: "running" as const,
    tool_call_id: toolCallId
  };
  completed.completed_at = now.toISOString();
  completed.duration_ms = startedAt === undefined ? undefined : Math.max(0, now.getTime() - startedAt);
  completed.result = redactWorldTrajectoryValue(result);
  completed.status = record?.isError === true ? "failed" : "completed";
  if (call === undefined) capture.calls.push(completed);
  capture.starts.delete(toolCallId);
};

/** The minimized `daimon.world_trajectory.v1` record of one turn. Pure. */
export const buildPiWorldTrajectoryRecord = (input: BuildPiWorldTrajectoryInput, hash: HashPort) => {
  // The act of the turn: `world_act`, or with verbs any verb but `read`, which only looks.
  const chosenAction = input.capture.calls.findLast((call) => call.status === "completed"
    && (call.name === "world_act" || (input.capture.verbs === true && isWorldVerbName(call.name) && call.name !== "read")));
  return {
    agent_id: input.agentId,
    chosen_action: chosenAction === undefined ? undefined : {
      arguments: chosenAction.arguments,
      result: chosenAction.result,
      tool_call_id: chosenAction.tool_call_id
    },
    completed_at: input.completedAt.toISOString(),
    engine: {
      auth_method: input.model.authMethod,
      kind: "pi",
      model: input.model.model,
      provider: input.model.provider,
      thinking_level: input.thinkingLevel
    },
    instruction: { sha256: hash.sha256Hex(input.instructions) },
    outcome: {
      status: chosenAction === undefined ? "no_action" : "pending_world_join",
      join: chosenAction?.result
    },
    prompt: { sha256: hash.sha256Hex(input.promptText) },
    schema: WORLD_TRAJECTORY_SCHEMA,
    started_at: input.startedAt.toISOString(),
    terminal_status: input.status,
    timings_ms: { total: input.totalMs },
    tool_calls: input.capture.calls,
    turn_id: input.turnId,
    world: {
      run_id: input.context.runId,
      tick: input.context.tick,
      wake_id: input.context.wakeId
    }
  };
};

/** `telemetry/world-trajectories/<turn>.json` and one line of `telemetry/world-trajectories.ndjson`. */
export const persistPiWorldTrajectory = async (
  input: PersistPiWorldTrajectoryInput
): Promise<void> => {
  const record = buildPiWorldTrajectoryRecord(input, input.hash);
  await input.files.write(`${WORLD_TRAJECTORY_DIRECTORY}/${sanitizeTraceFileId(input.turnId)}.json`, `${JSON.stringify(record, null, 2)}\n`);
  await input.files.append(WORLD_TRAJECTORY_LOG, `${JSON.stringify(record)}\n`);
};
