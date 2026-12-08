import { WakeAcceptanceError, type WakeAcceptancePort } from "./wakeAcceptancePort.js";
import type { WakeEvent, WakeResult } from "./types.js";

export type WakeRunner<TCapability> = (
  event: WakeEvent,
  transitionToInvoking?: () => Promise<TCapability>,
) => Promise<WakeResult>;
type QueuedDelivery = { digest: string; promise: Promise<WakeResult> };

/**
 * Serializes one agent's wakes and gives authenticated deliveries
 * at-most-once acceptance through the injected acceptance port.
 */
export class WakeDeliveryQueue<TCapability> {
  private queue: Promise<void> = Promise.resolve();
  private readonly inProgress = new Map<string, QueuedDelivery>();

  public constructor(
    private readonly agentId: string,
    private readonly acceptance: WakeAcceptancePort<TCapability>,
  ) {}

  public async wake(event: WakeEvent, run: WakeRunner<TCapability>): Promise<WakeResult> {
    const candidate = event.delivery === undefined
      ? undefined
      : this.acceptance.candidateFromDelivery(event);
    if (candidate === undefined) return this.enqueue(() => run(event));
    const active = this.inProgress.get(candidate.identity);
    if (active !== undefined) {
      if (active.digest !== candidate.digest) {
        throw new WakeAcceptanceError("wake_delivery_conflict");
      }
      return active.promise;
    }
    const queued = this.enqueue(() => this.runDelivery(event, run));
    const promise = queued.finally(() => {
      if (this.inProgress.get(candidate.identity)?.promise === promise) {
        this.inProgress.delete(candidate.identity);
      }
    });
    this.inProgress.set(candidate.identity, { digest: candidate.digest, promise });
    return promise;
  }

  private enqueue(run: () => Promise<WakeResult>): Promise<WakeResult> {
    const queued = this.queue.then(run, run);
    this.queue = queued.then(() => undefined, () => undefined);
    return queued;
  }

  private async runDelivery(event: WakeEvent, run: WakeRunner<TCapability>): Promise<WakeResult> {
    const admission = await this.acceptance.begin(event);
    if (admission.mode === "replay") {
      return { agentId: this.agentId, text: "", durationMs: 0 };
    }
    let capability = admission.capability;
    try {
      const result = await run(event, async () => {
        capability = await this.acceptance.markInvoking(capability);
        return capability;
      });
      await this.acceptance.markCompleted(capability);
      return result;
    } catch (error) {
      await this.acceptance.markIncomplete(capability).catch(() => undefined);
      throw error;
    }
  }
}

const cloneContext = (context: WakeEvent["context"]): WakeEvent["context"] => ({
  ...context,
  ...(context?.pairPeers === undefined ? {} : { pairPeers: [...context.pairPeers] }),
  ...(context?.artifactPaths === undefined ? {} : { artifactPaths: [...context.artifactPaths] }),
});

export const cloneWakeEvent = (event: WakeEvent): WakeEvent => ({
  ...event,
  ...(event.delivery === undefined ? {} : { delivery: { ...event.delivery } }),
  ...(event.context === undefined ? {} : { context: cloneContext(event.context) }),
});
