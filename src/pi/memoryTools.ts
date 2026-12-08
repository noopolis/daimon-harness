import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";

import { createMemoryToolDescriptors, schemaForModelToolName } from "@noopolis/mneme";
import type { MemoryKernel } from "@noopolis/mneme";

import { createMemoryAgentTools, type PiMemoryToolInput } from "./memoryToolSpecs.js";

export {
  createTrustedPiMemoryToolContext,
  schemaFor,
  type PiMemoryToolContextRef,
  type PiMemoryToolTraceEvent
} from "./memoryToolSpecs.js";

type PiMemoryTool = ToolDefinition<any, unknown>;

export function canonicalToolFieldNames(name: string, representation?: unknown): string[] {
  const source = arguments.length >= 2 ? representation : schemaForModelToolName(name);
  if (source !== null && typeof source === "object") {
    const candidate = source as { shape?: unknown };
    const fields = candidate.shape !== undefined ? candidate.shape : source;
    if (fields !== null && typeof fields === "object" && !Array.isArray(fields)) {
      const names = Object.keys(fields);
      if (names.length > 0) {
        return names;
      }
    }
  }
  throw new Error(`@noopolis/mneme returned no usable field contract for memory tool ${name}`);
}

export const MEMORY_TOOL_ARGUMENT_FIELDS: Readonly<Record<string, ReadonlySet<string>>> =
  Object.fromEntries(
    createMemoryToolDescriptors({} as MemoryKernel, { mode: "dream" })
      .map(({ modelName }) => [modelName, new Set(canonicalToolFieldNames(modelName))])
  );

export const createPiMemoryTools = (input: PiMemoryToolInput): PiMemoryTool[] =>
  createMemoryAgentTools(input).map((tool) => defineTool(tool));

export const piMemoryToolNames = (tools: PiMemoryTool[]): string[] =>
  tools.map((tool) => tool.name);
