import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { browserProvider, BROWSER_PROVIDERS } from "../../browser/index.js";
import { resolveBrowserModel } from "./piBrowserModels.js";
import { assertKeyOnlyReachedProvider, bundleForBrowser, daimonClient, openChrome, serveDaimonPage, skipWithoutChrome } from "./chrome.testkit.js";

/**
 * Opt-in live smoke: one real wake per provider from headless Chrome with the
 * user's own key. Skipped unless DAIMON_BROWSER_LIVE=1. Keys come from
 * DAIMON_LIVE_KEY_<PROVIDER> (for example DAIMON_LIVE_KEY_OPENROUTER), models
 * from DAIMON_LIVE_MODEL_<PROVIDER> or the cheap defaults below. Each run is
 * capped at one turn, 4,000 tokens and $0.05.
 */
const DEFAULT_MODELS: Readonly<Record<string, string>> = {
  anthropic: "claude-haiku-4-5",
  openai: "gpt-4.1-nano",
  google: "gemini-2.5-flash-lite",
  openrouter: "anthropic/claude-3-haiku",
  groq: "llama-3.1-8b-instant",
  mistral: "mistral-small-latest",
  deepseek: "deepseek-v4-flash",
  xai: "grok-code-fast-1",
  together: "openai/gpt-oss-120b",
  cerebras: "gpt-oss-120b",
  fireworks: "accounts/fireworks/models/glm-5p2"
};

const live = process.env.DAIMON_BROWSER_LIVE === "1";
const envName = (prefix: string, provider: string) => `${prefix}${provider.toUpperCase().replace(/[^A-Z0-9]/gu, "_")}`;
const workerEntry = fileURLToPath(new URL("./worker.ts", import.meta.url));

test("every allowlisted provider has a default live model that resolves", async () => {
  assert.deepEqual(Object.keys(DEFAULT_MODELS).sort(), BROWSER_PROVIDERS.map((provider) => provider.id).sort());
  for (const [provider, model] of Object.entries(DEFAULT_MODELS)) await resolveBrowserModel({ provider, model });
});

for (const provider of BROWSER_PROVIDERS.map((entry) => entry.id)) {
  const key = process.env[envName("DAIMON_LIVE_KEY_", provider)];
  const skip = !live ? "set DAIMON_BROWSER_LIVE=1 to call real providers"
    : key === undefined || key.length === 0 ? `set ${envName("DAIMON_LIVE_KEY_", provider)}`
      : skipWithoutChrome;
  test(`live: one browser wake against ${provider}`, { skip, timeout: 120_000 }, async () => {
    const model = process.env[envName("DAIMON_LIVE_MODEL_", provider)] ?? DEFAULT_MODELS[provider]!;
    const { code } = await bundleForBrowser(workerEntry);
    const served = await serveDaimonPage(code);
    const chrome = await openChrome();
    try {
      await chrome.page.goto(served.origin);
      const daimon = daimonClient(chrome.page);
      await daimon.spawn("live");
      await daimon.ok("live", {
        type: "configure", agent: { id: `live-${provider}`, instructions: "Reply with exactly one word." },
        model: { provider, model }, runId: `run-live-${provider}`, budget: { maxTurns: 1, maxTokens: 4_000, maxCostUsd: 0.05 }
      });
      await daimon.ok("live", { type: "set-key", provider, key });
      const woke = await daimon.ok("live", { type: "wake", event: { id: `daimon:live-${provider}`, kind: "manual", text: "Say pong." } });
      assert.ok(String(woke.text).trim().length > 0, "empty reply");
      const exported = await daimon.ok("live", { type: "export" }) as { ledger: string; home: { path: string; text: string }[] };
      const carried = assertKeyOnlyReachedProvider(chrome, key!, browserProvider(provider).origin, {
        replies: await daimon.replies(), ledger: exported.ledger, home: exported.home.map((file) => file.text).join("\n")
      });
      assert.ok(carried >= 1, "no provider request carried the key");
    } finally {
      await chrome.close();
      await served.close();
    }
  });
}
