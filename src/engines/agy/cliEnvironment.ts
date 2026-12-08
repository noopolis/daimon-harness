import { buildCliChildEnvironment, type CliChildEnvironmentIntent } from "../../host/childEnvironment.js";
import { ENGINE_DESCRIPTORS } from "../descriptors.js";

const localSecretServiceBus = (value: string | undefined): string | undefined =>
  value !== undefined && /^unix:(?:path|abstract)=[^;,\r\n]+$/u.test(value) ? value : undefined;

export const agyEnvironmentVariables = ({ engineHomePath, dbusSessionBusAddress }: Pick<CliChildEnvironmentIntent, "engineHomePath" | "dbusSessionBusAddress">): NodeJS.ProcessEnv => {
  const bus = localSecretServiceBus(dbusSessionBusAddress);
  return { ...(engineHomePath === undefined ? {} : { [ENGINE_DESCRIPTORS.agy.homeEnvironment]: engineHomePath }), ...(bus === undefined ? {} : { [ENGINE_DESCRIPTORS.agy.auth.busEnvironment]: bus }) };
};

/** An AGY child's whole environment, for the probes and setup commands AGY runs itself. */
export const agyChildEnvironment = (runtimeHomePath: string | undefined, intent: CliChildEnvironmentIntent): NodeJS.ProcessEnv =>
  buildCliChildEnvironment(runtimeHomePath, intent, agyEnvironmentVariables);
