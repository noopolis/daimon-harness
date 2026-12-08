import type { WorldProtocolOperation } from "../worldToolProtocol.js";
import type { JsonSchema } from "./toolSpec.js";

const empty: JsonSchema = Object.freeze({ type: "object", properties: {}, additionalProperties: false });

/**
 * World tool parameter schemas as plain JSON Schema. They equal the TypeBox
 * schemas the Pi adapter registers (`src/pi/worldTools.ts`); a parity test
 * keeps the two identical.
 */
export const WORLD_TOOL_SCHEMAS: Readonly<Record<WorldProtocolOperation, JsonSchema>> = Object.freeze({
  claim: empty,
  status: empty,
  capabilities: empty,
  observe: Object.freeze({
    type: "object",
    properties: { sense: { type: "string", description: "Granted world sense address." } },
    required: ["sense"],
    additionalProperties: false
  }),
  affordances: empty,
  act: Object.freeze({
    type: "object",
    properties: {
      affordance: { type: "string", description: "Granted world affordance address." },
      target: { type: "string", description: "World target entity address." },
      input: { description: "Typed input declared by the selected affordance." }
    },
    required: ["affordance", "target", "input"],
    additionalProperties: false
  }),
  ledger: Object.freeze({
    type: "object",
    properties: {
      limit: { type: "integer", minimum: 1, maximum: 100 },
      result_after: { description: "Opaque result cursor returned by a previous ledger call." }
    },
    additionalProperties: false
  })
});
