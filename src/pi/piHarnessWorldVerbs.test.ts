import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import type { createAgentSession } from "@earendil-works/pi-coding-agent";

import { WORLD_VERB_NAMES, WORLD_VERB_SCHEMAS } from "../core/index.js";
import { PiHarnessAdapter, type PiSessionFactory } from "./piHarness.js";
import { createPiWorldVerbTools } from "./worldTools.js";

type SessionInput = Parameters<PiSessionFactory>[0];
type SessionResult = Awaited<ReturnType<typeof createAgentSession>>;

const roots: string[] = [];
test.beforeEach(() => { process.env.NOOPOLIS_RUN_ID = "run-test-pi-world-verbs"; });
test.afterEach(async () => {
  delete process.env.NOOPOLIS_RUN_ID;
  await Promise.all(roots.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const localModel = Object.freeze({
  auth: { method: "none" as const },
  endpoint: { baseUrl: "http://127.0.0.1:11434/v1", compatibility: "openai" as const },
  name: "llama3.2",
  provider: "local"
});

const start = async (tools?: string[], memory = false) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noopolis-daimon-pi-world-verbs-"));
  roots.push(root);
  const calls: SessionInput[] = [];
  const prompts: string[] = [];
  const factory: PiSessionFactory = async (input) => {
    calls.push(input);
    return { session: { async prompt(prompt: string) { prompts.push(prompt); }, subscribe() { return () => {}; }, dispose() {} } } as unknown as SessionResult;
  };
  const adapter = new PiHarnessAdapter({
    authPath: path.join(root, "auth.json"),
    model: localModel,
    sessionFactory: factory,
    world: { url: "http://simfile-world:19972/v1/world", tokenEnv: "VERB_WORLD_TOKEN" },
    worldTools: "verbs",
    ...(memory ? { memory: { tokenBudget: 1_200 } } : {})
  });
  const handle = await adapter.startAgent({
    id: "dev", name: "Dev", instructions: "Get a coffee.",
    runtimeHomePath: path.join(root, "runtime"), workspacePath: path.join(root, "workspace"),
    ...(tools === undefined ? {} : { tools })
  });
  return { root, calls, prompts, handle };
};

test("the Pi verb tools register the core contract schemas unchanged", () => {
  const tools = createPiWorldVerbTools({
    world: { url: "http://127.0.0.1:1/v1/world", tokenEnv: "WORLD_TOKEN" }, contextRef: {}, readEnvironment: () => "token"
  });
  assert.deepEqual(tools.map((tool) => tool.name), [...WORLD_VERB_NAMES]);
  for (const tool of tools) {
    assert.deepEqual(JSON.parse(JSON.stringify(tool.parameters)), WORLD_VERB_SCHEMAS[tool.name as keyof typeof WORLD_VERB_SCHEMAS], tool.name);
  }
});

test("a verbs agent holds exactly the eight verbs, and its wake text reaches the model", async () => {
  const { calls, prompts, handle } = await start([]);
  const input = calls[0]!;
  assert.deepEqual(input.tools, [...WORLD_VERB_NAMES]);
  assert.deepEqual((input.customTools as { name: string }[]).map((tool) => tool.name), [...WORLD_VERB_NAMES]);
  assert.match(input.resourceLoader?.getSystemPrompt?.() ?? "", /eight verbs: read, say, go, leave, wait, use, hand and take/u);
  await handle.wake({ id: "beat-3", kind: "schedule", text: "16:05 Thursday. You are in Brewed Awakening (cafe).\nRules: none" });
  assert.match(prompts[0]!, /holds this wake's world authority/u);
  assert.match(prompts[0]!, /You are in Brewed Awakening/u);
  assert.doesNotMatch(prompts[0]!, /world_claim/u);
  await handle.stop();
});

test("the verb read replaces Pi's file read; the other coding tools stay", async () => {
  const { calls, handle } = await start();
  const input = calls[0]!;
  const names = input.tools ?? [];
  assert.equal(names.filter((name) => name === "read").length, 1);
  assert.ok(names.includes("bash"));
  const custom = (input.customTools as { name: string; description: string }[]).find((tool) => tool.name === "read");
  assert.match(custom!.description, /Everything new in reach/u);
  await handle.stop();
});

test("a nudge wake keeps its token out of the prompt and writes a world trajectory", async () => {
  const { root, prompts, handle } = await start([]);
  await handle.wake({
    id: "moltnet:world-nudge-7", kind: "message", from: "world",
    text: JSON.stringify({ version: "simfile.world-nudge.v1", run_id: "run-cafe", tick: 7, decision_token: "secret-verb-decision" }),
    delivery: { eventId: "moltnet:world-nudge-7", sender: "world", target: "dev", contextId: "dm:dev:world" }
  });
  assert.equal(prompts[0]!.includes("secret-verb-decision"), false);
  assert.match(prompts[0]!, /run-cafe/u);
  const trajectory = await readFile(path.join(root, "runtime", "telemetry", "world-trajectories", "moltnet_world-nudge-7.json"), "utf8");
  assert.equal(JSON.parse(trajectory).schema, "daimon.world_trajectory.v1");
  await handle.stop();
});

test("with memory the wake identity prints once, and nothing asks for a discovery round", async () => {
  const { prompts, handle } = await start([], true);
  await handle.wake({ id: "beat-4", kind: "schedule", text: "07:00 Friday. You are at the counter.\nPeople: Max (staff)" });
  assert.equal(prompts[0]!.split("Wake event:").length - 1, 1);
  assert.match(prompts[0]!, /People: Max \(staff\)/u);
  assert.doesNotMatch(prompts[0]!, /Observe current state|world_status|world_capabilities|world_affordances/u);
  await handle.stop();
});
