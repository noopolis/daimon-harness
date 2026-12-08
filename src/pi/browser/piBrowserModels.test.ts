import assert from "node:assert/strict";
import test from "node:test";

import { getApiProvider } from "@earendil-works/pi-ai/base";

import { BROWSER_PROVIDERS, ProviderNotAllowedError } from "../../browser/index.js";
import { BROWSER_TRANSPORTS, resolveBrowserModel } from "./piBrowserModels.js";

test("every allowlisted API has a transport that registers", async () => {
  const apis = new Set(BROWSER_PROVIDERS.flatMap((provider) => provider.apis));
  assert.deepEqual([...apis].sort(), Object.keys(BROWSER_TRANSPORTS).sort());
  for (const api of apis) {
    (await BROWSER_TRANSPORTS[api]!()).register();
    assert.ok(getApiProvider(api), api);
  }
});

test("catalog models on the allowlist resolve; others are refused", async () => {
  const model = await resolveBrowserModel({ provider: "anthropic", model: "claude-haiku-4-5" });
  assert.equal(model.baseUrl, "https://api.anthropic.com");
  await assert.rejects(resolveBrowserModel({ provider: "anthropic", model: "no-such-model" }), ProviderNotAllowedError);
  await assert.rejects(resolveBrowserModel({ provider: "amazon-bedrock", model: "anthropic.claude-3-haiku-20240307-v1:0" }), ProviderNotAllowedError);
  await assert.rejects(resolveBrowserModel({ provider: "google-vertex", model: "gemini-2.5-flash" }), ProviderNotAllowedError);
});
