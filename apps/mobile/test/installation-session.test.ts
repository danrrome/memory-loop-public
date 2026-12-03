import test from "node:test";
import assert from "node:assert/strict";
import { authStorageNamespace } from "../src/auth/storage-namespace";
import { createChunkedSessionStorage } from "../src/auth/chunked-storage";
import type { RuntimeConfig } from "../src/config/runtime";
const config: RuntimeConfig = {
  environment: "preview",
  apiBaseUrl: "https://preview.example.test/api/v1",
  supabaseUrl: "https://one.example.test",
};
test("a clean namespace cannot restore another API or authentication project's saved session or PKCE verifier", async () => {
  const values = new Map<string, string>();
  const store = {
    async getItemAsync(k: string) {
      return values.get(k) ?? null;
    },
    async setItemAsync(k: string, v: string) {
      values.set(k, v);
    },
    async deleteItemAsync(k: string) {
      values.delete(k);
    },
  };
  const open = (c: RuntimeConfig) => {
    const key = authStorageNamespace(c);
    return {
      key,
      data: createChunkedSessionStorage(store, { prefix: `ml-${key}` }),
    };
  };
  const a = open(config);
  assert.equal(await a.data.getItem(a.key), null);
  await a.data.setItem(a.key, "private test session");
  await a.data.setItem(a.key + "-code-verifier", "private test PKCE");
  const restarted = open(config);
  assert.equal(await restarted.data.getItem(a.key), "private test session");
  for (const other of [
    { ...config, supabaseUrl: "https://two.example.test" },
    { ...config, apiBaseUrl: "https://other.example.test/api/v1" },
    { ...config, environment: "production" as const },
  ]) {
    const b = open(other);
    assert.notEqual(b.key, a.key);
    assert.equal(await b.data.getItem(b.key), null);
    assert.equal(await b.data.getItem(b.key + "-code-verifier"), null);
  }
  assert.match(a.key, /^[A-Za-z0-9_.-]+$/);
  await a.data.removeItem(a.key);
  assert.equal(await restarted.data.getItem(a.key), null);
});
