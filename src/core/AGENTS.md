# Core Guide

`src/core` contains Daimon's runtime-neutral contracts, small pure helpers and
the browser-safe turn loop, published as `@noopolis/daimon/core`.

- Nothing here imports a Node built-in, a Pi package (`@earendil-works/*`), a
  runtime value from an npm package, or another `src/` folder than the
  browser-safe `src/contracts`. Types from
  `@noopolis/mneme` and the engine descriptor table are allowed as types only.
  `npm run check:deps` and `browserBundle.test.ts` enforce this.
- Side effects go through the ports in `ports.ts` (session, recorder, artifact
  sink, memory tool binding, hash, entropy, memory context reader) and
  `wakeAcceptancePort.ts`. Node adapters live in `src/pi/` (`nodePorts.ts`,
  `piTurnPorts.ts`, `piAgentHandle.ts`); keep defaults that touch disk,
  `process` or `node:crypto` there.
- `tools/` holds runtime-neutral tool specs with plain JSON Schema
  parameters. Adapters wrap them into Pi tool definitions.
- Other folders import core through `index.ts`; files outside `tools/` import
  it through `tools/index.ts`.
- Keep filesystem discovery at the boundary and make evaluators injectable and
  deterministic. Tests belong beside the implementation.
