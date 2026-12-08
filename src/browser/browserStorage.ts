/** Append-only line logs for one agent. Each line is one JSON record. */
export interface LedgerStorage {
  append(log: string, line: string): Promise<void>;
  read(log: string): Promise<string[]>;
}

export const memoryLedgerStorage = (): LedgerStorage => {
  const logs = new Map<string, string[]>();
  return {
    append: async (log, line) => { logs.set(log, [...(logs.get(log) ?? []), line]); },
    read: async (log) => [...(logs.get(log) ?? [])]
  };
};

const promised = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const STORE = "lines";

/** Opens a structured-clone record store in IndexedDB, used by the key vault. */
export const openIndexedDb = async (name: string, stores: readonly string[]): Promise<IDBDatabase> => {
  const request = globalThis.indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    for (const store of stores) {
      if (store === STORE) request.result.createObjectStore(STORE, { autoIncrement: true }).createIndex("log", "log");
      else request.result.createObjectStore(store);
    }
  };
  return promised(request);
};

/** IndexedDB ledger: one auto-increment store, read back in append order per log. */
export const indexedDbLedgerStorage = (databaseName: string): LedgerStorage => {
  let database: Promise<IDBDatabase> | undefined;
  const open = () => database ??= openIndexedDb(databaseName, [STORE]);
  return {
    append: async (log, line) => {
      const transaction = (await open()).transaction(STORE, "readwrite");
      transaction.objectStore(STORE).add({ log, line });
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    },
    read: async (log) => {
      const index = (await open()).transaction(STORE, "readonly").objectStore(STORE).index("log");
      const records = await promised(index.getAll(log)) as Array<{ line: string }>;
      return records.map((record) => record.line);
    }
  };
};

/** OPFS ledger: one `<log>.jsonl` file per log under a directory, the same bytes the CLI writes. */
export const opfsLedgerStorage = (directoryName: string): LedgerStorage => {
  const directory = async () => (await globalThis.navigator.storage.getDirectory()).getDirectoryHandle(directoryName, { create: true });
  const file = async (log: string) => (await directory()).getFileHandle(`${log}.jsonl`, { create: true });
  return {
    append: async (log, line) => {
      const handle = await file(log);
      const size = (await handle.getFile()).size;
      const writable = await handle.createWritable({ keepExistingData: true });
      try {
        await writable.write({ type: "write", position: size, data: `${line}\n` });
      } finally {
        await writable.close();
      }
    },
    read: async (log) => {
      const text = await (await (await file(log)).getFile()).text();
      return text.split("\n").filter((line) => line.length > 0);
    }
  };
};

/** IndexedDB record store for `BrowserKeyVault` remembered keys. */
export const indexedDbKeyVaultStore = (databaseName: string) => {
  let database: Promise<IDBDatabase> | undefined;
  const store = async (mode: IDBTransactionMode) =>
    (await (database ??= openIndexedDb(databaseName, ["keys"]))).transaction("keys", mode).objectStore("keys");
  return {
    get: async (name: string): Promise<unknown> => promised((await store("readonly")).get(name)),
    put: async (name: string, value: unknown): Promise<void> => { await promised((await store("readwrite")).put(value, name)); },
    delete: async (name: string): Promise<void> => { await promised((await store("readwrite")).delete(name)); }
  };
};
