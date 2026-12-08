import path from "node:path";

import { createDreamSessionKey as coreCreateDreamSessionKey, type WakeEvent } from "../core/index.js";
import { nodeEntropy } from "./nodePorts.js";

export {
  createAwakeThreadId,
  createDreamThreadId,
  formatDreamPrompt,
  wakeModeForEvent
} from "../core/index.js";

export const createDreamSessionKey = (event: WakeEvent): string =>
  coreCreateDreamSessionKey(event, nodeEntropy);

export const createDreamSessionDirectory = (runtimeHomePath: string, sessionKey: string): string =>
  path.join(runtimeHomePath, "sessions", "dream", sessionKey);
