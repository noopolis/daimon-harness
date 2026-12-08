import { createServer, type Server } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { build, type Plugin } from "esbuild";

export const stubNodeBuiltins = (): Plugin => ({
  name: "stub-node-builtins",
  setup(buildApi) {
    buildApi.onResolve({ filter: /^node:/ }, (args) => ({ path: args.path, namespace: "node-stub" }));
    buildApi.onLoad({ filter: /.*/, namespace: "node-stub" }, () => ({ contents: "export {}", loader: "js" }));
  }
});

/** Bundles a harness module and an HTML page that awaits it before Chrome dumps the DOM. */
export const writeChromeHarnessPage = async (
  directory: string,
  entry: string,
  exportName: string,
  htmlName: string,
  headScripts = ""
): Promise<void> => {
  const harnessPath = join(directory, "harness.mjs");
  const result = await build({
    bundle: true,
    entryPoints: [entry],
    format: "esm",
    logLevel: "silent",
    outfile: harnessPath,
    platform: "browser",
    plugins: [stubNodeBuiltins()],
    target: "es2022"
  });
  if (result.errors.length > 0) throw new Error(result.errors.map((error) => error.text).join("\n"));
  await writeFile(join(directory, htmlName), `<!doctype html><pre id="trace"></pre>
${headScripts}
<script type="module">
import { ${exportName} } from "./harness.mjs";
try {
  await ${exportName}();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  document.querySelector("#trace").textContent = "error " + message;
}
</script>`);
};

const contentType = (path: string): string =>
  path.endsWith(".mjs") ? "text/javascript" : path.endsWith(".html") ? "text/html" : "application/octet-stream";

/** Serves one directory on 127.0.0.1 for headless Chrome module loads. */
export const serveStaticDirectory = async (directory: string): Promise<{ url: (file: string) => string; close(): Promise<void> }> => {
  const server: Server = createServer(async (request, response) => {
    const pathname = decodeURIComponent((request.url ?? "/").split("?")[0]!);
    const relative = pathname.replace(/^\//u, "");
    if (relative.includes("..")) {
      response.writeHead(403);
      response.end();
      return;
    }
    try {
      const body = await readFile(join(directory, relative));
      response.writeHead(200, { "Content-Type": contentType(relative), "Access-Control-Allow-Origin": "*" });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("static server address unavailable");
  return {
    url: (file) => `http://127.0.0.1:${address.port}/${file}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
};