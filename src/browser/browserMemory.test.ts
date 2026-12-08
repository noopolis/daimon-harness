import assert from "node:assert/strict";
import test from "node:test";

import { createMemoryLedger } from "@noopolis/mneme/browser";

import { openBrowserMemory } from "./browserMemory.js";

const withoutRunIdEnv = async (run: () => Promise<void> | void): Promise<void> => {
  const saved = process.env.NOOPOLIS_RUN_ID;
  delete process.env.NOOPOLIS_RUN_ID;
  try {
    await run();
  } finally {
    if (saved === undefined) delete process.env.NOOPOLIS_RUN_ID;
    else process.env.NOOPOLIS_RUN_ID = saved;
  }
};

test("openBrowserMemory gives the agent a Mneme runtime on the chosen ledger", () => withoutRunIdEnv(async () => {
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

test("the run id goes to Mneme as an option, never through the environment", () => withoutRunIdEnv(() => {
  const ledgerFor = () => createMemoryLedger();
  openBrowserMemory({ agentId: "keeper", runId: "run-a", ledgerFor });
  openBrowserMemory({ agentId: "scout", runId: "run-b", ledgerFor });
  assert.equal(process.env.NOOPOLIS_RUN_ID, undefined);
  assert.throws(() => openBrowserMemory({ agentId: "keeper", runId: " ", ledgerFor }), /non-blank/u);
}));
