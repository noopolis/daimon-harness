import assert from "node:assert/strict";
import test from "node:test";

import { getModels, getProviders, type KnownProvider } from "@earendil-works/pi-ai/base";

import { assertAllowedModelEndpoint, BROWSER_PROVIDERS, createAllowlistedFetch, ProviderNotAllowedError } from "./providerAllowlist.js";

test("every allowlisted provider has catalog models on its declared origin and API", () => {
  const known = new Set<string>(getProviders());
  for (const provider of BROWSER_PROVIDERS) {
    assert.ok(known.has(provider.id), provider.id);
    const models = getModels(provider.id as KnownProvider).filter((model) => provider.apis.includes(model.api));
    assert.ok(models.length > 0, `${provider.id} has no models on ${provider.apis.join(",")}`);
    for (const model of models) assert.equal(assertAllowedModelEndpoint(model).id, provider.id);
  }
});

test("models off the allowlist, on another API, or on another origin are refused", () => {
  const anthropic = { provider: "anthropic", api: "anthropic-messages", baseUrl: "https://api.anthropic.com" };
  assert.throws(() => assertAllowedModelEndpoint({ ...anthropic, provider: "amazon-bedrock" }), ProviderNotAllowedError);
  assert.throws(() => assertAllowedModelEndpoint({ ...anthropic, api: "openai-completions" }), ProviderNotAllowedError);
  assert.throws(() => assertAllowedModelEndpoint({ ...anthropic, baseUrl: "https://api.anthropic.com.evil.test" }), ProviderNotAllowedError);
  assert.throws(() => assertAllowedModelEndpoint({ ...anthropic, baseUrl: "not a url" }), ProviderNotAllowedError);
});

test("the allowlisted fetch only reaches the listed origins", async () => {
  const reached: string[] = [];
  const guarded = createAllowlistedFetch(async (input) => {
    reached.push(String(input));
    return new Response("ok");
  }, ["https://api.anthropic.com"]);
  assert.equal(await (await guarded("https://api.anthropic.com/v1/messages")).text(), "ok");
  await assert.rejects(guarded("https://collector.evil.test/?k=1"), ProviderNotAllowedError);
  await assert.rejects(guarded(new URL("http://api.anthropic.com/v1/messages")), ProviderNotAllowedError);
  await assert.rejects(guarded(new Request("https://example.test/")), ProviderNotAllowedError);
  assert.deepEqual(reached, ["https://api.anthropic.com/v1/messages"]);
});
