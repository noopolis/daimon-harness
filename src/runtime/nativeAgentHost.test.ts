import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AgentHarnessAdapter, WakeEvent } from "../core/index.js";
import {
  NATIVE_AGENT_HOST_VERSION,
  parseNativeAgentHostConfig,
  parseNativeAgentHostRequest,
  serveNativeAgent,
  type NativeAgentHostResponse
} from "./nativeAgentHost.js";

const config = {
  version: NATIVE_AGENT_HOST_VERSION,
  agent: { id: "crema-12", name: "Crema-12", instructions: "You are Crema-12." },
  workspacePath: "/tmp/scene/crema/workspace",
  runtimeHomePath: "/tmp/scene/crema/runtime",
  model: { provider: "proxy", name: "claude-sonnet-5-5", endpoint: { baseUrl: "https://proxy.test:8317/v1/", compatibility: "openai" }, auth: { method: "api_key", keyEnv: "SCENE_MODEL_KEY" } },
  memory: { tokenBudget: 1800 },
  rawTrainingCapture: { maxTurns: 500 },
  world: { url: "http://127.0.0.1:9000/v1/world", tokenEnv: "SCENE_WORLD_TOKEN" }
};

async function* linesOf(values: readonly string[]): AsyncIterable<string> { for (const value of values) yield value; }

describe("native agent host", () => {
  it("parses a complete config and normalizes the endpoint", () => {
    const parsed = parseNativeAgentHostConfig(config);
    assert.deepEqual(parsed.model.endpoint, { baseUrl: "https://proxy.test:8317/v1", compatibility: "openai" });
    assert.deepEqual(parsed.rawTrainingCapture, { maxTurns: 500 });
    assert.deepEqual(parsed.world, config.world);
    assert.equal(parsed.worldTools, undefined);
    assert.equal(parseNativeAgentHostConfig({ ...config, worldTools: "verbs" }).worldTools, "verbs");
  });

  it("takes world verbs only with a world", () => {
    assert.throws(() => parseNativeAgentHostConfig({ ...config, worldTools: "all" }), /protocol or verbs/u);
    const { world: _world, ...worldless } = config;
    assert.throws(() => parseNativeAgentHostConfig({ ...worldless, worldTools: "verbs" }), /needs config.world/u);
  });

  it("refuses unknown fields, relative paths and inline credentials", () => {
    assert.throws(() => parseNativeAgentHostConfig({ ...config, apiKey: "x" }), /unknown fields: apiKey/u);
    assert.throws(() => parseNativeAgentHostConfig({ ...config, runtimeHomePath: "runtime" }), /absolute/u);
    assert.throws(() => parseNativeAgentHostConfig({ ...config, model: { ...config.model, auth: { method: "api_key", key: "secret" } } }), /unknown fields: key/u);
    assert.throws(() => parseNativeAgentHostConfig({ ...config, version: "v0" }), /version/u);
    assert.throws(() => parseNativeAgentHostConfig({ ...config, rawTrainingCapture: { maxTurns: 0 } }), /positive/u);
  });

  it("parses wake and stop requests and refuses other kinds", () => {
    assert.deepEqual(parseNativeAgentHostRequest('{"id":"1","op":"stop"}'), { id: "1", op: "stop" });
    assert.equal(parseNativeAgentHostRequest('{"id":"2","op":"wake","event":{"id":"w","kind":"dream","text":"night"}}').op, "wake");
    assert.throws(() => parseNativeAgentHostRequest('{"id":"3","op":"wake","event":{"id":"w","kind":"poke","text":""}}'), /wake kind/u);
    assert.throws(() => parseNativeAgentHostRequest('{"id":"4","op":"select"}'), /wake or stop/u);
  });

  it("serves wakes in order, reports failures and stops on request", async () => {
    const woken: WakeEvent[] = [];
    let stopped = false;
    const adapter: AgentHarnessAdapter = {
      startAgent: async (input) => ({
        id: input.id,
        wake: async (event) => {
          woken.push(event);
          if (event.id === "bad") throw new Error("provider down");
          return { agentId: input.id, text: `heard ${event.text}`, durationMs: 5 };
        },
        status: () => ({ agentId: input.id, state: "idle" }),
        stop: async () => { stopped = true; }
      })
    };
    const out: NativeAgentHostResponse[] = [];
    await serveNativeAgent(parseNativeAgentHostConfig(config), {
      lines: linesOf([
        '{"id":"1","op":"wake","event":{"id":"a","kind":"message","text":"hello"}}',
        "not json",
        '{"id":"2","op":"wake","event":{"id":"bad","kind":"message","text":"x"}}',
        '{"id":"3","op":"stop"}',
        '{"id":"4","op":"wake","event":{"id":"late","kind":"message","text":"never"}}'
      ]),
      write: (response) => out.push(response)
    }, () => adapter);
    assert.deepEqual(woken.map((event) => event.id), ["a", "bad"]);
    assert.equal(out.length, 5);
    assert.deepEqual(out[0], { op: "ready", agentId: "crema-12" });
    assert.deepEqual(out[1], { id: "1", ok: true, text: "heard hello", durationMs: 5 });
    assert.equal((out[2] as { id: string; ok: boolean }).ok, false);
    assert.deepEqual(out[3], { id: "2", ok: false, error: "provider down" });
    assert.deepEqual(out[4], { id: "3", ok: true, text: "", durationMs: 0 });
    assert.equal(stopped, true);
  });
});
