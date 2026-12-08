# Core tool specs

Runtime-neutral tool specs: a name, label, description, plain JSON Schema
parameters and an `execute(toolCallId, params, signal)` function. No Pi types,
no Node built-ins. Secrets, proxy detection and `fetch` arrive as inputs.

`src/pi/worldTools.ts` wraps the world specs into Pi `ToolDefinition`s with
equivalent TypeBox schemas; `src/pi/worldToolsSchemaParity.test.ts` keeps the
JSON Schemas here identical to them. The world tool error keeps the name
`PiWorldToolError` because tool results already report it.
