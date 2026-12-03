import type { SqlValue } from "../src/cache/store";
import test from "node:test";
import assert from "node:assert/strict";
import { AuthSessionController } from "../src/auth/session-controller";
import { isProfile, type ProductProfile } from "../src/auth/session-api";
import { AuthenticatedClient } from "../src/api/authenticated-client";
const profile: ProductProfile = {
  id: "owner-a",
  version: 1,
  onboarding_completed: false,
  display_name: "A",
  interface_language: "ru",
  translation_language: "ru",
  study_languages: ["en"],
  study_time_zone: "UTC",
};
async function setup(fetcher: typeof fetch) {
  const controller = new AuthSessionController(
    {
      getSession: async () => ({
        data: { session: { access_token: "private-token" } },
      }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe() {} } },
      }),
      startAutoRefresh() {},
      stopAutoRefresh() {},
      signOut: async () => ({}),
    },
    true,
    async () => profile,
  );
  await controller.start();
  return {
    controller,
    api: new AuthenticatedClient(
      "https://example.test/api/v1",
      controller,
      fetcher,
    ),
  };
}
test("authenticated read binds to the verified owner and does not rebootstrap", async () => {
  let calls = 0;
  const h = await setup(async (_url, init) => {
    calls++;
    assert.equal(
      (init!.headers as Record<string, string>).Authorization,
      "Bearer private-token",
    );
    return Response.json(profile);
  });
  assert.deepEqual(await h.api.request(profile.id, "/me", isProfile), profile);
  await assert.rejects(h.api.request("owner-b", "/me", isProfile), {
    code: "SESSION_CHANGED",
  });
  assert.equal(calls, 1);
});
test("late response after sign-out is discarded", async () => {
  let release!: (r: Response) => void;
  const h = await setup(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const read = h.api.request(profile.id, "/me", isProfile);
  await new Promise((resolve) => setImmediate(resolve));
  h.controller.forgetLocalSession();
  release(Response.json(profile));
  await assert.rejects(read, { code: "SESSION_CHANGED" });
});
test("writes forward their stable retry key and classify lost confirmation", async () => {
  const h = await setup(async (_url, init) => {
    assert.equal(
      (init!.headers as Record<string, string>)["Idempotency-Key"],
      "same-key",
    );
    throw Error("private detail");
  });
  await assert.rejects(
    h.api.request(profile.id, "/me", isProfile, {
      method: "PATCH",
      path: "/me",
      key: "same-key",
      body: { expected_version: 1 },
    }),
    { code: "NETWORK", uncertain: true },
  );
});
test("stale version is definitive, whereas server failure can have committed", async () => {
  for (const status of [409, 500]) {
    const h = await setup(async () =>
      Response.json({ error: { code: "STALE_VERSION" } }, { status }),
    );
    await assert.rejects(
      h.api.request(profile.id, "/me", isProfile, {
        method: "PATCH",
        path: "/me",
        key: "key",
      }),
      { uncertain: status === 500 },
    );
  }
});

test("fetch is called without binding it to the API instance", async () => {
  const h = await setup(async function (this: unknown) {
    assert.ok(this === undefined || this === globalThis);
    return Response.json(profile);
  });
  assert.deepEqual(await h.api.request(profile.id, "/me", isProfile), profile);
});
test("cancelling a read aborts the actual fetch signal", async () => {
  let signal: AbortSignal | undefined;
  const h = await setup(
    async (_u, init) =>
      new Promise((_resolve, reject) => {
        signal = init?.signal || undefined;
        signal?.addEventListener("abort", () => reject(Error("aborted")), {
          once: true,
        });
      }),
  );
  const cancel = new AbortController(),
    read = h.api.request(
      profile.id,
      "/cards",
      (_v): _v is unknown => true,
      undefined,
      { signal: cancel.signal },
    );
  await new Promise((r) => setImmediate(r));
  cancel.abort();
  await assert.rejects(read, { code: "CANCELLED", uncertain: false });
  assert.equal(signal?.aborted, true);
});
test("export streaming rejects wrong owner and stops on local logout", async () => {
  const id = "122d685c-7e2a-4536-8a15-523ef311239a";
  let chunks: ReadableStreamDefaultController<Uint8Array>;
  const h = await setup(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            chunks = c;
            c.enqueue(new Uint8Array([80, 75]));
          },
        }),
        {
          headers: { "content-type": "application/zip", "content-length": "4" },
        },
      ),
  );
  await assert.rejects(
    h.api.receiveExport("other", id, 4, async () => {}),
    { code: "OFFLINE" },
  );
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(
    h.api.receiveExport(
      profile.id,
      id,
      4,
      async () => assert.fail("must not write"),
      stopped.signal,
    ),
    { code: "CANCELLED" },
  );
  const received: number[] = [];
  const pending = h.api.receiveExport(profile.id, id, 4, async (b) => {
    received.push(...b);
  });
  await new Promise((r) => setImmediate(r));
  await h.controller.forgetLocalSession();
  chunks!.enqueue(new Uint8Array([3, 4]));
  chunks!.close();
  await assert.rejects(pending, { code: "SESSION_CHANGED" });
  assert.deepEqual(received, [80, 75]);
});

test("private image upload keeps its MIME, authenticated scope and retry key", async () => {
  let calls = 0;
  const h = await setup(async (_url, options) => {
    calls++;
    const headers = options!.headers as Record<string, string>;
    assert.equal(headers["Content-Type"], "image/png");
    assert.equal(headers["Idempotency-Key"], "same-upload");
    assert.equal(headers.Authorization, "Bearer private-token");
    return Response.json({ id: "private-asset" });
  });
  const valid = (v: unknown): v is { id: string } =>
    !!v && (v as { id: string }).id === "private-asset";
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const intent = {
    method: "POST" as const,
    path: "/media",
    key: "same-upload",
  };
  await h.api.request(profile.id, "/media", valid, intent, {
    upload: bytes,
    uploadMime: "image/png",
  });
  await assert.rejects(
    h.api.request(profile.id, "/media", valid, intent, {
      upload: bytes,
      uploadMime: "text/html",
    }),
    { code: "INVALID_REQUEST" },
  );
  await assert.rejects(
    h.api.request(
      profile.id,
      "/notes",
      valid,
      { ...intent, path: "/notes" },
      { upload: bytes, uploadMime: "image/png" },
    ),
    { code: "INVALID_REQUEST" },
  );
  assert.equal(calls, 1);
});

test("bulk additions preserve cached immutable media while note edits still clear it", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { SqliteCacheStore } = await import("../src/cache/store");
  const { OwnerCache } = await import("../src/cache/owner-cache");
  const db = new DatabaseSync(":memory:");
  const store = new SqliteCacheStore({
    execAsync: async (sql) => {
      db.exec(sql);
    },
    runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
    getFirstAsync: async <T>(sql: string, ...args: SqlValue[]) =>
      (db.prepare(sql).get(...args) as T) || null,
    getAllAsync: async <T>(sql: string, ...args: SqlValue[]) =>
      db.prepare(sql).all(...args) as T[],
  });
  const cache = new OwnerCache(store, "bulk-test");
  await cache.activate(profile.id);
  const h = await setup(async () => Response.json({ ok: true }));
  h.api.cache = cache;
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await cache.putMedia(profile.id, id, "image/png", new Uint8Array([1, 2, 3]));
  const valid = (v: unknown): v is { ok: true } =>
    !!v && (v as { ok: boolean }).ok === true;
  try {
    for (const path of [
      "/media",
      "/batches",
      "/batches/batch/images",
      "/batches/batch/run",
      "/jobs",
    ]) {
      await h.api.request(profile.id, path, valid, {
        method: "POST",
        path,
        key: "synthetic-" + path,
        body: {},
      });
      assert.deepEqual(
        (await cache.media(profile.id, id, "image/png"))?.value,
        new Uint8Array([1, 2, 3]),
      );
    }
    await h.api.request(profile.id, "/notes/1", valid, {
      method: "PATCH",
      path: "/notes/1",
      key: "edit",
      body: {},
    });
    assert.equal(await cache.media(profile.id, id, "image/png"), null);
  } finally {
    db.close();
  }
});

test("gallery downloads use at most three transfers and request each ticket after acquiring a slot", async () => {
  let active = 0,
    maximum = 0,
    tickets = 0;
  const h = await setup(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/download")) {
      tickets++;
      const id = path.split("/").at(-2);
      return Response.json({
        url: `https://example.test/api/v1/media/${id}/content?ticket=synthetic.signature`,
        expires_at: new Date(Date.now() + 60000).toISOString(),
      });
    }
    active++;
    maximum = Math.max(maximum, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: { "Content-Type": "image/png", "Content-Length": "3" },
    });
  });
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      h.api.download(profile.id, {
        asset_id: "aaaaaaaa-aaaa-4aaa-8aaa-" + i.toString(16).padStart(12, "0"),
        mime_type: "image/png",
      }),
    ),
  );
  assert.equal(results.length, 12);
  assert.equal(maximum, 3);
  assert.equal(tickets, 12);
});
test("leaving a gallery cancels queued media without requesting tickets or marking the account offline", async () => {
  let started = 0;
  const release: Array<() => void> = [];
  const h = await setup(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/download")) {
      started++;
      const id = path.split("/").at(-2);
      return Response.json({
        url: `https://example.test/api/v1/media/${id}/content?ticket=synthetic.signature`,
        expires_at: new Date(Date.now() + 60000).toISOString(),
      });
    }
    await new Promise<void>((resolve) => release.push(resolve));
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: { "Content-Type": "image/png", "Content-Length": "3" },
    });
  });
  const signals = Array.from({ length: 12 }, () => new AbortController());
  const all = Promise.allSettled(
    signals.map((controller, i) =>
      h.api.download(
        profile.id,
        {
          asset_id:
            "bbbbbbbb-bbbb-4bbb-8bbb-" + i.toString(16).padStart(12, "0"),
          mime_type: "image/png",
        },
        controller.signal,
      ),
    ),
  );
  while (release.length < 3)
    await new Promise((resolve) => setImmediate(resolve));
  signals.slice(3).forEach((c) => c.abort());
  release.forEach((fn) => fn());
  const result = await all;
  assert.equal(started, 3);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 3);
  for (const r of result.slice(3)) {
    assert.equal(r.status, "rejected");
    if (r.status === "rejected") assert.equal(r.reason.code, "CANCELLED");
  }
  assert.equal(h.controller.snapshot().status, "signed-in");
});

test("a mutation response rejected after a session change remains uncertain", async () => {
  let finish!: (response: Response) => void;
  const h = await setup(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  const pending = h.api.request(profile.id, "/me", isProfile, {
    method: "PATCH",
    path: "/me",
    key: "stable-change",
    body: { expected_version: 1 },
  });
  await new Promise((resolve) => setImmediate(resolve));
  h.controller.forgetLocalSession();
  finish(Response.json(profile));
  await assert.rejects(pending, { code: "SESSION_CHANGED", uncertain: true });
});
