import { sha256Hex } from "./sha256.js";

const MAX_RECEIPT_BYTES = 65_536;
const STORE = "receipts";
const KEY_PATH = "key";

const encoder = new TextEncoder();

const promised = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export const digestHex = (value: string): string => `sha256:${sha256Hex(value)}`;

const receiptKey = (deliveryId: string): string => digestHex(deliveryId).slice(7);

export interface ToolReceiptStore {
  get(agentId: string, engineKind: string, deliveryId: string): Promise<Record<string, unknown> | undefined>;
  put(agentId: string, engineKind: string, value: Record<string, unknown>): Promise<void>;
}

/** In-memory receipts for unit tests and simulations. */
export const memoryToolReceiptStore = (): ToolReceiptStore => {
  const map = new Map<string, Record<string, unknown>>();
  return {
    get: async (agentId, engineKind, deliveryId) => {
      const value = map.get(`${agentId}\0${engineKind}\0${deliveryId}`);
      if (value === undefined) return undefined;
      if (value.delivery_id !== deliveryId || value.agent_id !== agentId || value.engine !== engineKind) {
        throw new Error("tool receipt identity mismatch");
      }
      return value;
    },
    put: async (agentId, engineKind, value) => {
      const deliveryId = String(value.delivery_id);
      const bytes = `${JSON.stringify({ ...value, at: new Date().toISOString() })}\n`;
      if (encoder.encode(bytes).length > MAX_RECEIPT_BYTES) throw new Error("tool receipt exceeds bound");
      map.set(`${agentId}\0${engineKind}\0${deliveryId}`, { ...value, agent_id: agentId, engine: engineKind });
    }
  };
};

const openDatabase = (name: string): Promise<IDBDatabase> => {
  const request = globalThis.indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(STORE)) {
      request.result.createObjectStore(STORE, { keyPath: KEY_PATH });
    }
  };
  return promised(request);
};

/** IndexedDB-backed wake-scoped tool receipts. */
export const indexedDbToolReceiptStore = (databaseName: string): ToolReceiptStore => {
  let database: Promise<IDBDatabase> | undefined;
  const open = () => database ??= openDatabase(databaseName);
  return {
    get: async (agentId, engineKind, deliveryId) => {
      const transaction = (await open()).transaction(STORE, "readonly");
      const value = await promised(transaction.objectStore(STORE).get(receiptKey(deliveryId)));
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
      if (value === undefined) return undefined;
      if (typeof value !== "object" || value === null) throw new Error("tool receipt is unsafe");
      const record = value as Record<string, unknown>;
      if (record.delivery_id !== deliveryId || record.agent_id !== agentId || record.engine !== engineKind) {
        throw new Error("tool receipt identity mismatch");
      }
      return record;
    },
    put: async (agentId, engineKind, value) => {
      const deliveryId = String(value.delivery_id);
      const record = { ...value, agent_id: agentId, engine: engineKind, at: new Date().toISOString(), [KEY_PATH]: receiptKey(deliveryId) };
      const bytes = `${JSON.stringify(record)}\n`;
      if (encoder.encode(bytes).length > MAX_RECEIPT_BYTES) throw new Error("tool receipt exceeds bound");
      const transaction = (await open()).transaction(STORE, "readwrite");
      transaction.objectStore(STORE).put(record);
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    }
  };
};