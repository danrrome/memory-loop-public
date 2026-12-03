import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isolationFixture,
  isolationConfigured,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { withUserTransaction } from "../src/product/user-transaction.mjs";
import {
  establishProductSession,
  getActiveProductSession,
} from "../src/product/auth/accounts.mjs";
import {
  verifyDeletion,
  requestDeletion,
} from "../src/product/privacy/deletion.mjs";
import { passwordReverification } from "../src/product/auth/reauthenticate.mjs";
test(
  "deletion requires a fresh same-account proof, revokes sessions and durably records intent",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture(),
      dir = await mkdtemp(join(tmpdir(), "ml-deletion-"));
    try {
      const privacy = { enabled: true, ledgerRoot: dir },
        now = new Date(),
        authService = {
          reauthenticate: async (u, email, password) => {
            assert.equal(u.userId, f.a.profile.id);
            if (password !== "synthetic") throw Error("bad password");
          },
        };
      const act = (u, fn, args) =>
        withUserTransaction(f.api, u.context, (c) =>
          fn(c, u.context, { privacy, now, ...args }),
        );
      await assert.rejects(
        act(f.a, verifyDeletion, {
          body: { email: "test@example.test", password: "wrong" },
          authService,
        }),
      );
      const proof = await act(f.a, verifyDeletion, {
        body: { email: "test@example.test", password: "synthetic" },
        authService,
      });
      const key = randomUUID(),
        body = { confirmation: "DELETE", challenge: proof.challenge };
      await assert.rejects(act(f.b, requestDeletion, { body, key }), {
        code: "REAUTHENTICATION_REQUIRED",
      });
      assert.deepEqual(await readdir(dir), []);
      const second = { ...f.a.identity, sessionId: randomUUID() };
      await establishProductSession(f.api, second);
      const result = await act(f.a, requestDeletion, { body, key });
      assert.equal(result.status, "deletion_requested");
      assert.equal((await readdir(dir)).length, 1);
      await assert.rejects(getActiveProductSession(f.api, second), {
        code: "SESSION_UNAVAILABLE",
      });
      await assert.rejects(establishProductSession(f.api, f.a.identity), {
        code: "ACCOUNT_UNAVAILABLE",
      });
      assert.equal(
        (await getActiveProductSession(f.api, f.b.identity)).id,
        f.b.profile.id,
      );
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int n FROM product.deletion_challenges WHERE user_id=$1",
            [f.a.profile.id],
          )
        ).rows[0].n,
        0,
      );
    } finally {
      await f.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test("password re-verification never accepts another provider account and limits guesses", async () => {
  let calls = 0;
  const verify = passwordReverification(
    { origin: "https://auth.example.test", publishableKey: "public" },
    async () => ({ issuer: "issuer", subject: "other" }),
    async () => {
      calls++;
      return Response.json({ access_token: "synthetic-token" });
    },
  );
  for (let i = 0; i < 5; i++)
    await assert.rejects(
      verify(
        { userId: "a", issuer: "issuer", subject: "a" },
        "a@example.test",
        "secret",
      ),
      { code: "REAUTHENTICATION_REQUIRED" },
    );
  await assert.rejects(
    verify(
      { userId: "a", issuer: "issuer", subject: "a" },
      "a@example.test",
      "secret",
    ),
    { code: "RATE_LIMITED" },
  );
  assert.equal(calls, 5);
});
test(
  "deletion waits for admitted writes, then new reads and writes reject the revoked account",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture(),
      dir = await mkdtemp(join(tmpdir(), "ml-deletion-race-"));
    try {
      const privacy = { enabled: true, ledgerRoot: dir },
        now = new Date(),
        authService = { reauthenticate: async () => {} };
      const proof = await withUserTransaction(f.api, f.a.context, (c) =>
        verifyDeletion(c, f.a.context, {
          privacy,
          now,
          authService,
          body: { email: "test@example.test", password: "synthetic" },
        }),
      );
      let release, entered;
      const ready = new Promise((r) => (entered = r)),
        hold = new Promise((r) => (release = r));
      const write = withUserTransaction(f.api, f.a.context, async (c) => {
        entered();
        await hold;
        await c.query(
          "UPDATE product.profiles SET display_name='last write' WHERE user_id=$1",
          [f.a.profile.id],
        );
      });
      await ready;
      let deleted = false;
      const deletion = withUserTransaction(
        f.api,
        f.a.context,
        (c) =>
          requestDeletion(c, f.a.context, {
            privacy,
            now,
            key: randomUUID(),
            body: { challenge: proof.challenge, confirmation: "DELETE" },
          }),
        { exclusiveAccount: true },
      ).then(() => {
        deleted = true;
      });
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(deleted, false);
      release();
      await write;
      await deletion;
      for (const readOnly of [true, false])
        await assert.rejects(
          withUserTransaction(
            f.api,
            f.a.context,
            async () => assert.fail("must not enter"),
            { readOnly },
          ),
          { code: "SESSION_UNAVAILABLE" },
        );
    } finally {
      await f.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test(
  "a conflicting request ID does not publish an irreversible intent for another account",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture(),
      dir = await mkdtemp(join(tmpdir(), "ml-deletion-conflict-"));
    try {
      const privacy = { enabled: true, ledgerRoot: dir },
        now = new Date(),
        key = randomUUID(),
        proof = async (who) =>
          withUserTransaction(f.api, who.context, (c) =>
            verifyDeletion(c, who.context, {
              privacy,
              now,
              authService: { reauthenticate: async () => {} },
              body: { email: "test@example.test", password: "synthetic" },
            }),
          );
      const a = await proof(f.a);
      await withUserTransaction(
        f.api,
        f.a.context,
        (c) =>
          requestDeletion(c, f.a.context, {
            privacy,
            now,
            key,
            body: { challenge: a.challenge, confirmation: "DELETE" },
          }),
        { exclusiveAccount: true },
      );
      const b = await proof(f.b);
      await assert.rejects(
        withUserTransaction(
          f.api,
          f.b.context,
          (c) =>
            requestDeletion(c, f.b.context, {
              privacy,
              now,
              key,
              body: { challenge: b.challenge, confirmation: "DELETE" },
            }),
          { exclusiveAccount: true },
        ),
        { code: "23505" },
      );
      const { rejectDeletedIdentity } =
        await import("../src/product/privacy/ledger.mjs");
      await rejectDeletedIdentity(f.b.identity, dir);
      assert.equal(
        (await getActiveProductSession(f.api, f.b.identity)).id,
        f.b.profile.id,
      );
      assert.equal((await readdir(dir)).length, 1);
    } finally {
      await f.admin.query(
        "DELETE FROM product.account_deletions WHERE user_id=ANY($1::uuid[])",
        [[f.a.profile.id, f.b.profile.id]],
      );
      await f.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
