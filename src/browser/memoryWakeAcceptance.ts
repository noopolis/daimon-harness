import { WakeAcceptanceError, type WakeAcceptancePort, type WakeEvent } from "../core/index.js";

import { sha256Hex } from "./sha256.js";

type DeliveryState = "accepted" | "invoking" | "completed" | "incomplete";

/**
 * At-most-once acceptance for one worker's lifetime. A completed delivery
 * replays; one that reached the model and then failed is refused, never run
 * twice. A closed tab discards it (the plan's simplest answer to open
 * question 5).
 */
export const memoryWakeAcceptance = (): WakeAcceptancePort<string> => {
  const deliveries = new Map<string, { digest: string; state: DeliveryState; invoked: boolean }>();
  const candidateFromDelivery = (event: WakeEvent) => ({
    identity: event.delivery?.eventId ?? event.id,
    digest: sha256Hex(`${event.delivery?.sender ?? ""}\0${event.delivery?.target ?? ""}\0${event.text}`)
  });
  const move = (identity: string, state: DeliveryState): void => {
    const entry = deliveries.get(identity);
    if (entry === undefined) throw new WakeAcceptanceError("wake_acceptance_store_corrupt");
    entry.state = state;
    if (state === "invoking") entry.invoked = true;
  };
  return {
    candidateFromDelivery,
    begin: async (event) => {
      const candidate = candidateFromDelivery(event);
      const entry = deliveries.get(candidate.identity);
      if (entry !== undefined && entry.digest !== candidate.digest) throw new WakeAcceptanceError("wake_delivery_conflict");
      if (entry?.state === "completed") return { mode: "replay" };
      if (entry?.invoked === true) throw new WakeAcceptanceError("wake_delivery_incomplete");
      deliveries.set(candidate.identity, { digest: candidate.digest, state: "accepted", invoked: false });
      return { mode: "run", capability: candidate.identity };
    },
    markInvoking: async (identity) => { move(identity, "invoking"); return identity; },
    markCompleted: async (identity) => { move(identity, "completed"); },
    markIncomplete: async (identity) => { move(identity, "incomplete"); }
  };
};
