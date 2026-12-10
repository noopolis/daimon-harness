import type { WorldToolContextRef } from "../worldNudge.js";
import type { ToolResult, ToolSpec } from "./toolSpec.js";
import {
  parseWorldVerbCall,
  WORLD_VERB_NAMES,
  WORLD_VERB_SCHEMAS,
  WORLD_VERB_SHAPES,
  WORLD_VERBS_CONTRACT,
  worldVerbAddressee,
  type WorldVerbCall,
  type WorldVerbName
} from "./worldVerbContract.js";
import { WorldToolError } from "./worldToolTransport.js";
import type { WorldToolSpec } from "./worldToolSpecs.js";

/** What the world answers to one verb. Out of reach is an answer too, never a missing tool. */
export interface WorldVerbOutcome {
  readonly text: string;
  readonly details?: unknown;
}

/** The one door from the verbs to a world. Browser worlds and the native world protocol both implement it. */
export interface WorldVerbPort {
  act(call: WorldVerbCall, signal?: AbortSignal): Promise<WorldVerbOutcome>;
}

export interface WorldVerbDetails {
  readonly contract: typeof WORLD_VERBS_CONTRACT;
  readonly verb: WorldVerbName;
  readonly outcome?: unknown;
}

export interface WorldVerbSpec extends ToolSpec<Record<string, unknown>, WorldVerbDetails> {
  readonly name: WorldVerbName;
}

/** The eight verb tools, always in contract order, over one world port. */
export const createWorldVerbSpecs = (input: { readonly port: WorldVerbPort }): WorldVerbSpec[] => {
  const port = input.port;
  if (port === null || typeof port !== "object" || typeof port.act !== "function") {
    throw new TypeError("invalid world verb port");
  }
  return WORLD_VERB_NAMES.map((verb): WorldVerbSpec => ({
    name: verb,
    label: WORLD_VERB_SHAPES[verb].label,
    description: WORLD_VERB_SHAPES[verb].description,
    parameters: WORLD_VERB_SCHEMAS[verb],
    async execute(_toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult<WorldVerbDetails>> {
      if (signal?.aborted) throw new WorldToolError("world_request_cancelled");
      const call = parseWorldVerbCall(verb, params ?? {});
      if (call === undefined) throw new WorldToolError("world_request_invalid");
      const outcome = await port.act(call, signal);
      if (outcome === null || typeof outcome !== "object" || typeof outcome.text !== "string") {
        throw new WorldToolError("world_response_invalid");
      }
      return {
        content: [{ type: "text", text: outcome.text }],
        details: { contract: WORLD_VERBS_CONTRACT, verb, ...(outcome.details === undefined ? {} : { outcome: outcome.details }) }
      };
    }
  }));
};

/** How one verb travels over the world protocol: `read` is the `read` sense, every other verb one act. */
export type WorldVerbRequest =
  | { readonly operation: "observe"; readonly params: { readonly sense: string } }
  | { readonly operation: "act"; readonly params: { readonly affordance: WorldVerbName; readonly target: string; readonly input: unknown } };

/** The sense `read` observes; `read {from}` observes `read/<from>`. */
export const WORLD_VERB_READ_SENSE = "read" as const;
/** Targets for verbs that name none: what is around, and the agent itself. */
export const WORLD_VERB_HERE = "here" as const;
export const WORLD_VERB_SELF = "self" as const;
export const WORLD_VERB_EVERYONE = "everyone" as const;

/**
 * Lowers a verb onto the world protocol. The affordance is the verb name;
 * the target is what the verb reaches; the input carries the rest. Single
 * remaining arguments (the action for `use`, the item for `hand`) travel as
 * plain strings.
 */
export const worldVerbRequest = (call: WorldVerbCall): WorldVerbRequest => {
  const act = (target: string, input: unknown): WorldVerbRequest =>
    ({ operation: "act", params: { affordance: call.verb, target, input } });
  switch (call.verb) {
    case "read":
      return { operation: "observe", params: { sense: call.from === undefined ? WORLD_VERB_READ_SENSE : `${WORLD_VERB_READ_SENSE}/${call.from}` } };
    case "say":
      return act(call.to === undefined ? WORLD_VERB_EVERYONE : worldVerbAddressee(call.to), {
        text: call.text,
        ...(call.volume === undefined ? {} : { volume: call.volume }),
        ...(call.on === undefined ? {} : { on: call.on })
      });
    case "go": return act(call.to, {});
    case "leave": return act(WORLD_VERB_HERE, {});
    case "wait": return act(WORLD_VERB_SELF, call.for === undefined ? {} : { for: call.for });
    case "use": return act(call.thing, call.action);
    case "hand": return act(worldVerbAddressee(call.to), call.item);
    case "take": return act(call.item, {});
  }
};

/**
 * Native runs: the verbs over the existing world tools. The port claims the
 * wake's authority itself when the wake did not bring a decision token, then
 * observes or acts with the harness-held request identity.
 */
export const createWorldProtocolVerbPort = (tools: readonly WorldToolSpec[], contextRef?: WorldToolContextRef): WorldVerbPort => {
  const byOperation = new Map(tools.map((tool) => [tool.operation, tool]));
  const observe = byOperation.get("observe");
  const act = byOperation.get("act");
  if (observe === undefined || act === undefined) throw new TypeError("world verbs need the observe and act world tools");
  const claim = byOperation.get("claim");
  return {
    async act(call, signal) {
      const request = worldVerbRequest(call);
      if (claim !== undefined && contextRef?.current !== undefined && contextRef.current.decisionToken === undefined) {
        await claim.execute(`${call.verb}-claim`, {}, signal);
      }
      const tool = request.operation === "observe" ? observe : act;
      const result = await tool.execute(call.verb, { ...request.params }, signal);
      return { text: result.content.map((part) => part.text).join("\n"), details: result.details };
    }
  };
};
