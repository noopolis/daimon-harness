import { readMemoryContext, type MemoryRuntime } from "@noopolis/mneme/core";

import {
  AgentTurnLoop,
  webCryptoEntropy,
  type AgentHandle,
  type AgentHarnessAdapter,
  type AgentStartInput,
  type AgentStatus,
  type MemoryToolBindingPort,
  type SessionPort,
  type TurnEventReader,
  type WakeEvent,
  type WakeResult
} from "../core/index.js";

import type { BrowserKeyVault } from "./keyVault.js";
import { memoryWakeAcceptance } from "./memoryWakeAcceptance.js";
import { RunBudget } from "./runBudget.js";
import { browserHash } from "./sha256.js";
import type { BrowserTurnRecorder } from "./turnRecorder.js";

export interface BrowserMindInput {
  agentId: string;
  name: string;
  instructions: string;
  /** Mneme runtime for this agent; the mind exposes its memory tools when set. */
  memory?: MemoryRuntime;
  /** The session's `getApiKey`. The only path a key takes out of the vault. */
  apiKey: (provider: string) => string | undefined;
  budget: RunBudget;
}

/** One agent's model session, built by a runtime adapter (`src/pi/browser`). */
export interface BrowserMind<TEvent, TModel> {
  provider: string;
  session: SessionPort<TEvent>;
  openDreamSession: (sessionKey: string) => Promise<SessionPort<TEvent>>;
  events: TurnEventReader<TEvent>;
  traceModel: TModel;
  /** Binds the trusted per-turn Mneme context to the mind's memory tools. Required with memory. */
  memoryTools?: MemoryToolBindingPort;
}

export type BrowserMindFactory<TEvent, TModel> = (input: BrowserMindInput) => Promise<BrowserMind<TEvent, TModel>>;

export interface BrowserHarnessOptions<TEvent, TModel> {
  createMind: BrowserMindFactory<TEvent, TModel>;
  vault: BrowserKeyVault;
  recorder: BrowserTurnRecorder<TModel>;
  budget?: RunBudget;
  /** Mneme runtime over a browser ledger (`@noopolis/mneme/browser`). */
  memory?: MemoryRuntime;
}

class BrowserAgentHandle<TEvent, TModel> implements AgentHandle {
  constructor(
    readonly id: string,
    private readonly loop: AgentTurnLoop<TEvent, SessionPort<TEvent>, TModel, string>,
    private readonly provider: string,
    private readonly vault: BrowserKeyVault,
    private readonly budget: RunBudget
  ) {}

  async wake(event: WakeEvent): Promise<WakeResult> {
    try {
      if (!this.vault.has(this.provider)) throw new Error(`no key for provider ${this.provider}`);
      this.budget.beginTurn();
      return await this.loop.wake(event);
    } catch (error) {
      const redacted = new Error(this.vault.redact(error instanceof Error ? error.message : error));
      redacted.name = error instanceof Error ? error.name : "Error";
      throw redacted;
    }
  }

  status(): AgentStatus {
    const status = this.loop.status();
    return status.lastError === undefined ? status : { ...status, lastError: this.vault.redact(status.lastError) };
  }

  stop(): Promise<void> {
    return this.loop.stop();
  }
}

/**
 * Starts one browser agent over the runtime-neutral turn loop. Knows one
 * agent at a time and nothing about teams. Errors and status leave through
 * `vault.redact`; spend goes through the run budget.
 */
export class BrowserHarnessAdapter<TEvent, TModel> implements AgentHarnessAdapter {
  readonly budget: RunBudget;

  constructor(private readonly options: BrowserHarnessOptions<TEvent, TModel>) {
    this.budget = options.budget ?? new RunBudget();
  }

  async startAgent(input: AgentStartInput): Promise<AgentHandle> {
    const { vault, recorder } = this.options;
    const mind = await this.options.createMind({
      agentId: input.id,
      name: input.name,
      instructions: input.instructions,
      ...(this.options.memory === undefined ? {} : { memory: this.options.memory }),
      apiKey: (provider) => vault.apiKey(provider),
      budget: this.budget
    });
    if (this.options.memory !== undefined && mind.memoryTools === undefined) {
      throw new Error("the browser mind exposes no memory tool binding for the configured memory");
    }
    const loop = new AgentTurnLoop<TEvent, SessionPort<TEvent>, TModel, string>({
      acceptance: memoryWakeAcceptance(),
      agentId: input.id,
      ...(input.causalRunId === undefined ? {} : { causalRunId: input.causalRunId }),
      entropy: webCryptoEntropy,
      events: mind.events,
      hash: browserHash,
      openDreamSession: mind.openDreamSession,
      readMemoryContext,
      ...(this.options.memory === undefined ? {} : { memory: this.options.memory, memoryTools: mind.memoryTools }),
      recorder,
      runtimeHomePath: input.runtimeHomePath,
      session: mind.session,
      traceModel: mind.traceModel
    });
    return new BrowserAgentHandle(input.id, loop, mind.provider, vault, this.budget);
  }
}
