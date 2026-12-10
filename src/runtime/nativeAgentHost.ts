import { readFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";

import type { AgentHandle, AgentHarnessAdapter, HarnessModelSpec, WakeEvent } from "../core/index.js";
import { PiHarnessAdapter } from "../pi/piHarness.js";

export const NATIVE_AGENT_HOST_VERSION = "daimon.native-agent-host.v1" as const;

/** One native Pi agent: the only path that writes turn traces, raw captures and world trajectories together. */
export interface NativeAgentHostConfig {
  readonly version: typeof NATIVE_AGENT_HOST_VERSION;
  readonly agent: { readonly id: string; readonly name: string; readonly instructions: string };
  readonly workspacePath: string;
  readonly runtimeHomePath: string;
  readonly model: HarnessModelSpec;
  readonly memory?: { readonly tokenBudget?: number };
  readonly rawTrainingCapture?: { readonly maxTurns: number };
  readonly world?: { readonly url: string; readonly tokenEnv: string };
  /** "verbs" gives the agent the fixed world verbs contract instead of the protocol tools. */
  readonly worldTools?: "protocol" | "verbs";
}

export type NativeAgentHostRequest =
  | { readonly id: string; readonly op: "wake"; readonly event: WakeEvent }
  | { readonly id: string; readonly op: "stop" };

export type NativeAgentHostResponse =
  | { readonly op: "ready"; readonly agentId: string }
  | { readonly id: string; readonly ok: true; readonly text: string; readonly durationMs: number }
  | { readonly id: string; readonly ok: false; readonly error: string };

const record = (value: unknown, label: string): Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  return value as Record<string, unknown>;
};
const exact = (value: Record<string, unknown>, allowed: readonly string[], label: string): void => {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length > 0) throw new TypeError(`${label} has unknown fields: ${extra.join(", ")}`);
};
const text = (value: unknown, label: string): string => {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`${label} must be a non-empty string`);
  return value;
};
const absolute = (value: unknown, label: string): string => {
  const result = text(value, label);
  if (!path.isAbsolute(result)) throw new TypeError(`${label} must be an absolute path`);
  return result;
};
const positive = (value: unknown, label: string): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw new TypeError(`${label} must be a positive integer`);
  return value as number;
};

const parseModel = (value: unknown): HarnessModelSpec => {
  const model = record(value, "model");
  exact(model, ["provider", "name", "endpoint", "auth"], "model");
  const endpoint = model.endpoint === undefined ? undefined : record(model.endpoint, "model.endpoint");
  if (endpoint !== undefined) {
    exact(endpoint, ["baseUrl", "compatibility"], "model.endpoint");
    if (endpoint.compatibility !== "openai" && endpoint.compatibility !== "anthropic") {
      throw new TypeError("model.endpoint.compatibility must be openai or anthropic");
    }
  }
  const auth = model.auth === undefined ? undefined : record(model.auth, "model.auth");
  if (auth !== undefined) {
    exact(auth, ["method", "keyEnv"], "model.auth");
    if (auth.method !== "api_key" && auth.method !== "none") throw new TypeError("model.auth.method must be api_key or none");
    if (auth.keyEnv !== undefined && !/^[A-Z_][A-Z0-9_]{0,127}$/u.test(text(auth.keyEnv, "model.auth.keyEnv"))) {
      throw new TypeError("model.auth.keyEnv must be an environment variable name");
    }
  }
  return {
    provider: text(model.provider, "model.provider"),
    name: text(model.name, "model.name"),
    ...(endpoint === undefined ? {} : { endpoint: {
      baseUrl: new URL(text(endpoint.baseUrl, "model.endpoint.baseUrl")).href.replace(/\/$/u, ""),
      compatibility: endpoint.compatibility as "openai" | "anthropic"
    } }),
    ...(auth === undefined ? {} : { auth: {
      method: auth.method as "api_key" | "none",
      ...(auth.keyEnv === undefined ? {} : { keyEnv: auth.keyEnv as string })
    } })
  };
};

/** Strict parse; the config never carries credentials, only environment variable names. */
export const parseNativeAgentHostConfig = (value: unknown): NativeAgentHostConfig => {
  const config = record(value, "config");
  exact(config, ["version", "agent", "workspacePath", "runtimeHomePath", "model", "memory", "rawTrainingCapture", "world", "worldTools"], "config");
  if (config.version !== NATIVE_AGENT_HOST_VERSION) throw new TypeError(`config.version must be ${NATIVE_AGENT_HOST_VERSION}`);
  const agent = record(config.agent, "agent");
  exact(agent, ["id", "name", "instructions"], "agent");
  const memory = config.memory === undefined ? undefined : record(config.memory, "memory");
  if (memory !== undefined) exact(memory, ["tokenBudget"], "memory");
  const capture = config.rawTrainingCapture === undefined ? undefined : record(config.rawTrainingCapture, "rawTrainingCapture");
  if (capture !== undefined) exact(capture, ["maxTurns"], "rawTrainingCapture");
  const world = config.world === undefined ? undefined : record(config.world, "world");
  if (world !== undefined) exact(world, ["url", "tokenEnv"], "world");
  if (config.worldTools !== undefined && config.worldTools !== "protocol" && config.worldTools !== "verbs") throw new TypeError("config.worldTools must be protocol or verbs");
  if (config.worldTools !== undefined && world === undefined) throw new TypeError("config.worldTools needs config.world");
  return {
    version: NATIVE_AGENT_HOST_VERSION,
    agent: { id: text(agent.id, "agent.id"), name: text(agent.name, "agent.name"), instructions: text(agent.instructions, "agent.instructions") },
    workspacePath: absolute(config.workspacePath, "workspacePath"),
    runtimeHomePath: absolute(config.runtimeHomePath, "runtimeHomePath"),
    model: parseModel(config.model),
    ...(memory === undefined ? {} : { memory: memory.tokenBudget === undefined ? {} : { tokenBudget: positive(memory.tokenBudget, "memory.tokenBudget") } }),
    ...(capture === undefined ? {} : { rawTrainingCapture: { maxTurns: positive(capture.maxTurns, "rawTrainingCapture.maxTurns") } }),
    ...(world === undefined ? {} : { world: { url: text(world.url, "world.url"), tokenEnv: text(world.tokenEnv, "world.tokenEnv") } }),
    ...(config.worldTools === undefined ? {} : { worldTools: config.worldTools as "protocol" | "verbs" })
  };
};

const WAKE_KINDS = new Set(["manual", "message", "schedule", "dream"]);

export const parseNativeAgentHostRequest = (line: string): NativeAgentHostRequest => {
  const request = record(JSON.parse(line) as unknown, "request");
  const id = text(request.id, "request.id");
  if (request.op === "stop") return { id, op: "stop" };
  if (request.op !== "wake") throw new TypeError("request.op must be wake or stop");
  const event = record(request.event, "request.event");
  if (!WAKE_KINDS.has(event.kind as string)) throw new TypeError("request.event.kind is not a wake kind");
  text(event.id, "request.event.id");
  if (typeof event.text !== "string") throw new TypeError("request.event.text must be a string");
  return { id, op: "wake", event: event as unknown as WakeEvent };
};

/** The adapter the host would build; tests replace it. */
export const createNativeAgentAdapter = (config: NativeAgentHostConfig): AgentHarnessAdapter => new PiHarnessAdapter({
  authPath: path.join(config.runtimeHomePath, "auth.json"),
  model: config.model,
  memory: config.memory ?? {},
  // Native scene agents carry no shell or file tools, like browser minds: memory and world tools only.
  toolNames: [],
  ...(config.rawTrainingCapture === undefined ? {} : {
    rawTrainingCapture: { enabled: true, retention: { maxTurns: config.rawTrainingCapture.maxTurns } }
  }),
  ...(config.world === undefined ? {} : { world: config.world }),
  ...(config.worldTools === undefined ? {} : { worldTools: config.worldTools })
});

/**
 * Runs one agent behind a line protocol: one JSON request per input line, one
 * JSON response per output line, wakes strictly in order. The host never
 * selects or generates a wake; its caller does.
 */
export async function serveNativeAgent(
  config: NativeAgentHostConfig,
  io: { readonly lines: AsyncIterable<string>; readonly write: (response: NativeAgentHostResponse) => void },
  createAdapter: (config: NativeAgentHostConfig) => AgentHarnessAdapter = createNativeAgentAdapter
): Promise<void> {
  const handle: AgentHandle = await createAdapter(config).startAgent({
    ...config.agent,
    workspacePath: config.workspacePath,
    runtimeHomePath: config.runtimeHomePath
  });
  io.write({ op: "ready", agentId: handle.id });
  try {
    for await (const line of io.lines) {
      if (line.trim() === "") continue;
      let request: NativeAgentHostRequest;
      try { request = parseNativeAgentHostRequest(line); } catch (error) {
        io.write({ id: "invalid", ok: false, error: error instanceof Error ? error.message : String(error) });
        continue;
      }
      if (request.op === "stop") { io.write({ id: request.id, ok: true, text: "", durationMs: 0 }); return; }
      try {
        const result = await handle.wake(request.event);
        io.write({ id: request.id, ok: true, text: result.text, durationMs: result.durationMs });
      } catch (error) {
        io.write({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
  } finally {
    await handle.stop();
  }
}

export async function runNativeAgentHostCli(arguments_: readonly string[]): Promise<void> {
  if (arguments_.length !== 2 || arguments_[0] !== "--config") throw new TypeError("usage: daimon-runtime native-agent --config <file>");
  const config = parseNativeAgentHostConfig(JSON.parse(await readFile(arguments_[1]!, "utf8")) as unknown);
  const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
  // Open the iterator before the agent starts: readline drops lines emitted before anyone iterates.
  const iterator = reader[Symbol.asyncIterator]();
  const lines: AsyncIterable<string> = { [Symbol.asyncIterator]: () => iterator };
  await serveNativeAgent(config, { lines, write: (response) => process.stdout.write(`${JSON.stringify(response)}\n`) });
  reader.close();
}
