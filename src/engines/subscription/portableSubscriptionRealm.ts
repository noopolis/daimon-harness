import { cleanupSubscriptionCredentialTemporaries } from "./subscriptionCredentialCleanup.js";
import { waitForSubscriptionLeaseReady } from "./subscriptionLeaseReady.js";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { spawnRealTime as spawn, type ChildProcess } from "../../host/taskClockProcess.js";
import { terminateChild, trackCliChild } from "../../host/cliProcess.js";
import { hasRefreshablePortableCredential } from "./portableCredentialAuth.js";
import type { PortableRealmProfile, PortableCredentialJournal as Journal, PortableSubscriptionRealm, PortableSubscriptionRealmOptions } from "./portableSubscriptionRealmTypes.js";

/**
 * The durable realm the auth gateway holds for its whole life: exclusive flock,
 * bootstrap import and stale fence. A `lease.json` left by a pre-gateway
 * per-wake lease is still read once at start and settled without an agent copy.
 */
export function createPortableSubscriptionRealm(profile: PortableRealmProfile) {
const AUTH_FILE = "auth.json";
const JOURNAL_FILE = "lease.json";
const STALE_FILE = "stale.json";
const BOOTSTRAP_FILE = "bootstrap.json";
const LEASE_FILE = ".daimon-lease";
const MAX_CONTROL_BYTES = 4_096;
async function startSubscriptionRealm(options: PortableSubscriptionRealmOptions = {}): Promise<PortableSubscriptionRealm> {
  const durablePath = options.durablePath ?? profile.contract.durableMountPath;
  const bootstrapPath = options.bootstrapPath ?? profile.contract.bootstrapMountPath;
  await verifyPrivateDirectory(durablePath);
  const { child: lease, lock } = await acquireRealmLease(durablePath, options);
  let closePromise: Promise<void> | undefined;
  let bootstrapDigest: string;
  try {
    await cleanupSubscriptionCredentialTemporaries(durablePath);
    bootstrapDigest = await initializeRealm(durablePath, bootstrapPath);
  } catch (error) {
    await terminateChild(lease).catch(() => undefined);
    await lock.close();
    throw redact(error);
  }
  const authorityFile = path.join(durablePath, AUTH_FILE);
  const live = (): void => { if (lease.exitCode !== null || lease.signalCode !== null || lease.killed) throw redact(); };
  return {
    authority: {
      async read() { live(); if (await readStale(path.join(durablePath, STALE_FILE)) !== undefined) throw redact(); return (await readCredential(authorityFile)).bytes; },
      async replace(bytes) { live(); await atomicCredentialWrite(authorityFile, bytes); },
      markStale: async () => { live(); await markStale(durablePath, bootstrapDigest); },
      assertLive: live
    },
    close: () => closePromise ??= (async () => {
      try { await terminateChild(lease); } finally { await lock.close(); }
    })()
  };
}
async function initializeRealm(durablePath: string, bootstrapPath: string): Promise<string> {
  const bootstrap = await readCredential(bootstrapPath);
  try {
    const observedBootstrap = await readBootstrap(path.join(durablePath, BOOTSTRAP_FILE));
    const journal = await readJournal(path.join(durablePath, JOURNAL_FILE));
    if (journal !== undefined) {
      await settleLegacyJournal(durablePath, journal, observedBootstrap?.bootstrap_digest ?? bootstrap.digest);
    }
    const stale = await readStale(path.join(durablePath, STALE_FILE));
    const authority = await readOptionalAuthority(path.join(durablePath, AUTH_FILE));
    const shouldImport = stale !== undefined
      ? stale.bootstrap_digest !== bootstrap.digest
      : authority === undefined || (observedBootstrap !== undefined
        && observedBootstrap.bootstrap_digest !== bootstrap.digest);
    authority?.bytes.fill(0);
    if (shouldImport) {
      await atomicCredentialWrite(path.join(durablePath, AUTH_FILE), bootstrap.bytes);
      await unlink(path.join(durablePath, STALE_FILE)).catch(ignoreMissing);
      await syncDirectory(durablePath);
    }
    if (shouldImport || observedBootstrap === undefined) {
      await writeBootstrap(path.join(durablePath, BOOTSTRAP_FILE), bootstrap.digest);
    }
    if (await readStale(path.join(durablePath, STALE_FILE)) !== undefined) throw redact();
    return bootstrap.digest;
  } finally {
    bootstrap.bytes.fill(0);
  }
}
/**
 * A pre-gateway lease journal. No agent copy is reachable any more, so a
 * finished or never-started lease is cleared when the authority still matches
 * it, and any lease that may hold a newer refresh elsewhere fences the realm.
 */
async function settleLegacyJournal(durablePath: string, journal: Journal, bootstrapDigest: string): Promise<void> {
  const authority = await readCredential(path.join(durablePath, AUTH_FILE));
  const authorityDigest = authority.digest;
  authority.bytes.fill(0);
  const expected = journal.state === "promoted" ? journal.promoted_digest : journal.state === "preparing" ? journal.source_digest : undefined;
  if (expected === undefined || expected !== authorityDigest) {
    await markStale(durablePath, bootstrapDigest);
    return;
  }
  await unlink(path.join(durablePath, JOURNAL_FILE)).catch(ignoreMissing);
  await syncDirectory(durablePath);
}
async function markStale(durablePath: string, bootstrapDigest: string): Promise<void> {
  await atomicJsonWrite(path.join(durablePath, STALE_FILE), {
    bootstrap_digest: bootstrapDigest,
    version: `noopolis.daimon.${profile.engine}-credential-stale.v1`
  });
  await unlink(path.join(durablePath, JOURNAL_FILE)).catch(ignoreMissing);
  await syncDirectory(durablePath);
}
async function readCredential(file: string): Promise<{ bytes: Buffer; digest: string }> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const before = await lstat(file);
    assertCredentialIdentity(before);
    handle = await open(file, constants.O_RDONLY | noFollow());
    const opened = await handle.stat();
    assertCredentialIdentity(opened);
    if (!sameIdentity(before, opened)) throw new Error("changed");
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!sameIdentity(opened, after) || !hasRefreshablePortableCredential(profile.engine, bytes)) {
      bytes.fill(0); throw new Error("invalid");
    }
    return { bytes, digest: createHash("sha256").update(bytes).digest("hex") };
  } catch {
    throw redact();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
async function readOptionalAuthority(file: string): Promise<Awaited<ReturnType<typeof readCredential>> | undefined> {
  try {
    return await readCredential(file);
  } catch {
    try {
      await lstat(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    }
    throw redact();
  }
}
async function atomicCredentialWrite(file: string, bytes: Uint8Array): Promise<void> {
  await atomicWrite(file, bytes, profile.contract.fileMode);
  const checked = await readCredential(file);
  checked.bytes.fill(0);
}
async function atomicJsonWrite(file: string, value: unknown): Promise<void> {
  await atomicWrite(file, Buffer.from(`${JSON.stringify(value)}\n`), 0o600);
}
async function atomicWrite(file: string, bytes: Uint8Array, mode: number): Promise<void> {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow(), mode);
    await handle.writeFile(bytes); await handle.chmod(mode); await handle.sync(); await handle.close(); handle = undefined;
    await rename(temporary, file); await syncDirectory(path.dirname(file));
  } catch { throw redact(); } finally {
    await handle?.close().catch(() => undefined); await unlink(temporary).catch(() => undefined);
  }
}
async function readJournal(file: string): Promise<Journal | undefined> {
  return readPrivateJson(file, (value) => {
    const candidate = value as Partial<Journal>;
    if (candidate.version !== `noopolis.daimon.${profile.engine}-credential-lease.v1` || !["active", "preparing", "promoted", "promoting"].includes(candidate.state ?? "")
      || typeof candidate.agent_id !== "string" || !candidate.agent_id || !/^[a-f0-9]{64}$/u.test(candidate.source_digest ?? "")
      || (["promoted", "promoting"].includes(candidate.state ?? "") && !/^[a-f0-9]{64}$/u.test(candidate.promoted_digest ?? ""))) throw new Error("invalid");
    return candidate as Journal;
  });
}
async function readStale(file: string): Promise<{ bootstrap_digest: string } | undefined> {
  return readPrivateJson(file, (value) => {
    const candidate = value as Record<string, unknown>;
    if (candidate.version !== `noopolis.daimon.${profile.engine}-credential-stale.v1` || typeof candidate.bootstrap_digest !== "string" || !/^[a-f0-9]{64}$/u.test(candidate.bootstrap_digest)) throw new Error("invalid");
    return { bootstrap_digest: candidate.bootstrap_digest };
  });
}
async function readBootstrap(file: string): Promise<{ bootstrap_digest: string } | undefined> {
  return readPrivateJson(file, (value) => {
    const candidate = value as Record<string, unknown>;
    if (candidate.version !== `noopolis.daimon.${profile.engine}-bootstrap-observation.v1` || typeof candidate.bootstrap_digest !== "string" || !/^[a-f0-9]{64}$/u.test(candidate.bootstrap_digest)) throw new Error("invalid");
    return { bootstrap_digest: candidate.bootstrap_digest };
  });
}
async function writeBootstrap(file: string, bootstrapDigest: string): Promise<void> {
  await atomicJsonWrite(file, {
    bootstrap_digest: bootstrapDigest,
    version: `noopolis.daimon.${profile.engine}-bootstrap-observation.v1`
  });
}
async function readPrivateJson<T>(file: string, parse: (value: unknown) => T): Promise<T | undefined> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  let bytes: Buffer | undefined;
  try {
    const before = await lstat(file);
    assertPrivateFileIdentity(before, MAX_CONTROL_BYTES);
    handle = await open(file, constants.O_RDONLY | noFollow());
    const opened = await handle.stat();
    assertPrivateFileIdentity(opened, MAX_CONTROL_BYTES);
    if (!sameIdentity(before, opened)) throw new Error("changed");
    bytes = await handle.readFile();
    const after = await handle.stat();
    if (!sameIdentity(opened, after)) throw new Error("changed");
    return parse(JSON.parse(bytes.toString("utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw redact();
  } finally {
    bytes?.fill(0);
    await handle?.close().catch(() => undefined);
  }
}
async function verifyPrivateDirectory(directory: string): Promise<void> {
  try { const entry = await lstat(directory); if (!entry.isDirectory() || entry.isSymbolicLink() || entry.uid !== process.getuid?.() || (entry.mode & 0o777) !== profile.contract.directoryMode) throw new Error("unsafe"); }
  catch { throw redact(); }
}
async function acquireRealmLease(durablePath: string, options: PortableSubscriptionRealmOptions): Promise<{ child: ChildProcess; lock: Awaited<ReturnType<typeof open>> }> {
  let lock: Awaited<ReturnType<typeof open>> | undefined;
  let child: ChildProcess | undefined;
  try {
    lock = await open(path.join(durablePath, LEASE_FILE), constants.O_CREAT | constants.O_RDWR | noFollow(), 0o600);
    const entry = await lock.stat();
    if (!entry.isFile() || entry.uid !== process.getuid?.() || entry.nlink !== 1 || (entry.mode & 0o777) !== 0o600) throw new Error("unsafe");
    child = trackCliChild(spawn(options.shell ?? "/bin/sh", ["-c", "\"$1\" --exclusive --nonblock --conflict-exit-code 73 3 || exit 73; printf 'ready\\n'; IFS= read -r _hold || :", `daimon-${profile.engine}-lease`, options.flock ?? "flock"], { detached: process.platform !== "win32", env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH }, stdio: ["pipe", "pipe", "ignore", lock.fd] }));
    await waitForSubscriptionLeaseReady(child); return { child, lock };
  } catch {
    if (child !== undefined) await terminateChild(child).catch(() => undefined);
    await lock?.close().catch(() => undefined);
    throw redact();
  }
}
async function syncDirectory(directory: string): Promise<void> { const handle = await open(directory, constants.O_RDONLY | noFollow() | constants.O_DIRECTORY); try { await handle.sync(); } finally { await handle.close(); } }
const ignoreMissing = (error: unknown): void => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; };
const noFollow = (): number => (constants as typeof constants & { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const sameIdentity = (left: Awaited<ReturnType<typeof lstat>>, right: Awaited<ReturnType<typeof lstat>>): boolean => left.dev === right.dev && left.ino === right.ino && left.mode === right.mode && left.nlink === right.nlink && left.size === right.size && left.uid === right.uid && left.mtimeMs === right.mtimeMs;
const assertCredentialIdentity = (entry: Awaited<ReturnType<typeof lstat>>): void => { if (!entry.isFile() || entry.isSymbolicLink() || Number(entry.uid) !== process.getuid?.() || Number(entry.nlink) !== 1 || (Number(entry.mode) & 0o777) !== profile.contract.fileMode || Number(entry.size) < 1 || Number(entry.size) > profile.contract.maxCredentialBytes) throw new Error("unsafe"); };
const assertPrivateFileIdentity = (entry: Awaited<ReturnType<typeof lstat>>, maxBytes: number): void => { if (!entry.isFile() || entry.isSymbolicLink() || Number(entry.uid) !== process.getuid?.() || Number(entry.nlink) !== 1 || (Number(entry.mode) & 0o777) !== 0o600 || Number(entry.size) < 1 || Number(entry.size) > maxBytes) throw new Error("unsafe"); };
const redact = (_cause?: unknown): Error => new Error(`${profile.title} subscription credential realm is unavailable or stale`);
return startSubscriptionRealm;
}
