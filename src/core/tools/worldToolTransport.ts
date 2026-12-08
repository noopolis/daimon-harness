import type { WorldBinding, WorldFetch } from "./worldToolTypes.js";

export const WORLD_TOOL_LIMITS = Object.freeze({
  requestBytes: 64 * 1024,
  responseBytes: 1024 * 1024,
  timeoutMs: 5_000
});

export type WorldToolErrorCode =
  | "world_auth_unavailable"
  | "world_request_cancelled"
  | "world_request_denied"
  | "world_request_invalid"
  | "world_request_rejected"
  | "world_request_timeout"
  | "world_response_invalid"
  | "world_transport_unavailable";

const ERROR_MESSAGES: Readonly<Record<WorldToolErrorCode, string>> = Object.freeze({
  world_auth_unavailable: "World tool authentication is unavailable.",
  world_request_cancelled: "World tool request was cancelled.",
  world_request_denied: "World tool request was denied.",
  world_request_invalid: "World tool request is invalid.",
  world_request_rejected: "World tool request was rejected.",
  world_request_timeout: "World tool request timed out.",
  world_response_invalid: "World tool returned an invalid response.",
  world_transport_unavailable: "World tool transport is unavailable."
});

/**
 * `name` stays "PiWorldToolError": it is the wire-visible error identity the
 * Node harness has always reported, and renaming it would change tool results.
 */
export class WorldToolError extends Error {
  public readonly code: WorldToolErrorCode;

  public constructor(code: WorldToolErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "PiWorldToolError";
    this.code = code;
  }
}

export class BodyReadCancelled extends Error {}
class RequestInterrupted extends Error {}
const UTF8 = new TextEncoder();
export const fail = (code: WorldToolErrorCode): never => { throw new WorldToolError(code); };
const text = (value: unknown, maximum = 256): value is string => typeof value === "string"
  && value.length > 0 && value.length <= maximum && value === value.trim();
export const token = (value: unknown): value is string => text(value, 1_024)
  && /^[A-Za-z0-9._~+\/-]+={0,2}$/u.test(value);
export const binding = (value: unknown, isProxy: (value: unknown) => boolean): WorldBinding | undefined => {
  try {
    if (value === null || typeof value !== "object" || isProxy(value)
      || Object.getPrototypeOf(value) !== Object.prototype) return undefined;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== 2 || !keys.includes("url") || !keys.includes("tokenEnv")) return undefined;
    const url = Object.getOwnPropertyDescriptor(value, "url");
    const tokenEnv = Object.getOwnPropertyDescriptor(value, "tokenEnv");
    if (!url?.enumerable || !("value" in url) || !tokenEnv?.enumerable || !("value" in tokenEnv)
      || typeof url.value !== "string" || url.value !== url.value.trim() || url.value.length > 2_048
      || url.value.includes("?") || url.value.includes("#")
      || typeof tokenEnv.value !== "string" || !/^[A-Z_][A-Z0-9_]{0,127}$/u.test(tokenEnv.value)) return undefined;
    const parsed = new URL(url.value);
    if (parsed.href !== url.value || (parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username !== ""
      || parsed.password !== "" || parsed.search !== "" || parsed.hash !== ""
      || !parsed.pathname.endsWith("/v1/world") || parsed.pathname.endsWith("/")) return undefined;
    return Object.freeze({ url: url.value, tokenEnv: tokenEnv.value });
  } catch { return undefined; }
};
export const result = (details: unknown, secrets: readonly string[]) => {
  const pending: unknown[] = [details];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === "string") {
      if (secrets.some((secret) => value.includes(secret))) return fail("world_response_invalid");
    } else if (Array.isArray(value)) {
      pending.push(...value);
    } else if (value !== null && typeof value === "object") {
      for (const [key, nested] of Object.entries(value)) {
        if (secrets.some((secret) => key.includes(secret))) return fail("world_response_invalid");
        pending.push(nested);
      }
    }
  }
  let serialized: string;
  try { serialized = JSON.stringify(details); } catch { return fail("world_response_invalid"); }
  if (secrets.some((secret) => serialized.includes(secret))) return fail("world_response_invalid");
  return { content: [{ type: "text" as const, text: serialized }], details };
};
export const serialize = (value: unknown): string => {
  try {
    const output = JSON.stringify(value);
    if (output === undefined || UTF8.encode(output).byteLength > WORLD_TOOL_LIMITS.requestBytes) return fail("world_request_invalid");
    return output;
  } catch { return fail("world_request_invalid"); }
};
export const fetchResponse = async (
  fetchWorld: WorldFetch,
  url: string,
  init: RequestInit,
  signal: AbortSignal
): Promise<Response> => {
  if (signal.aborted) throw new RequestInterrupted();
  let interrupted: (() => void) | undefined;
  const interruption = new Promise<never>((_resolve, reject) => {
    interrupted = () => reject(new RequestInterrupted());
    signal.addEventListener("abort", interrupted, { once: true });
  });
  try { return await Promise.race([fetchWorld(url, init), interruption]); } finally {
    if (interrupted !== undefined) signal.removeEventListener("abort", interrupted);
  }
};
const readChunk = async (reader: ReadableStreamDefaultReader<Uint8Array>, signal: AbortSignal) => {
  if (signal.aborted) throw new BodyReadCancelled();
  let cancelled: (() => void) | undefined;
  const interruption = new Promise<never>((_resolve, reject) => {
    cancelled = () => reject(new BodyReadCancelled());
    signal.addEventListener("abort", cancelled, { once: true });
  });
  try { return await Promise.race([reader.read(), interruption]); } finally {
    if (cancelled !== undefined) signal.removeEventListener("abort", cancelled);
  }
};
export const readResponse = async (response: Response, signal: AbortSignal, maximum: number): Promise<unknown> => {
  const contentType = response.headers.get("content-type")?.toLowerCase();
  const contentLength = response.headers.get("content-length");
  if (contentType === undefined || contentType.split(";", 1)[0]?.trim() !== "application/json"
    || contentLength !== null && (!/^(?:0|[1-9][0-9]*)$/u.test(contentLength) || Number(contentLength) > maximum)
    || response.body === null) return fail("world_response_invalid");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await readChunk(reader, signal);
      if (next.done) break;
      length += next.value.byteLength;
      if (length > maximum) return fail("world_response_invalid");
      chunks.push(next.value.slice());
    }
  } catch (error) {
    if (error instanceof BodyReadCancelled) throw error;
    return fail("world_response_invalid");
  } finally {
    const release = (): void => {
      try { reader.releaseLock(); } catch { /* A failed read must not mask the fixed error. */ }
    };
    if (length > maximum || signal.aborted) {
      try { void reader.cancel().then(release, release); } catch { release(); }
    } else release();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch { return fail("world_response_invalid"); }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return fail("world_response_invalid");
  return parsed;
};
export const cancelBody = (response: Response): void => {
  try {
    const body = response.body;
    if (body !== null) void body.cancel().catch(() => {});
  } catch { /* Never surface response diagnostics. */ }
};

