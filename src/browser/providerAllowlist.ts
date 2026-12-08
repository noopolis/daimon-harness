/**
 * Providers a browser Daimon may call with a user's own key. Each passed a
 * cross-origin CORS preflight on 2026-12-08 (daimon-browser-analysis.md 3.1).
 * A model is allowed only when its provider, wire API and endpoint origin all
 * match one row, so a crafted model cannot carry the key to another origin.
 */
export interface BrowserProvider {
  readonly id: string;
  readonly origin: string;
  readonly apis: readonly string[];
}

const row = (id: string, origin: string, ...apis: string[]): BrowserProvider => Object.freeze({ id, origin, apis: Object.freeze(apis) });

export const BROWSER_PROVIDERS: readonly BrowserProvider[] = Object.freeze([
  row("anthropic", "https://api.anthropic.com", "anthropic-messages"),
  row("openai", "https://api.openai.com", "openai-responses"),
  row("google", "https://generativelanguage.googleapis.com", "google-generative-ai"),
  row("openrouter", "https://openrouter.ai", "openai-completions"),
  row("groq", "https://api.groq.com", "openai-completions"),
  row("mistral", "https://api.mistral.ai", "mistral-conversations"),
  row("deepseek", "https://api.deepseek.com", "openai-completions"),
  row("xai", "https://api.x.ai", "openai-completions"),
  row("together", "https://api.together.ai", "openai-completions"),
  row("cerebras", "https://api.cerebras.ai", "openai-completions"),
  row("fireworks", "https://api.fireworks.ai", "openai-completions")
]);

export class ProviderNotAllowedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderNotAllowedError";
  }
}

export const browserProvider = (id: string): BrowserProvider => {
  const provider = BROWSER_PROVIDERS.find((entry) => entry.id === id);
  if (provider === undefined) throw new ProviderNotAllowedError(`provider ${id} is not allowed in the browser`);
  return provider;
};

const originOf = (url: string): string | undefined => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

/** Throws unless provider, API and endpoint origin match the allowlist. */
export const assertAllowedModelEndpoint = (model: { provider: string; api: string; baseUrl: string }): BrowserProvider => {
  const provider = browserProvider(model.provider);
  if (!provider.apis.includes(model.api)) {
    throw new ProviderNotAllowedError(`provider ${provider.id} does not allow API ${model.api} in the browser`);
  }
  if (originOf(model.baseUrl) !== provider.origin) {
    throw new ProviderNotAllowedError(`model endpoint for ${provider.id} must be on ${provider.origin}`);
  }
  return provider;
};

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * Wraps `fetch` so only the listed origins are reachable. The worker installs
 * it over `globalThis.fetch`, the in-worker version of a CSP `connect-src`.
 */
export const createAllowlistedFetch = (inner: typeof fetch, origins: readonly string[]): typeof fetch => {
  const allowed = new Set(origins);
  return async (input, init) => {
    const origin = originOf(requestUrl(input));
    if (origin === undefined || !allowed.has(origin)) {
      throw new ProviderNotAllowedError(`blocked request to ${origin ?? "an invalid URL"}`);
    }
    return inner(input, init);
  };
};
