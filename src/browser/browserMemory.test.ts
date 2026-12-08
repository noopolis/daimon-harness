import assert from "node:assert/strict";
import test from "node:test";

import { createMemoryLedger } from "@noopolis/mneme/browser";

import { bindMemoryRunId, openBrowserMemory } from "./browserMemory.js";

const withRunId = async (run: () => Promise<void> | void): Promise<void> => {
  const saved = process.env.NOOPOLIS_RUN_ID;
  delete process.env.NOOPOLIS_RUN_ID;
  try {
    await run();
  } finally {
    if (saved === undefined) delete process.env.NOOPOLIS_RUN_ID;
    else process.env.NOOPOLIS_RUN_ID = saved;
  }
};

test("a worker binds one memory run id and refuses a second", () => withRunId(() => {
  bindMemoryRunId("run-a");
  bindMemoryRunId("run-a");
  assert.equal(process.env.NOOPOLIS_RUN_ID, "run-a");
  assert.throws(() => bindMemoryRunId("run-b"), /one run per worker/u);
}));

test("openBrowserMemory gives the agent a Mneme runtime on the chosen ledger", () => withRunId(async () => {
  const kinds: string[] = [];
  const memory = openBrowserMemory({
    agentId: "keeper",
    runId: "run-memory",
    ledger: "opfs",
    ledgerFor: (kind, prefix) => { kinds.push(`${kind}:${prefix}`); return createMemoryLedger(); }
  });
  assert.deepEqual(kinds, ["opfs:daimon-memory-keeper"]);
  assert.equal(memory.runtime.authority.bankId, "keeper");
  assert.equal(await memory.exportCausal(), "");
}));
