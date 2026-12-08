# Organization-runtime contract

The config contract of the organization runtime, its strict parser, and the
released runtime contract manifest. It lives under engines because it is built
from the engine descriptor table and each engine's config hooks. `src/runtime`
re-exports the public names.

Parsing is pure: no I/O, environment access or caller hooks. The emitted
manifest is byte-stable; verify with `npm run verify:contract-manifest`.
Files stay below 400 lines; the parser's tests are in `src/runtime/`.
