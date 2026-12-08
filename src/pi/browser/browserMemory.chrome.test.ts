import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CAUSAL_EVENT_VERSION, checkSeqContiguity, parseCausalJsonl, reconcileEvents, type CausalEvent } from "@noopolis/stele";

import {
  bundleForBrowser,
  daimonClient,
  openAiTextStream,
  openAiToolCallStream,
  openChrome,
  serveDaimonPage,
  skipWithoutChrome,
  STUB_CORS
} from "./chrome.testkit.js";

const workerEntry = fileURLToPath(new URL("./worker.ts", import.meta.url));
const KEY = `sk-or-v1-memory-${"5".repeat(48)}`;
const RUN_ID = "run-chrome-memory";
const MODEL = { provider: "openrouter", model: "anthropic/claude-3-haiku" };
const FACT = "The harbor gate code is 7341.";

interface ChatMessage { role: string; content?: unknown; tool_calls?: Array<{ function: { name: string } }> }

/** What the stubbed model saw: the tools offered and every tool result it was sent. */
interface ProviderLog { toolsOffered: Set<string>; toolResults: Array<{ tool: string; content: string }> }

/**
 * A scripted model behind the OpenRouter route. "REMEMBER-NOW" makes it call
 * memory_register; "RECALL-NOW" makes it call memory_search, and its final
 * reply quotes only what the memory_search result contained.
 */
const scriptedModel = (log: ProviderLog) => (body: { messages: ChatMessage[]; tools?: Array<{ function: { name: string } }> }): string => {
  for (const tool of body.tools ?? []) log.toolsOffered.add(tool.function.name);
  const last = body.messages.at(-1)!;
  if (last.role === "tool") {
    const tool = body.messages.at(-2)?.tool_calls?.[0]?.function.name ?? "unknown";
    const content = typeof last.content === "string" ? last.content : JSON.stringify(last.content);
    log.toolResults.push({ tool, content });
    if (tool === "memory_register") return openAiTextStream("saved");
    return openAiTextStream(`recalled ${content.match(/\b7341\b/u)?.[0] ?? "nothing"}`);
  }
  const prompt = JSON.stringify(body.messages.filter((message) => message.role === "user").at(-1)?.content ?? "");
  if (prompt.includes("RECALL-NOW")) return openAiToolCallStream("memory_search", { scope: "current", query: "harbor gate code" });
  if (prompt.includes("REMEMBER-NOW")) {
    return openAiToolCallStream("memory_register", {
      scope: "current", kind: "text", content: { kind: "text", text: FACT },
      visibility: "private", sensitivity: "normal", source_type: "agent"
    });
  }
  return openAiTextStream("nothing to do");
};

const upstream = (id: string, seq: number): CausalEvent => ({
  cause_event_ids: [],
  emitter: { seq, stream_id: "network:chrome-memory", system: "moltnet" },
  event_id: id,
  payload: { content_sha256: "b".repeat(64), message_id: id.slice("moltnet:".length), policy_decision: "accepted", target: { kind: "dm", peer: "keeper" } },
  principal_id: "agent:ana",
  recorded_at: "2026-12-08T10:00:00.000Z",
  run_id: RUN_ID,
  type: "message.accepted",
  version: CAUSAL_EVENT_VERSION
});

for (const ledger of ["indexeddb", "opfs"] as const) {
  test(`headless Chrome: a memory saved in turn 1 is recalled in turn 2 after a page reload (${ledger})`, { skip: skipWithoutChrome, timeout: 180_000 }, async () => {
    const { code } = await bundleForBrowser(workerEntry);
    const served = await serveDaimonPage(code);
    const chrome = await openChrome();
    const log: ProviderLog = { toolsOffered: new Set(), toolResults: [] };
    const model = scriptedModel(log);
    const agent = `keeper-${ledger}`;
    const wakeIds = [`moltnet:memory-${ledger}-1`, `moltnet:memory-${ledger}-2`];
    const configure = {
      type: "configure", agent: { id: agent, instructions: "Keep durable facts in memory." }, model: MODEL, runId: RUN_ID,
      ledger, memory: { ledger }
    };
    try {
      await chrome.context.route("https://openrouter.ai/**", async (route) => {
        const body = JSON.parse(route.request().postData() ?? "{}");
        await route.fulfill({ status: 200, headers: { ...STUB_CORS, "content-type": "text/event-stream" }, body: model(body) });
      });
      await chrome.page.goto(served.origin);
      let daimon = daimonClient(chrome.page);
      await daimon.spawn("keeper");
      assert.equal((await daimon.ok("keeper", configure)).memory, true);
      await daimon.ok("keeper", { type: "set-key", provider: "openrouter", key: KEY, remember: true });
      const saved = await daimon.ok("keeper", { type: "wake", event: { id: wakeIds[0], kind: "message", from: "ana", text: `REMEMBER-NOW ${FACT}` } });
      assert.equal(saved.text, "saved");
      const registered = log.toolResults.find((result) => result.tool === "memory_register");
      assert.ok(registered, "the model never got a memory_register result");
      assert.doesNotMatch(registered.content, /"decision":"(deny|denied|reject|error)/u, registered.content);

      await chrome.page.reload();
      daimon = daimonClient(chrome.page);
      await daimon.spawn("keeper");
      await daimon.ok("keeper", configure);
      assert.equal((await daimon.ok("keeper", { type: "restore-key", provider: "openrouter" })).restored, true);
      const recalled = await daimon.ok("keeper", { type: "wake", event: { id: wakeIds[1], kind: "message", from: "ana", text: "RECALL-NOW what is the harbor gate code?" } });
      const search = log.toolResults.find((result) => result.tool === "memory_search");
      assert.ok(search, "the model never got a memory_search result");
      assert.match(search.content, /7341/u, search.content);
      assert.equal(recalled.text, "recalled 7341");
      for (const name of ["memory_register", "memory_search", "memory_locate", "memory_summarize", "memory_forget"]) assert.ok(log.toolsOffered.has(name), name);
      assert.equal(log.toolsOffered.has("memory_promote"), false, "promote is dream-only");

      const exported = await daimon.ok("keeper", { type: "export" }) as { ledger: string; memoryLedger: string };
      const daimonLedger = parseCausalJsonl(exported.ledger);
      const mnemeLedger = parseCausalJsonl(exported.memoryLedger);
      assert.deepEqual(daimonLedger.errors, []);
      assert.deepEqual(mnemeLedger.errors, []);
      assert.ok(mnemeLedger.events.some((event) => event.type === "memory.written"), "no memory.written event");
      assert.ok(mnemeLedger.events.some((event) => event.type === "memory.recalled"), "no memory.recalled event");
      const events = [upstream(wakeIds[0]!, 1), upstream(wakeIds[1]!, 2), ...daimonLedger.events, ...mnemeLedger.events];
      assert.deepEqual(checkSeqContiguity(events).gaps, []);
      const reconciled = reconcileEvents(events);
      const states = [...reconciled.byEventId.values()].map((record) => `${record.event.emitter.system}:${record.event.type}=${record.state}${record.reasonCodes.length > 0 ? `(${record.reasonCodes.join(",")})` : ""}`);
      console.log(`[${ledger}] daimon ${daimonLedger.events.length}, mneme ${mnemeLedger.events.length} events; ${states.join(" ")}`);
      for (const record of reconciled.byEventId.values()) assert.equal(record.state, "complete", states.join("\n"));
    } finally {
      await chrome.close();
      await served.close();
    }
  });
}
