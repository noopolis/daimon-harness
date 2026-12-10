import { AgentTurnLoop, type AgentHandle, type AgentStatus, type TurnTraceInput, type WakeEvent, type WakeResult } from "../core/index.js";
import type { PiMemoryToolContextRef } from "./memoryTools.js";
import { nodeEntropy, nodeHash } from "./nodePorts.js";
import { stampTurnInputSubmitted, stampTurnOutputCompleted } from "./turnCausal.js";
import { WakeAcceptanceStore, type WakeAcceptanceCapability, type WakeAcceptanceStoreLike } from "./wakeAcceptance.js";
import { persistPiTurnTrace, type PiTurnTraceModel } from "./turnTrace.js";
import { nodeRuntimeHomeFiles } from "./nodeRuntimeHomeFiles.js";
import type { PiRawTrainingCaptureOptions, PiRawTrainingCaptureRef } from "./rawTrainingCapture.js";
import type { PiWorldToolContextRef } from "./worldNudge.js";
import type { PiWorldTrajectoryIdentity } from "./worldTrajectory.js";
import { piTurnEventReader } from "./piAgentWakeSupport.js";
import { createDreamSessionDirectory } from "./wakeModes.js";
import type { PiNativeSessionCreator, PiSession, PiSessionCreator, PiSessionEvent, PiSessionLike, PiWakeEnvironmentContextRef } from "./piAgentWakeSupport.js";
import { createNodePiArtifactSink, createPiMemoryToolBinding } from "./piTurnPorts.js";
import { readMemoryContext, type MemoryRuntime } from "@noopolis/mneme";
export type { PiSession, PiSessionLike, PiSessionCreator, PiNativeSessionCreator } from "./piAgentWakeSupport.js";
export type WakeAcceptanceInput = { runWake?: typeof stampTurnInputSubmitted; completeTurn?: typeof stampTurnOutputCompleted; traceTurn?: (input: TurnTraceInput<PiTurnTraceModel>) => Promise<void>; createWakeAcceptance?: (runtimeHomePath: string, agentId: string) => WakeAcceptanceStoreLike; causalRunId?: string; };
/**
 * Node adapter over the core turn loop: binds Pi sessions, file-backed wake
 * acceptance, JSONL causal stamps and turn traces, and on-disk captures.
 */
export class PiAgentHandle implements AgentHandle {
  private readonly loop: AgentTurnLoop<PiSessionEvent, PiSessionLike, PiTurnTraceModel, WakeAcceptanceCapability>;
  constructor(
    id: string,
    session: PiSession,
    createSession: PiNativeSessionCreator,
    runtimeHomePath: string,
    traceModel: PiTurnTraceModel,
    memory?: MemoryRuntime,
    memoryToolContext?: PiMemoryToolContextRef,
    dependencies?: WakeAcceptanceInput,
    worldToolContext?: PiWorldToolContextRef,
    rawTrainingCaptureRef?: PiRawTrainingCaptureRef,
    rawTrainingCaptureOptions?: PiRawTrainingCaptureOptions,
    worldTrajectoryIdentity?: PiWorldTrajectoryIdentity,
    rawTrainingCaptureSession?: PiSession,
    wakeEnvironmentContext?: PiWakeEnvironmentContextRef
  );
  constructor(
    id: string,
    session: PiSessionLike,
    createSession: PiSessionCreator,
    runtimeHomePath: string,
    traceModel: PiTurnTraceModel,
    memory?: MemoryRuntime,
    memoryToolContext?: PiMemoryToolContextRef,
    dependencies?: WakeAcceptanceInput,
    worldToolContext?: PiWorldToolContextRef,
    rawTrainingCaptureRef?: never,
    rawTrainingCaptureOptions?: never,
    worldTrajectoryIdentity?: PiWorldTrajectoryIdentity,
    rawTrainingCaptureSession?: never,
    wakeEnvironmentContext?: PiWakeEnvironmentContextRef
  );
  constructor(
    readonly id: string,
    session: PiSessionLike,
    createSession: PiSessionCreator,
    runtimeHomePath: string,
    traceModel: PiTurnTraceModel,
    memory?: MemoryRuntime,
    memoryToolContext?: PiMemoryToolContextRef,
    dependencies: WakeAcceptanceInput = {},
    worldToolContext?: PiWorldToolContextRef,
    rawTrainingCaptureRef?: PiRawTrainingCaptureRef,
    rawTrainingCaptureOptions?: PiRawTrainingCaptureOptions,
    worldTrajectoryIdentity?: PiWorldTrajectoryIdentity,
    piSessionForRawCapture?: PiSession,
    wakeEnvironmentContext?: PiWakeEnvironmentContextRef
  ) {
    const causalRunId = dependencies.causalRunId;
    const acceptance = dependencies.createWakeAcceptance?.(runtimeHomePath, id) ?? new WakeAcceptanceStore(runtimeHomePath, id, undefined, causalRunId);
    this.loop = new AgentTurnLoop({
      acceptance,
      agentId: id,
      artifacts: createNodePiArtifactSink({ agentId: id, model: traceModel, piSessionForRawCapture, rawTrainingCaptureOptions, rawTrainingCaptureRef, runtimeHomePath, worldTrajectoryIdentity }),
      causalRunId,
      entropy: nodeEntropy,
      events: piTurnEventReader,
      hash: nodeHash,
      memory,
      memoryTools: memoryToolContext === undefined ? undefined : createPiMemoryToolBinding(memoryToolContext),
      openDreamSession: (sessionKey) => createSession("dream", createDreamSessionDirectory(runtimeHomePath, sessionKey)),
      readMemoryContext,
      recorder: {
        persistTrace: dependencies.traceTurn ?? ((trace) => persistPiTurnTrace(trace, nodeRuntimeHomeFiles(trace.runtimeHomePath), nodeHash)),
        stampTurnInputSubmitted: dependencies.runWake ?? stampTurnInputSubmitted,
        stampTurnOutputCompleted: dependencies.completeTurn ?? stampTurnOutputCompleted
      },
      runtimeHomePath,
      session,
      traceModel,
      wakeEnvironmentContext,
      worldToolContext
    });
  }
  wake(event: WakeEvent): Promise<WakeResult> {
    return this.loop.wake(event);
  }
  status(): AgentStatus {
    return this.loop.status();
  }
  stop(): Promise<void> {
    return this.loop.stop();
  }
}
