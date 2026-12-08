import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import test from "node:test";

import { Ajv2020 } from "ajv/dist/2020.js";

import { resolveMoltnetTarget } from "./moltnetTarget.js";
import type { OrganizationRuntimeAgentConfig } from "./organizationRuntime.js";
import { createProductionAgentTools } from "./productionAgentTools.js";

const wire = { id: "dam-wire", rooms: ["dam"], dms: false };
const news = { id: "news", rooms: ["desk", "dam"], dms: true };

test("a target resolves to the one binding that declares it", () => {
  assert.equal(resolveMoltnetTarget([wire], { target: "room:dam" }).network.id, "dam-wire");
  assert.equal(resolveMoltnetTarget([wire], { target: "dam" }).address, "room:dam");
  assert.equal(resolveMoltnetTarget([wire, news], { target: "desk" }).network.id, "news");
  assert.deepEqual(resolveMoltnetTarget([wire, news], { target: "beta" }).address, "dm:beta");
  assert.equal(resolveMoltnetTarget([wire, news], { target: "dam", network: "news" }).network.id, "news");
});

test("an unresolvable target says what the agent can name instead", () => {
  assert.throws(() => resolveMoltnetTarget([wire, news], { target: "room:dam" }), /more than one network: name one of dam-wire, news/u);
  assert.throws(() => resolveMoltnetTarget([wire], { target: "room:desk" }), /not declared: your rooms are room:dam/u);
  assert.throws(() => resolveMoltnetTarget([wire], { target: "dm:beta" }), /not declared/u);
  assert.throws(() => resolveMoltnetTarget([wire], { target: "room:dam", network: "moltnet" }), /omit network, or use one of dam-wire/u);
});

test("moltnet_send and moltnet_read work without being told the network", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "daimon-moltnet-default-"));
  try {
    const cli = path.join(root, "moltnet");
    const fixture = url.pathToFileURL(path.resolve("src/runtime/fixtures/testMoltnetMachine.mjs")).href;
    await writeFile(cli, `#!/usr/bin/env node\nimport(${JSON.stringify(fixture)});\n`);
    await chmod(cli, 0o700);
    const agent: OrganizationRuntimeAgentConfig = {
      id: "alpha", name: "Alpha", instructions: "work", workspacePath: root, runtimeHomePath: root,
      engine: { kind: "codex" },
      moltnet: { cliPath: cli, configPath: path.join(root, "moltnet.json"), networks: [{ id: "news", rooms: ["desk"], dms: false }] }
    };
    const [send, read] = await createProductionAgentTools(agent, { current: "schedule:occurrence" });
    // What the model is shown is what the MCP mount validates against.
    for (const tool of [send!, read!]) {
      const validate = new Ajv2020({ strict: false }).compile(tool.parameters as object);
      assert.ok(validate({ target: "desk", ...(tool === send ? { text: "hello" } : {}) }), `${tool.name} must not require a network`);
      assert.match(JSON.stringify(tool.parameters), /Your rooms: room:desk/u);
    }
    await send!.execute("call", { target: "desk", text: "hello" } as never, undefined, undefined, {} as never);
    await read!.execute("call", { target: "room:desk" } as never, undefined, undefined, {} as never);
    const [name] = (await readdir(path.join(root, "tool-state"))).filter((entry) => entry.endsWith(".json"));
    const stored = JSON.parse(await readFile(path.join(root, "tool-state", name!), "utf8")) as { network: string; target: string };
    assert.deepEqual([stored.network, stored.target], ["news", "room:desk"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
