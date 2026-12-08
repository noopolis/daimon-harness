import { getEngineHandler } from "../registry.js";
import type { PortableEngineKind } from "../descriptors.js";

export type PortableCredentialKind = PortableEngineKind;

/** Validates only the bounded provider-native shape needed for refresh. */
export function hasRefreshablePortableCredential(engine: PortableCredentialKind, bytes: Uint8Array): boolean {
  return getEngineHandler(engine).hasRefreshableCredential(bytes);
}
