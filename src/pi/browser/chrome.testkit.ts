import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build, type Plugin } from "esbuild";
import { chromium, type BrowserContext, type Page } from "playwright-core";

/**
 * Test-only helpers for the headless Chrome tests in this folder. Not part of
 * the package build (`*.testkit.ts` is excluded like `*.test.ts`).
 */
const LOCAL_BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser"
];

/** CHROME_PATH, then Playwright's Chromium, then a browser already on the machine. */
export const resolveChromeBinary = (): string | undefined => {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv !== undefined && fromEnv.length > 0) {
    if (!existsSync(fromEnv)) throw new Error(`CHROME_PATH does not exist: ${fromEnv}`);
    return fromEnv;
  }
  try {
    const playwright = chromium.executablePath();
    if (existsSync(playwright)) return playwright;
  } catch {
    // Playwright has no browser build for this platform.
  }
  for (const candidate of LOCAL_BROWSERS) {
    if (existsSync(candidate)) return candidate;
  }
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try {
      const found = execFileSync("which", [name], { encoding: "utf8" }).trim();
      if (found.length > 0 && existsSync(found)) return found;
    } catch {
      // Not on PATH.
    }
  }
  return undefined;
};

export const chromeBinary = resolveChromeBinary();

/** Skip reason for Chrome tests on a machine with no browser. CI must have one. */
export const skipWithoutChrome = chromeBinary === undefined && process.env.CI !== "true"
  ? "no Chrome or Chromium binary; set CHROME_PATH or run npx playwright-core install chromium"
  : false;

/**
 * Flags on every Chrome launch: a mock keychain and a basic password store,
 * so macOS never asks for the user's keychain. Every launch also gets a fresh
 * temp profile, never the user's.
 */
export const CHROME_ISOLATION_FLAGS: readonly string[] = Object.freeze(["--use-mock-keychain", "--password-store=basic"]);

const createChromeProfile = (): Promise<string> => mkdtemp(join(tmpdir(), "daimon-chrome-profile-"));

/** Chrome helpers can still write for a moment after close, so retry until the profile is gone. */
const removeProfile = async (profileDirectory: string): Promise<void> => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await rm(profileDirectory, { force: true, recursive: true, maxRetries: 3, retryDelay: 50 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (!existsSync(profileDirectory)) return;
  }
  throw new Error(`could not remove Chrome profile ${profileDirectory}`);
};

/** Stubs `node:*` imports with empty modules and records who imported them. */
export const stubNodeBuiltins = (importers: string[] = []): Plugin => ({
  name: "stub-node-builtins",
  setup(builder) {
    builder.onResolve({ filter: /^node:/ }, (args) => {
      importers.push(`${args.path} <- ${args.importer}`);
      return { path: args.path, namespace: "node-stub" };
    });
    builder.onLoad({ filter: /.*/, namespace: "node-stub" }, () => ({ contents: "export {}", loader: "js" }));
  }
});

export interface BrowserBundle {
  code: string;
  inputs: string[];
  nodeImporters: string[];
}

export const bundleForBrowser = async (entry: string): Promise<BrowserBundle> => {
  const nodeImporters: string[] = [];
  const result = await build({
    bundle: true,
    entryPoints: [entry],
    format: "esm",
    logLevel: "silent",
    metafile: true,
    platform: "browser",
    plugins: [stubNodeBuiltins(nodeImporters)],
    target: "es2022",
    write: false
  });
  if (result.errors.length > 0) throw new Error(JSON.stringify(result.errors));
  return { code: result.outputFiles[0]!.text, inputs: Object.keys(result.metafile.inputs), nodeImporters };
};

/** A page that spawns Daimon module workers from `/worker.js` and logs every reply. */
export const DAIMON_PAGE = `<!doctype html><meta charset="utf-8"><title>daimon</title><script>
const workers = new Map();
const pending = new Map();
let next = 0;
window.daimonReplies = [];
window.spawnDaimon = (name) => {
  const worker = new Worker("/worker.js", { type: "module", name });
  worker.onmessage = (event) => {
    window.daimonReplies.push(event.data);
    pending.get(event.data.id)?.(event.data);
    pending.delete(event.data.id);
  };
  worker.onerror = (event) => window.daimonReplies.push({ workerError: String(event.message) });
  workers.set(name, worker);
};
window.callDaimon = (name, request) => new Promise((resolve) => {
  const id = ++next;
  pending.set(id, resolve);
  workers.get(name).postMessage({ ...request, id });
});
window.stopDaimon = (name) => { workers.get(name)?.terminate(); workers.delete(name); };
</script>`;

export interface ServedPage {
  origin: string;
  close(): Promise<void>;
}

/** Serves the Daimon page and a worker bundle on 127.0.0.1, a secure context for OPFS and WebCrypto. */
export const serveDaimonPage = async (workerCode: string): Promise<ServedPage> => {
  const server = createServer((request, response) => {
    if (request.url === "/worker.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(workerCode);
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(DAIMON_PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  };
};

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

export interface ChromeSession {
  context: BrowserContext;
  page: Page;
  profileDirectory: string;
  requests: RecordedRequest[];
  consoleLines: string[];
  pageErrors: string[];
  close(): Promise<void>;
}

/**
 * Launches headless Chrome on a fresh temp profile with the isolation flags,
 * and records every request, console line and page error, workers included.
 */
export const openChrome = async (): Promise<ChromeSession> => {
  if (chromeBinary === undefined) throw new Error("CI has no Chrome binary. Set CHROME_PATH.");
  const profileDirectory = await createChromeProfile();
  const context = await chromium.launchPersistentContext(profileDirectory, {
    args: [...CHROME_ISOLATION_FLAGS],
    executablePath: chromeBinary,
    headless: true
  });
  const requests: RecordedRequest[] = [];
  const consoleLines: string[] = [];
  const pageErrors: string[] = [];
  context.on("request", (request) => {
    requests.push({ url: request.url(), method: request.method(), headers: request.headers(), body: request.postData() ?? "" });
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.on("console", (message) => consoleLines.push(message.text()));
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("worker", (worker) => worker.on("console", (message) => consoleLines.push(message.text())));
  return {
    context, page, profileDirectory, requests, consoleLines, pageErrors,
    close: async () => {
      await context.close();
      await removeProfile(profileDirectory);
    }
  };
};

/** Opens `url` in a fresh headless Chrome, waits until `selector` has text, and returns that text. */
export const readTextWithChrome = async (url: string, selector: string, timeoutMs = 20_000): Promise<string> => {
  const chrome = await openChrome();
  try {
    await chrome.page.goto(url);
    const query = `document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`;
    await chrome.page.waitForFunction(`(${query}).length > 0`, undefined, { timeout: timeoutMs });
    return await chrome.page.evaluate(query) as string;
  } finally {
    await chrome.close();
  }
};

/**
 * Every IndexedDB record and OPFS file of the page origin, bytes decoded as
 * text. Plain source, because tsx would inject helpers a page cannot see.
 */
const DUMP_ORIGIN_STORAGE = `(async () => {
  const decode = (value) => {
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return new TextDecoder().decode(value);
    if (value instanceof CryptoKey) return "[CryptoKey]";
    if (Array.isArray(value)) return value.map(decode);
    if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, decode(entry)]));
    return value;
  };
  const promised = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const parts = [];
  for (const info of await indexedDB.databases()) {
    const database = await promised(indexedDB.open(info.name));
    for (const store of Array.from(database.objectStoreNames)) {
      const records = await promised(database.transaction(store).objectStore(store).getAll());
      parts.push(info.name + "/" + store + ": " + JSON.stringify(decode(records)));
    }
    database.close();
  }
  const walk = async (directory, prefix) => {
    for await (const [name, handle] of directory) {
      if (handle.kind === "directory") await walk(handle, prefix + name + "/");
      else parts.push("opfs:" + prefix + name + ": " + await (await handle.getFile()).text());
    }
  };
  await walk(await navigator.storage.getDirectory(), "");
  return parts.join("\\n");
})()`;

export const dumpOriginStorage = (page: Page): Promise<string> => page.evaluate(DUMP_ORIGIN_STORAGE) as Promise<string>;

export interface DaimonWorkerReply {
  id: number;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: { name: string; message: string };
}

/** Drives Daimon workers on the served page by name. */
export const daimonClient = (page: Page) => {
  const call = (worker: string, request: Record<string, unknown>) =>
    page.evaluate(`window.callDaimon(${JSON.stringify(worker)}, ${JSON.stringify(request)})`) as Promise<DaimonWorkerReply>;
  return {
    spawn: (worker: string) => page.evaluate(`window.spawnDaimon(${JSON.stringify(worker)})`),
    stop: (worker: string) => page.evaluate(`window.stopDaimon(${JSON.stringify(worker)})`),
    replies: () => page.evaluate("JSON.stringify(window.daimonReplies)") as Promise<string>,
    call,
    ok: async (worker: string, request: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const reply = await call(worker, request);
      if (!reply.ok) throw new Error(`${String(request.type)}: ${reply.error?.message}`);
      return reply.result ?? {};
    }
  };
};

/**
 * Fails unless `key` appears only in requests to `origin`, and there only in
 * an auth header, never in a URL or body. Also checks every named text.
 */
export const assertKeyOnlyReachedProvider = (chrome: ChromeSession, key: string, origin: string, texts: Record<string, string>): number => {
  let carried = 0;
  for (const request of chrome.requests) {
    if (!`${request.url}\n${JSON.stringify(request.headers)}\n${request.body}`.includes(key)) continue;
    carried += 1;
    if (new URL(request.url).origin !== origin) throw new Error(`key sent to ${request.url}`);
    if (request.url.includes(key) || request.body.includes(key)) throw new Error(`key in the URL or body of ${request.url}`);
    const inHeaders = Object.entries(request.headers).filter(([, value]) => value.includes(key)).map(([name]) => name);
    if (inHeaders.some((name) => !["authorization", "x-api-key", "x-goog-api-key"].includes(name))) {
      throw new Error(`key in header ${inHeaders.join(",")} of ${request.url}`);
    }
  }
  const all = { ...texts, console: chrome.consoleLines.join("\n"), errors: chrome.pageErrors.join("\n") };
  for (const [where, text] of Object.entries(all)) {
    if (text.includes(key)) throw new Error(`key leaked into ${where}`);
  }
  return carried;
};

/** CORS headers for stubbed provider responses. */
export const STUB_CORS = Object.freeze({ "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*" });

const sseChunk = (body: Record<string, unknown>): string =>
  `data: ${JSON.stringify({ id: "gen-1", object: "chat.completion.chunk", created: 1, model: "stub", ...body })}\n\n`;
const STUB_USAGE = { prompt_tokens: 120, completion_tokens: 3, total_tokens: 123 };

/** An OpenAI-compatible chat completions stream that replies with `text`. */
export const openAiTextStream = (text: string): string =>
  sseChunk({ choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] })
  + sseChunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: STUB_USAGE })
  + "data: [DONE]\n\n";

/** An OpenAI-compatible chat completions stream that calls one tool. */
export const openAiToolCallStream = (name: string, args: Record<string, unknown>): string =>
  sseChunk({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: null }] })
  + sseChunk({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: STUB_USAGE })
  + "data: [DONE]\n\n";
