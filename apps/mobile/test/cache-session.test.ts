import test from "node:test";
import assert from "node:assert/strict";
import { MemoryCacheStore } from "../src/cache/store";
import { OwnerCache } from "../src/cache/owner-cache";
import { VerifiedSessionCache } from "../src/cache/session-cache";
import {
  AuthSessionController,
  type SupabaseAuthRuntime,
} from "../src/auth/session-controller";
import {
  SessionBootstrapError,
  type ProductProfile,
} from "../src/auth/session-api";
import { AuthenticatedClient } from "../src/api/authenticated-client";
export const profile: ProductProfile = {
  id: "a",
  version: 1,
  onboarding_completed: true,
  display_name: "Learner",
  interface_language: "en",
  translation_language: "ru",
  study_languages: ["en"],
  study_time_zone: "UTC",
};
export const token = (sub = "a") =>
  "header." +
  Buffer.from(
    JSON.stringify({ iss: "https://auth.example.test", sub }),
  ).toString("base64url") +
  ".signature";
export function setup() {
  const values = new Map<string, string>();
  const cache = new OwnerCache(new MemoryCacheStore(), "api");
  const storage = {
    getItem: async (k: string) => values.get(k) || null,
    setItem: async (k: string, v: string) => {
      values.set(k, v);
    },
    removeItem: async (k: string) => {
      values.delete(k);
    },
  };
  const binding = new VerifiedSessionCache(cache, storage, "api");
  const auth: SupabaseAuthRuntime = {
    getSession: async () => ({ data: { session: { access_token: token() } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    startAutoRefresh() {},
    stopAutoRefresh() {},
    signOut: async () => ({}),
  };
  return { cache, binding, auth, values };
}
test("only a previously verified account can restore read-only display data", async () => {
  const h = setup();
  await h.binding.remember(token(), profile);
  await h.cache.put("a", "/notes/1", { word: "saved" });
  assert.equal(await h.binding.restore(token("b")), null);
  const c = new AuthSessionController(
    h.auth,
    true,
    async () => {
      throw new SessionBootstrapError("SERVER_UNAVAILABLE");
    },
    h.binding,
  );
  await c.start();
  assert.equal(c.snapshot().status, "offline");
  assert.equal(await c.requestScope("a"), null);
  let calls = 0;
  const api = new AuthenticatedClient(
    "https://api.example.test",
    c,
    async () => {
      calls++;
      throw Error();
    },
    h.cache,
  );
  const valid = (v: unknown): v is { word: string } =>
    typeof (v as any)?.word === "string";
  assert.equal((await api.read("a", "/notes/1", valid)).word, "saved");
  await assert.rejects(
    api.request("a", "/notes", valid, {
      method: "POST",
      path: "/notes",
      key: "x",
      body: { word: "new" },
    }),
    { code: "OFFLINE" },
  );
  assert.equal(calls, 0);
  await assert.rejects(api.read("a", "/study/next", valid), {
    code: "INVALID_REQUEST",
  });
});
test("revoked account clears binding, cached profile and private media", async () => {
  const h = setup();
  await h.binding.remember(token(), profile);
  await h.cache.putMedia("a", "asset", "image/png", new Uint8Array([1, 2]));
  const c = new AuthSessionController(
    h.auth,
    true,
    async () => {
      throw new SessionBootstrapError("ACCOUNT_UNAVAILABLE");
    },
    h.binding,
  );
  await c.start();
  await h.binding.clear();
  assert.equal(c.snapshot().status, "signed-out");
  assert.equal(await h.binding.restore(token()), null);
  assert.equal(await h.cache.media("a", "asset", "image/png"), null);
});
test("cached media must match owner and MIME type", async () => {
  const h = setup();
  await h.cache.activate("a");
  await h.cache.putMedia("a", "asset", "image/png", new Uint8Array([1, 2]));
  assert.deepEqual(
    (await h.cache.media("a", "asset", "image/png"))?.value,
    new Uint8Array([1, 2]),
  );
  assert.equal(await h.cache.media("a", "asset", "audio/wav"), null);
  await h.cache.activate("b");
  assert.equal(await h.cache.media("b", "asset", "image/png"), null);
});
test("cached view arrives before network and confirmed mutation invalidates old data", async () => {
  const h = setup();
  const c = new AuthSessionController(
    h.auth,
    true,
    async () => profile,
    h.binding,
  );
  await c.start();
  const valid = (v: unknown): v is { word: string } =>
    typeof (v as any)?.word === "string";
  await h.cache.put("a", "/notes/1", { word: "cached" });
  let release!: (r: Response) => void;
  const api = new AuthenticatedClient(
    "https://api.example.test",
    c,
    async () =>
      new Promise((r) => {
        release = r;
      }),
    h.cache,
  );
  let shown = "";
  const read = api.read("a", "/notes/1", valid, {
    onCached: (e) => {
      shown = e.value.word;
    },
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(shown, "cached");
  assert.ok(h.cache.oldest());
  release(Response.json({ word: "fresh" }));
  assert.equal((await read).word, "fresh");
  assert.equal(h.cache.oldest(), null);
  const write = api.request("a", "/notes/1", valid, {
    method: "PATCH",
    path: "/notes/1",
    key: "edit",
    body: { word: "edited" },
  });
  await new Promise((r) => setImmediate(r));
  release(Response.json({ word: "edited" }));
  assert.equal((await write).word, "edited");
  assert.equal(await h.cache.get("a", "/notes/1", valid), null);
});
test("a deleted server note removes cached copies and media instead of falling back", async () => {
  const h = setup();
  const c = new AuthSessionController(
    h.auth,
    true,
    async () => profile,
    h.binding,
  );
  await c.start();
  const valid = (v: unknown): v is { word: string } =>
    typeof (v as any)?.word === "string";
  await h.cache.put("a", "/notes/1", { word: "deleted" });
  await h.cache.putMedia("a", "image", "image/png", new Uint8Array([1]));
  const api = new AuthenticatedClient(
    "https://api.example.test",
    c,
    async () =>
      Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 }),
    h.cache,
  );
  await assert.rejects(api.read("a", "/notes/1", valid), { code: "NOT_FOUND" });
  assert.equal(await h.cache.get("a", "/notes/1", valid), null);
  assert.equal(await h.cache.media("a", "image", "image/png"), null);
});
test("logout invalidates a response held after network verification and clears the binding", async () => {
  const h = setup();
  const c = new AuthSessionController(
    h.auth,
    true,
    async () => profile,
    h.binding,
  );
  await c.start();
  let release!: (r: Response) => void;
  const api = new AuthenticatedClient(
    "https://api.example.test",
    c,
    async () =>
      new Promise((r) => {
        release = r;
      }),
    h.cache,
  );
  const read = api.read(
    "a",
    "/notes/1",
    (v: unknown): v is { word: string } => typeof (v as any)?.word === "string",
  );
  await new Promise((r) => setImmediate(r));
  await c.forgetLocalSession();
  release(Response.json({ word: "late" }));
  await assert.rejects(read, { code: "SESSION_CHANGED" });
  assert.equal(h.cache.isOwner("a"), false);
  assert.equal(await h.binding.restore(token()), null);
});
test("account forbidden response rechecks authorization and removes offline access", async () => {
  const h = setup();
  let rejected = false;
  const c = new AuthSessionController(
    h.auth,
    true,
    async () => {
      if (rejected) throw new SessionBootstrapError("ACCOUNT_UNAVAILABLE");
      return profile;
    },
    h.binding,
  );
  await c.start();
  rejected = true;
  const api = new AuthenticatedClient(
    "https://api.example.test",
    c,
    async () =>
      Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 }),
    h.cache,
  );
  await assert.rejects(
    api.read("a", "/notes/1", (v: unknown): v is object => !!v),
    { code: "FORBIDDEN" },
  );
  assert.equal(c.snapshot().status, "signed-out");
  await h.binding.clear();
  assert.equal(await h.binding.restore(token()), null);
});
test("known provider revocation never restores cached profile; temporary refresh outage can", async () => {
  for (const revoked of [false, true]) {
    const h = setup();
    await h.binding.remember(token(), profile);
    h.auth.getSession = async () => ({
      data: { session: null },
      error: revoked ? { status: 400 } : new TypeError("network"),
    });
    const c = new AuthSessionController(
      h.auth,
      true,
      async () => profile,
      h.binding,
    );
    await c.start();
    assert.equal(c.snapshot().status, revoked ? "signed-out" : "offline");
  }
});

test('cached media is reused only after fresh owner authorization, and a deleted asset is never shown',async()=>{
 const h=setup(),controller=new AuthSessionController(h.auth,true,async()=>profile,h.binding);await controller.start();
 const id='122d685c-7e2a-4536-8a15-523ef311239a',bytes=new Uint8Array([137,80,78,71]);await h.cache.putMedia('a',id,'image/png',bytes);
 let calls=0,deleted=false;
 const api=new AuthenticatedClient('https://api.example.test/api/v1',controller,async(input)=>{
  calls++;assert.ok(String(input).endsWith('/download'));
  return new Response(JSON.stringify(deleted?{error:{code:'NOT_FOUND'}}:{url:`https://api.example.test/api/v1/media/${id}/content?ticket=abc.def`,expires_at:new Date(Date.now()+60000).toISOString()}),{status:deleted?404:200,headers:{'content-type':'application/json'}});
 },h.cache);
 assert.deepEqual(await api.download('a',{asset_id:id,mime_type:'image/png'}),bytes);assert.equal(calls,1);
 deleted=true;await assert.rejects(api.download('a',{asset_id:id,mime_type:'image/png'}),{code:'NOT_FOUND'});assert.equal(await h.cache.media('a',id,'image/png'),null);controller.stop();
});
