import assert from "node:assert/strict";
import test from "node:test";

import type { WorldToolContextRef } from "../worldNudge.js";
import { parseWorldVerbCall, WORLD_VERB_NAMES, type WorldVerbCall } from "./worldVerbContract.js";
import { createWorldProtocolVerbPort, createWorldVerbSpecs, worldVerbRequest } from "./worldVerbSpecs.js";
import { createWorldToolSpecs } from "./worldToolSpecs.js";
import { WorldToolError } from "./worldToolTransport.js";

const call = (verb: string, params: Record<string, unknown>): WorldVerbCall => {
  const parsed = parseWorldVerbCall(verb, params);
  assert.ok(parsed, `${verb} ${JSON.stringify(params)}`);
  return parsed;
};

test("the specs are the eight verbs over one port, and an answer is text, not an error", async () => {
  const seen: WorldVerbCall[] = [];
  const specs = createWorldVerbSpecs({ port: { act: async (verbCall) => {
    seen.push(verbCall);
    return { text: "Nobody is close enough to hand that to.", details: { reached: false } };
  } } });
  assert.deepEqual(specs.map((spec) => spec.name), [...WORLD_VERB_NAMES]);
  const result = await specs.find((spec) => spec.name === "hand")!.execute("t1", { item: "cash 4", to: "@max" });
  assert.deepEqual(result.content, [{ type: "text", text: "Nobody is close enough to hand that to." }]);
  assert.deepEqual(result.details, { contract: "daimon.world-verbs.v1", verb: "hand", outcome: { reached: false } });
  assert.deepEqual(seen, [{ verb: "hand", item: "cash 4", to: "@max" }]);
});

test("a call that breaks the contract never reaches the world", async () => {
  let reached = false;
  const [read, say] = createWorldVerbSpecs({ port: { act: async () => { reached = true; return { text: "" }; } } });
  await assert.rejects(say!.execute("t", { text: "hi", volume: "loud" }), (error: unknown) =>
    error instanceof WorldToolError && error.code === "world_request_invalid");
  await assert.rejects(read!.execute("t", { sense: "here" }), WorldToolError);
  assert.equal(reached, false);
  assert.throws(() => createWorldVerbSpecs({ port: {} as never }), TypeError);
});

test("native lowering: read observes, every other verb is one act named after it", () => {
  assert.deepEqual(worldVerbRequest(call("read", {})), { operation: "observe", params: { sense: "read" } });
  assert.deepEqual(worldVerbRequest(call("read", { from: "Internet" })), { operation: "observe", params: { sense: "read/Internet" } });
  const act = (verb: string, params: Record<string, unknown>) => {
    const request = worldVerbRequest(call(verb, params));
    assert.equal(request.operation, "act");
    return request.params;
  };
  assert.deepEqual(act("say", { text: "hi" }), { affordance: "say", target: "everyone", input: { text: "hi" } });
  assert.deepEqual(act("say", { text: "psst", to: "@max", volume: "whisper" }), { affordance: "say", target: "max", input: { text: "psst", volume: "whisper" } });
  assert.deepEqual(act("say", { text: "on my way", to: "@ana", on: "phone" }), { affordance: "say", target: "ana", input: { text: "on my way", on: "phone" } });
  assert.deepEqual(act("go", { to: "M48" }), { affordance: "go", target: "M48", input: {} });
  assert.deepEqual(act("leave", {}), { affordance: "leave", target: "here", input: {} });
  assert.deepEqual(act("wait", {}), { affordance: "wait", target: "self", input: {} });
  assert.deepEqual(act("wait", { for: "Rathaus" }), { affordance: "wait", target: "self", input: { for: "Rathaus" } });
  assert.deepEqual(act("use", { thing: "espresso machine", action: "make flat white" }), { affordance: "use", target: "espresso machine", input: "make flat white" });
  assert.deepEqual(act("hand", { item: "cash 4", to: "@max" }), { affordance: "hand", target: "max", input: "cash 4" });
  assert.deepEqual(act("take", { item: "flat white" }), { affordance: "take", target: "flat white", input: {} });
});

const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

test("the native port claims the wake once, then observes or acts with harness-held identity", async () => {
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  const contextRef: WorldToolContextRef = { surface: "verbs", current: { requestId: "req-1", wakeId: "wake-1" } };
  const tools = createWorldToolSpecs({
    world: { url: "http://127.0.0.1:9/v1/world", tokenEnv: "WORLD_TOKEN" },
    contextRef,
    readEnvironment: () => "bearer-value",
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname.split("/").at(-1)!;
      requests.push({ path, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      if (path === "claim") return json({ decision_id: "d1", decision_token: "tok-1", issued_at_tick: 3, valid_through_tick: 5 });
      return json(path === "observe" ? { sense: "read", heard: [] } : { disposition: "queued", effect: "Dev says." });
    }
  });
  const [read, say] = createWorldVerbSpecs({ port: createWorldProtocolVerbPort(tools, contextRef) });
  const looked = await read!.execute("c1", {});
  assert.equal(looked.content[0]!.text, JSON.stringify({ sense: "read", heard: [] }));
  await say!.execute("c2", { text: "flat white please", to: "@max" });
  assert.deepEqual(requests.map((request) => request.path), ["claim", "observe", "act"]);
  assert.deepEqual(requests[1]!.body, { decision_token: "tok-1", sense: "read" });
  assert.deepEqual(requests[2]!.body, { decision_token: "tok-1", request_id: "req-1", affordance: "say", target: "max", input: { text: "flat white please" } });
  assert.doesNotMatch(JSON.stringify(looked), /tok-1|bearer-value/u);
});

test("the native port needs the observe and act tools", () => {
  assert.throws(() => createWorldProtocolVerbPort([]), TypeError);
});
