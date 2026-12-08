import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const entry = fileURLToPath(new URL("./browserEntry.ts", import.meta.url));

const stubNode = {
  name: "stub-node-builtins",
  setup(buildApi: import("esbuild").PluginBuild) {
    buildApi.onResolve({ filter: /^node:/ }, (args) => ({ path: args.path, namespace: "node-stub" }));
    buildApi.onLoad({ filter: /.*/, namespace: "node-stub" }, () => ({ contents: "export {}", loader: "js" }));
  }
};

test("src/browser entry bundles for the browser without node built-ins", async () => {
  const result = await build({
    bundle: true,
    entryPoints: [entry],
    format: "esm",
    logLevel: "silent",
    metafile: true,
    platform: "browser",
    plugins: [stubNode],
    target: "es2022",
    write: false
  });
  assert.deepEqual(result.errors, []);
  const inputs = Object.keys(result.metafile.inputs);
  assert.deepEqual(inputs.filter((input) => input.startsWith("node:")), []);
  const code = result.outputFiles[0]!.text;
  assert.doesNotMatch(code, /from\s*["']node:|require\(["']node:/u);
});