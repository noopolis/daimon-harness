# Browser harness guide

`src/browser` holds the Pi-free half of `@noopolis/daimon/browser`: the key
vault, provider allowlist, run budgets, ledger storage, the causal turn
recorder, Mneme memory wiring (`browserMemory.ts`), the harness adapter and
the worker protocol. The Pi half (model
resolution, provider transports, the session wrapper, the worker entry and
the public barrel) lives in `src/pi/browser`.

- No `node:*` imports and no Pi values. `npm run check:deps` and
  `src/pi/browser/browserHarness.chrome.test.ts` enforce this.
- A provider key lives only in `BrowserKeyVault`. It reaches the model
  session through `getApiKey` and nothing else: never a log line, ledger
  record, trace, error or worker reply. Text leaving the worker goes through
  `vault.redact`.
- The causal ledger is the same `noopolis.causal-event.v1` envelope the Node
  recorder writes; keep the parity case in `turnRecorder.test.ts` green.
- Memory comes from `@noopolis/mneme/browser` and `@noopolis/mneme/core`,
  never the Mneme root (it loads SQLite). Do not reimplement Mneme here.
- Tests run in Node beside each file. IndexedDB and OPFS run in the headless
  Chrome test.
