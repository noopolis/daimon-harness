import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import { chromeBinary, readTextWithChrome, skipWithoutChrome, stubNodeBuiltins } from "../pi/browser/chrome.testkit.js";
import { serveStaticDirectory } from "./chromePage.js";
import { startCorsMcpHttp } from "./fixtures/corsMcpHttp.js";

const harnessEntry = fileURLToPath(new URL("./chromeMcpHarness.ts", import.meta.url));

test("headless Chrome calls streamable HTTP MCP with bearer auth and replays receipts", { skip: skipWithoutChrome }, async () => {
  if (chromeBinary === undefined) throw new Error("CI has no Chrome binary. The workflow must run: npx playwright-core install --with-deps chromium");
  const fixture = await startCorsMcpHttp();
  const directory = await mkdtemp(join(tmpdir(), "daimon-browser-mcp-chrome-"));
  try {
    const config = {
      database: `daimon-mcp-${Date.now()}`,
      mcpUrl: fixture.url,
      bearer: fixture.bearer
    };
    const bundled = await build({
      bundle: true,
      entryPoints: [harnessEntry],
      footer: {
        js: "void (async () => { try { await globalThis.DaimonBrowserMcp.publishChromeMcp(); } catch (error) { const message = error instanceof Error ? error.message : String(error); const node = document.querySelector('#trace'); if (node) node.textContent = 'error ' + message; } })();"
      },
      format: "iife",
      globalName: "DaimonBrowserMcp",
      logLevel: "silent",
      platform: "browser",
      plugins: [stubNodeBuiltins()],
      target: "es2022",
      write: false
    });
    assert.deepEqual(bundled.errors, []);
    const code = bundled.outputFiles[0]!.text.replaceAll("</script", "<\\/script");
    const page = join(directory, "mcp.html");
    await writeFile(
      page,
      `<!doctype html><pre id="trace"></pre>
<script>globalThis.__DAIMON_MCP_TEST__ = ${JSON.stringify(config)};</script>
<script>addEventListener("error", (event) => { document.querySelector("#trace").textContent = "error " + event.message; });</script>
<script>${code}</script>`
    );
    const server = await serveStaticDirectory(directory);
    try {
      const trace = await readTextWithChrome(server.url("mcp.html"), "#trace");
      if (trace.startsWith("error ")) throw new Error(trace);
      const result = JSON.parse(trace) as { toolNames: string[]; first: string; second: string };
      assert.deepEqual(result.toolNames, ["mcp_fixture_checkpoint"]);
      assert.match(result.first, /checkpoint:one/u);
      assert.equal(result.first, result.second);
    } finally {
      await server.close();
    }
  } finally {
    await fixture.close();
    await rm(directory, { force: true, recursive: true });
  }
});