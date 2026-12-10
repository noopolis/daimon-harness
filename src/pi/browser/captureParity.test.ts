import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";

import type { StreamFn } from "@earendil-works/pi-agent-core/base";
import { createAssistantMessageEventStream, fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/base";
import { AuthStorage, createAgentSession, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";

import {
  BrowserHarnessAdapter,
  BrowserKeyVault,
  BrowserTurnRecorder,
  browserRuntimeHomeFiles,
  exportBrowserFiles,
  memoryFileStore,
  memoryLedgerStorage
} from "../../browser/index.js";
import type { WakeEvent } from "../../core/index.js";
import { PiAgentHandle } from "../piAgentHandle.js";
import { bindPiRawTrainingCapture, type PiRawTrainingCaptureRef } from "../rawTrainingCapture.js";
import type { PiTurnTraceModel } from "../turnTrace.js";
import { createPiBrowserMind } from "./piBrowserMind.js";

const RAW = { enabled: true, retention: { maxTurns: 5 } } as const;
const EVENT: WakeEvent = { id: "moltnet:parity", kind: "message", from: "world", text: "ping" };
const MODEL: PiTurnTraceModel = { authMethod: "api_key", model: "faux-1", provider: "faux" };

/** A provider transport as Pi's real ones behave: the payload and response seams fire around the reply. */
const providerStream = (text: string): StreamFn => (model, context, options) => {
  const stream = createAssistantMessageEventStream();
  const message = fauxAssistantMessage(text);
  void (async () => {
    await options?.onPayload?.({ model: model.id, system: context.systemPrompt, messages: context.messages, tools: context.tools ?? [] }, model);
    await options?.onResponse?.({ status: 200, headers: { "x-request-id": "parity" } }, model);
    stream.push({ type: "start", partial: message });
    stream.push({ type: "done", reason: "stop", message });
    stream.end(message);
  })();
  return stream;
};

type Shape = string | Shape[] | { [key: string]: Shape };

/** Keys and value types, never values: what two formats must agree on. */
const shape = (value: unknown): Shape => {
  if (value === null) return "null";
  if (Array.isArray(value)) return [...new Set(value.map((entry) => JSON.stringify(shape(entry))))].sort().map((entry) => JSON.parse(entry) as Shape);
  if (typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape((value as Record<string, unknown>)[key])]));
  }
  if (typeof value === "string") {
    if (/^[0-9a-f]{8}$/u.test(value)) return "string:hex8";
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(value)) return "string:uuid";
    if (/^[0-9a-f]{64}$/u.test(value)) return "string:sha256";
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return "string:time";
  }
  return typeof value;
};

const fileShape = (path: string, text: string): Shape => path.endsWith(".json")
  ? shape(JSON.parse(text))
  : text.split("\n").filter((line) => line.length > 0).map((line) => shape(JSON.parse(line)));

/** Turn directories carry the start time; everything else is fixed by the turn id. */
const stablePath = (path: string): string => path.replace(/\/\d{13}-/u, "/<started>-");

const CAPTURED = /^(telemetry\/(causal\.jsonl|turns\.ndjson|turns\/|world-trajectories)|private-training\/)/u;

const nodeTree = async (root: string): Promise<Map<string, string>> => {
  const tree = new Map<string, string>();
  const walk = async (directory: string): Promise<void> => {
    for (const name of await readdir(directory)) {
      const path = join(directory, name);
      if ((await stat(path)).isDirectory()) await walk(path);
      else tree.set(relative(root, path), await readFile(path, "utf8"));
    }
  };
  await walk(root);
  return new Map([...tree].filter(([path]) => CAPTURED.test(path)));
};

const shapes = (tree: Map<string, string>): Record<string, Shape> =>
  Object.fromEntries([...tree].map(([path, text]) => [stablePath(path), fileShape(path, text)]).sort(([a], [b]) => String(a).localeCompare(String(b))));

test("a browser turn writes the same runtime-home files and record shapes as a Node turn", async () => {
  process.env.NOOPOLIS_RUN_ID = "run-capture-parity";
  const faux = registerFauxProvider();
  const piModel = faux.getModel();
  const root = await mkdtemp(join(tmpdir(), "daimon-capture-parity-"));
  try {
    const home = join(root, "home");
    const { session } = await createAgentSession({
      agentDir: root,
      authStorage: AuthStorage.inMemory({ faux: { type: "api_key", key: "test" } }),
      cwd: root,
      model: piModel,
      noTools: "all",
      sessionManager: SessionManager.create(root, join(root, "sessions")),
      settingsManager: SettingsManager.inMemory({ retry: { enabled: false } })
    });
    session.agent.streamFn = providerStream("acted");
    const ref: PiRawTrainingCaptureRef = {};
    bindPiRawTrainingCapture(session, ref);
    const node = new PiAgentHandle("mara", session, async () => session, home, MODEL, undefined, undefined, {}, undefined, ref, RAW, undefined, session);
    assert.equal((await node.wake(EVENT)).text, "acted");
    const nodeFiles = await nodeTree(home);

    const files = memoryFileStore();
    const ledger = memoryLedgerStorage();
    const vault = new BrowserKeyVault();
    await vault.set("openrouter", "sk-or-v1-parity-0123456789abcdefghij");
    const adapter = new BrowserHarnessAdapter({
      createMind: createPiBrowserMind({ provider: "openrouter", model: "faux-1" }, {
        streamFn: providerStream("acted"),
        resolveModel: async () => ({ ...piModel, provider: "openrouter" }),
        rawTrainingCapture: RAW
      }),
      vault,
      recorder: new BrowserTurnRecorder({ storage: ledger, runId: "run-capture-parity" }),
      homeFor: (agentId) => browserRuntimeHomeFiles(files, agentId)
    });
    const browser = await adapter.startAgent({ id: "mara", name: "mara", instructions: "", workspacePath: "browser:/w", runtimeHomePath: "browser:/mara" });
    assert.equal((await browser.wake(EVENT)).text, "acted");
    const browserFiles = new Map((await exportBrowserFiles(files, "mara")).map((file) => [file.path, file.text]));
    browserFiles.set("telemetry/causal.jsonl", (await ledger.read("causal")).map((line) => `${line}\n`).join(""));

    assert.deepEqual([...browserFiles.keys()].map(stablePath).sort(), [...nodeFiles.keys()].map(stablePath).sort());
    assert.deepEqual(shapes(browserFiles), shapes(nodeFiles));
    assert.ok([...browserFiles.keys()].some((path) => path.endsWith("/pi-session.jsonl")), "the raw capture is part of the comparison");
  } finally {
    delete process.env.NOOPOLIS_RUN_ID;
    faux.unregister();
    await rm(root, { force: true, recursive: true });
  }
});
