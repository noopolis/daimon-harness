import { MoltnetError, type MessagePage } from "@noopolis/moltnet-browser";

import type { ToolSpec } from "../core/index.js";

import { digestHex } from "./toolReceipts.js";
import type { BrowserAgentToolsOptions, BrowserMoltnetBinding, BrowserWakeContextRef } from "./types.js";

const MAX_RESULT = 65_536;
const DAIMON_ACTION_ID_PREFIX = "daimon-";

const encoder = new TextEncoder();
const byteLength = (value: string): number => encoder.encode(value).length;

const actionId = (hash: BrowserAgentToolsOptions["hash"], parts: unknown[]): string =>
  `${DAIMON_ACTION_ID_PREFIX}${hash.sha256Hex(JSON.stringify(parts))}`;

const parseTarget = (target: string): { kind: "room" | "dm"; id: string } => {
  const [kind, id] = target.split(":", 2);
  if (!id || (kind !== "room" && kind !== "dm")) throw new Error("Moltnet target is not declared");
  return { kind, id };
};

const networkFor = (binding: BrowserMoltnetBinding, networkId: string) => {
  const network = binding.networks.find((entry) => entry.id === networkId);
  if (network === undefined) throw new Error("Moltnet action exceeds declared scope");
  return network;
};

const assertTargetDeclared = (
  network: BrowserMoltnetBinding["networks"][number],
  kind: "room" | "dm",
  id: string
): void => {
  if (kind === "room" && !network.rooms.includes(id)) throw new Error("Moltnet target is not declared");
  if (kind === "dm" && !network.dms) throw new Error("Moltnet target is not declared");
};

const readPage = async (
  binding: BrowserMoltnetBinding,
  kind: "room" | "dm",
  id: string,
  input: { limit?: number; before?: string; after?: string }
): Promise<MessagePage> => {
  const token = { token: binding.token };
  const page = {
    limit: input.limit ?? 20,
    ...(input.before === undefined ? {} : { before: input.before }),
    ...(input.after === undefined ? {} : { after: input.after })
  };
  if (kind === "room") return binding.transport.roomMessages(id, page, token);
  return binding.transport.dmMessages(id, page, token);
};

export const createBrowserMoltnetTools = (options: BrowserAgentToolsOptions): ToolSpec[] => {
  if (options.moltnet === undefined) return [];
  const binding = options.moltnet;
  const wakeContext: BrowserWakeContextRef = options.wakeContext ?? {};
  return [moltnetSendTool(options, binding, wakeContext), moltnetReadTool(options, binding)];
};

const moltnetReadTool = (options: BrowserAgentToolsOptions, binding: BrowserMoltnetBinding): ToolSpec => ({
  name: "moltnet_read",
  label: "Read a scoped Moltnet room or DM",
  description: "Read recent messages from one room or DM declared for this agent.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["network", "target"],
    properties: {
      network: { type: "string" },
      target: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      before: { type: "string" },
      after: { type: "string" }
    }
  },
  execute: async (_id, params) => {
    const input = params as { network: string; target: string; limit?: number; before?: string; after?: string };
    const network = networkFor(binding, input.network);
    const { kind, id } = parseTarget(input.target);
    assertTargetDeclared(network, kind, id);
    let page: MessagePage;
    try {
      page = await readPage(binding, kind, id, input);
    } catch (error) {
      if (error instanceof MoltnetError) throw new Error(`Moltnet read failed: ${error.code}`);
      throw error;
    }
    const payload = {
      target: { kind, id },
      messages: page.messages,
      message_count: page.messages.length,
      page: {
        has_more: page.page.has_more === true,
        ...(page.page.next_before === undefined ? {} : { next_before: page.page.next_before }),
        ...(page.page.next_after === undefined ? {} : { next_after: page.page.next_after })
      }
    };
    const bytes = JSON.stringify(payload);
    if (byteLength(bytes) > MAX_RESULT) throw new Error("Moltnet read result exceeds bound");
    return { content: [{ type: "text", text: bytes }], details: payload };
  }
});

const moltnetSendTool = (
  options: BrowserAgentToolsOptions,
  binding: BrowserMoltnetBinding,
  wakeContext: BrowserWakeContextRef
): ToolSpec => ({
  name: "moltnet_send",
  label: "Send a scoped Moltnet message",
  description: "Send to one room or DM declared for this agent.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["network", "target", "text"],
    properties: {
      network: { type: "string" },
      target: { type: "string" },
      text: { type: "string", minLength: 1, maxLength: 2048 }
    }
  },
  execute: async (_id, params) => {
    const input = params as { network: string; target: string; text: string };
    const network = networkFor(binding, input.network);
    if (byteLength(input.text) > 2_048) throw new Error("Moltnet action exceeds declared scope");
    const { kind, id } = parseTarget(input.target);
    assertTargetDeclared(network, kind, id);
    if (!wakeContext.current) throw new Error("Moltnet send requires an active wake");
    const deliveryId = actionId(options.hash, [wakeContext.current, options.agentId, input.network, input.target, input.text]);
    const prior = await options.receipts.get(options.agentId, options.engineKind, deliveryId);
    if (prior !== undefined) {
      wakeContext.spokeFor = wakeContext.current;
      return {
        content: [{ type: "text", text: JSON.stringify(prior) }],
        details: prior
      };
    }
    try {
      const accepted = await binding.transport.send({
        id: deliveryId,
        from: { type: "agent", id: options.agentId },
        target: kind === "room" ? { kind: "room", room_id: id } : { kind: "dm", dm_id: id, participant_ids: [options.agentId] },
        parts: [{ kind: "text", text: input.text }]
      }, { token: binding.token });
      if (accepted.accepted !== true || typeof accepted.message_id !== "string") {
        throw new Error("Moltnet send was not accepted");
      }
      await options.receipts.put(options.agentId, options.engineKind, {
        kind: "moltnet",
        agent_id: options.agentId,
        engine: options.engineKind,
        delivery_id: deliveryId,
        network: input.network,
        target: input.target,
        message_id: accepted.message_id,
        accepted: true
      });
      wakeContext.spokeFor = wakeContext.current;
      return {
        content: [{ type: "text", text: JSON.stringify({ accepted: true, message_id: accepted.message_id }) }],
        details: { accepted: true, message_id: accepted.message_id }
      };
    } catch (error) {
      if (error instanceof MoltnetError && error.status === 403) throw new Error("Moltnet target is not declared");
      if (error instanceof MoltnetError) throw new Error(`Moltnet send failed: ${error.code}`);
      throw error;
    }
  }
});