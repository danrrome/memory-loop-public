import test from "node:test";
import assert from "node:assert/strict";
import { createPendingStorage } from "../src/study/pending-storage";
import { createVolatileStorage } from "../src/auth/volatile-storage";
import { StudyController } from "../src/study/controller";
import {
  ProductApiFailure,
  type AuthenticatedClient,
} from "../src/api/authenticated-client";
import type { PendingReview } from "../src/study/review-action";
const id = "122d685c-7e2a-4536-8a15-523ef311239a";
const pending: PendingReview = {
  format_version: 1,
  owner: "a",
  scope: { deck_id: "1", include_children: false },
  body: {
    review_id: id,
    card_id: "1",
    expected_version: 1,
    expected_note_version: 1,
    rating: 3,
  },
};
const empty = {
  card: null,
  server_time: new Date().toISOString(),
  study_date: "2026-10-13",
  study_time_zone: "UTC",
  counters: { new: 0, learn: 0, due: 0 },
  empty_reason: "learning_wait",
  next_due_at: new Date(Date.now() + 600000).toISOString(),
};
const receipt = {
  review_id: id,
  card_id: "1",
  card_version: 2,
  rating: 3,
  answered_at: new Date().toISOString(),
  due: empty.next_due_at,
  replayed: true,
};
test("reopening a lesson checks the stored receipt without sending a second answer", async () => {
  const disk = createVolatileStorage(),
    first = createPendingStorage(disk, "preview-api-A");
  await first.write(pending);
  const reopened = createPendingStorage(disk, "preview-api-A"),
    calls: string[] = [];
  const api = {
    request: async (
      _o: string,
      path: string,
      _v: unknown,
      intent?: unknown,
    ) => {
      assert.equal(intent, undefined);
      calls.push(path);
      return path.startsWith("/reviews/") ? receipt : empty;
    },
  } as unknown as AuthenticatedClient;
  const c = new StudyController(
    "a",
    { deck_id: "9", include_children: false },
    api,
    reopened,
    () => {
      throw Error("Must not mint a new ID");
    },
  );
  await c.start();
  assert.deepEqual(calls, [
    "/reviews/" + id,
    "/study/next?deck_id=9&include_children=false",
  ]);
  assert.equal(c.snapshot().answered, 1);
  assert.equal(c.snapshot().status, "complete");
  assert.equal(await reopened.read("a"), null);
});
test("a missing receipt keeps the action until an explicit retry; lost retry confirmation is resolved by GET", async () => {
  const store = createPendingStorage(createVolatileStorage(), "preview");
  await store.write(pending);
  let saved = false,
    posts = 0;
  const bodies: unknown[] = [];
  const api = {
    request: async (
      _o: string,
      path: string,
      _v: unknown,
      intent?: { body: unknown },
    ) => {
      if (path.startsWith("/study")) return empty;
      if (path.startsWith("/reviews/")) {
        if (saved) return receipt;
        throw new ProductApiFailure("NOT_FOUND");
      }
      posts++;
      bodies.push(intent!.body);
      saved = true;
      throw new ProductApiFailure("NETWORK", true);
    },
  } as unknown as AuthenticatedClient;
  const c = new StudyController("a", pending.scope, api, store, () => {
    throw Error("Must preserve ID");
  });
  await c.start();
  assert.equal(c.snapshot().status, "uncertain");
  assert.equal(posts, 0);
  await c.load();
  assert.equal(posts, 0);
  await c.send();
  assert.equal(posts, 1);
  assert.deepEqual(bodies[0], pending.body);
  assert.equal(c.snapshot().status, "uncertain");
  await c.recover();
  assert.equal(posts, 1);
  assert.equal(c.snapshot().answered, 1);
  assert.equal(await store.read("a"), null);
});
test("pending metadata is separated by owner and server, rejects overwrites, and contains no card or token content", async () => {
  const disk = createVolatileStorage(),
    a = createPendingStorage(disk, "serverA"),
    b = createPendingStorage(disk, "serverB");
  await a.write(pending);
  assert.equal(await a.read("b"), null);
  assert.equal(await b.read("a"), null);
  await assert.rejects(
    a.write({ ...pending, body: { ...pending.body, rating: 4 } }),
    /Another review/,
  );
  await a.clear("a", "ffffffff-ffff-ffff-ffff-ffffffffffff");
  assert.deepEqual(await a.read("a"), pending);
  await assert.rejects(
    a.write({ ...pending, token: "secret" } as PendingReview),
    /Invalid pending/,
  );
  await a.clear("a");
  assert.equal(await a.read("a"), null);
});
test("leaving before a queue read finishes cannot publish a stale question", async () => {
  let release!: (v: unknown) => void;
  const api = {
    request: () => new Promise((r) => (release = r)),
  } as unknown as AuthenticatedClient;
  const c = new StudyController(
      "a",
      pending.scope,
      api,
      createPendingStorage(createVolatileStorage(), "preview"),
      () => id,
    ),
    updates: string[] = [];
  c.subscribe((s) => updates.push(s.status));
  const loading = c.start();
  await new Promise((r) => setImmediate(r));
  c.stop();
  release(empty);
  await loading;
  assert.equal(c.snapshot().queue, null);
  assert.ok(!updates.includes("complete"));
});
