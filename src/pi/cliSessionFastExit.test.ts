import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ENGINE_OUTPUT_RECORD_DIRECTORY } from "../engines/descriptorContracts.js";
import { createCliSessionFactory } from "./cliSession.js";

const OLD_RECORDS = 400;

/** A shell stub: it starts and exits in a few milliseconds, faster than any Node engine. */
const stub = (frames: readonly unknown[]): string =>
  `#!/bin/sh\n${frames.map((frame) => `printf '%s\\n' '${JSON.stringify(frame)}'`).join("\n")}\n`;

/**
 * An engine that finishes before the session is done preparing must still be
 * heard. The session used to spawn the child and only then await opening its
 * stdout record; a child that exited inside that await had its `close` (and,
 * once Node flushed the unread pipes, its stdout) go by with no listener, so
 * the turn waited out its whole deadline. On a loaded CI runner a fake engine
 * finishing in a few milliseconds hit this. Here the gap is made wide on
 * purpose: a runtime home full of old records makes the record's pruning
 * slower than the engine's whole run.
 */
test("an engine that exits while its output record is still opening completes the turn", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "daimon-cli-fast-exit-"));
  try {
    const runtimeHomePath = path.join(root, "runtime");
    const records = path.join(runtimeHomePath, ENGINE_OUTPUT_RECORD_DIRECTORY);
    await mkdir(records, { recursive: true, mode: 0o700 });
    await Promise.all(Array.from({ length: OLD_RECORDS }, (_, index) => writeFile(path.join(records, `old-${index}.codex.stdout.jsonl`), "")));
    const engine = path.join(root, "codex-stub.sh");
    await writeFile(engine, stub([{ type: "item.completed", item: { type: "agent_message", text: "heard" } }, { type: "turn.completed" }]), { mode: 0o700 });
    const { session } = await createCliSessionFactory({ command: "/bin/sh", commandArgs: [engine], engine: "codex", timeoutMs: 10_000 })({ cwd: root, runtimeHomePath });
    let reply = "";
    session.subscribe((event) => {
      if (event.type === "turn_end" && "content" in event.message && Array.isArray(event.message.content)) {
        reply = event.message.content.filter((entry) => entry.type === "text").map((entry) => entry.text).join("");
      }
    });
    await session.prompt("wake");
    assert.equal(reply, "heard");
    assert.ok((await readdir(records)).length <= 8, "the record still prunes old wakes");
    session.dispose();
    await session.disposeAsync?.();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
