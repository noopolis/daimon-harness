import type { ChildProcess } from "node:child_process";

import type { EngineChildReadOptions } from "../engines/cliContract.js";
import { getEngineHandler } from "../engines/registry.js";
import { readCliChild } from "../host/childOutput.js";

export {
  boundedDiagnosticWindow,
  CLI_ENGINE_MAX_DIAGNOSTIC_BYTES,
  CLI_ENGINE_MAX_OUTPUT_BYTES,
  cliChildFailureReason,
  tagCliChildFailure
} from "../host/childOutput.js";

/** The bounded child reader, with the stdout retention of the engine named by `retainNdjson`. */
export const readChild = (
  child: ChildProcess,
  timeoutMs: number | undefined,
  secretValues: readonly string[],
  options: EngineChildReadOptions = {}
): Promise<string> => readCliChild(child, timeoutMs, secretValues, options, options.retainNdjson === undefined ? undefined
  : getEngineHandler(options.retainNdjson).createOutputRetention);
