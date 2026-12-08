import { getApiProvider, getModel, type Api, type KnownProvider, type Model } from "@earendil-works/pi-ai/base";

import { assertAllowedModelEndpoint, ProviderNotAllowedError, type BrowserModelSelection } from "../../browser/index.js";

/**
 * Direct transports for the allowlisted wire APIs. Each loads on first use,
 * so a bundler can split provider SDKs out of the worker's first chunk.
 */
export const BROWSER_TRANSPORTS: Readonly<Record<string, () => Promise<{ register(): void }>>> = Object.freeze({
  "anthropic-messages": () => import("@earendil-works/pi-ai/anthropic"),
  "openai-responses": () => import("@earendil-works/pi-ai/openai-responses"),
  "openai-completions": () => import("@earendil-works/pi-ai/openai-completions"),
  "google-generative-ai": () => import("@earendil-works/pi-ai/google"),
  "mistral-conversations": () => import("@earendil-works/pi-ai/mistral")
});

/** Registers the transport for one wire API unless it is already registered. */
export const registerBrowserTransport = async (api: Api): Promise<void> => {
  if (getApiProvider(api) !== undefined) return;
  const load = BROWSER_TRANSPORTS[api];
  if (load === undefined) throw new ProviderNotAllowedError(`no browser transport for API ${api}`);
  (await load()).register();
};

/**
 * Resolves a catalog model and checks it against the provider allowlist.
 * Only Pi's built-in catalog is accepted, so the endpoint origin is never
 * caller-supplied.
 */
export const resolveBrowserModel = async (selection: BrowserModelSelection): Promise<Model<Api>> => {
  const model = getModel(selection.provider as KnownProvider, selection.model as never) as Model<Api> | undefined;
  if (model === undefined) throw new ProviderNotAllowedError(`unknown model ${selection.provider}/${selection.model}`);
  assertAllowedModelEndpoint(model);
  await registerBrowserTransport(model.api);
  return model;
};
