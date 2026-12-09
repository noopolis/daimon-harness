import type { OrganizationRuntimeAgentConfig, OrganizationRuntimeConfig, OrganizationRuntimePathAuthority } from "./runtimeContract/organizationRuntimeTypes.js";
import type { CliEngineOptions } from "./cliContract.js";
import type { EngineReadiness } from "./executableReadiness.js";
import type { EngineRuntimeHome } from "./runtimeHomeContract.js";
import type { AgySubscriptionRealm } from "./agy/agySubscriptionRealm.js";
import type { EngineBrokerControlClient, EngineBrokerTurnClient } from "./grok/broker/engineBrokerControlClient.js";

export type { RuntimeDirectoryEntry, RuntimeDirectoryIdentity } from "./runtimeHomeContract.js";

export type RuntimeHostResources = {
  agyRealm?: AgySubscriptionRealm;
  grokBroker?: EngineBrokerControlClient;
  subscriptionBrokers?: Partial<Record<import("./descriptors.js").EngineKind, EngineBrokerTurnClient>>;
  /** Per-wake credential critical sections; only AGY's native keyring realm needs one. */
  credentialRealms?: Partial<Record<import("./descriptors.js").EngineKind, CredentialGate>>;
};
export type CredentialGate = Pick<AgySubscriptionRealm, "withCredential" | "close">;
export type RuntimeSandbox = Readonly<{
  codexSandboxPaths?: { readonly protectedPaths: readonly string[]; readonly readablePaths: readonly string[] };
}>;
/** The part of the wake context an engine reads: the id of the wake in progress. */
export type EngineWakeRef = Readonly<{ current?: string }>;
export type RuntimeSessionContext = Readonly<{
  agent: OrganizationRuntimeAgentConfig;
  engineHomePath: string;
  agyBusAddress?: string;
  grokBroker?: EngineBrokerTurnClient;
  wakeEnvironmentContext: EngineWakeRef;
  sandbox: RuntimeSandbox;
}>;
export type RuntimeSandboxContext = Readonly<{
  agent: OrganizationRuntimeAgentConfig;
  readiness: EngineReadiness;
  paths?: ReturnType<OrganizationRuntimePathAuthority["forAgent"]>;
  organizationAgents?: readonly OrganizationRuntimeAgentConfig[];
  sharedProtectedPaths: readonly string[];
}>;

export type EngineCliAuthCommand = Readonly<{ configPath: string; kind: "agy-login" }>;

/** Runtime authority and provider behavior used by the generic host. */
export interface RuntimeEngineHooks extends EngineRuntimeHome {
  readonly cliCommandKind?: EngineCliAuthCommand["kind"];
  parseCliArguments?(arguments_: readonly string[]): EngineCliAuthCommand | undefined;
  runCliCommand?(config: OrganizationRuntimeConfig): Promise<void>;
  /** Preserve gateway checks, broker readiness, then realm startup order. */
  readonly hostReadinessOrder: number;
  prepareHostReadiness(agents: readonly OrganizationRuntimeAgentConfig[], paths: OrganizationRuntimePathAuthority, resources: RuntimeHostResources): Promise<void>;
  assertRuntimeLaunch(agent: OrganizationRuntimeAgentConfig, broker: EngineBrokerTurnClient | undefined): void;
  prepareRuntimeReadiness(agent: OrganizationRuntimeAgentConfig, busAddress: string | undefined, broker: EngineBrokerTurnClient | undefined, credentialRealm?: CredentialGate): Promise<EngineReadiness>;
  runtimeSandbox(context: RuntimeSandboxContext): RuntimeSandbox;
  runtimeSessionOptions(context: RuntimeSessionContext): Partial<CliEngineOptions>;
  runtimeToolName(name: string): string;
  mountedToolNamingRule(names: readonly string[]): string;
  runtimeHarnessToolNames(agent: OrganizationRuntimeAgentConfig): readonly string[] | undefined;
}

export const bareMountedToolNamingRule = (names: readonly string[]): string =>
  `Your mounted tools are exactly: ${names.join(", ")}. Call them by these names; your instructions may spell them differently.`;
