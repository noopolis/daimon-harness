import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

import type { BrowserMcpServerConfig } from "./types.js";

const CLIENT_VERSION = "0.2.26";
const TIMEOUT = 10_000;

export type McpConnection = Readonly<{
  client: Client;
  close(): Promise<void>;
}>;

const validator = new CfWorkerJsonSchemaValidator();
const inMemoryConnections = new WeakMap<Transport, McpConnection>();

export const createBrowserMcpClient = (): Client =>
  new Client({ name: "daimon-browser", version: CLIENT_VERSION }, { capabilities: {}, jsonSchemaValidator: validator });

export const connectBrowserMcp = async (
  server: BrowserMcpServerConfig,
  readSecret: ((name: string) => string | undefined) | undefined,
  inMemory?: Transport
): Promise<McpConnection> => {
  if (server.transport === "in_memory") {
    if (inMemory === undefined) throw new Error(`MCP server ${server.name} is in_memory but no transport was supplied`);
    const existing = inMemoryConnections.get(inMemory);
    if (existing !== undefined) return existing;
    const client = createBrowserMcpClient();
    await client.connect(inMemory);
    const connection: McpConnection = {
      client,
      close: async () => {
        inMemoryConnections.delete(inMemory);
        await client.close();
      }
    };
    inMemoryConnections.set(inMemory, connection);
    return connection;
  }
  const client = createBrowserMcpClient();
  const url = server.url;
  if (url === undefined || url.length === 0) throw new Error(`MCP server ${server.name} requires a url`);
  const bearer = server.bearer ?? (server.authSecretName === undefined ? undefined : readSecret?.(server.authSecretName));
  const headers: Record<string, string> = bearer === undefined ? {} : { authorization: `Bearer ${bearer}` };
  const transport = server.transport === "sse"
    ? new SSEClientTransport(new URL(url), { requestInit: { headers } })
    : new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } });
  await client.connect(transport);
  return { client, close: () => client.close() };
};

export const listBrowserMcpTools = async (connection: McpConnection) =>
  connection.client.listTools(undefined, { timeout: TIMEOUT });

export const callBrowserMcpTool = async (
  connection: McpConnection,
  name: string,
  params: Record<string, unknown>
) => connection.client.callTool({ name, arguments: params }, undefined, { timeout: TIMEOUT });