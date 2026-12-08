import assert from "node:assert/strict";
import test from "node:test";

import type { SessionPort } from "../core/index.js";
import type { BrowserMindFactory } from "./browserHarness.js";
import { memoryLedgerStorage } from "./browserStorage.js";
import { memoryKeyVaultStore } from "./keyVault.js";
import { serveDaimonWorker, type DaimonWorkerRequest, type DaimonWorkerResponse } from "./workerHost.js";

const KEY = "sk-or-v1-worker-0123456789abcdefghij";
type Reply = { text: string };

const echoMind: BrowserMindFactory<Reply, string> = async ({ apiKey }) => {
  const listeners = new Set<(event: Reply) => void>();
  const session: SessionPort<Reply> = {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    prompt: async (text) => {
      if (text.includes("leak")) for (const listener of listeners) listener({ text: `echo ${apiKey("openrouter")}` });
      else if (text.includes("fail")) throw new Error(`401 bad key ${apiKey("openrouter")}`);
      else for (const listener of listeners) listener({ text: "pong" });
    },
    dispose: () => undefined
  };
  return { provider: "openrouter", session, openDreamSession: async () => session, events: { replyText: (event) => event.text, toolEvent: () => undefined }, traceModel: "fake" };
};

const workerUnderTest = () => {
  const replies: DaimonWorkerResponse[] = [];
  const guarded: string[][] = [];
  let listener: ((event: { data: unknown }) => void) | undefined;
  serveDaimonWorker({ addEventListener: (_type, next) => { listener = next; }, postMessage: (message) => { replies.push(message); } }, {
    mindFor: () => echoMind,
    keyStore: memoryKeyVaultStore(),
    ledgerFor: () => memoryLedgerStorage(),
    guardFetch: (origins) => { guarded.push([...origins]); }
  });
  let next = 0;
  const call = async (request: Record<string, unknown>): Promise<DaimonWorkerResponse> => {
    const id = next += 1;
    listener!({ data: { ...request, id } as DaimonWorkerRequest });
    for (let i = 0; i < 100 && !replies.some((reply) => reply.id === id); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    return replies.find((reply) => reply.id === id)!;
  };
  return { call, guarded, replies };
};

const configure = { type: "configure", agent: { id: "mara", instructions: "Be brief." }, model: { provider: "openrouter", model: "any" }, runId: "run-worker", budget: { maxTurns: 5 } };

test("the worker configures once, guards fetch to the provider origin and runs wakes", async () => {
  const { call, guarded } = workerUnderTest();
  assert.equal((await call({ type: "wake", event: { id: "w0", kind: "manual", text: "ping" } })).ok, false);
  assert.deepEqual(await call(configure), { id: 2, ok: true, result: { agentId: "mara", provider: "openrouter", memory: false } });
  assert.deepEqual(guarded, [["https://openrouter.ai"]]);
  assert.match(JSON.stringify(await call(configure)), /already configured/u);
  await call({ type: "set-key", provider: "openrouter", key: KEY });
  const woke = await call({ type: "wake", event: { id: "w1", kind: "manual", text: "ping" } });
  assert.equal(woke.ok && (woke.result as { text: string }).text, "pong");
  const exported = await call({ type: "export" });
  assert.equal(exported.ok && (exported.result as { ledger: string }).ledger.trim().split("\n").length, 2);
  const status = await call({ type: "status" });
  assert.equal(status.ok && (status.result as { budget: { used: { turns: number } } }).budget.used.turns, 1);
});

test("no worker reply carries the key, even when model output or an error contains it", async () => {
  const { call, replies } = workerUnderTest();
  await call(configure);
  await call({ type: "set-key", provider: "openrouter", key: KEY, remember: true });
  await call({ type: "wake", event: { id: "w1", kind: "manual", text: "leak" } });
  await call({ type: "wake", event: { id: "w2", kind: "manual", text: "fail" } });
  await call({ type: "set-key", provider: "anthropic", key: "" });
  await call({ type: "export" });
  await call({ type: "status" });
  const all = JSON.stringify(replies);
  assert.doesNotMatch(all, /worker-0123/u);
  assert.match(all, /echo \[REDACTED\]/u);
  assert.match(all, /401 bad key \[REDACTED\]/u);
});
