import assert from "node:assert/strict";
import test from "node:test";

import { nodeHash } from "./nodePorts.js";
import { buildPiWorldTrajectoryRecord, capturePiWorldTrajectoryEvent, createPiWorldTrajectoryCapture, WORLD_TRAJECTORY_SCHEMA } from "./worldTrajectory.js";

const call = (capture: ReturnType<typeof createPiWorldTrajectoryCapture>, id: string, name: string, args: unknown, details: unknown) => {
  capturePiWorldTrajectoryEvent(capture, { type: "tool_execution_start", toolCallId: id, toolName: name, args });
  capturePiWorldTrajectoryEvent(capture, { type: "tool_execution_end", toolCallId: id, toolName: name, result: { details }, isError: false });
};

const record = (capture: ReturnType<typeof createPiWorldTrajectoryCapture>) => buildPiWorldTrajectoryRecord({
  agentId: "dev", capture, completedAt: new Date(0), context: { requestId: "r", wakeId: "w", runId: "run", tick: 2, decisionToken: "secret" },
  instructions: "i", model: { authMethod: "none", model: "m", provider: "p" }, promptText: "p", startedAt: new Date(0),
  status: "completed", thinkingLevel: "off", totalMs: 1, turnId: "w"
}, nodeHash);

test("a verbs capture records verb calls in the same trajectory format and picks the act, not the read", () => {
  const capture = createPiWorldTrajectoryCapture(true);
  call(capture, "c1", "read", {}, { contract: "daimon.world-verbs.v1", verb: "read" });
  call(capture, "c2", "say", { text: "flat white please", to: "@max" }, { contract: "daimon.world-verbs.v1", verb: "say", outcome: { disposition: "queued" } });
  call(capture, "c3", "read", {}, { contract: "daimon.world-verbs.v1", verb: "read" });
  const built = record(capture);
  assert.equal(built.schema, WORLD_TRAJECTORY_SCHEMA);
  assert.deepEqual(built.tool_calls.map((entry) => entry.name), ["read", "say", "read"]);
  assert.equal(built.chosen_action?.tool_call_id, "c2");
  assert.equal(built.outcome.status, "pending_world_join");
  assert.equal("verbs" in built, false);
});

test("without verbs, a file read is not a world call", () => {
  const capture = createPiWorldTrajectoryCapture();
  call(capture, "c1", "read", { path: "notes.md" }, {});
  call(capture, "c2", "say", { text: "x" }, {});
  assert.equal(capture.calls.length, 0);
  assert.equal(record(capture).outcome.status, "no_action");
});
