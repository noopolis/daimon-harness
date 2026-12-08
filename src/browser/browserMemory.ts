import { createIdbLedger, createMemoryLedger, createOpfsLedger, createPortMemoryRuntime } from "@noopolis/mneme/browser";
import type { MemoryRuntime } from "@noopolis/mneme/core";

/** Mneme's ledger port, as `@noopolis/mneme/browser` takes it. */
export type BrowserMemoryLedger = ReturnType<typeof createMemoryLedger>;

export type BrowserMemoryLedgerKind = "memory" | "indexeddb" | "opfs";

export interface BrowserMemoryOptions {
  agentId: string;
  /** Trusted host run id stamped on Mneme's causal events. */
  runId: string;
  ledger?: BrowserMemoryLedgerKind;
  tokenBudget?: number;
  /** Replaces the ledger, for tests. */
  ledgerFor?: (kind: BrowserMemoryLedgerKind, prefix: string) => BrowserMemoryLedger;
}

export interface BrowserMemory {
  runtime: MemoryRuntime;
  ledger: BrowserMemoryLedger;
  /** Mneme's causal ledger as JSONL, for Stele. */
  exportCausal(): Promise<string>;
}

export const MNEME_CAUSAL_LEDGER = "memory/causal.jsonl";

const defaultLedger = (kind: BrowserMemoryLedgerKind, prefix: string): BrowserMemoryLedger =>
  kind === "indexeddb" ? createIdbLedger(prefix) : kind === "opfs" ? createOpfsLedger(prefix) : createMemoryLedger();

/**
 * Mneme reads the run id from `process.env.NOOPOLIS_RUN_ID` and has no
 * per-runtime option yet. A worker serves one run, so its environment is
 * that run's: bind it once and refuse a second, different run.
 */
export const bindMemoryRunId = (runId: string): void => {
  const scope = globalThis as { process?: { env?: Record<string, string | undefined> } };
  scope.process ??= { env: {} };
  scope.process.env ??= {};
  const current = scope.process.env.NOOPOLIS_RUN_ID;
  if (current !== undefined && current !== runId) {
    throw new Error("this context already serves another NOOPOLIS_RUN_ID; memory needs one run per worker");
  }
  scope.process.env.NOOPOLIS_RUN_ID = runId;
};

/** One agent's Mneme runtime over a browser ledger. Daimon adapts Mneme; Mneme owns memory. */
export const openBrowserMemory = (options: BrowserMemoryOptions): BrowserMemory => {
  const kind = options.ledger ?? "memory";
  bindMemoryRunId(options.runId);
  const ledger = (options.ledgerFor ?? defaultLedger)(kind, `daimon-memory-${options.agentId}`);
  const runtime = createPortMemoryRuntime({
    agentId: options.agentId,
    namespace: `browser:${kind}:${options.agentId}`,
    ledger,
    ...(options.tokenBudget === undefined ? {} : { tokenBudget: options.tokenBudget })
  });
  return { runtime, ledger, exportCausal: () => ledger.readText(MNEME_CAUSAL_LEDGER) };
};
