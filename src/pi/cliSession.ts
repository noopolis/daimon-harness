/** The public door of the CLI session: its contract, factory, one-shot runner and argument renderers. */
import type { EngineKind } from "../engines/descriptors.js";

export type CliEngineKind = EngineKind;
export type { CliEngineOptions, CliSessionInput } from "../engines/cliContract.js";

export { AGY_MAX_TOOL_TURNS } from "../engines/agy/piHooks.js";

export {
  DAIMON_CODEX_WAKE_TIMEOUT_MS_ENV, DAIMON_CODEX_WAKE_TOKEN_CEILING_ENV, DAIMON_ENGINE_WAKE_TIMEOUT_MS_ENV, DAIMON_ENGINE_WAKE_TOKEN_CEILING_ENV,
  DEFAULT_CODEX_WAKE_TIMEOUT_MS, DEFAULT_CODEX_WAKE_TOKEN_CEILING, resolveCodexWakeTimeoutMs, resolveCodexWakeTokenCeiling, resolveEngineWakeLimitOverrides
} from "./engineWakeLimits.js";

export { createCliSessionFactory, prepareCliRuntimeHome } from "./cliSessionFactory.js";
export { terminateChild } from "../host/cliProcess.js";
export { CLI_ENGINE_MAX_DIAGNOSTIC_BYTES, CLI_ENGINE_MAX_OUTPUT_BYTES, readChild } from "./cliChildOutput.js";
export { runEngine, runEngineDetailed, type EngineRunResult } from "./cliEngineRun.js";
export { renderAgyArgs, renderCodexArgs, spawnEngine } from "./cliEngineSpawn.js";
