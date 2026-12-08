import assert from "node:assert/strict";
import test from "node:test";

import type { StreamFn } from "@earendil-works/pi-agent-core/base";
import { createAssistantMessageEventStream, fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/base";

import { RunBudget } from "../../browser/index.js";
import { createPiBrowserMind } from "./piBrowserMind.js";

const usage = { input: 30, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 50, cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0, total: 0.003 } };

const scripted = (keys: Array<string | undefined>, outcome: "stop" | "error" = "stop"): StreamFn => (_model, _context, options) => {
  keys.push(options?.apiKey);
  const stream = createAssistantMessageEventStream();
  const message = { ...fauxAssistantMessage("acted"), usage, ...(outcome === "error" ? { stopReason: "error" as const, errorMessage: "provider said no" } : {}) };
  queueMicrotask(() => {
    if (outcome === "error") stream.push({ type: "error", reason: "error", error: message });
    else stream.push({ type: "done", reason: "stop", message });
    stream.end(message);
  });
  return stream;
};

const mind = async (streamFn: StreamFn, budget: RunBudget, key = "k-1") => {
  const faux = registerFauxProvider();
  const factory = createPiBrowserMind({ provider: "faux", model: "faux-1" }, { streamFn, resolveModel: async () => faux.getModel() });
  return { faux, built: await factory({ agentId: "mara", name: "Mara", instructions: "Be brief.", apiKey: () => key, budget }) };
};

test("the session sends the vault key, charges usage and replies", async () => {
  const keys: Array<string | undefined> = [];
  const budget = new RunBudget();
  const { faux, built } = await mind(scripted(keys), budget);
  try {
    const replies: string[] = [];
    built.session.subscribe((event) => { const text = built.events.replyText(event); if (text !== undefined) replies.push(text); });
    await built.session.prompt("ping");
    assert.deepEqual(replies, ["acted"]);
    assert.deepEqual(keys, ["k-1"]);
    assert.deepEqual(budget.snapshot().used, { turns: 0, requests: 1, tokens: 50, costUsd: 0.003 });
    assert.equal(built.traceModel.model, faux.getModel().id);
  } finally {
    built.session.dispose();
    faux.unregister();
  }
});

test("a provider error rejects the prompt instead of completing empty", async () => {
  const { faux, built } = await mind(scripted([], "error"), new RunBudget());
  try {
    await assert.rejects(built.session.prompt("ping"), /provider said no/u);
  } finally {
    faux.unregister();
  }
});

test("an exhausted budget blocks the request before it reaches the provider", async () => {
  const keys: Array<string | undefined> = [];
  const budget = new RunBudget({ maxTokens: 40 });
  const { faux, built } = await mind(scripted(keys), budget);
  try {
    await built.session.prompt("first");
    await assert.rejects(built.session.prompt("second"), /run budget exhausted: tokens/u);
    assert.equal(keys.length, 1);
  } finally {
    faux.unregister();
  }
});
