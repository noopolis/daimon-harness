import assert from "node:assert/strict";
import test from "node:test";

import { schemaForModelToolName } from "@noopolis/mneme";
import { Ajv2020 } from "ajv/dist/2020.js";

import { schemaFor } from "./memoryTools.js";

const register = (overrides: Record<string, unknown>) => ({
  scope: "global", kind: "text", visibility: "private", sensitivity: "normal", source_type: "conversation",
  content: { kind: "text", text: "the meeting code is TULIP-1" }, ...overrides
});

test("memory_register shows the model the fields each content kind needs", () => {
  const validate = new Ajv2020({ strict: false }).compile(schemaFor("memory_register"));
  const canonical = schemaForModelToolName("memory_register");

  // A live Grok turn sent exactly this and was refused by Mneme after the mount had accepted it.
  assert.equal(validate(register({ kind: "claim", content: { kind: "claim", claim: "Royal Palace first" } })), false);
  assert.match(JSON.stringify(validate.errors), /must have required property 'subject'/u);
  assert.match(JSON.stringify(schemaFor("memory_register")), /\["kind","subject","predicate","object"\]/u);

  for (const content of [
    { kind: "text", text: "a" },
    { kind: "claim", subject: "a", predicate: "b", object: "c" },
    { kind: "decision", decision: "a" },
    { kind: "artifact", description: "a" },
    { kind: "relationship", from: "a", relation: "b", to: "c" }
  ]) {
    const call = register({ kind: content.kind, content });
    assert.ok(validate(call), `${content.kind} must be accepted`);
    assert.ok(canonical.safeParse(call).success, `${content.kind} must be accepted by mneme`);
  }
  assert.equal(validate(register({ visibility: "everyone" })), false);
  assert.equal(validate(register({ sensitivity: "low" })), false);
});
