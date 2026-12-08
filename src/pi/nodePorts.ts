import { createHash, randomBytes } from "node:crypto";

import type { EntropyPort, HashPort } from "../core/index.js";

/** Node adapter for the core hash port, using `node:crypto`. */
export const nodeHash: HashPort = Object.freeze({
  sha256Hex: (text: string): string => createHash("sha256").update(text).digest("hex")
});

/** Node adapter for the core entropy port, using `node:crypto`. */
export const nodeEntropy: EntropyPort = Object.freeze({
  randomHex: (bytes: number): string => randomBytes(bytes).toString("hex")
});
