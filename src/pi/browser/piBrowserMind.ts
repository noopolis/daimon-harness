import type { AgentTool, StreamFn } from "@earendil-works/pi-agent-core/base";
import { streamSimple, type Api, type Model } from "@earendil-works/pi-ai/base";
import { getMemorySkillTextForMode, type MemoryWakeMode } from "@noopolis/mneme/core";

import { browserHash, type BrowserMind, type BrowserMindFactory, type BrowserModelSelection, type RunBudget } from "../../browser/index.js";
import type { MemoryToolBindingPort, RuntimeHomeFilesPort, SessionPort, TurnEventReader, TurnPromptOptions } from "../../core/index.js";
import { createMemoryAgentTools, createMemoryToolBinding, type PiMemoryToolContextRef } from "../memoryToolSpecs.js";
import { bindPiRawTrainingCapture, type PiRawTrainingCaptureOptions, type PiRawTrainingCaptureRef } from "../rawTrainingCapture.js";
import { summarizeSessionEvent, turnEndReplyText } from "../sessionEvents.js";
import { createPiArtifactSink } from "../turnArtifacts.js";
import { persistPiTurnTrace, type PiTurnTraceModel } from "../turnTrace.js";
import { PiBrowserSession, type BrowserSessionEvent } from "./PiBrowserSession.js";
import { resolveBrowserModel } from "./piBrowserModels.js";

/** Browser turns trace the same model identity Node does; a browser key is always an API key. */
export type PiBrowserTraceModel = PiTurnTraceModel;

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
  /**
   * Opt-in private raw training capture (`daimon.pi.raw_training_capture.v2`),
   * written into the runtime home the harness hands the mind, as on Node.
   */
  rawTrainingCapture?: PiRawTrainingCaptureOptions;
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
    tools: tools(mode),
    cwd: `browser:/workspaces/${input.agentId}`
  }), budget);
  return piBrowserMind({
    agentId: input.agentId,
    session: open("awake"),
    openDreamSession: async () => open("dream"),
    ...(input.home === undefined ? {} : { home: input.home }),
    ...(options.rawTrainingCapture === undefined ? {} : { rawTrainingCapture: options.rawTrainingCapture }),
    ...(memory === undefined ? {} : { memoryTools: createMemoryToolBinding(contextRef) })
  });
};

export interface PiBrowserMindInput {
  agentId: string;
  /** The awake session: a `PiBrowserSession`, or one wrapped under a run budget. */
  session: PiBrowserSession | BudgetedPiBrowserSession;
  openDreamSession: (sessionKey: string) => Promise<SessionPort<BrowserSessionEvent>>;
  /** The agent's runtime home. With it the mind writes turn traces and captures exactly as Node does. */
  home?: RuntimeHomeFilesPort;
  /** Opt-in private raw training capture into the home, bound to the awake session. */
  rawTrainingCapture?: PiRawTrainingCaptureOptions;
  memoryTools?: MemoryToolBindingPort;
}

/**
 * The `BrowserMind` over a Pi browser session: Pi's event reader, the Node
 * trace model, and, with a home, `daimon.turn_trace.v1` traces plus the raw
 * training capture and world trajectory sink Node uses.
 */
export const piBrowserMind = (input: PiBrowserMindInput): BrowserMind<BrowserSessionEvent, PiTurnTraceModel> => {
  const inner = input.session instanceof BudgetedPiBrowserSession ? input.session.inner : input.session;
  const { model } = inner.agent.state;
  const traceModel: PiTurnTraceModel = { authMethod: "api_key", model: model.id, provider: model.provider };
  const { home } = input;
  const rawTraining = home === undefined || input.rawTrainingCapture === undefined ? undefined : (() => {
    const ref: PiRawTrainingCaptureRef = {};
    bindPiRawTrainingCapture(inner, ref);
    return { options: input.rawTrainingCapture, ref, source: inner.rawTrainingSource() };
  })();
  return {
    provider: model.provider,
    session: input.session,
    openDreamSession: input.openDreamSession,
    events: piBrowserEventReader,
    traceModel,
    ...(input.memoryTools === undefined ? {} : { memoryTools: input.memoryTools }),
    ...(home === undefined ? {} : {
      persistTrace: (trace) => persistPiTurnTrace(trace, home, browserHash),
      artifacts: createPiArtifactSink<BrowserSessionEvent>({
        agentId: input.agentId,
        files: home,
        hash: browserHash,
        model: traceModel,
        ...(rawTraining === undefined ? {} : { rawTraining })
      })
    })
  };
};
