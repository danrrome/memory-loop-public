import test from 'node:test';
import assert from 'node:assert/strict';
import { createChunkedSessionStorage, type SecureKeyValueStore } from '../src/auth/chunked-storage';

class MemorySecureStore implements SecureKeyValueStore {
  readonly values = new Map<string, string>();
  failSet: ((key: string, value: string) => boolean) | null = null;
  async getItemAsync(key: string) { return this.values.get(key) ?? null; }
  async setItemAsync(key: string, value: string) {
    if (this.failSet?.(key, value)) throw Error('synthetic secure-store failure');
    this.values.set(key, value);
  }
  async deleteItemAsync(key: string) { this.values.delete(key); }
}

test('large Unicode sessions are split into small safe-key SecureStore records and reconstructed exactly', async () => {
  const store = new MemorySecureStore();
  const storage = createChunkedSessionStorage(store, { prefix: 'test-session', chunkBytes: 20, maxBytes: 1000 });
  const value = `${'🌍abc'.repeat(30)}:refresh-token`;
  await storage.setItem('supabase-auth-token', value);
  assert.equal(await storage.getItem('supabase-auth-token'), value);
  assert.ok(store.values.size > 2);
  for (const [key, part] of store.values) {
    assert.match(key, /^[A-Za-z0-9_.-]+$/);
    assert.ok(new TextEncoder().encode(part).length <= 1500);
  }
});

test('replacement writes a new generation before switching the manifest and removes old chunks', async () => {
  const store = new MemorySecureStore();
  const storage = createChunkedSessionStorage(store, { prefix: 'test-session', chunkBytes: 16, maxBytes: 1000 });
  await storage.setItem('session', 'old-value'.repeat(10));
  const oldKeys = [...store.values.keys()];
  await storage.setItem('session', 'new-value'.repeat(2));
  assert.equal(await storage.getItem('session'), 'new-value'.repeat(2));
  assert.ok(oldKeys.filter(key => key.includes('-chunk-')).every(key => !store.values.has(key)));
});

test('a failed chunk write preserves the previously readable session', async () => {
  const store = new MemorySecureStore();
  const storage = createChunkedSessionStorage(store, { prefix: 'test-session', chunkBytes: 12, maxBytes: 1000 });
  await storage.setItem('session', 'current-session');
  store.failSet = (key, value) => key.includes('-chunk-') && value.includes('replacement');
  await assert.rejects(storage.setItem('session', 'replacement-session-value'));
  store.failSet = null;
  assert.equal(await storage.getItem('session'), 'current-session');
});

test('concurrent writes serialize and removal clears the manifest and its chunks', async () => {
  const store = new MemorySecureStore();
  const storage = createChunkedSessionStorage(store, { prefix: 'test-session' });
  await Promise.all([storage.setItem('session', 'first'), storage.setItem('session', 'second')]);
  assert.equal(await storage.getItem('session'), 'second');
  await storage.removeItem('session');
  assert.equal(await storage.getItem('session'), null);
  assert.equal(store.values.size, 0);
});

test('oversized values are refused rather than written in plaintext elsewhere', async () => {
  const store = new MemorySecureStore();
  const storage = createChunkedSessionStorage(store, { prefix: 'test-session', chunkBytes: 10, maxBytes: 20 });
  await assert.rejects(storage.setItem('session', 'x'.repeat(21)));
  assert.equal(store.values.size, 0);
});
