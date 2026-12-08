import type { AgentTool, StreamFn } from "@earendil-works/pi-agent-core/base";
import { streamSimple, type Api, type Model } from "@earendil-works/pi-ai/base";
import { getMemorySkillTextForMode, type MemoryWakeMode } from "@noopolis/mneme/core";

import type { BrowserMindFactory, BrowserModelSelection, RunBudget } from "../../browser/index.js";
import type { SessionPort, TurnEventReader, TurnPromptOptions } from "../../core/index.js";
import { createMemoryAgentTools, createMemoryToolBinding, type PiMemoryToolContextRef } from "../memoryToolSpecs.js";
import { summarizeSessionEvent, turnEndReplyText } from "../sessionEvents.js";
import { PiBrowserSession, type BrowserSessionEvent } from "./PiBrowserSession.js";
import { resolveBrowserModel } from "./piBrowserModels.js";

export interface PiBrowserTraceModel {
  api: string;
  model: string;
  provider: string;
}

export const piBrowserEventReader: TurnEventReader<BrowserSessionEvent> = Object.freeze({
  replyText: (event: BrowserSessionEvent) => turnEndReplyText(event),
  toolEvent: (event: BrowserSessionEvent) => summarizeSessionEvent(event)
});

/**
 * A `PiBrowserSession` under a run budget. Every model request asks the
 * budget first, every finished assistant message is charged, and a turn
 * that ended in a provider error rejects instead of completing empty.
 */
export class BudgetedPiBrowserSession implements SessionPort<BrowserSessionEvent> {
  private readonly stopCharging: () => void;

  constructor(readonly inner: PiBrowserSession, budget: RunBudget) {
    this.stopCharging = inner.subscribe((event) => {
      if (event.type !== "message_end" || event.message.role !== "assistant") return;
      const { usage } = event.message;
      budget.charge({ tokens: usage.totalTokens, costUsd: usage.cost.total });
    });
  }

  subscribe(listener: (event: BrowserSessionEvent) => void): () => void {
    return this.inner.subscribe(listener);
  }

  async prompt(text: string, options?: TurnPromptOptions): Promise<void> {
    await this.inner.prompt(text, options);
    const error = this.inner.agent.state.errorMessage;
    if (error !== undefined) throw new Error(error);
  }

  dispose(): void {
    this.stopCharging();
    this.inner.dispose();
  }
}

const budgetedStream = (inner: StreamFn, budget: RunBudget): StreamFn => (model, context, options) => {
  budget.beforeRequest();
  return inner(model, context, options);
};

export interface PiBrowserMindOptions {
  /** Replaces the provider transport, for tests with a scripted stream. */
  streamFn?: StreamFn;
  resolveModel?: (selection: BrowserModelSelection) => Promise<Model<Api>>;
}

/** System prompt for a browser agent: identity, instructions and, with memory, Mneme's skill text. */
export const browserSystemPrompt = (input: { agentId: string; name: string; instructions: string; memory: boolean }, mode: MemoryWakeMode): string => [
  `You are ${input.name} (${input.agentId}).`,
  input.instructions,
  ...(input.memory ? [getMemorySkillTextForMode(mode)] : [])
].filter((section) => section.length > 0).join("\n\n");

/**
 * The Pi mind for one allowlisted model: a budgeted browser session per wake
 * thread, with Mneme's awake tools (dream tools in dream sessions) when a
 * memory runtime is given.
 */
export const createPiBrowserMind = (
  selection: BrowserModelSelection,
  options: PiBrowserMindOptions = {}
): BrowserMindFactory<BrowserSessionEvent, PiBrowserTraceModel> => async (input) => {
  const { apiKey, budget, memory } = input;
  const model = await (options.resolveModel ?? resolveBrowserModel)(selection);
  const contextRef: PiMemoryToolContextRef = {};
  const tools = (mode: MemoryWakeMode): AgentTool[] => memory === undefined
    ? []
    : createMemoryAgentTools({ agentId: input.agentId, memory, contextRef, mode }) as unknown as AgentTool[];
  const open = (mode: MemoryWakeMode) => new BudgetedPiBrowserSession(new PiBrowserSession({
    getApiKey: apiKey,
    model,
    streamFn: budgetedStream(options.streamFn ?? streamSimple, budget),
    systemPrompt: browserSystemPrompt({ ...input, memory: memory !== undefined }, mode),
    tools: tools(mode)
  }), budget);
  return {
    provider: model.provider,
    session: open("awake"),
    openDreamSession: async () => open("dream"),
    events: piBrowserEventReader,
    traceModel: { api: model.api, model: model.id, provider: model.provider },
    ...(memory === undefined ? {} : { memoryTools: createMemoryToolBinding(contextRef) })
  };
};
