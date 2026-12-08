# Host primitives

The process and file primitives that engines, the gateway and the pi and runtime
adapters all share: engine child spawn, output bounds and cleanup, the child
environment, MCP registration, the task clock, runtime-home creation and the
usage ledgers.

This is a low layer. It imports only `src/host`, `src/core`, `src/contracts` and
the engine data tables (`engines/descriptors.ts`, `engines/turnUsageFields.ts`).
Nothing here resolves an engine: a caller passes the engine's own part in (its
environment variables, its output retention). `npm run check:deps` enforces it.

Files stay below 400 lines with tests beside them.
