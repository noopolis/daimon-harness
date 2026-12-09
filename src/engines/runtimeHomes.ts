import type { EngineKind } from "./descriptors.js";
import { grokRuntimeHome } from "./grok/runtimeDirectory.js";
import { privateRuntimeHome, type EngineRuntimeHome } from "./runtimeHomeContract.js";

/** What each engine requires of its runtime home. The runtime hooks spread the same entries. */
export const ENGINE_RUNTIME_HOMES: Readonly<Record<EngineKind, EngineRuntimeHome>> = {
  codex: privateRuntimeHome,
  grok: grokRuntimeHome,
  agy: privateRuntimeHome
};
