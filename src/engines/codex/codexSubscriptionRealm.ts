import { CODEX_SUBSCRIPTION_REALM } from "../runtimeContract/runtimeContractManifest.js";
import { createPortableSubscriptionRealm } from "../subscription/portableSubscriptionRealm.js";
export type { PortableSubscriptionRealm as CodexSubscriptionRealm, PortableSubscriptionRealmOptions as CodexSubscriptionRealmOptions } from "../subscription/portableSubscriptionRealmTypes.js";

let startRealm: ReturnType<typeof createPortableSubscriptionRealm> | undefined;
/** The Codex realm the auth gateway holds for life. */
export const startCodexSubscriptionRealm: ReturnType<typeof createPortableSubscriptionRealm> = (options) =>
  (startRealm ??= createPortableSubscriptionRealm({ engine: "codex", title: "Codex", contract: CODEX_SUBSCRIPTION_REALM }))(options);
