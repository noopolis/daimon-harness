import type { CodexTurnUsage } from "./codexHeadlessResult.js";

export type CodexChildOutputOptions = Readonly<{
    /** The engine whose output retention keeps only its metered protocol. */
    retainNdjson?: "codex" | "agy";
    /**
     * Per-wake token ceiling for a Codex turn (`retainNdjson: "codex"` only).
     * Codex's `--json` stream reports usage exactly once, on `turn.completed`
     * — there is no incremental total to watch mid-turn — so this is
     * enforced at the earliest and only moment the crossing is observable:
     * the instant that frame is parsed off the stream. Cached prompt reads
     * count at `CODEX_CACHED_INPUT_TOKEN_WEIGHT`. Crossing it kills the
     * child immediately (rather than letting an over-budget turn resolve as
     * a normal success) and fails the wake with a bound-named error.
     */
    codexTokenCeiling?: number;
    /**
     * Called once per parsed `turn.completed` frame (`retainNdjson: "codex"`
     * only), with that frame's decoded usage — or `undefined` when the usage
     * block is absent or malformed, which is never substituted with zeros.
     *
     * This is the only point at which a wake that is about to be killed — by
     * the ceiling, by the wall clock, or by a non-zero exit — can still hand
     * over what Codex reported it spent. Every path downstream of here either
     * rejects or discards the stream, which is how a breached wake's usage
     * used to survive only inside an error message.
     */
    onCodexTurnCompleted?: (usage: CodexTurnUsage | undefined) => void;
    /**
     * Called with the thread id from Codex's `thread.started` frame
     * (`retainNdjson: "codex"` only), the first line of every `codex exec
     * --json` stream — verified live against codex-cli 0.153.4:
     * `{"type":"thread.started","thread_id":"01a076d3-…"}`.
     *
     * That id is the only key that ties this wake to the rollout Codex writes
     * under `$CODEX_HOME/sessions/**`, where the per-model-request accounting
     * lives. The frame stays out of the retained stream: the decoder's
     * vocabulary and the retained-output budget are unchanged by reading it.
     */
    onCodexThreadStarted?: (threadId: string) => void;
}>;
