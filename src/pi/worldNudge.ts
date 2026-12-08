import {
  worldTurnContext as coreWorldTurnContext,
  worldWakeContext as coreWorldWakeContext,
  type WakeEvent,
  type WorldToolContextRef,
  type WorldTurnContext
} from "../core/index.js";
import { nodeHash } from "./nodePorts.js";

export { WORLD_NUDGE_VERSION, formatWorldWakePrompt } from "../core/index.js";

export type PiWorldTurnContext = WorldTurnContext;
export type PiWorldToolContextRef = WorldToolContextRef;

/** Node binding of the core world nudge parser to `node:crypto` hashing. */
export const worldTurnContext = (event: WakeEvent): PiWorldTurnContext | undefined =>
  coreWorldTurnContext(event, nodeHash);

/** Creates claimable turn-local identity for every organization-owned wake. */
export const worldWakeContext = (event: WakeEvent): PiWorldTurnContext =>
  coreWorldWakeContext(event, nodeHash);
