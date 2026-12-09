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
- `PiBrowserSession` also keeps Pi's JSONL session file through
  `JsonlSessionRepo` over in-memory files, with Node `SessionManager` entry
  ids, so a raw capture's `pi-session.jsonl` matches Node's.
- `piBrowserMind` turns a Pi browser session into a `BrowserMind`; with a
  runtime home it writes `daimon.turn_trace.v1` and, opted in,
  `daimon.pi.raw_training_capture.v2` through the same builders and sink as
  Node (`../turnTrace.ts`, `../rawTrainingCapture.ts`, `../turnArtifacts.ts`).
  `captureParity.test.ts` runs one wake on each side and fails on any
  difference in file paths or record shapes.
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
