import { createChunkedSessionStorage, type SecureKeyValueStore } from './chunked-storage';

// Web preview is memory-only; auth tokens are never persisted to browser localStorage.
export function createDeviceSessionStorage(storageKey: string) {
  const values = new Map<string, string>();
  const store: SecureKeyValueStore = {
    async getItemAsync(key) { return values.get(key) ?? null; },
    async setItemAsync(key, value) { values.set(key, value); },
    async deleteItemAsync(key) { values.delete(key); },
  };
  return createChunkedSessionStorage(store, { prefix: `ml-web-${storageKey}` });
}
