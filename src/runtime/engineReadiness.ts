import type { OrganizationRuntimeAgentConfig } from "../engines/runtimeContract/organizationRuntimeTypes.js";
import { prepareEngineReadinessWith, type EngineReadiness } from "../engines/executableReadiness.js";
import { getEngineHandler } from "../engines/registry.js";

export { verifyAgySubscriptionEnrollment } from "../engines/agy/authHooks.js";
export {
  engineAuthFile,
  engineHomeName,
  prepareEngineExecutable,
  type EngineExecutableReadiness,
  type EngineReadiness
} from "../engines/executableReadiness.js";

/** {@link prepareEngineReadinessWith} the auth hooks registered for the agent's engine. */
export const prepareEngineReadiness = (
  agent: OrganizationRuntimeAgentConfig,
  runtimeHomePath: string,
  agyBusAddress?: string
): Promise<EngineReadiness> => prepareEngineReadinessWith(getEngineHandler(agent.engine.kind), agent, runtimeHomePath, agyBusAddress);
