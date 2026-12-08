import type {
  HashPort,
  TurnInputStamp,
  TurnOutputStamp,
  TurnRecorderPort,
  TurnTraceInput
} from "../core/index.js";
import type { CausalEvent, TurnInputSubmittedPayload, TurnOutputCompletedPayload } from "../observability/index.js";

import type { LedgerStorage } from "./browserStorage.js";
import { browserHash } from "./sha256.js";

export const BROWSER_CAUSAL_LOG = "causal";
export const BROWSER_TRACE_LOG = "traces";
export const BROWSER_TURN_TRACE_SCHEMA = "daimon.browser_turn_trace.v1";

export interface BrowserTurnRecorderOptions {
  storage: LedgerStorage;
  /** Trusted host run id, the browser counterpart of NOOPOLIS_RUN_ID. */
  runId: string;
  hash?: HashPort;
  now?: () => Date;
  /** Applied to every trace line before it is stored. */
  redact?: (value: unknown) => string;
  /** Extra fields for each trace, such as budget usage. */
  traceExtras?: () => Record<string, unknown>;
  /** Web Locks name serializing ledger writers across tabs. */
  lockName?: string;
}

type Locks = { request<T>(name: string, callback: () => Promise<T>): Promise<T> };

const nonBlank = (value: string | undefined): string => {
  if (typeof value !== "string" || value.trim().length === 0) throw new Error("browser run id must be a non-blank string");
  return value.trim();
};

/**
 * Browser `TurnRecorderPort`: `turn.input.submitted` and
 * `turn.output.completed` in the `noopolis.causal-event.v1` envelope, with
 * the same ids, payloads and per-stream seq as the Node recorder, plus a
 * trace log that keeps digests and sizes, never prompt or reply text.
 */
export class BrowserTurnRecorder<TModel> implements TurnRecorderPort<TModel> {
  readonly #options: BrowserTurnRecorderOptions;
  readonly #hash: HashPort;
  readonly #runId: string;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: BrowserTurnRecorderOptions) {
    this.#options = options;
    this.#hash = options.hash ?? browserHash;
    this.#runId = nonBlank(options.runId);
  }

  stampTurnInputSubmitted(input: TurnInputStamp): Promise<CausalEvent<TurnInputSubmittedPayload>> {
    return this.#emit(input.agentId, input.runId, {
      cause_event_ids: [input.event.id, ...(input.prepared?.recalledCausalEventIds ?? [])],
      event_id: `daimon:${input.event.id}:turn.input.submitted`,
      payload: {
        input_content_sha256: this.#hash.sha256Hex(input.event.text),
        input_message_ids: [input.event.id],
        prompt_sha256: this.#hash.sha256Hex(input.promptText),
        turn_id: input.event.id
      },
      type: "turn.input.submitted"
    });
  }

  stampTurnOutputCompleted(input: TurnOutputStamp): Promise<CausalEvent<TurnOutputCompletedPayload>> {
    return this.#emit(input.agentId, input.runId, {
      cause_event_ids: [input.causeEventId],
      event_id: `daimon:${input.turnId}:turn.output.completed`,
      payload: { output_sha256: this.#hash.sha256Hex(input.outputText), turn_id: input.turnId },
      type: "turn.output.completed"
    });
  }

  async persistTrace(input: TurnTraceInput<TModel>): Promise<void> {
    const redact = this.#options.redact ?? String;
    const record = {
      schema: BROWSER_TURN_TRACE_SCHEMA,
      agent_id: input.agentId,
      run_id: this.#runId,
      event: { id: input.event.id, kind: input.event.kind },
      model: input.model,
      status: input.status,
      started_at: input.startedAt.toISOString(),
      total_ms: input.totalMs,
      ...(input.enginePromptMs === undefined ? {} : { engine_prompt_ms: input.enginePromptMs }),
      prompt: { chars: input.promptText.length, sha256: this.#hash.sha256Hex(input.promptText) },
      reply: { chars: input.outputText.length, sha256: this.#hash.sha256Hex(input.outputText) },
      ...(input.session === undefined ? {} : { session: { mode: input.session.mode, thread_id: input.session.threadId } }),
      tools: input.tools,
      ...(input.error === undefined ? {} : { error: { stage: input.error.stage, message: input.error.message } }),
      ...this.#options.traceExtras?.()
    };
    await this.#serialized(() => this.#options.storage.append(BROWSER_TRACE_LOG, redact(JSON.stringify(record))));
  }

  /** The causal ledger as JSONL, ready for Stele's `parseCausalJsonl`. */
  async exportLedger(): Promise<string> {
    return (await this.#options.storage.read(BROWSER_CAUSAL_LOG)).map((line) => `${line}\n`).join("");
  }

  async exportTraces(): Promise<string> {
    return (await this.#options.storage.read(BROWSER_TRACE_LOG)).map((line) => `${line}\n`).join("");
  }

  async #emit<TPayload extends Record<string, unknown>>(
    agentId: string,
    runId: string | undefined,
    fields: Pick<CausalEvent<TPayload>, "cause_event_ids" | "event_id" | "payload" | "type">
  ): Promise<CausalEvent<TPayload>> {
    const run = runId === undefined ? this.#runId : nonBlank(runId);
    const streamId = `agent:${agentId}`;
    return this.#serialized(async () => {
      const seq = await this.#lastSeq(run, streamId) + 1;
      const event: CausalEvent<TPayload> = {
        cause_event_ids: [...fields.cause_event_ids],
        emitter: { system: "daimon", stream_id: streamId, seq },
        event_id: fields.event_id,
        payload: fields.payload,
        principal_id: `agent:${agentId}`,
        recorded_at: (this.#options.now?.() ?? new Date()).toISOString(),
        run_id: run,
        type: fields.type,
        version: "noopolis.causal-event.v1"
      };
      await this.#options.storage.append(BROWSER_CAUSAL_LOG, JSON.stringify(event));
      return event;
    });
  }

  async #lastSeq(runId: string, streamId: string): Promise<number> {
    let last = 0;
    for (const line of await this.#options.storage.read(BROWSER_CAUSAL_LOG)) {
      const event = JSON.parse(line) as CausalEvent;
      if (event.run_id === runId && event.emitter.stream_id === streamId) last = Math.max(last, event.emitter.seq);
    }
    return last;
  }

  /** One writer at a time in this worker, and across tabs when Web Locks exist. */
  #serialized<T>(write: () => Promise<T>): Promise<T> {
    const locks = (globalThis.navigator as { locks?: Locks } | undefined)?.locks;
    const lockName = this.#options.lockName;
    const run = locks !== undefined && lockName !== undefined ? () => locks.request(lockName, write) : write;
    const next = this.#queue.catch(() => undefined).then(run);
    this.#queue = next;
    return next;
  }
}
