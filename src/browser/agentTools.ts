import type { ToolSpec } from "../core/index.js";

import { createBrowserMcpTools } from "./mcpTools.js";
import { createBrowserMoltnetTools } from "./moltnetTools.js";
import type { BrowserAgentToolsOptions } from "./types.js";

/** Browser cognition tools: HTTP or in-page MCP plus in-browser Moltnet. */
export const createBrowserAgentTools = async (options: BrowserAgentToolsOptions): Promise<ToolSpec[]> => {
  const tools = [...await createBrowserMcpTools(options), ...createBrowserMoltnetTools(options)];
  if (new Set(tools.map((tool) => tool.name)).size !== tools.length) throw new Error("compiled cognition tool names collide");
  return tools;
};