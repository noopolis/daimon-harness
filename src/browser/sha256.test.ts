import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";

import { sha256Hex } from "./sha256.js";

const nodeSha = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

test("sha256Hex equals node:crypto on padding edges, Unicode and random input", () => {
  const cases = ["", "abc", "é€😀", "a".repeat(55), "a".repeat(56), "a".repeat(63), "a".repeat(64), "a".repeat(1000)];
  for (let i = 0; i < 200; i += 1) cases.push(randomBytes(i * 3).toString("base64") + "ß漢");
  for (const text of cases) assert.equal(sha256Hex(text), nodeSha(text), JSON.stringify(text.slice(0, 20)));
});
