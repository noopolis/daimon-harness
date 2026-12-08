# Pi browser session

`PiBrowserSession` is the in-page `SessionPort`. It wraps `Agent` from
`@earendil-works/pi-agent-core/base` and streams through `@earendil-works/pi-ai/base`.

- No `node:*` imports. `npm run check:deps` and `browserBundle.test.ts` enforce this.
- Pi packages stay under `src/pi/`. Core stays free of Pi types.
- `agent_end` is forwarded with `willRetry: false` so turn traces match Node `AgentSession`.
- The headless wake test uses `CHROME_PATH`, else Playwright's Chromium (`npx playwright-core install chromium`). CI installs that browser. A machine with neither skips the test.
