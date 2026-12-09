import { readFile } from "node:fs/promises";

import type { ArtifactSinkPort } from "../core/index.js";

import { createMemoryToolBinding } from "./memoryToolSpecs.js";
import type { PiSession, PiSessionEvent } from "./piAgentWakeSupport.js";
import { nodeHash } from "./nodePorts.js";
import { nodeRuntimeHomeFiles } from "./nodeRuntimeHomeFiles.js";
import type { PiRawTrainingCaptureOptions, PiRawTrainingCaptureRef } from "./rawTrainingCapture.js";
import { createPiArtifactSink, type PiRawTrainingSource } from "./turnArtifacts.js";
import type { PiTurnTraceModel } from "./turnTrace.js";
import type { PiWorldTrajectoryIdentity } from "./worldTrajectory.js";

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Pi's persisted native session: its identity and the SessionManager file, read after the turn. */
export const nodeRawTrainingSource = (session: PiSession): PiRawTrainingSource => ({
  identity: () => ({ model: session.model, sessionId: session.sessionId, thinkingLevel: session.thinkingLevel }),
  nativeSession: async () => {
    if (session.sessionFile === undefined) {
      throw new Error("Pi raw training capture requires a persisted native session");
    }
    return utf8.decode(await readFile(session.sessionFile));
  }
});

/** Node artifact sink: raw training captures and world trajectories under the runtime home on disk. */
export const createNodePiArtifactSink = (input: {
  agentId: string;
  model: PiTurnTraceModel;
  piSessionForRawCapture?: PiSession;
  rawTrainingCaptureOptions?: PiRawTrainingCaptureOptions;
  rawTrainingCaptureRef?: PiRawTrainingCaptureRef;
  runtimeHomePath: string;
  worldTrajectoryIdentity?: PiWorldTrajectoryIdentity;
}): ArtifactSinkPort<PiSessionEvent> => createPiArtifactSink<PiSessionEvent>({
  agentId: input.agentId,
  files: nodeRuntimeHomeFiles(input.runtimeHomePath),
  hash: nodeHash,
  model: input.model,
  ...(input.rawTrainingCaptureRef === undefined || input.rawTrainingCaptureOptions === undefined || input.piSessionForRawCapture === undefined
    ? {}
    : {
      rawTraining: {
        options: input.rawTrainingCaptureOptions,
        ref: input.rawTrainingCaptureRef,
        source: nodeRawTrainingSource(input.piSessionForRawCapture)
      }
    }),
  ...(input.worldTrajectoryIdentity === undefined ? {} : { worldTrajectoryIdentity: input.worldTrajectoryIdentity })
});

/** Binds trusted per-turn Mneme context into the Pi memory tools' shared ref. */
export const createPiMemoryToolBinding = createMemoryToolBinding;
