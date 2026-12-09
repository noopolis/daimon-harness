# Daimon Docs

Daimon is the per-agent runtime harness for Noopolis. Each harness runs
one prepared agent; the optional runtime host routes wakes to several harnesses
with separate agent homes and queues.

Current docs:

- [runtime.md](runtime.md) - runtime config, control endpoints, schedules, durable wake
  acceptance, and attention.
- [engines.md](engines.md) - Pi harnessing, CLI engine boundaries, auth storage, and live
  checks.
- [memory.md](memory.md) - how Daimon adapts Mneme without owning memory semantics.
- [browser.md](browser.md) - `@noopolis/daimon/browser`: the browser harness, worker
  protocol, key vault, provider allowlist, budgets and causal ledger.
- [observability.md](observability.md) - causal events, raw training capture, and redacted world
  trajectories.

Historical plans and audits were moved to the [archive](../archive/).
They are preserved for context, but the files above and the source contracts are
the current guide.

Source map:

- [`src/core/`](../src/core/) - runtime-neutral harness contracts.
- [`src/browser/`](../src/browser/) - Pi-free browser harness: key vault, allowlist, budgets,
  ledger storage, turn recorder and worker protocol.
- [`src/pi/`](../src/pi/) - Pi adapter (`src/pi/browser/` is the browser session and entry), prompts, world tools, memory tools, wake handling,
  and engine-session adapters.
- [`src/runtime/`](../src/runtime/) - organization-runtime config, HTTP control process, durable
  wake acceptance, schedules, attention, production tool mounting, and engine
  readiness.
- [`src/contracts/`](../src/contracts/) - pure shared constants and helpers.
- [`src/engines/runtimeContract/`](../src/engines/runtimeContract/) - the runtime config contract, parser and manifest.
- [`src/observability/`](../src/observability/) - causal event helpers and org observation.
- [`src/mcp/`](../src/mcp/) - tool server used by production MCP mounts.

Public package entrypoints:

- `@noopolis/daimon`
- `@noopolis/daimon/pi`
- `@noopolis/daimon/runtime`
- `@noopolis/daimon/observability`
- `@noopolis/daimon/core`: the browser-safe turn loop, wake queue, prompt
  formatting, world nudge and world tool specs behind ports. It imports no
  Node built-in, no Pi package and no Mneme runtime value; the Node adapters
  in `src/pi/` supply the ports.
