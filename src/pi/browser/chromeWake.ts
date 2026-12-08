import {
  AgentTurnLoop,
  webCryptoEntropy,
  type TurnTraceInput,
  type WakeAcceptancePort
} from "../../core/index.js";
import { fauxAssistantMessage, registerFauxProvider, type Model } from "@earendil-works/pi-ai/base";

import { PiBrowserSession } from "./PiBrowserSession.js";

const acceptance = (): WakeAcceptancePort<string> => ({
  candidateFromDelivery: (event) => ({ identity: event.id, digest: event.text }),
  begin: async () => ({ mode: "run", capability: "accepted" }),
  markInvoking: async (capability) => capability,
  markCompleted: async () => undefined,
  markIncomplete: async () => undefined
});

/** One wake against the faux provider. Returns the recorded turn trace. */
export const runBrowserWake = async (): Promise<TurnTraceInput<string>> => {
  const faux = registerFauxProvider();
  faux.setResponses([fauxAssistantMessage("acted")]);
  const model: Model<string> = faux.getModel();
  const session = new PiBrowserSession({ model, systemPrompt: "You are a browser agent." });
  let recorded: TurnTraceInput<string> | undefined;
  const loop = new AgentTurnLoop({
    acceptance: acceptance(),
    agentId: "mara",
    entropy: webCryptoEntropy,
    events: {
      replyText: (event: { type: string; message?: { content?: unknown } }) => {
        if (event.type !== "turn_end" || !event.message || !("content" in event.message)) return undefined;
        const { content } = event.message;
        return typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content.filter((entry) => entry?.type === "text").map((entry) => entry.text).join("")
            : undefined;
      },
      toolEvent: (event: { type: string }) => event.type === "turn_end"
        ? undefined
        : { kind: "session" as const, name: "session_event", type: event.type }
    },
    hash: { sha256Hex: (text) => `h${text.length}` },
    openDreamSession: async () => session,
    readMemoryContext: () => ({}),
    recorder: {
      stampTurnInputSubmitted: async () => ({ event_id: "evt-browser" }),
      stampTurnOutputCompleted: async () => undefined,
      persistTrace: async (trace) => { recorded = trace; }
    },
    runtimeHomePath: "/virtual/mara",
    session,
    traceModel: "faux-1"
  });
  try {
    const outcome = await loop.wake({ id: "moltnet:browser", kind: "message", from: "world", text: "ping" });
    if (recorded === undefined) throw new Error("browser wake recorded no trace");
    if (outcome.text !== "acted") throw new Error(`browser wake reply was ${outcome.text}`);
    return recorded;
  } finally {
    session.dispose();
    faux.unregister();
  }
};

export const publishBrowserWake = async (): Promise<void> => {
  const trace = await runBrowserWake();
  const node = document.querySelector("#trace");
  if (node) node.textContent = JSON.stringify({ reply: trace.outputText, status: trace.status, tools: trace.tools.map((tool) => tool.type) });
};
