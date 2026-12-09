# Browser harness guide

`src/browser` holds the Pi-free half of `@noopolis/daimon/browser`: the key
vault, provider allowlist, run budgets, ledger storage, the causal turn
recorder, Mneme memory wiring (`browserMemory.ts`), the harness adapter, the
worker protocol, and slice-6 cognition tools (`createBrowserAgentTools`, MCP,
Moltnet). The Pi half (model resolution, provider transports, the session
wrapper, the worker entry and the public barrel) lives in `src/pi/browser`.

- No `node:*` imports and no Pi values. `npm run check:deps` and
  `src/pi/browser/browserHarness.chrome.test.ts` enforce this.
- A provider key lives only in `BrowserKeyVault`. It reaches the model
  session through `getApiKey` and nothing else: never a log line, ledger
  record, trace, error or worker reply. Text leaving the worker goes through
  `vault.redact`.
- The causal ledger is the same `noopolis.causal-event.v1` envelope the Node
  recorder writes; keep the parity case in `turnRecorder.test.ts` green.
- There is no browser-only trace or capture format. Turn traces, raw training
  captures and world trajectories are written by the runtime adapter's mind
  (`src/pi/browser`) through `RuntimeHomeFilesPort` into a per-agent runtime
  home (`runtimeHome.ts`: memory or IndexedDB file store), with the same
  relative paths and bytes as Node. `startBrowserAgentLoop` runs any mind on
  the core turn loop without a key vault; `BrowserHarnessAdapter` adds the
  vault, the budget and key scrubbing of every home write.
- Memory comes from `@noopolis/mneme/browser` and `@noopolis/mneme/core`,
  never the Mneme root (it loads SQLite). Do not reimplement Mneme here.
- HTTP and SSE MCP use the MCP SDK fetch transports with the cfworker JSON
  Schema validator (no `new Function`). In-page MCP servers connect through
  `in_memory` entries in `inMemoryMcp`, keyed by server name.
- Wake-scoped tool receipts live in IndexedDB via `indexedDbToolReceiptStore`.
- `moltnet_send` and `moltnet_read` call a `@noopolis/moltnet`
  transport supplied by the host (in-memory for sims, HTTP for a node).
- Tests run in Node beside each file. IndexedDB, OPFS, MCP and Moltnet proofs
  run in headless Chrome via `src/pi/browser/chrome.testkit.ts`.