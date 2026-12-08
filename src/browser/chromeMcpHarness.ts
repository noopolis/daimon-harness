import { createBrowserAgentTools } from "./agentTools.js";
import { browserHash } from "./sha256.js";
import { indexedDbToolReceiptStore } from "./toolReceipts.js";

export type ChromeMcpConfig = Readonly<{
  database: string;
  mcpUrl: string;
  bearer: string;
}>;

export type ChromeMcpResult = Readonly<{
  toolNames: readonly string[];
  first: string;
  second: string;
}>;

export type DaimonMcpTestHost = typeof globalThis & { __DAIMON_MCP_TEST__?: ChromeMcpConfig };

export const runChromeMcpScenario = async (config: ChromeMcpConfig): Promise<ChromeMcpResult> => {
  const wakeContext = { current: "moltnet:fixture" };
  const receipts = indexedDbToolReceiptStore(config.database);
  const tools = await createBrowserAgentTools({
    agentId: "alpha",
    engineKind: "browser",
    hash: browserHash,
    receipts,
    wakeContext,
    mcp: [{
      name: "fixture",
      transport: "streamable_http",
      url: config.mcpUrl,
      bearer: config.bearer,
      tools: ["checkpoint"]
    }]
  });
  const checkpoint = tools.find((tool) => tool.name === "mcp_fixture_checkpoint");
  if (checkpoint === undefined) throw new Error("checkpoint tool missing");
  const first = JSON.stringify((await checkpoint.execute("1", { phase: "one" })).details);
  const second = JSON.stringify((await checkpoint.execute("2", { phase: "one" })).details);
  return { toolNames: tools.map((tool) => tool.name), first, second };
};

export const publishChromeMcp = async (): Promise<void> => {
  const config = (globalThis as DaimonMcpTestHost).__DAIMON_MCP_TEST__;
  if (config === undefined) throw new Error("missing __DAIMON_MCP_TEST__");
  const result = await runChromeMcpScenario(config);
  const node = document.querySelector("#trace");
  if (node) node.textContent = JSON.stringify(result);
};