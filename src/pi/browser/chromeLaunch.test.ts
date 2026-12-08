import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CHROME_ISOLATION_FLAGS, openChrome, skipWithoutChrome } from "./chrome.testkit.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const TESTKIT = join("src", "pi", "browser", "chrome.testkit.ts");
/** Ways to start a browser. Only the testkit may use them. */
const LAUNCH = /chromium\s*\.\s*(launch|connect)|launchPersistentContext|connectOverCDP|["']--headless|puppeteer|spawn\([^)]*chrome/iu;
const REQUIRED = ["--use-mock-keychain", "--password-store=basic"];

const sources = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sources(path));
    else if (/\.(ts|mts|mjs|js)$/u.test(entry.name)) files.push(path);
  }
  return files;
};

test("the isolation flags keep Chrome off the user's keychain", () => {
  assert.deepEqual([...CHROME_ISOLATION_FLAGS].sort(), [...REQUIRED].sort());
});

test("only the Chrome testkit launches a browser, and its launches carry the isolation flags", async () => {
  const offenders: string[] = [];
  for (const file of [...await sources(join(REPO, "src")), ...await sources(join(REPO, "scripts"))]) {
    const path = relative(REPO, file);
    if (path === TESTKIT || path.split(sep).join("/") === "src/pi/browser/chromeLaunch.test.ts") continue;
    if (LAUNCH.test(await readFile(file, "utf8"))) offenders.push(path);
  }
  assert.deepEqual(offenders, []);
  const testkit = await readFile(join(REPO, TESTKIT), "utf8");
  assert.doesNotMatch(testkit, /chromium\s*\.\s*launch\s*\(/u, "use launchPersistentContext on a fresh temp profile");
  const launches = testkit.match(/launchPersistentContext\([^)]*\{[\s\S]*?\}\)/gu) ?? [];
  assert.equal(launches.length, 1);
  for (const launch of launches) assert.match(launch, /args:\s*\[\.\.\.CHROME_ISOLATION_FLAGS\]/u);
  assert.doesNotMatch(testkit, /\bspawn\(|execFile\([^)]*chrome/iu, "launch Chrome only through Playwright");
  assert.match(testkit, /launchPersistentContext\(profileDirectory,/u, "every launch gets a fresh temp profile");
  assert.match(testkit, /const createChromeProfile = \(\)[^;]*mkdtemp\(join\(tmpdir\(\)/u);
});

test("a launched Chrome really runs with the isolation flags on a temp profile", { skip: skipWithoutChrome, timeout: 60_000 }, async () => {
  const chrome = await openChrome();
  try {
    const cdp = await chrome.context.newCDPSession(chrome.page);
    const { arguments: argv } = await cdp.send("Browser.getBrowserCommandLine") as { arguments: string[] };
    for (const flag of REQUIRED) assert.ok(argv.includes(flag), `${flag} missing from ${argv.join(" ")}`);
    const profile = argv.find((arg) => arg.startsWith("--user-data-dir="))?.slice("--user-data-dir=".length);
    assert.equal(profile, chrome.profileDirectory);
    assert.ok(profile!.startsWith(tmpdir()), profile);
  } finally {
    await chrome.close();
  }
  assert.equal(existsSync(chrome.profileDirectory), false, "the temp profile outlived close()");
});
