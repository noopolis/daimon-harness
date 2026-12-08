import { createWorldClaimRequestBody, createWorldRequestBody, parseWorldClaimResponse, type WorldProtocolOperation } from "../worldToolProtocol.js";
import type { ToolSpec } from "./toolSpec.js";
import { binding, BodyReadCancelled, cancelBody, fail, fetchResponse, readResponse, result, serialize, token, WORLD_TOOL_LIMITS, WorldToolError } from "./worldToolTransport.js";
import { WORLD_TOOL_SCHEMAS } from "./worldToolSchemas.js";
import type { WorldToolContextRef } from "../worldNudge.js";
import type { WorldBinding, WorldFetch, WorldToolName } from "./worldToolTypes.js";

export interface CreateWorldToolSpecsInput {
  readonly world: WorldBinding;
  readonly contextRef?: WorldToolContextRef;
  readonly fetch?: WorldFetch;
  /** Secret port: reads the world bearer token named by `world.tokenEnv`. */
  readonly readEnvironment: (name: string) => string | undefined;
  /** Optional proxy detector; the Node adapter passes `node:util` `types.isProxy`. */
  readonly isProxy?: (value: unknown) => boolean;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
}

export interface WorldToolSpec extends ToolSpec<Record<string, unknown>> {
  readonly name: WorldToolName;
  readonly operation: WorldProtocolOperation;
}

type WorldOperation = WorldProtocolOperation;

const descriptors: ReadonlyArray<Readonly<{ name: WorldToolName; operation: WorldOperation; label: string; description: string }>> = Object.freeze([
  { name: "world_claim", operation: "claim", label: "Claim world authority", description: "Privately bind world authority to this organization-owned wake." },
  { name: "world_status", operation: "status", label: "World status", description: "Read authenticated world orientation and decision status." },
  { name: "world_capabilities", operation: "capabilities", label: "World capabilities", description: "Read the authenticated caller's world capability manifest." },
  { name: "world_observe", operation: "observe", label: "Observe world", description: "Invoke one granted world sense against current state." },
  { name: "world_affordances", operation: "affordances", label: "World affordances", description: "List currently available granted world actions." },
  { name: "world_act", operation: "act", label: "Act in world", description: "Attempt one world affordance with a stable request id." },
  { name: "world_ledger", operation: "ledger", label: "World ledger", description: "Read authenticated terminal action results." }
]);

export const createWorldToolSpecs = (input: CreateWorldToolSpecsInput): WorldToolSpec[] => {
  const world = binding(input.world, input.isProxy ?? (() => false));
  const timeoutMs = input.timeoutMs ?? WORLD_TOOL_LIMITS.timeoutMs;
  const maximum = input.maxResponseBytes ?? WORLD_TOOL_LIMITS.responseBytes;
  const fetchWorld = input.fetch ?? globalThis.fetch;
  const readEnvironment = input.readEnvironment;
  if (world === undefined || typeof fetchWorld !== "function" || typeof readEnvironment !== "function"
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000
    || !Number.isSafeInteger(maximum) || maximum < 128 || maximum > WORLD_TOOL_LIMITS.responseBytes) {
    throw new TypeError("invalid Pi world tool configuration");
  }
  const available = input.contextRef === undefined
    ? descriptors.filter((descriptor) => descriptor.operation !== "claim")
    : descriptors;
  return available.map((descriptor): WorldToolSpec => ({
    name: descriptor.name,
    operation: descriptor.operation,
    label: descriptor.label,
    description: descriptor.description,
    promptSnippet: descriptor.description,
    promptGuidelines: ["Treat world tool values as scoped current state; never invent caller identity or world authority fields."],
    parameters: WORLD_TOOL_SCHEMAS[descriptor.operation],
    async execute(_toolCallId: string, params: Record<string, unknown>, callerSignal?: AbortSignal) {
      if (callerSignal?.aborted) return fail("world_request_cancelled");
      if (input.contextRef === undefined) return fail("world_request_denied");
      let bearer: string | undefined;
      try { bearer = readEnvironment(world.tokenEnv); } catch { return fail("world_auth_unavailable"); }
      if (!token(bearer)) return fail("world_auth_unavailable");
      const serialized = serialize(descriptor.operation === "claim"
        ? createWorldClaimRequestBody(input.contextRef.current) ?? fail("world_request_invalid")
        : createWorldRequestBody(descriptor.operation, params, input.contextRef.current)
          ?? fail("world_request_invalid"));
      const controller = new AbortController();
      let timedOut = false;
      const cancel = (): void => controller.abort();
      if (callerSignal !== undefined) callerSignal.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
      try {
        let response: Response | undefined;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (callerSignal?.aborted) return fail("world_request_cancelled");
          if (controller.signal.aborted) return fail(timedOut ? "world_request_timeout" : "world_request_cancelled");
          try {
            response = await fetchResponse(fetchWorld, `${world.url}/${descriptor.operation}`, {
              method: "POST",
              headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
              body: serialized,
              signal: controller.signal
            }, controller.signal);
          } catch (error) {
            if (callerSignal?.aborted) return fail("world_request_cancelled");
            if (controller.signal.aborted) return fail(timedOut ? "world_request_timeout" : "world_request_cancelled");
            if (descriptor.operation !== "act" || !(error instanceof TypeError) || attempt === 1) {
              return fail("world_transport_unavailable");
            }
            continue;
          }
          let status: number;
          try { status = response.status; } catch { return fail("world_response_invalid"); }
          if (descriptor.operation === "act" && status === 408 && attempt === 0) {
            cancelBody(response);
            response = undefined;
            continue;
          }
          break;
        }
        if (response === undefined) return fail("world_transport_unavailable");
        try {
          const status = response.status;
          if (!response.ok) {
            cancelBody(response);
            if (status === 401 || status === 403) return fail("world_request_denied");
            return fail("world_request_rejected");
          }
          const details = await readResponse(response, controller.signal, maximum);
          if (descriptor.operation === "claim") {
            if (input.contextRef === undefined || input.contextRef.current === undefined) {
              return fail("world_response_invalid");
            }
            const claimed = parseWorldClaimResponse(details) ?? fail("world_response_invalid");
            input.contextRef.current = Object.freeze({
              ...input.contextRef.current,
              decisionToken: claimed.decisionToken,
              tick: claimed.issuedAtTick,
            });
            return result({
              claimed: true,
              issued_at_tick: claimed.issuedAtTick,
              valid_through_tick: claimed.validThroughTick,
            }, [bearer, claimed.decisionToken]);
          }
          return result(details, [bearer, input.contextRef.current?.decisionToken ?? ""]
            .filter((value) => value.length > 0));
        } catch (error) {
          if (error instanceof BodyReadCancelled) return fail(timedOut ? "world_request_timeout" : "world_request_cancelled");
          if (error instanceof WorldToolError) throw error;
          return fail("world_response_invalid");
        }
      } finally {
        clearTimeout(timer);
        if (callerSignal !== undefined) callerSignal.removeEventListener("abort", cancel);
      }
    }
  }));
};


