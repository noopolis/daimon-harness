import type { MemoryWakeMode, WakeMemoryContext } from "@noopolis/mneme";

import type { EntropyPort } from "./ports.js";
import type { WakeEvent } from "./types.js";

/** Browser-safe entropy from WebCrypto (Node 22+ and browsers). */
export const webCryptoEntropy: EntropyPort = Object.freeze({
  randomHex: (bytes: number): string =>
    Array.from(globalThis.crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
      byte.toString(16).padStart(2, "0")).join("")
});

export const wakeModeForEvent = (event: WakeEvent): MemoryWakeMode =>
  event.kind === "dream" ? "dream" : "awake";

export const createAwakeThreadId = (memoryContext: WakeMemoryContext, agentId: string): string =>
  `${memoryContext.networkId ?? "local"}:${memoryContext.roomId ?? memoryContext.from ?? agentId}`;

export const createDreamSessionKey = (event: WakeEvent, entropy: EntropyPort): string =>
  `${safeSessionPart(event.id)}-${entropy.randomHex(4)}`;

export const createDreamThreadId = (sessionKey: string): string => `dream:${sessionKey}`;

const safeSessionPart = (value: string): string => {
  const normalized = value.trim().replace(/[^A-Za-z0-9_.-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (normalized || "wake").slice(0, 80);
};
