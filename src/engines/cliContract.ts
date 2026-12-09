import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

import type { CliChildReadOptions } from "../host/childOutput.js";
import type { TurnUsageOutcome } from "./ledger/turnUsageLedger.js";
import type { AgyTurnUsage } from "./agy/agyHeadlessResult.js";
import type { CodexChildOutputOptions } from "./codex/childOutputOptions.js";
import type { CodexTurnUsage } from "./codex/codexHeadlessResult.js";

/**
 * The contract between a CLI engine and the session that runs it. Engines and
 * the Pi adapter both depend on this file; it depends on neither.
 */

/** Public CLI option discrimination, owned by engine implementations. */
export type EngineCliIdentity = { readonly engine: "codex" | "grok" } | {
  readonly engine: "agy";
  readonly dbusSessionBusAddress?: string;
};

export type EngineChildReadOptions = CliChildReadOptions & CodexChildOutputOptions;

export type CliEngineOptions = {
  readonly commandArgs?: readonly string[];
  readonly command?: string;
  /** Internal production authority: rechecked immediately before each child. */
  readonly verifyExecutable?: () => Promise<void>;
  readonly verifyRuntimePaths?: () => Promise<void>;
  readonly engineHomePath?: string;
  readonly maxToolTurns?: number;
  readonly onToolsMounted?: (tools: readonly ToolDefinition[]) => void;
  readonly timeoutMs?: number;
  /** Daimon-owned identity envelope prepended exactly once to every wake. */
  readonly identityPrompt?: string;
  readonly redactedEnvironmentNames?: readonly string[];
  /** Internal secret-file authority used only for exact reply redaction. */
  readonly credentialSecretValues?: () => Promise<readonly string[]>;
  readonly grokBrokerTurn?: (prompt: string, mcpEndpoint: string, signal: AbortSignal) => Promise<string>;
  /** Codex only: kills the child and fails the wake once a turn's own reported usage reaches this. */
  readonly codexTokenCeiling?: number;
  /** Codex only: pinned model name, rendered as `--model=<value>`. Omitted, Codex resolves its own default. */
  readonly model?: string;
  /** Codex only: pinned `model_reasoning_effort`, rendered as `-c model_reasoning_effort=<value>`. */
  readonly reasoningEffort?: string;
  readonly codexSandbox?: { readonly mode: "workspace-write"; readonly networkAccess: false; readonly webSearch: "disabled" };
  /** Internal production boundary: absolute host paths denied to Codex model-run local commands. */
  readonly codexSandboxProtectedPaths?: readonly string[];
  /** Internal production boundary: own non-secret runtime paths a strict Codex turn may read. */
  readonly codexSandboxReadablePaths?: readonly string[];
  /** Strict isolated trials may disable native ambient AGENTS.md discovery. */
  readonly codexProjectDocMaxBytes?: 0;
  /**
   * Advisory per-turn metering sink for the engines whose headless stream
   * reports token usage and that do not run behind the Grok engine broker
   * (which meters its own turns). It never fails a turn that published.
   *
   * `outcome` says whether the wake this usage belongs to went on to succeed.
   * A failed wake spends real money, so it is metered exactly like a
   * successful one and the reader tells them apart by this field rather than
   * by the row's absence.
   */
  readonly onTurnUsage?: (usage: AgyTurnUsage | CodexTurnUsage, outcome: TurnUsageOutcome) => Promise<void>;
  /**
   * Codex only: advisory per-model-request instrumentation, called once per
   * wake with the thread id Codex announced on `thread.started`.
   *
   * The usage ledger's row is one sum per wake and cannot distinguish a cold
   * prefix replayed per request from a context that grows per request. The
   * per-request detail exists in the rollout Codex already writes for this
   * thread; the thread id is the only thing that identifies *which* rollout,
   * which is why it is carried out of the stream rather than inferred from
   * whichever file on disk is newest. Errors here never reach the wake.
   */
  readonly onCodexTurnRequests?: (threadId: string) => Promise<void>;
} & EngineCliIdentity;

export type CliSessionInput = {
  readonly cwd: string;
  readonly customTools?: ToolDefinition[];
  readonly daimonSecretEnvironmentNames?: readonly string[];
  readonly runtimeHomePath?: string;
};
