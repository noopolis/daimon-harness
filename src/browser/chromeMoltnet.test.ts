import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

import { chromeBinary, readTextWithChrome, skipWithoutChrome, stubNodeBuiltins } from "../pi/browser/chrome.testkit.js";

const harnessEntry = fileURLToPath(new URL("./chromeMoltnetHarness.ts", import.meta.url));

test("headless Chrome shares one in-memory Moltnet between two agents", { skip: skipWithoutChrome }, async () => {
  if (chromeBinary === undefined) throw new Error("CI has no Chrome binary. The workflow must run: npx playwright-core install --with-deps chromium");
  const directory = await mkdtemp(join(tmpdir(), "daimon-browser-moltnet-chrome-"));
  try {
    const bundled = await build({
      bundle: true,
      entryPoints: [harnessEntry],
      footer: {
        js: "void (async () => { try { await globalThis.DaimonBrowserMoltnet.publishChromeMoltnet(); } catch (error) { const message = error instanceof Error ? error.message : String(error); const node = document.querySelector('#trace'); if (node) node.textContent = 'error ' + message; } })();"
      },
      format: "iife",
      globalName: "DaimonBrowserMoltnet",
      logLevel: "silent",
      platform: "browser",
      plugins: [stubNodeBuiltins()],
      target: "es2022",
      write: false
    });
    assert.deepEqual(bundled.errors, []);
    const code = bundled.outputFiles[0]!.text.replaceAll("</script", "<\\/script");
    const page = join(directory, "moltnet.html");
    await writeFile(page, `<!doctype html><pre id="trace"></pre>
<script>addEventListener("error", (event) => { document.querySelector("#trace").textContent = "error " + event.message; });</script>
<script>${code}</script>`);
    const trace = await readTextWithChrome(pathToFileURL(page).href, "#trace");
    if (trace.startsWith("error ")) throw new Error(trace);
    const result = JSON.parse(trace) as {
      alphaSend: boolean;
      betaReadCount: number;
      betaReadText: string;
      vaultDenied: boolean;
    };
    assert.equal(result.alphaSend, true);
    assert.ok(result.betaReadCount >= 1);
    assert.match(result.betaReadText, /hello desk/u);
    assert.equal(result.vaultDenied, true);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});