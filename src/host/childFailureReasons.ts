/**
 * - `token_ceiling` — the turn's own reported usage crossed the per-wake ceiling.
 * - `request_ceiling` — the broker refused a model request past the turn's request limit.
 * - `wake_timeout` — the wall-clock bound fired before the child finished.
 * - `output_limit` — the retained-output bound was exceeded.
 * - `engine_exit` — the child exited non-zero (or died) after reporting usage.
 * - `turn_rejected` — usage was reported but the decoded turn was not publishable.
 * - `upstream_failed` — the Grok broker's provider answered an error status or
 *   its connection failed (after one retry), and the worker's turn ended on it.
 * - `broker_refused` — the Grok broker refused or could not serve the worker's
 *   model request, and the worker's turn ended on it.
 * - `unknown` — any other failure (verification, cleanup, spawn).
 */
export const TURN_USAGE_FAILURE_REASONS = [
  "token_ceiling",
  "request_ceiling",
  "wake_timeout",
  "output_limit",
  "engine_exit",
  "turn_rejected",
  "upstream_failed",
  "broker_refused",
  "unknown"
] as const;

export type TurnUsageFailureReason = typeof TURN_USAGE_FAILURE_REASONS[number];
