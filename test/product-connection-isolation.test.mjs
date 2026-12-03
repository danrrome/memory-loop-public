import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import { withUserTransaction } from "../src/product/user-transaction.mjs";

test(
  "one reused connection never retains an account across success, rollback or concurrent requests",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    f.api.options.max = 1;
    // A deliberately serial test pool may queue behind unrelated full-suite work.
    f.api.options.connectionTimeoutMillis = 30_000;
    try {
      const pids = [];
      const probe = (who) =>
        withUserTransaction(f.api, who.context, async (c) => {
          const {
            rows: [row],
          } = await c.query(
            "SELECT pg_backend_pid() AS pid, product.request_user_id()::text AS owner",
          );
          pids.push(row.pid);
          assert.equal(row.owner, who.context.userId);
          const { rows } = await c.query(
            "SELECT user_id FROM product.profiles",
          );
          assert.deepEqual(
            rows.map((r) => r.user_id),
            [who.context.userId],
          );
        });
      await probe(f.a);
      await probe(f.b);
      await assert.rejects(
        withUserTransaction(f.api, f.a.context, async () => {
          throw Error("intentional rollback");
        }),
        /intentional rollback/,
      );
      await Promise.all(
        Array.from({ length: 12 }, (_, i) => probe(i % 2 ? f.a : f.b)),
      );
      assert.equal(new Set(pids).size, 1);
      const {
        rows: [raw],
      } = await f.api.query(
        "SELECT nullif(current_setting('memory_loop.user_id',true),'') AS owner",
      );
      assert.equal(raw.owner, null);
      assert.equal(
        (await f.api.query("SELECT * FROM product.profiles")).rowCount,
        0,
      );
      await f.admin.query(
        "UPDATE product.sessions SET revoked_at=now() WHERE provider_session_id=$1",
        [f.a.identity.sessionId],
      );
      await assert.rejects(
        withUserTransaction(f.api, f.a.context, () =>
          assert.fail("revoked session ran action"),
        ),
        { code: "SESSION_UNAVAILABLE" },
      );
      await probe(f.b);
    } finally {
      await f.close();
    }
  },
);
