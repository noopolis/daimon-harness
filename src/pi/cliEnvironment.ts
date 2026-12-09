import { getEngineHandler } from "../engines/registry.js";
import type { EngineKind } from "../engines/descriptors.js";
import { buildCliChildEnvironment, type CliChildEnvironmentIntent } from "../host/childEnvironment.js";

export { DAIMON_WAKE_ID_ENV } from "../host/childEnvironment.js";

type CliEnvironmentIntent = CliChildEnvironmentIntent & Readonly<{ engine?: EngineKind }>;

/** Build a positive child environment; agent CLIs never inherit host secrets. */
export const cliChildEnvironment = (
  _redactedNames: readonly string[], runtimeHomePath?: string, intent: CliEnvironmentIntent = {}
): NodeJS.ProcessEnv => {
  const { engine } = intent;
  return buildCliChildEnvironment(runtimeHomePath, intent,
    engine === undefined ? undefined : (value) => getEngineHandler(engine).environmentVariables(value));
};
