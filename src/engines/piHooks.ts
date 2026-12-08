import type { ChildProcess } from "node:child_process";
import type { EngineOutputRetention } from "../host/childOutput.js";
import type { CliMcpRegistration } from "../host/mcpRegistration.js";
import type { CliEngineOptions, CliSessionInput, EngineChildReadOptions } from "./cliContract.js";
export type { EngineOutputRetention } from "../host/childOutput.js";
export type { EngineChildReadOptions, EngineCliIdentity } from "./cliContract.js";
import type { AgyTurnUsage } from "./agy/agyHeadlessResult.js";
import type { CodexTurnUsage } from "./codex/codexHeadlessResult.js";

export type EngineMcpInput = Readonly<{
  options: CliEngineOptions;
  input: CliSessionInput;
  endpoint: string;
  secretValues: readonly string[];
  onChild: (child: ChildProcess) => void;
  onChildSettled: (child: ChildProcess) => void;
}>;
/** The part of a harness model spec an engine reads to name its Pi provider. */
export type EngineModelSelection = Readonly<{ provider: string; name?: string; auth?: Readonly<{ method: string }> }>;
export interface PiEngineHooks {
  readonly resolvePiProvider?: (model: EngineModelSelection) => string | undefined;
  readonly createOutputRetention?: (options: EngineChildReadOptions, stdout: Buffer[], maxOutputBytes: number, abort: (error: Error) => void) => EngineOutputRetention;
  readonly environmentIntent: (options: CliEngineOptions) => { dbusSessionBusAddress?: string };
  readonly environmentVariables: (intent: { engineHomePath?: string; dbusSessionBusAddress?: string }) => NodeJS.ProcessEnv;
  readonly spawnPlan: (options: CliEngineOptions, prompt: string, input: CliSessionInput, endpoint: string | undefined) => { args: string[]; stdin?: string };
  readonly registerMcp: (input: EngineMcpInput) => Promise<CliMcpRegistration | undefined>;
  readonly brokerTurn: (options: CliEngineOptions) => CliEngineOptions["grokBrokerTurn"];
  readonly childReadOptions: (options: CliEngineOptions) => EngineChildReadOptions;
  readonly decodeOutput: (output: string) => { text: string; usage?: AgyTurnUsage | CodexTurnUsage };
  /** Per-turn usage measured from stdout as it streams, for a turn killed before its decoder ran. */
  readonly createTurnMeter?: () => { observe: (chunk: Buffer) => void; reported: () => AgyTurnUsage | CodexTurnUsage | undefined };
  readonly authenticationError: (failure: unknown, cleanupFailure?: Error) => Error | undefined;
  readonly defaultRunOptions: () => CliEngineOptions;
  readonly taskClockGap?: string;
}
