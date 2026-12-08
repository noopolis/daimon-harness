import { Agent, type AgentEvent, type AgentMessage, type AgentTool, type StreamFn } from "@earendil-works/pi-agent-core/base";
import type { Model } from "@earendil-works/pi-ai/base";

import type { SessionPort, TurnPromptOptions } from "../../core/index.js";

export type BrowserSessionEvent = Exclude<AgentEvent, { type: "agent_end" }> | {
  type: "agent_end";
  messages: AgentMessage[];
  willRetry: false;
};

export interface PiBrowserSessionOptions {
  getApiKey?: (provider: string) => string | undefined;
  model: Model<string>;
  streamFn?: StreamFn;
  systemPrompt?: string;
  tools?: AgentTool[];
}

/**
 * In-page Pi session over `pi-agent-core/base` and `pi-ai/base`.
 * `agent_end` carries `willRetry: false`, matching the Node AgentSession forward.
 */
export class PiBrowserSession implements SessionPort<BrowserSessionEvent> {
  readonly agent: Agent;

  constructor(options: PiBrowserSessionOptions) {
    this.agent = new Agent({
      getApiKey: options.getApiKey ?? (() => "browser"),
      initialState: {
        model: options.model,
        systemPrompt: options.systemPrompt ?? "",
        thinkingLevel: "off",
        tools: options.tools ?? []
      },
      streamFn: options.streamFn
    });
  }

  subscribe(listener: (event: BrowserSessionEvent) => void): () => void {
    return this.agent.subscribe((event) => {
      listener(event.type === "agent_end" ? { ...event, willRetry: false } : event);
    });
  }

  async prompt(text: string, _options?: TurnPromptOptions): Promise<void> {
    await this.agent.prompt(text);
  }

  dispose(): void {
    this.agent.abort();
  }
}
