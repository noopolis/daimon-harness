import { constants } from "node:fs";
import { lstat, open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { spawnRealTime as spawn } from "../host/taskClockProcess.js";
import { createHash } from "node:crypto";

import { ENGINE_DESCRIPTORS, type EngineKind, type PortableEngineKind } from "../engines/descriptors.js";
import { getEngineHandler } from "../engines/registry.js";
export { verifyAgySubscriptionEnrollment } from "../engines/agy/authHooks.js";
import type { OrganizationRuntimeAgentConfig } from "./organizationRuntime.js";

const MAX_PROBE_BYTES = 8 * 1024;

export type EngineReadiness = Readonly<{
  executablePath: string;
  engineHomePath: string;
  verify(): Promise<void>;
}>;

export type EngineExecutableReadiness = Readonly<{
  executablePath: string;
  verify(): Promise<void>;
}>;

type FileIdentity = Readonly<{ dev: number; ino: number; size: number; mtimeMs: number; mode: number }>;

/**
 * Resolves and pins the small, local authority needed by one CLI engine. This
 * deliberately does not start an agent, contact a provider, or read a secret
 * beyond the bounded structural authentication check.
 */
export async function prepareEngineReadiness(
  agent: OrganizationRuntimeAgentConfig,
  runtimeHomePath: string,
  agyBusAddress?: string
): Promise<EngineReadiness> {
  const executable = await prepareEngineExecutable(agent.id, agent.engine.kind);
  const executablePath = executable.executablePath;
  const engineHomePath = getEngineHandler(agent.engine.kind).engineHomePath(runtimeHomePath);
  await verifyEngineAuth(agent.id, agent.engine.kind, engineHomePath, executablePath, runtimeHomePath, agyBusAddress);
  return {
    executablePath,
    engineHomePath,
    async verify(): Promise<void> {
      await executable.verify();
      await verifyEngineAuth(agent.id, agent.engine.kind, engineHomePath, executablePath, runtimeHomePath, agyBusAddress);
    }
  };
}

export async function prepareEngineExecutable(
  agentId: string,
  engine: EngineKind
): Promise<EngineExecutableReadiness> {
  const executablePath = await resolveExecutable(agentId, engine);
  const executableIdentity = identity(await stat(executablePath));
  const capability = await probeExecutable(agentId, executablePath, engine);
  return {
    executablePath,
    async verify(): Promise<void> {
      let current: Awaited<ReturnType<typeof stat>>;
      try {
        const entry = await lstat(executablePath);
        if (entry.isSymbolicLink()) throw new Error("link");
        current = await stat(executablePath);
      } catch { throw unavailable(agentId, engine, "engine executable changed"); }
      if (!sameIdentity(executableIdentity, identity(current)) || !current.isFile()) {
        throw unavailable(agentId, engine, "engine executable changed");
      }
      if (await probeExecutable(agentId, executablePath, engine) !== capability) {
        throw unavailable(agentId, engine, "engine capability changed");
      }
    }
  };
}

export function engineHomeName(engine: PortableEngineKind): string {
  return ENGINE_DESCRIPTORS[engine].homeDirectory;
}

export function engineAuthFile(engine: PortableEngineKind, engineHomePath: string): string {
  return path.join(engineHomePath, ENGINE_DESCRIPTORS[engine].auth.fileName);
}

async function resolveExecutable(agentId: string, engine: EngineKind): Promise<string> {
  const sourcePath = process.env.PATH ?? "";
  for (const directory of sourcePath.split(path.delimiter)) {
    if (!directory || !path.isAbsolute(directory)) continue;
    try {
      const canonicalDirectory = await realpath(directory);
      const directoryEntry = await lstat(canonicalDirectory);
      if (!directoryEntry.isDirectory() || directoryEntry.isSymbolicLink() || (directoryEntry.mode & 0o022) !== 0) continue;
      const candidate = path.join(canonicalDirectory, engine);
      const entry = await lstat(candidate);
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      const canonical = await realpath(candidate);
      const resolved = await lstat(canonical);
      if (!resolved.isFile() || resolved.isSymbolicLink() || (resolved.mode & 0o111) === 0) continue;
      return canonical;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw unavailable(agentId, engine, "engine executable cannot be inspected");
    }
  }
  throw unavailable(agentId, engine, "engine executable is unavailable");
}

async function probeExecutable(agentId: string, executablePath: string, engine: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(executablePath, ["--version"], { cwd: path.dirname(executablePath), env: { PATH: process.env.PATH ?? path.dirname(executablePath), LANG: "C", LC_ALL: "C" }, stdio: ["ignore", "pipe", "pipe"] });
    let bytes = 0;
    const output: Buffer[] = [];
    // Only stdout fingerprints the capability. stderr carries environment-dependent
    // diagnostics -- allocator warnings under emulation, for one -- which are not a
    // capability change but would otherwise invalidate the engine mid-run.
    const consume = (chunk: Buffer, capture: boolean): void => { bytes += chunk.length; if (bytes > MAX_PROBE_BYTES) child.kill("SIGKILL"); else if (capture) output.push(chunk); };
    child.stdout?.on("data", (chunk: Buffer) => consume(chunk, true));
    child.stderr?.on("data", (chunk: Buffer) => consume(chunk, false));
    const timer = setTimeout(() => child.kill("SIGKILL"), 3_000);
    child.once("error", () => { clearTimeout(timer); reject(unavailable(agentId, engine, "engine capability probe failed")); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && bytes <= MAX_PROBE_BYTES) resolve(createHash("sha256").update(Buffer.concat(output)).digest("hex"));
      else reject(unavailable(agentId, engine, "engine capability probe failed"));
    });
  });
}

async function verifyEngineAuth(
  agentId: string, engine: EngineKind, engineHomePath: string,
  executablePath: string, runtimeHomePath: string, agyBusAddress?: string
): Promise<void> {
  const verify = getEngineHandler(engine).verifyAuth;
  if (verify === undefined) throw unavailable(agentId, engine, "its login is held by the auth gateway or engine broker, never the agent home");
  await verify({ agentId, engine, engineHomePath, executablePath, runtimeHomePath, busAddress: agyBusAddress });
}

function identity(value: Awaited<ReturnType<typeof stat>>): FileIdentity {
  const numeric = value as typeof value & { dev: number; ino: number; size: number; mtimeMs: number; mode: number };
  return { dev: numeric.dev, ino: numeric.ino, size: numeric.size, mtimeMs: numeric.mtimeMs, mode: numeric.mode & 0o7777 };
}
function sameIdentity(left: FileIdentity, right: FileIdentity): boolean { return left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.mtimeMs === right.mtimeMs && left.mode === right.mode; }
function unavailable(agentId: string, engine: string, detail: string): Error { return new Error(`agent ${agentId} ${engine} is unavailable: ${detail}`); }
