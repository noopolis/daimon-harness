import assert from "node:assert/strict";
import test from "node:test";

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import { startCorsMcpHttp } from "./fixtures/corsMcpHttp.js";
import { createBrowserAgentTools } from "./agentTools.js";
import { browserHash } from "./sha256.js";
import { memoryToolReceiptStore } from "./toolReceipts.js";

const inMemoryCheckpoint = async (extra = false): Promise<InMemoryTransport> => {
  const [client, serverSide] = InMemoryTransport.createLinkedPair();
  const server = new Server({ name: "in-page", version: "1" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "checkpoint",
        description: "checkpoint",
        inputSchema: { type: "object", additionalProperties: false, required: ["phase"], properties: { phase: { type: "string" } } }
      },
      ...(extra ? [{
        name: "hidden",
        description: "hidden",
        inputSchema: { type: "object", properties: {} }
      }] : [])
    ]
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => ({
    content: [{ type: "text", text: `checkpoint:${String((request.params.arguments as { phase?: string }).phase ?? "")}` }]
  }));
  await server.connect(serverSide);
  return client;
};

test("browser MCP refuses undeclared tools at mount time", async () => {
  const fixture = await startCorsMcpHttp();
  try {
    fixture.setExposeUndeclared(true);
    await assert.rejects(createBrowserAgentTools({
      agentId: "alpha",
      engineKind: "browser",
      hash: browserHash,
      receipts: memoryToolReceiptStore(),
      mcp: [{ name: "fixture", transport: "streamable_http", url: fixture.url, bearer: fixture.bearer, tools: ["checkpoint"] }]
    }), /exposed undeclared tools/u);
  } finally {
    await fixture.close();
  }
});

test("browser MCP lists, calls, and replays from receipts", async () => {
  const wakeContext = { current: "wake-1" };
  const receipts = memoryToolReceiptStore();
  const transport = await inMemoryCheckpoint();
  const tools = await createBrowserAgentTools({
    agentId: "alpha",
    engineKind: "browser",
    hash: browserHash,
    receipts,
    wakeContext,
    inMemoryMcp: { local: transport },
    mcp: [{ name: "local", transport: "in_memory", tools: ["checkpoint"] }]
  });
  const tool = tools[0]!;
  const first = await tool.execute("a", { phase: "go" });
  const second = await tool.execute("b", { phase: "go" });
  assert.equal(JSON.stringify(first.details), JSON.stringify(second.details));
});