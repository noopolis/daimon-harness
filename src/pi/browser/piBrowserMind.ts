import type { StreamFn } from "@earendil-works/pi-agent-core/base";
import { streamSimple, type Api, type Model } from "@earendil-works/pi-ai/base";

import type { BrowserMindFactory, BrowserModelSelection, RunBudget } from "../../browser/index.js";
import type { SessionPort, TurnEventReader, TurnPromptOptions } from "../../core/index.js";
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

/** The Pi mind for one allowlisted model: a budgeted browser session per wake thread. */
export const createPiBrowserMind = (
  selection: BrowserModelSelection,
  options: PiBrowserMindOptions = {}
): BrowserMindFactory<BrowserSessionEvent, PiBrowserTraceModel> => async ({ apiKey, budget, instructions }) => {
  const model = await (options.resolveModel ?? resolveBrowserModel)(selection);
  const open = () => new BudgetedPiBrowserSession(new PiBrowserSession({
    getApiKey: apiKey,
    model,
    streamFn: budgetedStream(options.streamFn ?? streamSimple, budget),
    systemPrompt: instructions
  }), budget);
  return {
    provider: model.provider,
    session: open(),
    openDreamSession: async () => open(),
    events: piBrowserEventReader,
    traceModel: { api: model.api, model: model.id, provider: model.provider }
  };
};
