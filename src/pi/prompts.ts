import {
  createExtensionRuntime,
  type ResourceLoader
} from "@earendil-works/pi-coding-agent";
import {
  getMemorySkillTextForMode,
  type MemoryWakeMode
} from "@noopolis/mneme";

import type { AgentStartInput } from "../core/index.js";

export { formatWakePrompt, preserveModelFacingWakeIdentity } from "../core/index.js";

export const createResourceLoader = (
  input: AgentStartInput,
  mode: MemoryWakeMode,
  capabilities: Readonly<{ memory: boolean; world: boolean; worldVerbs?: boolean }>
): ResourceLoader => {
  const systemPrompt = [
    `You are ${input.name} (${input.id}).`,
    input.instructions,
    "You are running inside a harnessed workspace prepared by the caller.",
    ...(input.tools === undefined || input.tools.length > 0
      ? [
        "Use the available coding tools when asked to read, write, edit, or inspect files.",
        "Keep responses brief and report the exact files you created or modified."
      ]
      : []),
    ...(capabilities.memory ? [getMemorySkillTextForMode(mode)] : []),
    ...(capabilities.world && capabilities.worldVerbs === true
      ? [
        "You act in the world with eight verbs: read, say, go, leave, wait, use, hand and take. "
        + "Each wake says where you are and what is around you; pick targets only from it. "
        + "The harness holds wake authority and request identity."
      ]
      : capabilities.world
        ? [
          "Use only the authenticated world tools and standing instructions to perceive and act. "
          + "The harness binds wake authority and request identity; choose only the sense, affordance, target, and typed action input exposed by tool schemas."
        ]
        : [])
  ].filter((section) => section.length > 0).join("\n\n");

  return {
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => systemPrompt,
    getAppendSystemPrompt: () => [],
    extendResources: () => {},
    reload: async () => {}
  };
};
