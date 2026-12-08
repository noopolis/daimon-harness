# Pi browser guide

`src/pi/browser` is the Pi half of `@noopolis/daimon/browser` and its public
barrel (`index.ts`, which also re-exports the Pi-free `src/browser`).

- `PiBrowserSession` is the in-page `SessionPort` over `Agent` from
  `@earendil-works/pi-agent-core/base`, streaming through
  `@earendil-works/pi-ai/base`. `agent_end` is forwarded with
  `willRetry: false` so turn traces match Node `AgentSession`.
- `piBrowserModels.ts` resolves catalog models on the provider allowlist and
  registers their transports on first use. `piBrowserMind.ts` runs them under
  the run budget, rejects a turn that ended in a provider error, and mounts
  the Mneme memory tools from `../memoryToolSpecs.ts` (shared with Node).
- `worker.ts` is the dedicated worker entry, `@noopolis/daimon/browser/worker`.
- No `node:*` imports. `npm run check:deps`, `browserBundle.test.ts` and
  `browserHarness.chrome.test.ts` enforce this.
- Chrome is launched only through `chrome.testkit.ts`: Playwright's persistent
  context on a fresh temp profile with `--use-mock-keychain` and
  `--password-store=basic`, never the user's profile or keychain.
  `chromeLaunch.test.ts` fails on any other launch. Headless only.
- The Chrome tests use `CHROME_PATH`, else Playwright's Chromium
  (`npx playwright-core install chromium`), else a local Chrome. CI sets
  `CHROME_PATH`. A machine with none skips them.
- `browserHarness.live.test.ts` calls real providers with your own keys. It
  is skipped unless `DAIMON_BROWSER_LIVE=1`.
