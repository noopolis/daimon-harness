# Engine implementation guide

Use named exports and an index.ts barrel. Keep source files below 400 lines
and tests beside implementations. Preserve provider behavior and public types.
Static descriptors must not import handlers or runtime implementation.
Broker infrastructure moves preserve its existing protocol and security rules.

Every engine's stdout decoder reads its frames through `protocolLines.ts`. A
line that is not JSON is not a frame: it goes to the runtime log, bounded, and
never fails the turn by itself. A stream with no usable terminal frame still
fails, in the decoder's own words.

## Dependency direction

Engines import `src/host`, `src/contracts`, `src/core` and each other's leaf
files, never `src/pi` or `src/runtime`: those adapters resolve engines through
`registry.ts`, so an import back up is a cycle. `npm run check:deps` enforces it.

- `cliContract.ts` is what a CLI session and an engine agree on.
- `executableReadiness.ts` pins an executable; the caller passes its auth hooks.
- `runtimeHomes.ts` and `physicalReadiness.ts` own runtime-home shapes and the
  path authority. The runtime hooks spread the same entries.
- `registry.ts` is the only place handlers are composed. An engine's own hook
  files never import it.
- The two `*Projection.ts` files are the one exception: published `./runtime`
  functions that parse an organization config, and nothing else upward.
