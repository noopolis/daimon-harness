import type { ArtifactSinkPort, MemoryToolBindingPort } from "../core/index.js";

import { createTrustedPiMemoryToolContext, type PiMemoryToolContextRef } from "./memoryTools.js";
import type { PiSession, PiSessionEvent } from "./piAgentWakeSupport.js";
import { persistPiTurnArtifacts } from "./piAgentWakeSupport.js";
import {
  capturePiRawTrainingEvent,
  createPiRawTrainingCapture,
  type PiRawTrainingCapture,
  type PiRawTrainingCaptureOptions,
  type PiRawTrainingCaptureRef,
} from "./rawTrainingCapture.js";
import type { PiTurnTraceModel } from "./turnTrace.js";
import {
  capturePiWorldTrajectoryEvent,
  createPiWorldTrajectoryCapture,
  type PiWorldTrajectoryIdentity,
} from "./worldTrajectory.js";

/** Node artifact sink: raw training captures and world trajectories on disk. */
export const createPiArtifactSink = (input: {
  agentId: string;
  model: PiTurnTraceModel;
  piSessionForRawCapture?: PiSession;
  rawTrainingCaptureOptions?: PiRawTrainingCaptureOptions;
  rawTrainingCaptureRef?: PiRawTrainingCaptureRef;
  runtimeHomePath: string;
  worldTrajectoryIdentity?: PiWorldTrajectoryIdentity;
}): ArtifactSinkPort<PiSessionEvent> => ({
  begin: ({ event, worldContext }) => {
    const worldTrajectory = worldContext?.decisionToken === undefined
      ? undefined
      : createPiWorldTrajectoryCapture();
    let rawTrainingCapture: PiRawTrainingCapture | undefined;
    return {
      attach: () => {
        if (input.rawTrainingCaptureRef === undefined || input.rawTrainingCaptureOptions === undefined) return;
        rawTrainingCapture = createPiRawTrainingCapture();
        input.rawTrainingCaptureRef.current = rawTrainingCapture;
      },
      observe: (sessionEvent) => {
        if (rawTrainingCapture !== undefined) capturePiRawTrainingEvent(rawTrainingCapture, sessionEvent);
        if (worldTrajectory !== undefined) capturePiWorldTrajectoryEvent(worldTrajectory, sessionEvent);
      },
      persist: (turn) => persistPiTurnArtifacts({
        agentId: input.agentId,
        completedAt: turn.completedAt,
        model: input.model,
        piSessionForRawCapture: turn.includeSessionCapture ? input.piSessionForRawCapture : undefined,
        promptText: turn.promptText,
        rawTrainingCapture: turn.includeSessionCapture ? rawTrainingCapture : undefined,
        rawTrainingCaptureOptions: turn.includeSessionCapture ? input.rawTrainingCaptureOptions : undefined,
        runtimeHomePath: input.runtimeHomePath,
        startedAt: turn.startedAt,
        status: turn.status,
        totalMs: turn.totalMs,
        turnId: event.id,
        worldContext,
        worldTrajectory,
        worldTrajectoryIdentity: input.worldTrajectoryIdentity,
      }),
      release: () => {
        if (input.rawTrainingCaptureRef) input.rawTrainingCaptureRef.current = undefined;
      },
    };
  },
});

/** Binds trusted per-turn Mneme context into the Pi memory tools' shared ref. */
export const createPiMemoryToolBinding = (ref: PiMemoryToolContextRef): MemoryToolBindingPort => ({
  bind: (input) => {
    ref.observeTool = input.observeTool;
    ref.current = createTrustedPiMemoryToolContext({
      agentId: input.agentId,
      memory: input.memory,
      mode: input.mode,
      prepared: input.prepared,
      threadId: input.threadId,
      wakeId: input.wakeId,
    });
  },
  release: () => {
    ref.current = undefined;
    ref.observeTool = undefined;
  },
});
