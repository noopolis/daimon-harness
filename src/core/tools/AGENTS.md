# Core tool specs

Runtime-neutral tool specs: a name, label, description, plain JSON Schema
parameters and an `execute(toolCallId, params, signal)` function. No Pi types,
no Node built-ins. Secrets, proxy detection and `fetch` arrive as inputs.

`src/pi/worldTools.ts` wraps the world specs into Pi `ToolDefinition`s with
equivalent TypeBox schemas; `src/pi/worldToolsSchemaParity.test.ts` keeps the
JSON Schemas here identical to them. The world tool error keeps the name
`PiWorldToolError` because tool results already report it.

`worldVerbContract.ts`, `worldWake.ts` and `worldVerbSpecs.ts` are the fixed
world verbs (`daimon.world-verbs.v1`): names, argument shapes, wake headings,
the spec factory over a `WorldVerbPort`, and the native lowering onto the
world protocol tools. Changing a name, an argument, a description or a
heading is a new contract version. `src/pi/piHarnessWorldVerbs.test.ts` keeps
the Pi TypeBox schemas identical to these.
