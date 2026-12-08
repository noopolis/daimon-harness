# Browser Daimon

`@noopolis/daimon/browser` runs one Daimon agent inside a browser tab with the
user's own provider key. It is the browser counterpart of the Pi harness: same
turn loop (`@noopolis/daimon/core`), same `noopolis.causal-event.v1` ledger,
no shell, no CLI engines, no stdio MCP.

## Entry points

- `@noopolis/daimon/browser`: the harness API.
- `@noopolis/daimon/browser/worker`: a dedicated module worker that serves one
  agent. Load it with `new Worker(url, { type: "module" })`.

Both bundle for `platform: "browser"` with no `node:*` imports. The one
exception is a guarded `require("node:fs")` inside `pi-ai` for Bun, which never
runs in a browser; mark `node:fs` external or empty in your bundler.

## Worker protocol

Every request carries a numeric `id`; every reply is
`{ id, ok: true, result }` or `{ id, ok: false, error: { name, message } }`.

| Request | Result |
|---|---|
| `{ type: "configure", agent: { id, name?, instructions }, model: { provider, model }, runId, budget?, ledger?, memory? }` | `{ agentId, provider, memory }` |
| `{ type: "set-key", provider, key, remember? }` | `{ providers }` |
| `{ type: "restore-key", provider }` | `{ restored, providers }` |
| `{ type: "forget-key", provider }` | `{ providers }` |
| `{ type: "wake", event }` | `{ agentId, text, durationMs, budget }` |
| `{ type: "status" }` | `{ agent, budget, providers }` |
| `{ type: "export" }` | `{ ledger, traces, memoryLedger? }` (JSONL strings) |
| `{ type: "stop" }` | `{ stopped }` |

- `configure` runs once per worker. `ledger` is `"memory"` (default),
  `"indexeddb"` or `"opfs"`. `budget` is `{ maxTurns?, maxTokens?, maxCostUsd? }`.
- `memory` is `{ ledger?, tokenBudget? }` and turns on Mneme for the agent (see Memory).
- `runId` is the trusted host run id, the browser version of `NOOPOLIS_RUN_ID`.
- `event` is a core `WakeEvent`. Events with `delivery` are accepted at most
  once for the worker's lifetime.

## Keys

- A key enters with `set-key` and lives in `BrowserKeyVault`, in a private
  field. It reaches the model only through the session's `getApiKey`.
- `remember: true` seals it with AES-GCM under a non-extractable WebCrypto key
  in IndexedDB (`daimon-keys`). That stops casual disk reads and sync, not
  script running in the page. Prefer capped keys (OpenRouter credit limits,
  OpenAI project budgets, Anthropic workspace limits).
- Every reply is scrubbed of held keys and every error is redacted.
- On `configure`, the worker replaces its `fetch` with one that only reaches
  the chosen provider's origin.

## Providers

Catalog models only (Pi's built-in list), on the allowlist in
`src/browser/providerAllowlist.ts`: Anthropic, OpenAI (Responses), Google
Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI, Together, Cerebras and
Fireworks (OpenAI-compatible API). Each passed a cross-origin CORS preflight.
Bedrock, Vertex, Azure and subscription OAuth are refused.

## Budgets

`RunBudget` gates every wake (`maxTurns`) and every model request
(`maxTokens`, `maxCostUsd`). Usage is charged from each assistant message, so
one request may overshoot a token or cost ceiling; the next one is refused.

## Ledger and traces

- `turn.input.submitted` and `turn.output.completed` match the Node recorder
  field for field, with per-run, per-stream contiguous `seq`. Stele's
  `parseCausalJsonl` and `reconcileEvents` accept the export.
- Traces (`daimon.browser_turn_trace.v1`) keep prompt and reply digests and
  sizes, never their text, plus the budget snapshot.
- IndexedDB stores lines in `daimon-ledger:<agent>`; OPFS writes
  `daimon-ledger-<agent>/causal.jsonl`, the same bytes as the CLI ledger.

## Memory

- `configure` with `memory` opens a Mneme runtime from `@noopolis/mneme/browser`
  (`createPortMemoryRuntime`) on its own ledger: IndexedDB
  (`mneme-ledger:daimon-memory-<agent>`), OPFS (`daimon-memory-<agent>/`) or
  memory. Daimon adapts Mneme; storage, policy and recall stay in Mneme.
- The agent gets the same tools as the Node harness: `memory_search`,
  `memory_locate`, `memory_register`, `memory_summarize`, `memory_forget`
  awake, plus `memory_promote` in dream sessions, and Mneme's skill text in
  its system prompt. Both harnesses build them from `src/pi/memoryToolSpecs.ts`.
- The worker passes `runId` to Mneme's `runId` option, so Mneme's causal
  events carry the host run id without touching any environment variable.
- `export` returns Mneme's causal ledger (`memory/causal.jsonl`) as
  `memoryLedger`; it reconciles through Stele with the Daimon ledger.
- Browser memory needs `@noopolis/mneme` 0.1.4 or later: the browser
  ledgers, the `runId` option and the browser-safe tool input schemas.

## Cognition tools (slice 6)

`createBrowserAgentTools` adds streamable HTTP/SSE/in-memory MCP (allowlist
mount, IndexedDB receipts) and scoped `moltnet_send` / `moltnet_read` using a
host-supplied `@noopolis/moltnet` transport (the TypeScript Moltnet client).
Until it is on npm, Daimon installs it from
`vendor/noopolis-moltnet-0.1.0-5783f1d.tgz`, packed from
[noopolis/moltnet#49](https://github.com/noopolis/moltnet/pull/49).

## Not yet in the browser

World tools and full Moltnet room wiring (slice 7).

## Tests

- `src/pi/browser/browserHarness.chrome.test.ts`: headless Chrome runs wakes
  in the worker against a stubbed provider, records every request, and checks
  the key reaches only the provider; Stele reconciles the exported ledger.
- `src/pi/browser/browserMemory.chrome.test.ts`: on IndexedDB and on OPFS, an
  agent saves a memory in turn 1, the page reloads, and a new worker recalls
  it in turn 2 through `memory_search`; the Daimon and Mneme ledgers
  reconcile through Stele with no seq gaps.
- `src/pi/browser/browserHarness.live.test.ts`: real providers with your own
  keys, skipped unless `DAIMON_BROWSER_LIVE=1`. Set
  `DAIMON_LIVE_KEY_<PROVIDER>` (and optionally `DAIMON_LIVE_MODEL_<PROVIDER>`).
- Chrome runs headless on a fresh temp profile with `--use-mock-keychain` and
  `--password-store=basic`; `chromeLaunch.test.ts` guards every launch.
