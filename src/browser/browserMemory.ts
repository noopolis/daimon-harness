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

/** One agent's Mneme runtime over a browser ledger. Daimon adapts Mneme; Mneme owns memory. */
export const openBrowserMemory = (options: BrowserMemoryOptions): BrowserMemory => {
  const kind = options.ledger ?? "memory";
  const ledger = (options.ledgerFor ?? defaultLedger)(kind, `daimon-memory-${options.agentId}`);
  const runtime = createPortMemoryRuntime({
    agentId: options.agentId,
    namespace: `browser:${kind}:${options.agentId}`,
    ledger,
    runId: options.runId,
    ...(options.tokenBudget === undefined ? {} : { tokenBudget: options.tokenBudget })
  });
  return { runtime, ledger, exportCausal: () => ledger.readText(MNEME_CAUSAL_LEDGER) };
};
