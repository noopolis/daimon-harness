import type { MemoryWakeMode, WakeMemoryContext } from "@noopolis/mneme";

import type { EntropyPort, SessionPort } from "./ports.js";
import type { WakeEvent } from "./types.js";
import { createAwakeThreadId, createDreamSessionKey, createDreamThreadId } from "./wakeModes.js";

export interface SessionSelection<TSession> {
  disposeAfterWake: boolean;
  mode: MemoryWakeMode;
  session: TSession;
  threadId: string;
}

/** Opens a fresh one-off dream session for a session key. */
export type DreamSessionOpener<TSession> = (sessionKey: string) => Promise<TSession>;

export const selectSessionForWake = async <TSession>(input: {
  agentId: string;
  entropy: EntropyPort;
  event: WakeEvent;
  memoryContext: WakeMemoryContext;
  openDreamSession: DreamSessionOpener<TSession>;
  session: TSession;
}): Promise<SessionSelection<TSession>> => {
  if (input.event.kind !== "dream") {
    return {
      disposeAfterWake: false,
      mode: "awake",
      session: input.session,
      threadId: createAwakeThreadId(input.memoryContext, input.agentId),
    };
  }
  const sessionKey = createDreamSessionKey(input.event, input.entropy);
  return {
    disposeAfterWake: true,
    mode: "dream",
    session: await input.openDreamSession(sessionKey),
    threadId: createDreamThreadId(sessionKey),
  };
};

export async function disposeSession(session: Pick<SessionPort, "dispose" | "disposeAsync">): Promise<void> {
  await Promise.resolve(session.dispose());
  await session.disposeAsync?.();
}
