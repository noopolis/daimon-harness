import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

import type * as Core from "./index.js";

const entry = fileURLToPath(new URL("./index.ts", import.meta.url));
const RUNTIME_PACKAGE_INPUT = /node_modules\/(@earendil-works|@modelcontextprotocol|@noopolis\/mneme|ajv|zod)\//u;
const ADAPTER_INPUT = /src\/(pi|runtime|engines|gateway|observability|mcp|examples)\//u;

type FakeEvent = { readonly type: "turn_end"; readonly text: string } | { readonly type: "tool"; readonly name: string };

test("src/core bundles for the browser with no Node built-ins and runs a turn", async () => {
  const result = await build({
    bundle: true, entryPoints: [entry], format: "esm", logLevel: "silent", metafile: true,
    platform: "browser", target: "es2022", write: false
  });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  const inputs = Object.keys(result.metafile.inputs);
  assert.deepEqual(inputs.filter((input) => input.startsWith("node:")), []);
  assert.deepEqual(inputs.filter((input) => RUNTIME_PACKAGE_INPUT.test(input)), []);
  assert.deepEqual(inputs.filter((input) => ADAPTER_INPUT.test(input)), []);
  const code = result.outputFiles[0]!.text;
  assert.doesNotMatch(code, /from\s*["']node:|require\(["'](node:|fs|path|crypto)/u);

  const directory = await mkdtemp(join(tmpdir(), "daimon-core-bundle-"));
  try {
    const bundlePath = join(directory, "core.mjs");
    await writeFile(bundlePath, code);
    const core = await import(pathToFileURL(bundlePath).href) as typeof Core;
    const listeners = new Set<(event: FakeEvent) => void>();
    const prompts: string[] = [];
    const order: string[] = [];
    const session: Core.SessionPort<FakeEvent> = {
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      prompt: async (text) => {
        prompts.push(text);
        for (const listener of listeners) listener({ type: "tool", name: "world_act" });
        for (const listener of listeners) listener({ type: "turn_end", text: "acted" });
      },
      dispose: () => undefined
    };
    const acceptance: Core.WakeAcceptancePort<string> = {
      candidateFromDelivery: (event) => ({ identity: event.id, digest: event.text }),
      begin: async () => { order.push("begin"); return { mode: "run", capability: "accepted" }; },
      markInvoking: async () => { order.push("invoking"); return "invoking"; },
      markCompleted: async () => { order.push("completed"); },
      markIncomplete: async () => { order.push("incomplete"); }
    };
    const worldToolContext: Core.WorldToolContextRef = {};
    const loop = new core.AgentTurnLoop<FakeEvent, Core.SessionPort<FakeEvent>, string, string>({
      acceptance,
      agentId: "mara",
      entropy: core.webCryptoEntropy,
      events: {
        replyText: (event) => event.type === "turn_end" ? event.text : undefined,
        toolEvent: (event) => event.type === "tool" ? { kind: "session", name: event.name } : undefined
      },
      hash: { sha256Hex: (text) => `h${text.length}` },
      openDreamSession: async () => session,
      readMemoryContext: (event) => ({ from: event.from }),
      recorder: {
        stampTurnInputSubmitted: async () => { order.push("causal input"); return { event_id: "evt-1" }; },
        stampTurnOutputCompleted: async () => { order.push("causal output"); },
        persistTrace: async (trace) => { order.push(`trace ${trace.status} ${trace.tools.map((tool) => tool.name).join(",")}`); }
      },
      runtimeHomePath: "/virtual/mara",
      session,
      traceModel: "fake-model",
      worldToolContext
    });
    const nudge = JSON.stringify({ version: core.WORLD_NUDGE_VERSION, decision_token: "tok", run_id: "run", tick: 3 });
    const outcome = await loop.wake({
      id: "moltnet:1", kind: "message", from: "world", text: nudge,
      delivery: { eventId: "moltnet:1", sender: "world", target: "mara", contextId: "ctx" }
    });
    assert.equal(outcome.text, "acted");
    assert.deepEqual(order, ["begin", "causal input", "invoking", "causal output", "trace completed world_act", "completed"]);
    assert.match(prompts[0]!, /^World decision wake:\n- run_id: run\n- tick: 3/u);
    assert.equal(worldToolContext.current, undefined);
    assert.equal(loop.status().state, "idle");
    assert.equal(core.createDreamSessionKey({ id: "w", kind: "dream", text: "" }, core.webCryptoEntropy).length, "w-".length + 8);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});
