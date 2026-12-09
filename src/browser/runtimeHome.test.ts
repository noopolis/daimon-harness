import assert from "node:assert/strict";
import test from "node:test";

import { browserRuntimeHomeFiles, exportBrowserFiles, memoryFileStore, runtimeHomeLedgerStorage, scrubbedRuntimeHomeFiles } from "./runtimeHome.js";

test("a runtime home writes, appends, publishes once and exports its own relative paths", async () => {
  const store = memoryFileStore();
  const home = browserRuntimeHomeFiles(store, "agents/mara");
  await home.write("telemetry/turns/t1.json", "{}\n");
  await home.append("telemetry/turns.ndjson", "{\"a\":1}\n");
  await home.append("telemetry/turns.ndjson", "{\"a\":2}\n");
  await home.publish("private-training/pi/raw/turns/0001-t1", { "manifest.json": "m", "events.ndjson": "" });
  await assert.rejects(home.publish("private-training/pi/raw/turns/0001-t1", { "manifest.json": "again" }), /already exists/u);
  await browserRuntimeHomeFiles(store, "agents/ana").write("telemetry/turns.ndjson", "other agent");
  assert.deepEqual(await exportBrowserFiles(store, "agents/mara"), [
    { path: "private-training/pi/raw/turns/0001-t1/events.ndjson", text: "" },
    { path: "private-training/pi/raw/turns/0001-t1/manifest.json", text: "m" },
    { path: "telemetry/turns.ndjson", text: "{\"a\":1}\n{\"a\":2}\n" },
    { path: "telemetry/turns/t1.json", text: "{}\n" }
  ]);
});

test("prune keeps the newest directories by name and the home refuses paths outside it", async () => {
  const store = memoryFileStore();
  const home = browserRuntimeHomeFiles(store, "h");
  for (const name of ["0003-c", "0001-a", "0002-b"]) await home.publish(`raw/${name}`, { "manifest.json": name });
  await home.prune("raw", 2);
  assert.deepEqual((await exportBrowserFiles(store, "h")).map((file) => file.path), ["raw/0002-b/manifest.json", "raw/0003-c/manifest.json"]);
  await assert.rejects(home.write("../escape.json", "x"), /below the home/u);
  await assert.rejects(home.write("/abs.json", "x"), /below the home/u);
});

test("a scrubbed home removes held keys from every byte it writes", async () => {
  const store = memoryFileStore();
  const home = scrubbedRuntimeHomeFiles(browserRuntimeHomeFiles(store, "h"), (text) => text.split("sk-held").join("[REDACTED]"));
  await home.write("a.json", "sk-held");
  await home.append("b.ndjson", "x sk-held\n");
  await home.publish("dir", { "c.json": "sk-held sk-held" });
  assert.equal((await exportBrowserFiles(store, "h")).map((file) => file.text).join("|"), "[REDACTED]|x [REDACTED]\n|[REDACTED] [REDACTED]");
});

test("a runtime-home ledger keeps the causal log at telemetry/causal.jsonl", async () => {
  const store = memoryFileStore();
  const ledger = runtimeHomeLedgerStorage(store, "agents/mara");
  await ledger.append("causal", "{\"seq\":1}");
  await ledger.append("causal", "{\"seq\":2}");
  assert.deepEqual(await ledger.read("causal"), ["{\"seq\":1}", "{\"seq\":2}"]);
  assert.deepEqual(await exportBrowserFiles(store, "agents/mara"), [{ path: "telemetry/causal.jsonl", text: "{\"seq\":1}\n{\"seq\":2}\n" }]);
});
