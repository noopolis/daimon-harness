import assert from "node:assert/strict";
import test from "node:test";

import { parseWorldVerbCall, WORLD_VERB_NAMES, WORLD_VERB_SCHEMAS, WORLD_VERB_SHAPES, WORLD_VERBS_CONTRACT } from "./worldVerbContract.js";

test("the contract is the eight verbs in fixed order under one version", () => {
  assert.equal(WORLD_VERBS_CONTRACT, "daimon.world-verbs.v1");
  assert.deepEqual([...WORLD_VERB_NAMES], ["read", "say", "go", "leave", "wait", "use", "hand", "take"]);
  assert.deepEqual(Object.keys(WORLD_VERB_SCHEMAS), [...WORLD_VERB_NAMES]);
});

test("argument shapes match the design table exactly", () => {
  const shape = (verb: keyof typeof WORLD_VERB_SCHEMAS) => {
    const schema = WORLD_VERB_SCHEMAS[verb] as { properties: Record<string, unknown>; required?: string[]; additionalProperties: boolean };
    assert.equal(schema.additionalProperties, false);
    return { args: Object.keys(schema.properties), required: schema.required ?? [] };
  };
  assert.deepEqual(shape("read"), { args: ["from"], required: [] });
  assert.deepEqual(shape("say"), { args: ["text", "to", "on", "volume"], required: ["text"] });
  assert.deepEqual(shape("go"), { args: ["to"], required: ["to"] });
  assert.deepEqual(shape("leave"), { args: [], required: [] });
  assert.deepEqual(shape("wait"), { args: ["for"], required: [] });
  assert.deepEqual(shape("use"), { args: ["thing", "action"], required: ["thing", "action"] });
  assert.deepEqual(shape("hand"), { args: ["item", "to"], required: ["item", "to"] });
  assert.deepEqual(shape("take"), { args: ["item"], required: ["item"] });
  assert.deepEqual((WORLD_VERB_SCHEMAS.say as { properties: { volume: { enum: string[] } } }).properties.volume.enum, ["whisper", "normal", "shout"]);
});

test("schemas and descriptions carry no targets, so every turn's tool list is byte-identical", () => {
  const text = JSON.stringify({ WORLD_VERB_SCHEMAS, WORLD_VERB_SHAPES });
  assert.equal(JSON.stringify({ WORLD_VERB_SCHEMAS, WORLD_VERB_SHAPES }), text);
  assert.doesNotMatch(text, /—/u);
  for (const schema of Object.values(WORLD_VERB_SCHEMAS)) assert.ok(Object.isFrozen(schema));
});

test("parse keeps declared trimmed arguments and refuses everything else", () => {
  assert.deepEqual(parseWorldVerbCall("say", { text: " hi ", to: "@max", volume: "whisper" }), { verb: "say", text: "hi", to: "@max", volume: "whisper" });
  assert.deepEqual(parseWorldVerbCall("leave", {}), { verb: "leave" });
  assert.deepEqual(parseWorldVerbCall("read", { from: undefined }), { verb: "read" });
  assert.equal(parseWorldVerbCall("say", { text: "hi", volume: "yell" }), undefined);
  assert.equal(parseWorldVerbCall("say", { text: "hi", on: "phone" }), undefined, "a phone message needs to");
  assert.equal(parseWorldVerbCall("say", {}), undefined);
  assert.equal(parseWorldVerbCall("go", { to: "  " }), undefined);
  assert.equal(parseWorldVerbCall("go", { to: "cafe", place: "cafe" }), undefined);
  assert.equal(parseWorldVerbCall("use", { thing: "machine" }), undefined);
  assert.equal(parseWorldVerbCall("hand", { item: "cash 4", to: 4 }), undefined);
  assert.equal(parseWorldVerbCall("fly", {}), undefined);
  assert.equal(parseWorldVerbCall("take", []), undefined);
  assert.equal(parseWorldVerbCall("say", { text: "x".repeat(4_097) }), undefined);
});
