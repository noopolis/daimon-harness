import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { checkSeqContiguity, parseCausalJsonl, reconcileEvents } from "@noopolis/stele";

import type { TurnTraceInput, WakeEvent } from "../core/index.js";
import { stampTurnInputSubmitted, stampTurnOutputCompleted } from "../pi/turnCausal.js";
import { memoryLedgerStorage } from "./browserStorage.js";
import { BROWSER_TURN_TRACE_SCHEMA, BrowserTurnRecorder } from "./turnRecorder.js";

const event: WakeEvent = { id: "moltnet:msg-1", kind: "message", from: "ana", text: "hello mara" };
const stableEnvelope = ({ recorded_at: _recordedAt, ...rest }: { recorded_at: string }) => rest;

test("browser causal envelopes equal the Node recorder's, field for field", async () => {
  const home = await mkdtemp(join(tmpdir(), "daimon-browser-recorder-parity-"));
  try {
    const recorder = new BrowserTurnRecorder<string>({ storage: memoryLedgerStorage(), runId: "run-parity" });
    const stamp = { agentId: "mara", event, promptText: "wake: hello mara", runtimeHomePath: home, runId: "run-parity" };
    const browserInput = await recorder.stampTurnInputSubmitted(stamp);
    const nodeInput = await stampTurnInputSubmitted(stamp);
    const output = { agentId: "mara", causeEventId: browserInput.event_id, outputText: "hi ana", runtimeHomePath: home, turnId: event.id, runId: "run-parity" };
    const browserOutput = await recorder.stampTurnOutputCompleted(output);
    const nodeOutput = await stampTurnOutputCompleted(output);
    assert.deepEqual(stableEnvelope(browserInput), stableEnvelope(nodeInput));
    assert.deepEqual(stableEnvelope(browserOutput), stableEnvelope(nodeOutput));
    const nodeLedger = await readFile(join(home, "telemetry", "causal.jsonl"), "utf8");
    assert.deepEqual(
      parseCausalJsonl(await recorder.exportLedger()).events.map(stableEnvelope),
      parseCausalJsonl(nodeLedger).events.map(stableEnvelope)
    );
  } finally {
    await rm(home, { force: true, recursive: true });
  }
});

test("seq is contiguous per run and stream, and Stele reconciles the ledger", async () => {
  const storage = memoryLedgerStorage();
  const recorder = new BrowserTurnRecorder<string>({ storage, runId: "run-a" });
  const turns = await Promise.all([1, 2, 3].map(async (n) => {
    const wake = { ...event, id: `daimon:wake-${n}` };
    const input = await recorder.stampTurnInputSubmitted({ agentId: "mara", event: wake, promptText: `p${n}`, runtimeHomePath: "browser:/mara" });
    return recorder.stampTurnOutputCompleted({ agentId: "mara", causeEventId: input.event_id, outputText: `o${n}`, runtimeHomePath: "browser:/mara", turnId: wake.id });
  }));
  await new BrowserTurnRecorder<string>({ storage, runId: "run-b" }).stampTurnInputSubmitted({ agentId: "mara", event, promptText: "p", runtimeHomePath: "browser:/mara" });
  assert.equal(turns.length, 3);
  const parsed = parseCausalJsonl(await recorder.exportLedger());
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.events.filter((entry) => entry.run_id === "run-a").map((entry) => entry.emitter.seq), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(parsed.events.filter((entry) => entry.run_id === "run-b").map((entry) => entry.emitter.seq), [1]);
  assert.deepEqual(checkSeqContiguity(parsed.events).gaps, []);
  const reconciled = reconcileEvents(parsed.events);
  for (const record of reconciled.byEventId.values()) {
    if (record.event.type === "turn.output.completed") assert.equal(record.localState, "complete", record.reasonCodes.join(","));
  }
});

test("traces keep digests and sizes, never prompt or reply text, and are redacted", async () => {
  const storage = memoryLedgerStorage();
  const secret = "sk-or-v1-recorder-0123456789abcdefghij";
  const recorder = new BrowserTurnRecorder<{ provider: string }>({
    storage,
    runId: "run-trace",
    redact: (value) => String(value).split(secret).join("[REDACTED]"),
    traceExtras: () => ({ budget: { tokens: 12 } })
  });
  const trace: TurnTraceInput<{ provider: string }> = {
    agentId: "mara",
    error: { message: `401 invalid key ${secret}`, stage: "engine_prompt" },
    event,
    memoryEnabled: false,
    model: { provider: "openrouter" },
    outputText: "private reply text",
    promptText: "private prompt text",
    runtimeHomePath: "browser:/mara",
    startedAt: new Date("2026-12-08T10:00:00.000Z"),
    status: "failed",
    tools: [{ kind: "session", name: "session_event", type: "agent_end" }],
    totalMs: 5
  };
  await recorder.persistTrace(trace);
  const exported = await recorder.exportTraces();
  assert.doesNotMatch(exported, /private|recorder-0123/u);
  const record = JSON.parse(exported) as Record<string, unknown>;
  assert.equal(record.schema, BROWSER_TURN_TRACE_SCHEMA);
  assert.deepEqual(record.error, { stage: "engine_prompt", message: "401 invalid key [REDACTED]" });
  assert.deepEqual(record.budget, { tokens: 12 });
  assert.equal((record.prompt as { chars: number }).chars, trace.promptText.length);
});

test("a blank run id is refused", () => {
  assert.throws(() => new BrowserTurnRecorder({ storage: memoryLedgerStorage(), runId: " " }), /run id/u);
});
