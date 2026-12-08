import assert from "node:assert/strict";
import test from "node:test";

import { WORLD_TOOL_SCHEMAS } from "../core/index.js";
import { createPiWorldTools } from "./worldTools.js";

test("core world tool JSON schemas equal the TypeBox schemas the Pi adapter registers", () => {
  const tools = createPiWorldTools({
    world: { url: "http://127.0.0.1:1/v1/world", tokenEnv: "WORLD_TOKEN" },
    contextRef: {},
    readEnvironment: () => "token"
  });
  assert.equal(tools.length, Object.keys(WORLD_TOOL_SCHEMAS).length);
  for (const tool of tools) {
    const operation = tool.name.slice("world_".length) as keyof typeof WORLD_TOOL_SCHEMAS;
    assert.deepEqual(JSON.parse(JSON.stringify(tool.parameters)), WORLD_TOOL_SCHEMAS[operation], tool.name);
  }
});
