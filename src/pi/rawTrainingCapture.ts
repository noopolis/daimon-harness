import type { Agent } from "@earendil-works/pi-agent-core/base";

import type { HashPort, RuntimeHomeFilesPort } from "../core/index.js";

import type { PiWorldTurnContext } from "./worldNudge.js";
import { sanitizeTraceFileId } from "./turnTrace.js";

export const PI_RAW_TRAINING_CAPTURE_SCHEMA =
  "daimon.pi.raw_training_capture.v2" as const;

export interface PiRawTrainingCaptureOptions {
  enabled: true;
  retention: {
    maxTurns: number;
  };
}

export interface PiRawTrainingCapture {
  readonly events: string[];
  readonly requests: Array<{
    model: unknown;
    payload: unknown;
    requested_at: string;
    response?: unknown;
    response_at?: string;
    sequence: number;
  }>;
}

export interface PiRawTrainingCaptureRef {
  current?: PiRawTrainingCapture;
}

/** The provider-payload seam shared by Node `AgentSession.agent` and the browser `Agent`. */
export type PiRawTrainingAgent = Pick<Agent, "onPayload" | "onResponse">;

/** What a capture records about the session it observed. */
export interface PiRawTrainingSessionIdentity {
  model: unknown;
  sessionId: string;
  thinkingLevel: string;
}

export interface BuildPiRawTrainingCaptureInput {
  agentId: string;
  capture: PiRawTrainingCapture;
  completedAt: Date;
  hash: HashPort;
  /** Pi's JSONL session file for the turn, as text. */
  nativeSession: string;
  options: PiRawTrainingCaptureOptions;
  session: PiRawTrainingSessionIdentity;
  startedAt: Date;
  status: "completed" | "failed";
  totalMs: number;
  turnId: string;
  world?: PiWorldTurnContext;
}

export interface PersistPiRawTrainingCaptureInput extends BuildPiRawTrainingCaptureInput {
  files: RuntimeHomeFilesPort;
}

const json = (value: unknown): string => JSON.stringify(value);

/**
 * Installs a transparent recorder at Pi's native provider-payload seam.
 *
 * The recorder returns the exact result of any pre-existing hook, so enabling
 * capture cannot alter the request sent to the model.
 */
export const bindPiRawTrainingCapture = (
  session: { agent: PiRawTrainingAgent },
  ref: PiRawTrainingCaptureRef
): void => {
  const previousPayload = session.agent.onPayload;
  const previousResponse = session.agent.onResponse;

  session.agent.onPayload = async (payload, model) => {
    const transformed = await previousPayload?.(payload, model);
    const effectivePayload = transformed === undefined ? payload : transformed;
    const capture = ref.current;
    if (capture !== undefined) {
      capture.requests.push({
        model: structuredClone(model),
        payload: structuredClone(effectivePayload),
        requested_at: new Date().toISOString(),
        sequence: capture.requests.length
      });
    }
    return transformed;
  };

  session.agent.onResponse = async (response, model) => {
    await previousResponse?.(response, model);
    const capture = ref.current;
    const request = capture?.requests.at(-1);
    if (request !== undefined) {
      request.response = structuredClone(response);
      request.response_at = new Date().toISOString();
    }
  };
};

export const createPiRawTrainingCapture = (): PiRawTrainingCapture => ({
  events: [],
  requests: []
});

export const capturePiRawTrainingEvent = (
  capture: PiRawTrainingCapture,
  event: unknown,
  now = new Date()
): void => {
  // Serialize at event time so later mutation cannot change the captured event.
  capture.events.push(
    `{"recorded_at":${json(now.toISOString())},"event":${json(event)}}`
  );
};

export const validatePiRawTrainingCaptureOptions = (
  options: PiRawTrainingCaptureOptions | undefined
): void => {
  if (options === undefined) return;
  if (options.enabled !== true
    || !Number.isSafeInteger(options.retention.maxTurns)
    || options.retention.maxTurns < 1
    || options.retention.maxTurns > 100_000) {
    throw new Error(
      "Pi raw training capture requires enabled: true and retention.maxTurns between 1 and 100000"
    );
  }
};

export const PI_RAW_TRAINING_TURNS_PATH = "private-training/pi/raw/turns";

const encoder = new TextEncoder();
const byteLength = (text: string): number => encoder.encode(text).byteLength;

/** The turn directory name: start time, zero-padded so name order is time order, then the turn id. */
export const piRawTrainingTurnDirectory = (startedAt: Date, turnId: string): string =>
  `${PI_RAW_TRAINING_TURNS_PATH}/${String(startedAt.getTime()).padStart(13, "0")}-${sanitizeTraceFileId(turnId)}`;

/**
 * The four files of one captured turn, keyed by file name. Pure: Node and the
 * browser publish exactly these bytes.
 */
export const buildPiRawTrainingCaptureFiles = (
  input: BuildPiRawTrainingCaptureInput
): Record<"manifest.json" | "provider-exchange.json" | "events.ndjson" | "pi-session.jsonl", string> => {
  validatePiRawTrainingCaptureOptions(input.options);
  const sha256 = (text: string): string => input.hash.sha256Hex(text);
  const providerExchange = {
    model: structuredClone(input.session.model),
    requests: input.capture.requests,
    session_id: input.session.sessionId,
    thinking_level: input.session.thinkingLevel
  };
  const events = input.capture.events.length === 0 ? "" : `${input.capture.events.join("\n")}\n`;
  const exchange = `${JSON.stringify(providerExchange, null, 2)}\n`;
  const manifest = {
    access: {
      classification: "private_raw_training",
      export_by_default: false,
      contains_unredacted_model_context: true
    },
    agent_id: input.agentId,
    completed_at: input.completedAt.toISOString(),
    files: {
      events: "events.ndjson",
      native_pi_session: "pi-session.jsonl",
      provider_exchange: "provider-exchange.json"
    },
    integrity: {
      capture_boundary: "post_turn",
      files: {
        events: {
          bytes: byteLength(events),
          records: input.capture.events.length,
          sha256: sha256(events)
        },
        native_pi_session: {
          bytes: byteLength(input.nativeSession),
          sha256: sha256(input.nativeSession)
        },
        provider_exchange: {
          bytes: byteLength(exchange),
          requests: input.capture.requests.length,
          sha256: sha256(exchange)
        }
      }
    },
    join: input.world === undefined ? undefined : {
      run_id: input.world.runId,
      tick: input.world.tick,
      wake_id: input.world.wakeId
    },
    native_session: {
      id: input.session.sessionId
    },
    retention: {
      max_turns: input.options.retention.maxTurns
    },
    schema: PI_RAW_TRAINING_CAPTURE_SCHEMA,
    started_at: input.startedAt.toISOString(),
    terminal_status: input.status,
    timings_ms: {
      total: input.totalMs
    },
    turn_id: input.turnId
  };
  return {
    "manifest.json": `${JSON.stringify(manifest, null, 2)}\n`,
    "provider-exchange.json": exchange,
    "events.ndjson": events,
    "pi-session.jsonl": input.nativeSession
  };
};

/**
 * Persists a deliberately private, unredacted training artifact.
 *
 * `pi-session.jsonl` is Pi's own session file for the turn (Node: copied
 * byte-for-byte from the SessionManager; browser: Pi's JSONL session storage).
 * The request payloads come from Pi AI's `onPayload` seam after any prior
 * payload transform, so they contain the exact structured provider input,
 * including system/character prompts, messages, tool schemas, and sampling
 * fields. Returns the turn directory relative to the runtime home.
 */
export const persistPiRawTrainingCapture = async (
  input: PersistPiRawTrainingCaptureInput
): Promise<string> => {
  const files = buildPiRawTrainingCaptureFiles(input);
  const directory = piRawTrainingTurnDirectory(input.startedAt, input.turnId);
  await input.files.publish(directory, files);
  await input.files.prune(PI_RAW_TRAINING_TURNS_PATH, input.options.retention.maxTurns);
  return directory;
};
