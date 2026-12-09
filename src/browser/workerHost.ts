import type { AgentHandle, WakeEvent } from "../core/index.js";

import { BrowserHarnessAdapter, type BrowserMindFactory } from "./browserHarness.js";
import { openBrowserMemory, type BrowserMemory, type BrowserMemoryLedger, type BrowserMemoryLedgerKind } from "./browserMemory.js";
import { indexedDbKeyVaultStore, indexedDbLedgerStorage, memoryLedgerStorage, opfsLedgerStorage, type LedgerStorage } from "./browserStorage.js";
import { BrowserKeyVault, memoryKeyVaultStore, type KeyVaultStore } from "./keyVault.js";
import { browserProvider, createAllowlistedFetch } from "./providerAllowlist.js";
import { RunBudget, type RunBudgetLimits } from "./runBudget.js";
import { exportBrowserFiles, indexedDbFileStore, memoryFileStore, browserRuntimeHomeFiles, type BrowserFile, type BrowserFileStore } from "./runtimeHome.js";
import { BROWSER_CAUSAL_LOG, BrowserTurnRecorder } from "./turnRecorder.js";

export interface BrowserModelSelection {
  provider: string;
  model: string;
}

export type BrowserLedgerKind = "memory" | "indexeddb" | "opfs";

export type DaimonWorkerRequest = { id: number } & (
  | {
      type: "configure";
      agent: { id: string; name?: string; instructions: string };
      model: BrowserModelSelection;
      runId: string;
      budget?: RunBudgetLimits;
      ledger?: BrowserLedgerKind;
      /** Mneme memory for the agent, on its own browser ledger. */
      memory?: { ledger?: BrowserMemoryLedgerKind; tokenBudget?: number };
    }
  | { type: "set-key"; provider: string; key: string; remember?: boolean }
  | { type: "restore-key"; provider: string }
  | { type: "forget-key"; provider: string }
  | { type: "wake"; event: WakeEvent }
  | { type: "status" }
  | { type: "export" }
  | { type: "stop" }
);

export type DaimonWorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: { name: string; message: string } };

export interface DaimonWorkerScope {
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  postMessage(message: DaimonWorkerResponse): void;
}

export interface DaimonWorkerOptions<TEvent, TModel> {
  /** Builds the model session for one selection, after the allowlist check. */
  mindFor: (selection: BrowserModelSelection) => BrowserMindFactory<TEvent, TModel>;
  keyStore?: KeyVaultStore;
  ledgerFor?: (kind: BrowserLedgerKind, namespace: string) => LedgerStorage;
  memoryLedgerFor?: (kind: BrowserMemoryLedgerKind, prefix: string) => BrowserMemoryLedger;
  /** Holds the agent's runtime home (turn traces, captures). */
  fileStoreFor?: (kind: BrowserLedgerKind, namespace: string) => BrowserFileStore;
  /** Replaces `globalThis.fetch` with the allowlisted one. Tests may pass a no-op. */
  guardFetch?: (origins: readonly string[]) => void;
}

const defaultLedger = (kind: BrowserLedgerKind, namespace: string): LedgerStorage =>
  kind === "indexeddb" ? indexedDbLedgerStorage(`daimon-ledger:${namespace}`)
    : kind === "opfs" ? opfsLedgerStorage(`daimon-ledger-${namespace}`)
      : memoryLedgerStorage();

const defaultFileStore = (kind: BrowserLedgerKind, namespace: string): BrowserFileStore =>
  kind === "memory" ? memoryFileStore() : indexedDbFileStore(`daimon-home:${namespace}`);

/** The runtime home root inside a worker's file store. */
export const BROWSER_RUNTIME_HOME_ROOT = "home";

const unguardedFetch = globalThis.fetch?.bind(globalThis);
const defaultGuardFetch = (origins: readonly string[]): void => {
  globalThis.fetch = createAllowlistedFetch(unguardedFetch, origins);
};

interface Configured {
  handle: AgentHandle;
  budget: RunBudget;
  recorder: BrowserTurnRecorder<unknown>;
  files: BrowserFileStore;
  memory?: BrowserMemory;
}

/** The agent's runtime home as Node lays it out: the causal ledger at `telemetry/causal.jsonl`, then every stored file. */
const exportRuntimeHome = async (files: BrowserFileStore, causal: string): Promise<BrowserFile[]> => [
  ...(causal.length === 0 ? [] : [{ path: `telemetry/${BROWSER_CAUSAL_LOG}.jsonl`, text: causal }]),
  ...await exportBrowserFiles(files, BROWSER_RUNTIME_HOME_ROOT)
].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * Serves one Daimon agent inside a dedicated worker. The page talks to it by
 * message; the key enters with `set-key` and never leaves. Every reply is
 * scrubbed of held keys and every error is redacted.
 */
export const serveDaimonWorker = <TEvent, TModel>(scope: DaimonWorkerScope, options: DaimonWorkerOptions<TEvent, TModel>): BrowserKeyVault => {
  const keyStore = options.keyStore
    ?? (globalThis.indexedDB === undefined ? memoryKeyVaultStore() : indexedDbKeyVaultStore("daimon-keys"));
  const vault = new BrowserKeyVault(keyStore);
  let configured: Configured | undefined;
  const ready = (): Configured => {
    if (configured === undefined) throw new Error("worker is not configured");
    return configured;
  };

  const handle = async (request: DaimonWorkerRequest): Promise<unknown> => {
    switch (request.type) {
      case "configure": {
        if (configured !== undefined) throw new Error("worker is already configured");
        const provider = browserProvider(request.model.provider);
        (options.guardFetch ?? defaultGuardFetch)([provider.origin]);
        const budget = new RunBudget(request.budget);
        const storage = (options.ledgerFor ?? defaultLedger)(request.ledger ?? "memory", request.agent.id);
        const files = (options.fileStoreFor ?? defaultFileStore)(request.ledger ?? "memory", request.agent.id);
        const recorder = new BrowserTurnRecorder<TModel>({
          storage,
          runId: request.runId,
          lockName: `daimon-ledger:${request.agent.id}`
        });
        const memory = request.memory === undefined ? undefined : openBrowserMemory({
          agentId: request.agent.id,
          runId: request.runId,
          ...request.memory,
          ...(options.memoryLedgerFor === undefined ? {} : { ledgerFor: options.memoryLedgerFor })
        });
        const adapter = new BrowserHarnessAdapter({
          createMind: options.mindFor(request.model), vault, recorder, budget,
          homeFor: () => browserRuntimeHomeFiles(files, BROWSER_RUNTIME_HOME_ROOT),
          ...(memory === undefined ? {} : { memory: memory.runtime })
        });
        const agent = await adapter.startAgent({
          id: request.agent.id,
          name: request.agent.name ?? request.agent.id,
          instructions: request.agent.instructions,
          workspacePath: `browser:/workspaces/${request.agent.id}`,
          runtimeHomePath: `browser:/agents/${request.agent.id}`,
          causalRunId: request.runId
        });
        configured = { handle: agent, budget, recorder: recorder as BrowserTurnRecorder<unknown>, files, ...(memory === undefined ? {} : { memory }) };
        return { agentId: agent.id, provider: provider.id, memory: memory !== undefined };
      }
      case "set-key":
        await vault.set(request.provider, request.key, { remember: request.remember === true });
        return { providers: vault.providers() };
      case "restore-key":
        return { restored: await vault.restore(request.provider), providers: vault.providers() };
      case "forget-key":
        await vault.forget(request.provider);
        return { providers: vault.providers() };
      case "wake": {
        const { handle: agent, budget } = ready();
        const result = await agent.wake(request.event);
        return { ...result, budget: budget.snapshot() };
      }
      case "status": {
        const state = ready();
        return { agent: state.handle.status(), budget: state.budget.snapshot(), providers: vault.providers() };
      }
      case "export": {
        const { recorder, memory, files } = ready();
        const ledger = await recorder.exportLedger();
        return {
          ledger,
          home: await exportRuntimeHome(files, ledger),
          ...(memory === undefined ? {} : { memoryLedger: await memory.exportCausal() })
        };
      }
      case "stop":
        await configured?.handle.stop();
        return { stopped: true };
    }
  };

  scope.addEventListener("message", (event) => {
    const request = event.data as DaimonWorkerRequest;
    const id = typeof request?.id === "number" ? request.id : -1;
    void handle(request).then(
      (result) => scope.postMessage(JSON.parse(vault.scrub(JSON.stringify({ id, ok: true, result }))) as DaimonWorkerResponse),
      (error: unknown) => scope.postMessage({
        id,
        ok: false,
        error: {
          name: error instanceof Error ? error.name : "Error",
          message: vault.redact(error instanceof Error ? error.message : error)
        }
      })
    );
  });
  return vault;
};
