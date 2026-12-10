import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CAUSAL_EVENT_VERSION, checkSeqContiguity, parseCausalJsonl, reconcileEvents, type CausalEvent } from "@noopolis/stele";

import {
  assertKeyOnlyReachedProvider,
  bundleForBrowser,
  daimonClient,
  dumpOriginStorage,
  openAiTextStream,
  openChrome,
  serveDaimonPage,
  skipWithoutChrome,
  STUB_CORS
} from "./chrome.testkit.js";

const workerEntry = fileURLToPath(new URL("./worker.ts", import.meta.url));
const indexEntry = fileURLToPath(new URL("./index.ts", import.meta.url));
/** pi-ai keeps one guarded `require("node:fs")` for Bun; it never runs in a browser. */
const ALLOWED_NODE_IMPORTER = /node:fs <- .*node_modules\/@earendil-works\/pi-ai\/dist\/utils\/provider-env\.js$/u;
/** CLI-only code, and Mneme's Node side (fs ledger, SQLite index, MCP server, CLI, root barrel); browser MCP client code is allowed. */
const FORBIDDEN_INPUT = /src\/(runtime|engines|gateway|observability|mcp|examples)\/|@earendil-works\/pi-coding-agent|@noopolis\/mneme\/dist\/(index\.js|store\/node\/|store\/sqlite|mcp\/(?!core\.js$|schemas\.js$)|cli\/)/u;

const KEY = `sk-or-v1-chrome-${"7".repeat(48)}`;
const RUN_ID = "run-chrome-harness";
const MODEL = { provider: "openrouter", model: "anthropic/claude-3-haiku" };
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

type Exported = { ledger: string; home: { path: string; text: string }[] };
const homeText = (exported: Exported): string => exported.home.map((file) => file.text).join("\n");
const traceLog = (exported: Exported): string => exported.home.find((file) => file.path === "telemetry/turns.ndjson")?.text ?? "";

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
        await route.fulfill({ status: 401, headers: STUB_CORS, contentType: "application/json", body: JSON.stringify({ error: { message: `Incorrect API key provided: ${sent}`, code: 401 } }) });
        return;
      }
      await route.fulfill({ status: 200, headers: { ...STUB_CORS, "content-type": "text/event-stream" }, body: openAiTextStream("acted") });
    });
    await chrome.page.goto(served.origin);
    const daimon = daimonClient(chrome.page);
    const { call, ok } = daimon;
    const configure = (agent: string, ledger: string) => ({
      type: "configure", agent: { id: agent, instructions: "Reply with one word." }, model: MODEL, runId: RUN_ID,
      budget: { maxTurns: 3, maxTokens: 10_000, maxCostUsd: 1 }, ledger
    });

    await daimon.spawn("a");
    await ok("a", configure("mara", "indexeddb"));
    await ok("a", { type: "set-key", provider: "openrouter", key: KEY, remember: true });
    assert.equal((await ok("a", { type: "wake", event: wakeEvent(1, "ping") })).text, "acted");
    const failed = await call("a", { type: "wake", event: wakeEvent(2, "fail-me") });
    assert.equal(failed.ok, false);
    assert.match(failed.error?.message ?? "", /Incorrect API key provided: \[REDACTED\]/u);
    const status = await ok("a", { type: "status" });
    assert.deepEqual((status.budget as { used: unknown }).used, { turns: 2, requests: 2, tokens: 123, costUsd: (status.budget as { used: { costUsd: number } }).used.costUsd });
    const first = await ok("a", { type: "export" }) as Exported;
    await daimon.stop("a");

    await daimon.spawn("b");
    await ok("b", configure("mara-opfs", "opfs"));
    assert.equal((await ok("b", { type: "restore-key", provider: "openrouter" })).restored, true);
    assert.equal((await ok("b", { type: "wake", event: wakeEvent(3, "ping again") })).text, "acted");
    const second = await ok("b", { type: "export" }) as Exported;

    const storage = await dumpOriginStorage(chrome.page);
    assert.match(storage, /daimon-ledger:mara\/lines/u);
    assert.match(storage, /opfs:daimon-ledger-mara-opfs\/causal\.jsonl/u);
    assert.match(storage, /daimon-keys\/keys/u);
    assert.match(storage, /daimon-home:mara\/files/u);
    const replies = await daimon.replies();

    const providerCalls = chrome.requests.filter((request) => request.url.startsWith("https://openrouter.ai/"));
    assert.equal(providerCalls.length, 3);
    assert.equal(providerCalls.every((request) => request.headers.authorization === `Bearer ${KEY}`), true);
    const carried = assertKeyOnlyReachedProvider(chrome, KEY, "https://openrouter.ai", {
      replies, storage, ledger: first.ledger + second.ledger, home: homeText(first) + homeText(second)
    });
    assert.equal(carried, 3);
    assert.deepEqual(chrome.pageErrors, []);

    const traces = traceLog(first).trim().split("\n").map((line) => JSON.parse(line) as { status: string; error?: { message: string } });
    assert.deepEqual(traces.map((trace) => trace.status), ["completed", "failed"]);
    assert.match(traces[1]!.error!.message, /\[REDACTED\]/u);
    assert.deepEqual(first.home.map((file) => file.path), ["telemetry/causal.jsonl", "telemetry/turns.ndjson", "telemetry/turns/moltnet_chrome-1.json", "telemetry/turns/moltnet_chrome-2.json"]);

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
    await chrome.close();
    await served.close();
  }
});
