import { memoryTransport } from "@noopolis/moltnet-browser";

import { createBrowserAgentTools } from "./agentTools.js";
import { browserHash } from "./sha256.js";
import { memoryToolReceiptStore } from "./toolReceipts.js";

export type ChromeMoltnetResult = Readonly<{
  alphaSend: boolean;
  betaReadCount: number;
  betaReadText: string;
  vaultDenied: boolean;
}>;

const networkScope = [{ id: "sim", rooms: ["desk", "vault"], dms: false }];

export const runChromeMoltnetScenario = async (): Promise<ChromeMoltnetResult> => {
  const transport = memoryTransport({
    networkId: "sim",
    tokens: [
      { value: "alpha-token", scopes: ["observe", "write"], agents: ["alpha"] },
      { value: "beta-token", scopes: ["observe", "write"], agents: ["beta"] }
    ],
    rooms: [
      { id: "desk", name: "Desk", visibility: "public", write_policy: "members", members: ["alpha", "beta"] },
      { id: "vault", name: "Vault", visibility: "private", write_policy: "members", members: ["alpha"] }
    ]
  });
  const alphaWake = { current: "wake-alpha" };
  const alphaTools = await createBrowserAgentTools({
    agentId: "alpha",
    engineKind: "browser",
    hash: browserHash,
    receipts: memoryToolReceiptStore(),
    wakeContext: alphaWake,
    moltnet: { transport, token: "alpha-token", networks: networkScope }
  });
  const betaTools = await createBrowserAgentTools({
    agentId: "beta",
    engineKind: "browser",
    hash: browserHash,
    receipts: memoryToolReceiptStore(),
    moltnet: { transport, token: "beta-token", networks: networkScope }
  });
  const alphaSend = alphaTools.find((tool) => tool.name === "moltnet_send");
  const betaSend = betaTools.find((tool) => tool.name === "moltnet_send");
  const betaRead = betaTools.find((tool) => tool.name === "moltnet_read");
  if (alphaSend === undefined || betaSend === undefined || betaRead === undefined) throw new Error("moltnet tools missing");
  const sent = await alphaSend.execute("s1", { network: "sim", target: "room:desk", text: "hello desk" });
  const read = await betaRead.execute("r1", { network: "sim", target: "room:desk", limit: 10 });
  const payload = read.details as { messages: Array<{ parts?: Array<{ text?: string }> }> };
  const betaReadText = payload.messages.map((message) => message.parts?.map((part) => part.text ?? "").join("") ?? "").join("|");
  let vaultDenied = false;
  try {
    await betaSend.execute("s2", { network: "sim", target: "room:vault", text: "break in" });
  } catch {
    vaultDenied = true;
  }
  return {
    alphaSend: (sent.details as { accepted?: boolean }).accepted === true,
    betaReadCount: payload.messages.length,
    betaReadText,
    vaultDenied
  };
};

export const publishChromeMoltnet = async (): Promise<void> => {
  const result = await runChromeMoltnetScenario();
  const node = document.querySelector("#trace");
  if (node) node.textContent = JSON.stringify(result);
};