import type { MemoryPrepareTurnResult, MemoryRuntime } from "@noopolis/mneme";

import type {
  ArtifactSinkPort,
  EntropyPort,
  HashPort,
  MemoryContextReader,
  MemoryToolBindingPort,
  SessionPort,
  TurnCapture,
  TurnEventReader,
  TurnMemoryPrepareTrace,
  TurnRecorderPort,
  TurnToolEvent
} from "./ports.js";
import { disposeSession, selectSessionForWake, type DreamSessionOpener, type SessionSelection } from "./sessionSelection.js";
import type { AgentHandle, AgentStatus, WakeEvent, WakeResult } from "./types.js";
import type { WakeAcceptancePort } from "./wakeAcceptancePort.js";
import type { WakeEnvironmentContextRef } from "./wakeEnvironment.js";
import { formatDreamPrompt, formatWakePrompt, preserveModelFacingWakeIdentity } from "./wakePrompt.js";
import { cloneWakeEvent, WakeDeliveryQueue } from "./wakeQueue.js";
import { formatWorldWakePrompt, worldTurnContext, worldWakeContext, type WorldToolContextRef } from "./worldNudge.js";

export interface TurnLoopOptions<TEvent, TSession extends SessionPort<TEvent>, TModel, TCapability> {
  readonly agentId: string;
  readonly session: TSession;
  readonly openDreamSession: DreamSessionOpener<TSession>;
  /** Opaque home handed to the recorder ports; a virtual path outside Node. */
  readonly runtimeHomePath: string;
  readonly traceModel: TModel;
  readonly acceptance: WakeAcceptancePort<TCapability>;
  readonly recorder: TurnRecorderPort<TModel>;
  readonly events: TurnEventReader<TEvent>;
  readonly entropy: EntropyPort;
  readonly hash: HashPort;
  readonly readMemoryContext: MemoryContextReader;
  readonly artifacts?: ArtifactSinkPort<TEvent>;
  readonly causalRunId?: string;
  readonly memory?: MemoryRuntime;
  readonly memoryTools?: MemoryToolBindingPort;
  readonly wakeEnvironmentContext?: WakeEnvironmentContextRef;
  readonly worldToolContext?: WorldToolContextRef;
}

const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);

/**
 * The runtime-neutral turn loop: one agent, one wake at a time. Every side
 * effect goes through an injected port, so the same loop runs over Node
 * adapters (`src/pi/`) and browser adapters.
 */
export class AgentTurnLoop<TEvent, TSession extends SessionPort<TEvent>, TModel, TCapability> implements AgentHandle {
  readonly id: string;
  private state: AgentStatus["state"] = "idle";
  private lastWakeAt: string | undefined;
  private lastError: string | undefined;
  private readonly wakeDeliveryQueue: WakeDeliveryQueue<TCapability>;

  constructor(private readonly options: TurnLoopOptions<TEvent, TSession, TModel, TCapability>) {
    this.id = options.agentId;
    this.wakeDeliveryQueue = new WakeDeliveryQueue(options.agentId, options.acceptance);
  }

  async wake(event: WakeEvent): Promise<WakeResult> {
    const wakeEvent = cloneWakeEvent(event);
    return this.wakeDeliveryQueue.wake(wakeEvent, (queuedEvent, transition) => this.runWake(queuedEvent, transition));
  }

  private async runWake(event: WakeEvent, transitionToInvoking?: () => Promise<TCapability>): Promise<WakeResult> {
    const options = this.options;
    const startedAt = new Date();
    const startedAtMs = Date.now();
    const chunks: string[] = [];
    const tools: TurnToolEvent[] = [];
    let enginePromptMs: number | undefined;
    let memoryPrepare: TurnMemoryPrepareTrace | undefined;
    let selectedSession: SessionSelection<TSession> | undefined;
    let sessionCaptureAttempted = false;
    let unsubscribe: (() => void) | undefined;
    let stage = "select_session";
    let prepared: MemoryPrepareTurnResult | undefined;
    this.state = "running";
    this.lastWakeAt = new Date().toISOString();
    this.lastError = undefined;
    const memoryContext = options.readMemoryContext({
      kind: event.kind,
      id: event.id,
      from: event.from,
      text: event.text,
      context: event.context
    });
    const worldContext = options.worldToolContext === undefined
      ? undefined
      : worldWakeContext(event, options.hash);
    const surface = options.worldToolContext?.surface;
    // A verbs wake carries the world's own text (where, rules, people, things); a raw nudge body never reaches the model.
    const showsWakeText = (event.kind === "message" && event.delivery !== undefined && event.transportText !== undefined)
      || (surface === "verbs" && worldTurnContext(event, options.hash) === undefined);
    // With memory, Mneme frames the wake with its own identity header; print it once.
    const wakeBody = options.memory === undefined ? formatWakePrompt(event) : event.text;
    const safeWakeText = worldContext === undefined
      ? event.text
      : showsWakeText
        ? `${formatWorldWakePrompt(worldContext, surface)}\n\n${wakeBody}`
        : formatWorldWakePrompt(worldContext, surface);
    const capture: TurnCapture<TEvent> | undefined = options.artifacts?.begin({ event, worldContext });
    const request = {
      eventId: /^(simfile|moltnet|mneme|daimon):.+$/u.test(event.id) ? event.id : `daimon:${event.id}`,
      kind: event.kind,
      text: safeWakeText,
      from: event.from,
      context: memoryContext
    };
    let promptText = worldContext === undefined ? formatWakePrompt(event) : safeWakeText;
    const trace = (fields: { status: "completed" | "failed"; outputText: string; error?: { message: string; stage: string } }) => options.recorder.persistTrace({
      agentId: this.id,
      enginePromptMs,
      ...(fields.error === undefined ? {} : { error: fields.error }),
      event,
      memoryPrepare,
      memoryEnabled: Boolean(options.memory),
      model: options.traceModel,
      outputText: fields.outputText,
      promptText,
      runtimeHomePath: options.runtimeHomePath,
      session: selectedSession,
      startedAt,
      status: fields.status,
      tools,
      totalMs: Date.now() - startedAtMs,
      ...(options.worldToolContext === undefined ? {} : { worldContextBound: worldContext !== undefined })
    });
    const persistCapture = (status: "completed" | "failed", includeSessionCapture: boolean) => capture?.persist({
      completedAt: new Date(),
      includeSessionCapture,
      promptText,
      startedAt,
      status,
      totalMs: Date.now() - startedAtMs
    });
    try {
      if (options.wakeEnvironmentContext !== undefined) {
        options.wakeEnvironmentContext.current = event.id;
        options.wakeEnvironmentContext.spokeFor = undefined;
      }
      if (options.worldToolContext !== undefined) options.worldToolContext.current = worldContext;
      selectedSession = await selectSessionForWake({
        agentId: this.id,
        entropy: options.entropy,
        event,
        memoryContext,
        openDreamSession: options.openDreamSession,
        session: options.session
      });
      capture?.attach();
      unsubscribe = selectedSession.session.subscribe((sessionEvent) => {
        capture?.observe(sessionEvent);
        const toolEvent = options.events.toolEvent(sessionEvent);
        if (toolEvent !== undefined) tools.push(toolEvent);
        const reply = options.events.replyText(sessionEvent);
        if (reply !== undefined) chunks.push(reply);
      });
      if (options.memory !== undefined) {
        stage = "memory_prepare";
        const memoryStartedAt = Date.now();
        try {
          prepared = await options.memory.prepareTurn(request);
        } catch (error) {
          memoryPrepare = { durationMs: Date.now() - memoryStartedAt, status: "failed" };
          throw error;
        }
        memoryPrepare = { durationMs: Date.now() - memoryStartedAt, prepared, status: "completed" };
        promptText = preserveModelFacingWakeIdentity(prepared.promptText, event, request.eventId);
        options.memoryTools?.bind({
          agentId: this.id,
          memory: options.memory,
          mode: selectedSession.mode,
          observeTool: (toolEvent) => tools.push(toolEvent),
          prepared,
          threadId: selectedSession.threadId,
          wakeId: request.eventId
        });
      }
      if (selectedSession.mode === "dream") {
        promptText = formatDreamPrompt(promptText, selectedSession.threadId);
      }
      stage = "causal_input";
      const turnInput = await options.recorder.stampTurnInputSubmitted({
        runId: options.causalRunId,
        agentId: this.id,
        event,
        prepared,
        promptText,
        runtimeHomePath: options.runtimeHomePath
      });
      stage = "invoking";
      if (transitionToInvoking !== undefined) await transitionToInvoking();
      stage = "engine_prompt";
      const engineStartedAt = Date.now();
      selectedSession.session.bindWake?.(event);
      await selectedSession.session.prompt(promptText, { expandPromptTemplates: false });
      enginePromptMs = Date.now() - engineStartedAt;

      this.state = "idle";
      const outputText = chunks.join("\n").trim();
      stage = "causal_output";
      await options.recorder.stampTurnOutputCompleted({
        runId: options.causalRunId,
        agentId: this.id,
        causeEventId: turnInput.event_id,
        outputText,
        runtimeHomePath: options.runtimeHomePath,
        turnId: event.id
      });
      if (options.memory !== undefined && prepared !== undefined) {
        await options.memory.recordTurn({ principal: prepared.principal, prompt: prepared.packet, request, recall: prepared.recall, result: "completed", outputText, toolEvents: tools })
          .catch((recordError) => { this.lastError = `memory record failed: ${errorMessage(recordError)}`; });
      }
      await trace({ status: "completed", outputText });
      sessionCaptureAttempted = true;
      await persistCapture("completed", true);
      // An agent with a mounted `moltnet_send` tool has exactly one
      // legitimate publication channel; its terminal text is always a
      // private note to the runtime (whether it spoke, stayed silent, or
      // narrated a failure back as its reply), never the bridge's
      // terminal-text fallback (moltnet/internal/bridge/daimon/
      // receipt_tracker.go), which is reserved for agents with no send tool
      // at all. `outputText` itself stays intact for the turn trace and
      // memory record above.
      const hasSendCapability = options.wakeEnvironmentContext?.hasSendCapability === true;
      return { agentId: this.id, text: hasSendCapability ? "" : outputText, durationMs: Date.now() - startedAtMs };
    } catch (error) {
      this.state = "failed";
      const message = errorMessage(error);
      this.lastError = message;
      if (memoryPrepare === undefined && options.memory !== undefined) {
        memoryPrepare = { prepared, status: "failed" };
      }
      await trace({ status: "failed", outputText: chunks.join("\n").trim(), error: { message, stage } }).catch(() => undefined);
      if (options.memory !== undefined && prepared !== undefined) {
        await options.memory.recordTurn({ principal: prepared.principal, prompt: prepared.packet, request, recall: prepared.recall, result: "failed", error: message, outputText: chunks.join("\n").trim(), toolEvents: tools }).catch(() => undefined);
      }
      const includeSessionCapture = !sessionCaptureAttempted && selectedSession !== undefined;
      sessionCaptureAttempted ||= includeSessionCapture;
      await persistCapture("failed", includeSessionCapture);
      throw error;
    } finally {
      selectedSession?.session.bindWake?.();
      if (options.wakeEnvironmentContext !== undefined) {
        options.wakeEnvironmentContext.current = undefined;
        options.wakeEnvironmentContext.spokeFor = undefined;
      }
      options.memoryTools?.release();
      if (options.worldToolContext) options.worldToolContext.current = undefined;
      capture?.release();
      unsubscribe?.();
      if (selectedSession?.disposeAfterWake) selectedSession.session.dispose();
    }
  }

  status(): AgentStatus {
    return { agentId: this.id, state: this.state, lastWakeAt: this.lastWakeAt, lastError: this.lastError };
  }

  async stop(): Promise<void> {
    // CLI-backed sessions may own a process group, while native Pi remains
    // source-compatible through the synchronous dispose() hook.
    await disposeSession(this.options.session);
    this.state = "stopped";
  }
}
