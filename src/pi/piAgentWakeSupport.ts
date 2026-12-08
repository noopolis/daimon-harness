import type { createAgentSession } from "@earendil-works/pi-coding-agent";
import type { WakeMemoryContext, MemoryWakeMode } from "@noopolis/mneme";

import {
  cloneWakeEvent,
  disposeSession,
  selectSessionForWake,
  WakeDeliveryQueue,
  type SessionSelection,
  type TurnEventReader,
  type WakeEnvironmentContextRef,
  type WakeEvent
} from "../core/index.js";

import {
  capturePiRawTrainingEvent,
  persistPiRawTrainingCapture,
  type PiRawTrainingCapture,
  type PiRawTrainingCaptureOptions,
} from "./rawTrainingCapture.js";
import {
  summarizeSessionEvent,
  type PiTurnTraceModel,
  type PiTurnTraceToolEvent,
} from "./turnTrace.js";
import { nodeEntropy } from "./nodePorts.js";
import { createDreamSessionDirectory } from "./wakeModes.js";
import type { PiWorldTurnContext } from "./worldNudge.js";
import type { WakeAcceptanceCapability, WakeAcceptanceStoreLike } from "./wakeAcceptance.js";
import {
  capturePiWorldTrajectoryEvent,
  persistPiWorldTrajectory,
  type PiWorldTrajectoryCapture,
  type PiWorldTrajectoryIdentity,
} from "./worldTrajectory.js";

export type PiSession = Awaited<ReturnType<typeof createAgentSession>>["session"];
export interface PiSessionLike {
  subscribe(listener: Parameters<PiSession["subscribe"]>[0]): () => void;
  prompt(text: string, options?: Parameters<PiSession["prompt"]>[1]): Promise<void>;
  /** Optional per-turn context for isolated CLI child environments. */
  bindWake?(event?: WakeEvent): void;
  /** Kept synchronous for existing Pi session implementations. */
  dispose(): void;
  /** Optional additive hook for sessions that must asynchronously quiesce children. */
  disposeAsync?(): Promise<void>;
}

export type PiWakeEnvironmentContextRef = WakeEnvironmentContextRef;

export async function disposePiSession(session: PiSessionLike): Promise<void> {
  await disposeSession(session);
}
export type PiSessionCreator = (
  mode: MemoryWakeMode,
  sessionDirectory: string,
) => Promise<PiSessionLike>;
export type PiNativeSessionCreator = (
  mode: MemoryWakeMode,
  sessionDirectory: string,
) => Promise<PiSession>;

export type WakeSessionSelection = SessionSelection<PiSessionLike>;

/** Node binding of the core wake queue to the file-backed acceptance store. */
export class PiWakeDeliveryQueue extends WakeDeliveryQueue<WakeAcceptanceCapability> {
  public constructor(agentId: string, acceptance: WakeAcceptanceStoreLike) {
    super(agentId, acceptance);
  }
}

export { cloneWakeEvent };

export const selectPiSessionForWake = (input: {
  agentId: string;
  createSession: PiSessionCreator;
  event: WakeEvent;
  memoryContext: WakeMemoryContext;
  runtimeHomePath: string;
  session: PiSessionLike;
}): Promise<WakeSessionSelection> => selectSessionForWake({
  agentId: input.agentId,
  entropy: nodeEntropy,
  event: input.event,
  memoryContext: input.memoryContext,
  openDreamSession: (sessionKey) => input.createSession(
    "dream",
    createDreamSessionDirectory(input.runtimeHomePath, sessionKey),
  ),
  session: input.session,
});

export type PiSessionEvent = Parameters<Parameters<PiSession["subscribe"]>[0]>[0];

/** Reads reply text and tool summaries out of Pi session events. */
export const piTurnEventReader: TurnEventReader<PiSessionEvent> = Object.freeze({
  replyText: (event: PiSessionEvent): string | undefined => {
    if (event.type !== "turn_end" || !("content" in event.message)) return undefined;
    const { content } = event.message;
    return typeof content === "string"
      ? content
      : content.filter((entry) => entry.type === "text")
        .map((entry) => entry.text).join("");
  },
  toolEvent: (event: PiSessionEvent) => summarizeSessionEvent(event),
});

export const subscribeToPiTurnEvents = (input: {
  chunks: string[];
  rawTrainingCapture?: PiRawTrainingCapture;
  session: PiSessionLike;
  tools: PiTurnTraceToolEvent[];
  worldTrajectory?: PiWorldTrajectoryCapture;
}): (() => void) => {
  const unsubscribe = input.session.subscribe((event) => {
    if (input.rawTrainingCapture !== undefined) {
      capturePiRawTrainingEvent(input.rawTrainingCapture, event);
    }
    if (input.worldTrajectory !== undefined) {
      capturePiWorldTrajectoryEvent(input.worldTrajectory, event);
    }
    const toolEvent = piTurnEventReader.toolEvent(event);
    if (toolEvent !== undefined) input.tools.push(toolEvent);
    const reply = piTurnEventReader.replyText(event);
    if (reply !== undefined) input.chunks.push(reply);
  });
  return unsubscribe;
};

export const persistPiTurnArtifacts = async (input: {
  agentId: string;
  completedAt: Date;
  model: PiTurnTraceModel;
  piSessionForRawCapture?: PiSession;
  promptText: string;
  rawTrainingCapture?: PiRawTrainingCapture;
  rawTrainingCaptureOptions?: PiRawTrainingCaptureOptions;
  runtimeHomePath: string;
  startedAt: Date;
  status: "completed" | "failed";
  totalMs: number;
  turnId: string;
  worldContext?: PiWorldTurnContext;
  worldTrajectory?: PiWorldTrajectoryCapture;
  worldTrajectoryIdentity?: PiWorldTrajectoryIdentity;
}): Promise<void> => {
  if (input.rawTrainingCapture !== undefined
    && input.rawTrainingCaptureOptions !== undefined
    && input.piSessionForRawCapture !== undefined) {
    await persistPiRawTrainingCapture({
      agentId: input.agentId,
      capture: input.rawTrainingCapture,
      completedAt: input.completedAt,
      options: input.rawTrainingCaptureOptions,
      runtimeHomePath: input.runtimeHomePath,
      session: input.piSessionForRawCapture,
      startedAt: input.startedAt,
      status: input.status,
      totalMs: input.totalMs,
      turnId: input.turnId,
      world: input.worldContext,
    });
  }
  if (input.worldContext !== undefined
    && input.worldTrajectory !== undefined
    && input.worldTrajectoryIdentity !== undefined) {
    await persistPiWorldTrajectory({
      agentId: input.agentId,
      capture: input.worldTrajectory,
      completedAt: input.completedAt,
      context: input.worldContext,
      instructions: input.worldTrajectoryIdentity.instructions,
      model: input.model,
      promptText: input.promptText,
      runtimeHomePath: input.runtimeHomePath,
      startedAt: input.startedAt,
      status: input.status,
      thinkingLevel: input.worldTrajectoryIdentity.thinkingLevel,
      totalMs: input.totalMs,
      turnId: input.turnId,
    });
  }
};
