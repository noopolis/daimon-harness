import type { MoltnetTransport } from "@noopolis/moltnet-browser";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

import type { HashPort } from "../core/index.js";
import type { ToolReceiptStore } from "./toolReceipts.js";

export type BrowserWakeContextRef = {
  current?: string;
  spokeFor?: string;
};

export type BrowserMcpTransportKind = "streamable_http" | "sse" | "in_memory";

export type BrowserMcpServerConfig = Readonly<{
  name: string;
  transport: BrowserMcpTransportKind;
  tools: readonly string[];
  url?: string;
  /** Inline bearer token for HTTP transports. */
  bearer?: string;
  /** Name passed to `readSecret` when `bearer` is absent. */
  authSecretName?: string;
}>;

export type BrowserMoltnetNetworkScope = Readonly<{
  id: string;
  rooms: readonly string[];
  dms: boolean;
}>;

export type BrowserMoltnetBinding = Readonly<{
  transport: MoltnetTransport;
  token: string;
  networks: readonly BrowserMoltnetNetworkScope[];
}>;

export type BrowserAgentToolsOptions = Readonly<{
  agentId: string;
  engineKind: string;
  hash: HashPort;
  receipts: ToolReceiptStore;
  wakeContext?: BrowserWakeContextRef;
  mcp?: readonly BrowserMcpServerConfig[];
  /** In-page MCP transports keyed by server name. */
  inMemoryMcp?: Readonly<Record<string, Transport>>;
  readSecret?: (name: string) => string | undefined;
  moltnet?: BrowserMoltnetBinding;
  maxToolResultBytes?: number;
}>;