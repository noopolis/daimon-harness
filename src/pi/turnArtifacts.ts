import type { ArtifactSinkPort, HashPort, RuntimeHomeFilesPort } from "../core/index.js";

import {
  capturePiRawTrainingEvent,
  createPiRawTrainingCapture,
  persistPiRawTrainingCapture,
  type PiRawTrainingCapture,
  type PiRawTrainingCaptureOptions,
  type PiRawTrainingCaptureRef,
  type PiRawTrainingSessionIdentity
} from "./rawTrainingCapture.js";
import type { PiTurnTraceModel } from "./turnTrace.js";
import {
  capturePiWorldTrajectoryEvent,
  createPiWorldTrajectoryCapture,
  persistPiWorldTrajectory,
  type PiWorldTrajectoryIdentity
} from "./worldTrajectory.js";

/** The session a raw capture reads after the turn: its identity and Pi's JSONL session file. */
export interface PiRawTrainingSource {
  identity(): PiRawTrainingSessionIdentity;
  nativeSession(): Promise<string>;
}

export interface PiRawTrainingSetup {
  options: PiRawTrainingCaptureOptions;
  /** Bound to the session's provider-payload seam with `bindPiRawTrainingCapture`. */
  ref: PiRawTrainingCaptureRef;
  source: PiRawTrainingSource;
}

export interface PiArtifactSinkInput {
  agentId: string;
  files: RuntimeHomeFilesPort;
  hash: HashPort;
  model: PiTurnTraceModel;
  rawTraining?: PiRawTrainingSetup;
  worldTrajectoryIdentity?: PiWorldTrajectoryIdentity;
}

/**
 * Per-turn raw training captures and world trajectories, written through the
 * runtime-home files port. Node and the browser share this sink; only the
 * port, the hash and the raw-capture source differ.
 */
export const createPiArtifactSink = <TEvent>(input: PiArtifactSinkInput): ArtifactSinkPort<TEvent> => ({
  begin: ({ event, worldContext }) => {
    const worldTrajectory = worldContext?.decisionToken === undefined
      ? undefined
      : createPiWorldTrajectoryCapture(input.worldTrajectoryIdentity?.surface === "verbs");
    let rawTrainingCapture: PiRawTrainingCapture | undefined;
    return {
      attach: () => {
        if (input.rawTraining === undefined) return;
        rawTrainingCapture = createPiRawTrainingCapture();
        input.rawTraining.ref.current = rawTrainingCapture;
      },
      observe: (sessionEvent) => {
        if (rawTrainingCapture !== undefined) capturePiRawTrainingEvent(rawTrainingCapture, sessionEvent);
        if (worldTrajectory !== undefined) capturePiWorldTrajectoryEvent(worldTrajectory, sessionEvent);
      },
      persist: async (turn) => {
        const raw = turn.includeSessionCapture ? input.rawTraining : undefined;
        if (raw !== undefined && rawTrainingCapture !== undefined) {
          await persistPiRawTrainingCapture({
            agentId: input.agentId,
            capture: rawTrainingCapture,
            completedAt: turn.completedAt,
            files: input.files,
            hash: input.hash,
            nativeSession: await raw.source.nativeSession(),
            options: raw.options,
            session: raw.source.identity(),
            startedAt: turn.startedAt,
            status: turn.status,
            totalMs: turn.totalMs,
            turnId: event.id,
            world: worldContext
          });
        }
        if (worldContext !== undefined && worldTrajectory !== undefined && input.worldTrajectoryIdentity !== undefined) {
          await persistPiWorldTrajectory({
            agentId: input.agentId,
            capture: worldTrajectory,
            completedAt: turn.completedAt,
            context: worldContext,
            files: input.files,
            hash: input.hash,
            instructions: input.worldTrajectoryIdentity.instructions,
            model: input.model,
            promptText: turn.promptText,
            startedAt: turn.startedAt,
            status: turn.status,
            thinkingLevel: input.worldTrajectoryIdentity.thinkingLevel,
            totalMs: turn.totalMs,
            turnId: event.id
          });
        }
      },
      release: () => {
        if (input.rawTraining !== undefined) input.rawTraining.ref.current = undefined;
      }
    };
  }
});
