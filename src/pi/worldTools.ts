import { types } from "node:util";

import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";

import {
  createWorldToolSpecs,
  WORLD_TOOL_LIMITS,
  WORLD_TOOL_NAMES,
  WorldToolError,
  type WorldBinding,
  type WorldFetch,
  type WorldToolErrorCode,
  type WorldToolName
} from "../core/index.js";
import type { PiWorldToolContextRef } from "./worldNudge.js";

export const PI_WORLD_TOOL_NAMES = WORLD_TOOL_NAMES;
export const PI_WORLD_TOOL_LIMITS = WORLD_TOOL_LIMITS;
export { WORLD_ACTION_RESULT_PAGE_REQUEST_VERSION } from "../core/index.js";

export type PiWorldToolName = WorldToolName;
export type PiWorldBinding = WorldBinding;
export type PiWorldFetch = WorldFetch;
export interface CreatePiWorldToolsInput {
  readonly world: PiWorldBinding;
  readonly contextRef?: PiWorldToolContextRef;
  readonly fetch?: PiWorldFetch;
  readonly readEnvironment?: (name: string) => string | undefined;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
}
export type PiWorldToolErrorCode = WorldToolErrorCode;
export { WorldToolError as PiWorldToolError };

type PiWorldTool = ToolDefinition<any, unknown>;

const boundSchemas = Object.freeze({
  claim: Type.Object({}, { additionalProperties: false }),
  status: Type.Object({}, { additionalProperties: false }),
  capabilities: Type.Object({}, { additionalProperties: false }),
  observe: Type.Object({
    sense: Type.String({ description: "Granted world sense address." })
  }, { additionalProperties: false }),
  affordances: Type.Object({}, { additionalProperties: false }),
  act: Type.Object({
    affordance: Type.String({ description: "Granted world affordance address." }),
    target: Type.String({ description: "World target entity address." }),
    input: Type.Unknown({ description: "Typed input declared by the selected affordance." })
  }, { additionalProperties: false }),
  ledger: Type.Object({
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    result_after: Type.Optional(Type.Unknown({ description: "Opaque result cursor returned by a previous ledger call." }))
  }, { additionalProperties: false })
});
/**
 * Node adapter over the core world tool specs: Node secret lookup, proxy
 * rejection through `node:util`, and TypeBox schemas for Pi validation.
 */
export const createPiWorldTools = (input: CreatePiWorldToolsInput): PiWorldTool[] =>
  createWorldToolSpecs({
    world: input.world,
    contextRef: input.contextRef,
    fetch: input.fetch,
    timeoutMs: input.timeoutMs,
    maxResponseBytes: input.maxResponseBytes,
    isProxy: types.isProxy,
    readEnvironment: input.readEnvironment ?? ((name: string) => process.env[name])
  }).map((spec) => defineTool({
    name: spec.name,
    label: spec.label,
    description: spec.description,
    promptSnippet: spec.promptSnippet,
    promptGuidelines: spec.promptGuidelines === undefined ? undefined : [...spec.promptGuidelines],
    parameters: boundSchemas[spec.operation],
    execute: (toolCallId, params, signal) => spec.execute(toolCallId, params as Record<string, unknown>, signal)
  }));

export const piWorldToolNames = (tools: PiWorldTool[]): string[] => tools.map((tool) => tool.name);
