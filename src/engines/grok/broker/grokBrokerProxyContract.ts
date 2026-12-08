import type { authorizeGrokBrokerProxyRequest } from "./grokBrokerProxyRequest.js";

/** What the broker proxy and the inference-grant proxy behind it share. */
export type GrokBrokerCredentialAuthority = Readonly<{ accessToken(forceRefresh: boolean): Promise<string>; refreshAfterRejection?(rejectedTokenDigest:string):Promise<string>; markRejected(rejectedTokenDigest?:string): Promise<void>; isStale?(): boolean }>;
export type GrokBrokerUpstream = (request: ReturnType<typeof authorizeGrokBrokerProxyRequest>, signal?: AbortSignal) => Promise<Readonly<{ status: number; headers: Readonly<Record<string, string>>; body: Uint8Array }>>;

/**
 * A refusal the caller must not retry.
 *
 * Every internal refusal used to collapse into one bare 503. Grok treats 503 as
 * transient and blind-retries the same request (observed: 14 retries, ~141k
 * estimated tokens, then `exit 1`), so a policy miss burned a turn's budget and
 * reported itself as an engine crash. Policy refusals now answer 400 with a
 * reason, and only genuinely transient faults keep 503.
 */
export class GrokBrokerProxyRefusal extends Error {
  /**
   * `check` names which body-gate check failed and `detail` is the refused
   * body's content-free shape ({@link grokBrokerProxyBodyShape}); both are for
   * the broker's stderr line, and `check` also rides the 400 body.
   */
  constructor(readonly reason: string, readonly check?: string, readonly detail?: string) { super(`grok broker proxy refused: ${reason}`); }
}
