import type { WakeEvent } from "./types.js";

export type WakeAcceptanceSafeErrorCode =
  | "wake_delivery_conflict"
  | "wake_delivery_incomplete"
  | "wake_acceptance_store_corrupt"
  | "wake_delivery_invalid";

export class WakeAcceptanceError extends Error {
  constructor(readonly code: WakeAcceptanceSafeErrorCode) {
    super(code);
    this.name = "WakeAcceptanceError";
  }
}

export type WakeAdmission<TCapability> =
  | { mode: "replay" }
  | { mode: "run"; capability: TCapability };

/**
 * Durable at-most-once acceptance for authenticated deliveries. The Node
 * adapter is `WakeAcceptanceStore` (`src/pi/wakeAcceptance.ts`); a browser
 * adapter can keep the same state in IndexedDB or in memory.
 */
export interface WakeAcceptancePort<TCapability> {
  candidateFromDelivery(event: WakeEvent): { readonly identity: string; readonly digest: string };
  begin(event: WakeEvent): Promise<WakeAdmission<TCapability>>;
  markInvoking(capability: TCapability): Promise<TCapability>;
  markCompleted(capability: TCapability): Promise<void>;
  markIncomplete(capability: TCapability): Promise<void>;
}
