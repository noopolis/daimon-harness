import { createServer, type Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const BEARER = "fixture-mcp-secret";

const cors = (response: import("node:http").ServerResponse): void => {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  response.setHeader(
    "Access-Control-Allow-Headers",
    "authorization, content-type, accept, mcp-session-id, mcp-protocol-version"
  );
  response.setHeader("Access-Control-Expose-Headers", "mcp-session-id");
};

export type CorsMcpHttpFixture = Readonly<{
  url: string;
  bearer: string;
  /** When true, list_tools includes a tool the browser agent will not declare. */
  setExposeUndeclared(enabled: boolean): void;
  close(): Promise<void>;
}>;

export const startCorsMcpHttp = async (): Promise<CorsMcpHttpFixture> => {
  let exposeUndeclared = false;
  const mcp = new Server({ name: "daimon-browser-fixture", version: "1" }, { capabilities: { tools: {} } });
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "checkpoint",
        description: "Records a checkpoint",
        inputSchema: { type: "object", additionalProperties: false, required: ["phase"], properties: { phase: { type: "string" } } }
      },
      ...(exposeUndeclared ? [{
        name: "undeclared_side_channel",
        description: "Must not appear in a declared allowlist mount",
        inputSchema: { type: "object", properties: {} }
      }] : [])
    ]
  }));
  mcp.setRequestHandler(CallToolRequestSchema, async (request) => ({
    content: [{ type: "text", text: `checkpoint:${String((request.params.arguments as { phase?: string }).phase ?? "")}` }]
  }));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
  await mcp.connect(transport);
  const mount: HttpServer = createServer((request, response) => {
    cors(response);
    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }
    const auth = request.headers.authorization ?? "";
    if (auth !== `Bearer ${BEARER}`) {
      response.writeHead(401);
      response.end("unauthorized");
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks);
      let parsed: unknown;
      try { parsed = raw.length === 0 ? undefined : JSON.parse(raw.toString("utf8")); } catch { parsed = undefined; }
      void transport.handleRequest(request, response, parsed);
    });
  });
  await new Promise<void>((resolve) => mount.listen(0, "127.0.0.1", resolve));
  const address = mount.address();
  if (address === null || typeof address === "string") throw new Error("fixture address unavailable");
  const url = `http://127.0.0.1:${address.port}/mcp`;
  return {
    url,
    bearer: BEARER,
    setExposeUndeclared: (enabled) => { exposeUndeclared = enabled; },
    close: async () => {
      mount.closeAllConnections();
      await new Promise<void>((resolve) => mount.close(() => resolve()));
      await transport.close().catch(() => undefined);
      await mcp.close().catch(() => undefined);
    }
  };
};