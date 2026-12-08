import type { OrganizationRuntimeAgentConfig } from "../runtimeContract/organizationRuntimeTypes.js";
import { AGY_SUBSCRIPTION_REALM, CODEX_SUBSCRIPTION_REALM, GROK_SUBSCRIPTION_REALM } from "../runtimeContract/runtimeContractManifest.js";

export function grokSandboxProtectedPaths(
  currentAgentId: string,
  organizationAgents: readonly OrganizationRuntimeAgentConfig[],
  sharedProtectedPaths: readonly string[] = []
): readonly string[] {
  return [
    GROK_SUBSCRIPTION_REALM.bootstrapMountPath,
    GROK_SUBSCRIPTION_REALM.durableMountPath,
    ...(organizationAgents.some((peer) => peer.engine.kind === "agy") ? [
      AGY_SUBSCRIPTION_REALM.unlockMountPath,
      AGY_SUBSCRIPTION_REALM.durableMountPath
    ] : []),
    ...(organizationAgents.some((peer) => peer.engine.kind === "codex") ? [CODEX_SUBSCRIPTION_REALM.bootstrapMountPath, CODEX_SUBSCRIPTION_REALM.durableMountPath] : []),
    ...sharedProtectedPaths,
    ...organizationAgents.filter((peer) => peer.id !== currentAgentId)
      .flatMap((peer) => [peer.runtimeHomePath, peer.workspacePath])
  ];
}
