import assert from "node:assert/strict";
import test from "node:test";

import { readMemoryContext } from "@noopolis/mneme";

import type { SessionPort, WakeEvent } from "../core/index.js";
import { BrowserHarnessAdapter, readWakeMemoryContext, type BrowserMindFactory } from "./browserHarness.js";
import { memoryLedgerStorage } from "./browserStorage.js";
import { BrowserKeyVault } from "./keyVault.js";
import { RunBudget } from "./runBudget.js";
import { BrowserTurnRecorder } from "./turnRecorder.js";

const KEY = "sk-or-v1-harness-0123456789abcdefghij";
type FakeEvent = { type: "reply"; text: string };

const fakeMind = (reply: (apiKey: string | undefined) => string, seen: string[] = []): BrowserMindFactory<FakeEvent, string> =>
  async ({ apiKey, budget }) => {
    const listeners = new Set<(event: FakeEvent) => void>();
    const session: SessionPort<FakeEvent> = {
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      prompt: async (text) => {
        seen.push(text);
        budget.beforeRequest();
        const text_ = reply(apiKey("openrouter"));
        budget.charge({ tokens: 40, costUsd: 0.001 });
        for (const listener of listeners) listener({ type: "reply", text: text_ });
      },
      dispose: () => undefined
    };
    return {
      provider: "openrouter",
      session,
      openDreamSession: async () => session,
      events: { replyText: (event) => event.text, toolEvent: () => undefined },
      traceModel: "openrouter/fake"
    };
  };

const start = async (createMind: BrowserMindFactory<FakeEvent, string>, budget?: RunBudget) => {
  const vault = new BrowserKeyVault();
  const storage = memoryLedgerStorage();
  const runBudget = budget ?? new RunBudget();
  const adapter = new BrowserHarnessAdapter({ createMind, vault, budget: runBudget, recorder: new BrowserTurnRecorder<string>({
    storage, runId: "run-harness", redact: (value) => vault.redact(value), traceExtras: () => ({ budget: runBudget.snapshot().used })
  }) });
  const handle = await adapter.startAgent({ id: "mara", name: "Mara", instructions: "Be brief.", workspacePath: "browser:/w", runtimeHomePath: "browser:/mara" });
  return { adapter, handle, storage, vault };
};

const wake: WakeEvent = { id: "daimon:w1", kind: "manual", text: "ping" };

test("a wake runs one turn, stamps the ledger and traces budget usage", async () => {
  const { handle, storage, vault } = await start(fakeMind((key) => key === KEY ? "pong" : "no key"));
  await vault.set("openrouter", KEY);
  assert.equal((await handle.wake(wake)).text, "pong");
  const ledger = await storage.read("causal");
  assert.deepEqual(ledger.map((line) => JSON.parse(line).type), ["turn.input.submitted", "turn.output.completed"]);
  const [trace] = await storage.read("traces");
  assert.deepEqual(JSON.parse(trace!).budget, { turns: 1, requests: 1, tokens: 40, costUsd: 0.001 });
  assert.equal(handle.status().state, "idle");
});

test("a wake without a key, or past the budget, never reaches the session", async () => {
  const seen: string[] = [];
  const { handle, vault } = await start(fakeMind(() => "pong", seen), new RunBudget({ maxTurns: 1 }));
  await assert.rejects(handle.wake(wake), /no key for provider openrouter/u);
  await vault.set("openrouter", KEY);
  await handle.wake(wake);
  await assert.rejects(handle.wake({ ...wake, id: "daimon:w2" }), { name: "BudgetExceededError", message: "run budget exhausted: turns" });
  assert.equal(seen.length, 1);
});

test("errors and status leave the harness with the key redacted", async () => {
  const { handle, storage, vault } = await start(fakeMind((key) => { throw new Error(`401 Incorrect API key provided: ${key}`); }));
  await vault.set("openrouter", KEY);
  await assert.rejects(handle.wake(wake), (error: Error) => !error.message.includes(KEY) && error.message.includes("[REDACTED]"));
  assert.doesNotMatch(handle.status().lastError ?? "", /harness-0123/u);
  assert.doesNotMatch((await storage.read("traces")).join("\n"), /harness-0123/u);
});

test("a repeated delivery replays instead of running twice", async () => {
  const seen: string[] = [];
  const { handle, vault } = await start(fakeMind(() => "pong", seen));
  await vault.set("openrouter", KEY);
  const delivered: WakeEvent = { ...wake, kind: "message", delivery: { eventId: "moltnet:m1", sender: "ana", target: "mara", contextId: "room" } };
  assert.equal((await handle.wake(delivered)).text, "pong");
  assert.equal((await handle.wake(delivered)).text, "");
  assert.equal(seen.length, 1);
  await assert.rejects(handle.wake({ ...delivered, text: "changed" }), /wake_delivery_conflict/u);
});

test("the local wake-context mapping equals Mneme's", () => {
  const events = [
    { kind: "manual" as const, text: "x" },
    { kind: "message" as const, from: "ana", text: "x", context: { networkId: "n", roomId: "r", teamId: "t", taskId: "k", roleId: "o", from: "b", pairPeers: ["p"], artifactPaths: ["a"] } },
    { kind: "message" as const, text: "x", context: { from: "b" } }
  ];
  for (const event of events) assert.deepEqual(readWakeMemoryContext(event), readMemoryContext(event));
});
