import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { StreamFn } from "@earendil-works/pi-agent-core/base";
import { createAssistantMessageEventStream, fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/base";
import { AuthStorage, createAgentSession, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";

import type { TurnTraceInput } from "../../core/index.js";
import { PiAgentHandle, type PiSessionLike } from "../piAgentHandle.js";
import type { PiTurnTraceModel } from "../turnTrace.js";
import { PiBrowserSession } from "./PiBrowserSession.js";

const model: PiTurnTraceModel = { authMethod: "api_key", model: "faux-1", provider: "faux" };

const scriptedStream = (text: string): StreamFn => () => {
  const stream = createAssistantMessageEventStream();
  const message = fauxAssistantMessage(text);
  queueMicrotask(() => {
    stream.push({ type: "start", partial: message });
    stream.push({ type: "done", reason: "stop", message });
    stream.end(message);
  });
  return stream;
};

const stable = (trace: TurnTraceInput<PiTurnTraceModel>) => ({
  outputText: trace.outputText,
  promptText: trace.promptText,
  status: trace.status,
  tools: trace.tools.map((tool) => ({ kind: tool.kind, name: tool.name, type: tool.type }))
});

const wake = async (session: PiSessionLike): Promise<TurnTraceInput<PiTurnTraceModel>> => {
  const root = await mkdtemp(join(tmpdir(), "daimon-pi-browser-parity-"));
  let recorded: TurnTraceInput<PiTurnTraceModel> | undefined;
  const handle = new PiAgentHandle(
    "mara",
    session,
    async () => session,
    root,
    model,
    undefined,
    undefined,
    { traceTurn: async (trace) => { recorded = trace; } }
  );
  try {
    const outcome = await handle.wake({ id: "moltnet:parity", kind: "message", from: "world", text: "ping" });
    assert.equal(outcome.text, "acted");
    assert.ok(recorded);
    return recorded;
  } finally {
    session.dispose();
    await rm(root, { force: true, recursive: true });
  }
};

test("pi-agent-core is a direct dependency pinned to the coding-agent copy", () => {
  const root = new URL("../../../package.json", import.meta.url);
  const manifest = JSON.parse(readFileSync(root, "utf8")) as { dependencies: Record<string, string> };
  const version = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")).version as string;
  const pinned = version("../../../node_modules/@earendil-works/pi-agent-core/package.json");
  const nested = version("../../../node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-agent-core/package.json");
  assert.equal(manifest.dependencies["@earendil-works/pi-agent-core"], pinned);
  assert.equal(nested, pinned);
});

test("PiAgentHandle turn traces match through AgentSession and PiBrowserSession", async () => {
  process.env.NOOPOLIS_RUN_ID = "run-pi-browser-parity";
  const faux = registerFauxProvider();
  const piModel = faux.getModel();
  const streamFn = scriptedStream("acted");
  const root = await mkdtemp(join(tmpdir(), "daimon-pi-browser-node-"));
  try {
    const { session } = await createAgentSession({
      agentDir: root,
      authStorage: AuthStorage.inMemory({ faux: { type: "api_key", key: "test" } }),
      cwd: root,
      model: piModel,
      noTools: "all",
      sessionManager: SessionManager.inMemory(root),
      settingsManager: SettingsManager.inMemory({ retry: { enabled: false } })
    });
    session.agent.streamFn = streamFn;
    const nodeTrace = await wake(session);
    const browser = new PiBrowserSession({ getApiKey: () => "test", model: piModel, streamFn, systemPrompt: session.agent.state.systemPrompt });
    const browserTrace = await wake(browser);
    assert.deepEqual(stable(browserTrace), stable(nodeTrace));
  } finally {
    delete process.env.NOOPOLIS_RUN_ID;
    faux.unregister();
    await rm(root, { force: true, recursive: true });
  }
});
