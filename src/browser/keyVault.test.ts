import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";

import { BrowserKeyVault, memoryKeyVaultStore } from "./keyVault.js";
import { ProviderNotAllowedError } from "./providerAllowlist.js";

const KEY = "sk-or-v1-vault-test-0123456789abcdef";

test("the vault never serializes, inspects or clones its keys", async () => {
  const vault = new BrowserKeyVault();
  await vault.set("openrouter", `  ${KEY} `);
  assert.equal(vault.apiKey("openrouter"), KEY);
  assert.deepEqual(vault.providers(), ["openrouter"]);
  assert.doesNotMatch(JSON.stringify(vault), /vault-test/u);
  assert.doesNotMatch(inspect(vault, { depth: 5, showHidden: true }), /vault-test/u);
  assert.doesNotMatch(JSON.stringify(structuredClone(vault)), /vault-test/u);
  assert.equal(vault.redact(`401: bad key ${KEY}`), "401: bad key [REDACTED]");
});

test("the vault refuses providers off the allowlist and empty keys", async () => {
  const vault = new BrowserKeyVault();
  await assert.rejects(vault.set("amazon-bedrock", KEY), ProviderNotAllowedError);
  await assert.rejects(vault.set("anthropic", "  "), /empty key/u);
});

test("remembered keys are sealed with AES-GCM and restore into a new vault", async () => {
  const store = memoryKeyVaultStore();
  await new BrowserKeyVault(store).set("openrouter", KEY, { remember: true });
  const sealed = await store.get("key:openrouter") as { ciphertext: ArrayBuffer; iv: Uint8Array };
  assert.doesNotMatch(new TextDecoder().decode(sealed.ciphertext), /vault-test/u);
  const wrapping = await store.get("wrapping-key") as CryptoKey;
  assert.equal(wrapping.extractable, false);

  const restored = new BrowserKeyVault(store);
  assert.equal(await restored.restore("openrouter"), true);
  assert.equal(restored.apiKey("openrouter"), KEY);
  assert.equal(await restored.restore("anthropic"), false);

  await restored.set("openrouter", KEY);
  assert.equal(await store.get("key:openrouter"), undefined, "setting without remember clears the stored copy");
  await restored.forget("openrouter");
  assert.equal(restored.has("openrouter"), false);
});

test("a sealed key does not decrypt under another provider", async () => {
  const store = memoryKeyVaultStore();
  await new BrowserKeyVault(store).set("openrouter", KEY, { remember: true });
  await store.put("key:groq", await store.get("key:openrouter"));
  await assert.rejects(new BrowserKeyVault(store).restore("groq"));
});
