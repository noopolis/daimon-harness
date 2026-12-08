import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CAUSAL_EVENT_VERSION, checkSeqContiguity, parseCausalJsonl, reconcileEvents, type CausalEvent } from "@noopolis/stele";

import type { DaimonWorkerResponse } from "../../browser/index.js";
import { bundleForBrowser, dumpOriginStorage, openChrome, serveDaimonPage, skipWithoutChrome } from "./chrome.testkit.js";

const workerEntry = fileURLToPath(new URL("./worker.ts", import.meta.url));
const indexEntry = fileURLToPath(new URL("./index.ts", import.meta.url));
/** pi-ai keeps one guarded `require("node:fs")` for Bun; it never runs in a browser. */
const ALLOWED_NODE_IMPORTER = /node:fs <- .*node_modules\/@earendil-works\/pi-ai\/dist\/utils\/provider-env\.js$/u;
const FORBIDDEN_INPUT = /src\/(runtime|engines|gateway|observability|mcp|examples)\/|@earendil-works\/pi-coding-agent|@modelcontextprotocol|@noopolis\/mneme|node_modules\/ajv\//u;

const KEY = `sk-or-v1-chrome-${"7".repeat(48)}`;
const RUN_ID = "run-chrome-harness";
const MODEL = { provider: "openrouter", model: "anthropic/claude-3-haiku" };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*" };

const chunk = (body: Record<string, unknown>) => `data: ${JSON.stringify({ id: "gen-1", object: "chat.completion.chunk", created: 1, model: MODEL.model, ...body })}\n\n`;
const FAKE_STREAM = chunk({ choices: [{ index: 0, delta: { role: "assistant", content: "acted" }, finish_reason: null }] })
  + chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 120, completion_tokens: 3, total_tokens: 123 } })
  + "data: [DONE]\n\n";

const wakeEvent = (n: number, text: string) => ({ id: `moltnet:chrome-${n}`, kind: "message", from: "ana", text });

/** The upstream Moltnet `message.accepted` events the three wakes answer. */
const upstream = (n: number): CausalEvent => ({
  cause_event_ids: [],
  emitter: { seq: n, stream_id: "network:chrome", system: "moltnet" },
  event_id: `moltnet:chrome-${n}`,
  payload: { content_sha256: "a".repeat(64), message_id: `chrome-${n}`, policy_decision: "accepted", target: { kind: "room", room_id: "plaza" } },
  principal_id: "agent:ana",
  recorded_at: "2026-12-08T10:00:00.000Z",
  run_id: RUN_ID,
  type: "message.accepted",
  version: CAUSAL_EVENT_VERSION
});

test("browser entries bundle with no Node built-ins and no CLI-only modules", async () => {
  for (const entry of [workerEntry, indexEntry]) {
    const bundle = await bundleForBrowser(entry);
    assert.deepEqual(bundle.nodeImporters.filter((line) => !ALLOWED_NODE_IMPORTER.test(line)), [], entry);
    assert.deepEqual(bundle.inputs.filter((input) => FORBIDDEN_INPUT.test(input)), [], entry);
    assert.doesNotMatch(bundle.code, /from\s*["']node:/u);
  }
});

test("headless Chrome runs wakes in a worker: the key only reaches the provider and Stele reconciles the ledger", { skip: skipWithoutChrome, timeout: 120_000 }, async () => {
  const { code } = await bundleForBrowser(workerEntry);
  const served = await serveDaimonPage(code);
  const chrome = await openChrome();
  try {
    await chrome.context.route("https://openrouter.ai/**", async (route) => {
      const request = route.request();
      if ((request.postData() ?? "").includes("fail-me")) {
        const sent = (request.headers().authorization ?? "").replace(/^Bearer /u, "");
        await route.fulfill({ status: 401, headers: CORS, contentType: "application/json", body: JSON.stringify({ error: { message: `Incorrect API key provided: ${sent}`, code: 401 } }) });
        return;
      }
      await route.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/event-stream" }, body: FAKE_STREAM });
    });
    await chrome.page.goto(served.origin);
    const call = (worker: string, request: Record<string, unknown>) =>
      chrome.page.evaluate(`window.callDaimon(${JSON.stringify(worker)}, ${JSON.stringify(request)})`) as Promise<DaimonWorkerResponse>;
    const ok = async (worker: string, request: Record<string, unknown>) => {
      const response = await call(worker, request);
      if (!response.ok) throw new Error(`${request.type}: ${response.error.message}`);
      return response.result as Record<string, unknown>;
    };
    const configure = (agent: string, ledger: string) => ({
      type: "configure", agent: { id: agent, instructions: "Reply with one word." }, model: MODEL, runId: RUN_ID,
      budget: { maxTurns: 3, maxTokens: 10_000, maxCostUsd: 1 }, ledger
    });

    await chrome.page.evaluate('window.spawnDaimon("a")');
    await ok("a", configure("mara", "indexeddb"));
    await ok("a", { type: "set-key", provider: "openrouter", key: KEY, remember: true });
    assert.equal((await ok("a", { type: "wake", event: wakeEvent(1, "ping") })).text, "acted");
    const failed = await call("a", { type: "wake", event: wakeEvent(2, "fail-me") });
    assert.equal(failed.ok, false);
    assert.match(!failed.ok ? failed.error.message : "", /Incorrect API key provided: \[REDACTED\]/u);
    const status = await ok("a", { type: "status" });
    assert.deepEqual((status.budget as { used: unknown }).used, { turns: 2, requests: 2, tokens: 123, costUsd: (status.budget as { used: { costUsd: number } }).used.costUsd });
    const first = await ok("a", { type: "export" }) as { ledger: string; traces: string };
    await chrome.page.evaluate('window.stopDaimon("a")');

    await chrome.page.evaluate('window.spawnDaimon("b")');
    await ok("b", configure("mara-opfs", "opfs"));
    assert.equal((await ok("b", { type: "restore-key", provider: "openrouter" })).restored, true);
    assert.equal((await ok("b", { type: "wake", event: wakeEvent(3, "ping again") })).text, "acted");
    const second = await ok("b", { type: "export" }) as { ledger: string; traces: string };

    const storage = await dumpOriginStorage(chrome.page);
    assert.match(storage, /daimon-ledger:mara\/lines/u);
    assert.match(storage, /opfs:daimon-ledger-mara-opfs\/causal\.jsonl/u);
    assert.match(storage, /daimon-keys\/keys/u);
    const replies = await chrome.page.evaluate("JSON.stringify(window.daimonReplies)") as string;

    const providerCalls = chrome.requests.filter((request) => request.url.startsWith("https://openrouter.ai/"));
    assert.equal(providerCalls.length, 3);
    for (const request of chrome.requests) {
      const carries = `${request.url}\n${JSON.stringify(request.headers)}\n${request.body}`.includes(KEY);
      if (!carries) continue;
      assert.equal(new URL(request.url).origin, "https://openrouter.ai", `key sent to ${request.url}`);
      assert.equal(request.headers.authorization, `Bearer ${KEY}`);
      assert.equal(request.url.includes(KEY) || request.body.includes(KEY), false);
    }
    assert.equal(providerCalls.every((request) => request.headers.authorization === `Bearer ${KEY}`), true);
    for (const [where, text] of Object.entries({ replies, storage, console: chrome.consoleLines.join("\n"), errors: chrome.pageErrors.join("\n"), ledger: first.ledger + second.ledger, traces: first.traces + second.traces })) {
      assert.equal(text.includes(KEY), false, `key leaked into ${where}`);
    }
    assert.deepEqual(chrome.pageErrors, []);

    const traces = first.traces.trim().split("\n").map((line) => JSON.parse(line) as { status: string; error?: { message: string } });
    assert.deepEqual(traces.map((trace) => trace.status), ["completed", "failed"]);
    assert.match(traces[1]!.error!.message, /\[REDACTED\]/u);

    const ledgers = [first.ledger, second.ledger].map((ledger) => parseCausalJsonl(ledger));
    for (const parsed of ledgers) assert.deepEqual(parsed.errors, []);
    const events = [...[1, 2, 3].map(upstream), ...ledgers.flatMap((parsed) => parsed.events)];
    assert.deepEqual(events.filter((event) => event.emitter.system === "daimon").map((event) => `${event.emitter.stream_id}#${event.emitter.seq} ${event.type}`), [
      "agent:mara#1 turn.input.submitted",
      "agent:mara#2 turn.output.completed",
      "agent:mara#3 turn.input.submitted",
      "agent:mara-opfs#1 turn.input.submitted",
      "agent:mara-opfs#2 turn.output.completed"
    ]);
    assert.deepEqual(checkSeqContiguity(events).gaps, []);
    const reconciled = reconcileEvents(events);
    for (const record of reconciled.byEventId.values()) {
      assert.equal(record.state, "complete", `${record.event.event_id}: ${record.reasonCodes.join(",")}`);
    }
  } finally {
    await chrome.browser.close();
    await served.close();
  }
});
