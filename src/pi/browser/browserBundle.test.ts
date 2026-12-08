import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

import { chromeBinary, skipWithoutChrome, stubNodeBuiltins } from "./chrome.testkit.js";

const sessionEntry = fileURLToPath(new URL("./PiBrowserSession.ts", import.meta.url));
const wakeEntry = fileURLToPath(new URL("./chromeWake.ts", import.meta.url));
const chrome = chromeBinary;

const assertBrowserBundle = async (entry: string): Promise<string> => {
  const result = await build({
    bundle: true,
    entryPoints: [entry],
    format: "esm",
    logLevel: "silent",
    metafile: true,
    platform: "browser",
    plugins: [stubNodeBuiltins()],
    target: "es2022",
    write: false
  });
  assert.deepEqual(result.errors, []);
  const inputs = Object.keys(result.metafile.inputs);
  assert.deepEqual(inputs.filter((input) => input.startsWith("node:")), []);
  const code = result.outputFiles[0]!.text;
  assert.doesNotMatch(code, /from\s*["']node:|require\(["']node:/u);
  return code;
};

test("src/pi/browser bundles for the browser with no Node built-ins", async () => {
  await assertBrowserBundle(sessionEntry);
});

test("headless Chrome runs one faux-provider wake and records the trace", { skip: skipWithoutChrome }, async () => {
  if (chrome === undefined) throw new Error("CI has no Chrome binary. The workflow must run: npx playwright-core install --with-deps chromium");
  const bundled = await build({
    bundle: true,
    entryPoints: [wakeEntry],
    footer: { js: "globalThis.DaimonBrowserWake.publishBrowserWake();" },
    format: "iife",
    globalName: "DaimonBrowserWake",
    logLevel: "silent",
    platform: "browser",
    plugins: [stubNodeBuiltins()],
    target: "es2022",
    write: false
  });
  assert.deepEqual(bundled.errors, []);
  const code = bundled.outputFiles[0]!.text.replaceAll("</script", "<\\/script");
  const directory = await mkdtemp(join(tmpdir(), "daimon-pi-browser-chrome-"));
  const page = join(directory, "wake.html");
  try {
    await writeFile(page, `<!doctype html><pre id="trace"></pre>
<script>addEventListener("error", (event) => { document.querySelector("#trace").textContent = "error " + event.message; });</script>
<script>${code}</script>`);
    const html = await new Promise<string>((resolve, reject) => {
      const child = spawn(chrome, [
        "--headless=new",
        "--disable-gpu",
        "--virtual-time-budget=8000",
        "--dump-dom",
        pathToFileURL(page).href
      ], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => { out += chunk; });
      child.stderr.on("data", (chunk) => { err += chunk; });
      child.on("error", reject);
      child.on("close", (status) => status === 0 ? resolve(out) : reject(new Error(err || `chrome exited ${status}`)));
    });
    const trace = html.match(/<pre id="trace">([^<]*)<\/pre>/u)?.[1] ?? "";
    if (!trace.includes('"reply":"acted"') || !trace.includes('"status":"completed"') || !trace.includes("agent_end")) {
      throw new Error(trace.slice(0, 400) || "empty trace");
    }
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});
