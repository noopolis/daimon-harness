import type { RuntimeHomeFilesPort } from "../core/index.js";

import { openIndexedDb, type LedgerStorage } from "./browserStorage.js";

/** Text files by POSIX path: the browser stand-in for the disk under agent runtime homes. */
export interface BrowserFileStore {
  read(path: string): Promise<string | undefined>;
  /** Writes every entry at once: all of them land or none do. */
  putAll(files: Readonly<Record<string, string>>): Promise<void>;
  append(path: string, text: string): Promise<void>;
  remove(paths: readonly string[]): Promise<void>;
  /** Every stored path that starts with `prefix`, sorted. */
  list(prefix: string): Promise<string[]>;
}

export interface BrowserFile {
  path: string;
  text: string;
}

export const memoryFileStore = (): BrowserFileStore => {
  const files = new Map<string, string>();
  return {
    read: async (path) => files.get(path),
    putAll: async (entries) => { for (const [path, text] of Object.entries(entries)) files.set(path, text); },
    append: async (path, text) => { files.set(path, (files.get(path) ?? "") + text); },
    remove: async (paths) => { for (const path of paths) files.delete(path); },
    list: async (prefix) => [...files.keys()].filter((path) => path.startsWith(prefix)).sort()
  };
};

const FILES = "files";

const done = (transaction: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onerror = () => reject(transaction.error);
  transaction.onabort = () => reject(transaction.error);
});

const result = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** IndexedDB file store: one record per path, each write one transaction. */
export const indexedDbFileStore = (databaseName: string): BrowserFileStore => {
  let database: Promise<IDBDatabase> | undefined;
  const transaction = async (mode: IDBTransactionMode) =>
    (await (database ??= openIndexedDb(databaseName, [FILES]))).transaction(FILES, mode);
  return {
    read: async (path) => result((await transaction("readonly")).objectStore(FILES).get(path)) as Promise<string | undefined>,
    putAll: async (entries) => {
      const writing = await transaction("readwrite");
      for (const [path, text] of Object.entries(entries)) writing.objectStore(FILES).put(text, path);
      await done(writing);
    },
    append: async (path, text) => {
      const writing = await transaction("readwrite");
      const store = writing.objectStore(FILES);
      const request = store.get(path);
      request.onsuccess = () => { store.put(`${(request.result as string | undefined) ?? ""}${text}`, path); };
      await done(writing);
    },
    remove: async (paths) => {
      const writing = await transaction("readwrite");
      for (const path of paths) writing.objectStore(FILES).delete(path);
      await done(writing);
    },
    list: async (prefix) => {
      const keys = await result((await transaction("readonly")).objectStore(FILES).getAllKeys()) as string[];
      return keys.filter((path) => path.startsWith(prefix)).sort();
    }
  };
};

const below = (root: string, relativePath: string): string => {
  const segments = relativePath.split("/");
  if (relativePath.length === 0 || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error(`runtime home path must name a path below the home: ${relativePath}`);
  }
  return `${root}/${relativePath}`;
};

/**
 * One agent's runtime home in a browser file store, under `root`. The same
 * relative paths and bytes the Node runtime home holds.
 */
export const browserRuntimeHomeFiles = (store: BrowserFileStore, root: string): RuntimeHomeFilesPort => ({
  write: async (relativePath, text) => store.putAll({ [below(root, relativePath)]: text }),
  append: async (relativePath, text) => store.append(below(root, relativePath), text),
  publish: async (relativePath, files) => {
    const directory = below(root, relativePath);
    if ((await store.list(`${directory}/`)).length > 0) throw new Error(`runtime home directory already exists: ${relativePath}`);
    await store.putAll(Object.fromEntries(Object.entries(files).map(([name, text]) => [`${directory}/${name}`, text])));
  },
  prune: async (relativePath, keep) => {
    const directory = `${below(root, relativePath)}/`;
    const paths = await store.list(directory);
    const children = [...new Set(paths
      .map((path) => path.slice(directory.length).split("/"))
      .filter((segments) => segments.length > 1)
      .map((segments) => segments[0]!))].sort();
    const stale = new Set(children.slice(0, Math.max(0, children.length - keep)));
    await store.remove(paths.filter((path) => stale.has(path.slice(directory.length).split("/")[0]!)));
  }
});

/** Every file under `root`, with paths relative to it, in path order. */
export const exportBrowserFiles = async (store: BrowserFileStore, root: string): Promise<BrowserFile[]> => {
  const prefix = `${root}/`;
  const paths = await store.list(prefix);
  return Promise.all(paths.map(async (path) => ({ path: path.slice(prefix.length), text: (await store.read(path)) ?? "" })));
};

/** The same port with `scrub` applied to every byte written, so a held provider key never lands in a file. */
export const scrubbedRuntimeHomeFiles = (files: RuntimeHomeFilesPort, scrub: (text: string) => string): RuntimeHomeFilesPort => ({
  write: (relativePath, text) => files.write(relativePath, scrub(text)),
  append: (relativePath, text) => files.append(relativePath, scrub(text)),
  publish: (relativePath, entries) => files.publish(relativePath, Object.fromEntries(Object.entries(entries).map(([name, text]) => [name, scrub(text)]))),
  prune: (relativePath, keep) => files.prune(relativePath, keep)
});

/**
 * Line logs kept inside a runtime home at `telemetry/<log>.jsonl`, so a
 * `BrowserTurnRecorder` writes its causal ledger where Node does:
 * `telemetry/causal.jsonl`.
 */
export const runtimeHomeLedgerStorage = (store: BrowserFileStore, root: string): LedgerStorage => ({
  append: (log, line) => store.append(`${root}/telemetry/${log}.jsonl`, `${line}\n`),
  read: async (log) => ((await store.read(`${root}/telemetry/${log}.jsonl`)) ?? "").split("\n").filter((line) => line.length > 0)
});
