import { redactCredentialText } from "../core/index.js";

import { browserProvider } from "./providerAllowlist.js";

/** Structured-clone record store for remembered keys. IndexedDB in the browser. */
export interface KeyVaultStore {
  get(name: string): Promise<unknown>;
  put(name: string, value: unknown): Promise<void>;
  delete(name: string): Promise<void>;
}

interface SealedKey {
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly ciphertext: ArrayBuffer;
}

const WRAPPING_KEY = "wrapping-key";
const recordName = (provider: string): string => `key:${provider}`;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** In-memory store, for tests and runs that never remember a key. */
export const memoryKeyVaultStore = (): KeyVaultStore => {
  const records = new Map<string, unknown>();
  return {
    get: async (name) => records.get(name),
    put: async (name, value) => { records.set(name, value); },
    delete: async (name) => { records.delete(name); }
  };
};

/**
 * Holds provider keys for one worker. Keys live in a private field, so JSON,
 * structured clone and logging of the vault never carry them. `remember`
 * seals a key with AES-GCM under a non-extractable WebCrypto key kept in the
 * same store: that stops casual disk reads and sync, not script in the page.
 */
export class BrowserKeyVault {
  readonly #keys = new Map<string, string>();
  readonly #store: KeyVaultStore | undefined;

  constructor(store?: KeyVaultStore) {
    this.#store = store;
  }

  async set(provider: string, key: string, options: { remember?: boolean } = {}): Promise<void> {
    browserProvider(provider);
    const value = key.trim();
    if (value.length === 0) throw new Error(`empty key for ${provider}`);
    this.#keys.set(provider, value);
    if (options.remember === true) await this.#seal(provider, value);
    else await this.#store?.delete(recordName(provider));
  }

  /** Loads a remembered key into memory. Returns false when none is stored. */
  async restore(provider: string): Promise<boolean> {
    browserProvider(provider);
    const sealed = await this.#store?.get(recordName(provider)) as SealedKey | undefined;
    if (sealed === undefined) return false;
    const wrapping = await this.#store?.get(WRAPPING_KEY) as CryptoKey | undefined;
    if (wrapping === undefined) return false;
    const plain = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.iv, additionalData: encoder.encode(provider) },
      wrapping,
      sealed.ciphertext
    );
    this.#keys.set(provider, decoder.decode(plain));
    return true;
  }

  async forget(provider: string): Promise<void> {
    this.#keys.delete(provider);
    await this.#store?.delete(recordName(provider));
  }

  has(provider: string): boolean {
    return this.#keys.has(provider);
  }

  /** The key for one provider. Only the model session's `getApiKey` calls this. */
  apiKey(provider: string): string | undefined {
    return this.#keys.get(provider);
  }

  providers(): string[] {
    return [...this.#keys.keys()].sort();
  }

  /** Removes every held key and common credential shapes from text leaving the worker. */
  redact(value: unknown): string {
    return redactCredentialText(value, [...this.#keys.values()]);
  }

  /** Removes held keys only. For model output, where generic credential patterns would mangle text. */
  scrub(text: string): string {
    let result = text;
    for (const key of this.#keys.values()) result = result.split(key).join("[REDACTED]");
    return result;
  }

  toJSON(): { providers: string[] } {
    return { providers: this.providers() };
  }

  async #seal(provider: string, key: string): Promise<void> {
    const store = this.#store;
    if (store === undefined) throw new Error("this vault has no store to remember keys in");
    let wrapping = await store.get(WRAPPING_KEY) as CryptoKey | undefined;
    if (wrapping === undefined) {
      wrapping = await globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      await store.put(WRAPPING_KEY, wrapping);
    }
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(provider) },
      wrapping,
      encoder.encode(key)
    );
    const sealed: SealedKey = { iv, ciphertext };
    await store.put(recordName(provider), sealed);
  }
}
