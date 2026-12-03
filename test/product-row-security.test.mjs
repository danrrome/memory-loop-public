import test from "node:test";
import assert from "node:assert/strict";
import {
  isolationConfigured,
  isolationFixture,
} from "./helpers/product-isolation-fixture.mjs";
import { withUserTransaction } from "../src/product/user-transaction.mjs";

test(
  "PostgreSQL filters unscoped reads and rejects foreign-owner inserts",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      for (const who of [f.a, f.b])
        await withUserTransaction(f.api, who.context, (c) =>
          c.query(
            "INSERT INTO product.decks(user_id,name,path) VALUES($1,'IELTS','IELTS')",
            [who.context.userId],
          ),
        );
      const rows = await withUserTransaction(
        f.api,
        f.a.context,
        async (c) =>
          (await c.query("SELECT user_id,path FROM product.decks")).rows,
        { readOnly: true },
      );
      assert.ok(rows.length === 1);
      assert.equal(rows[0].user_id, f.a.context.userId);
      assert.equal(
        (await f.api.query("SELECT * FROM product.decks")).rowCount,
        0,
      );
      await assert.rejects(
        withUserTransaction(f.api, f.a.context, (c) =>
          c.query(
            "INSERT INTO product.decks(user_id,name,path) VALUES($1,'Attack','Attack')",
            [f.b.context.userId],
          ),
        ),
        { code: "42501" },
      );
      assert.equal(
        (await f.api.query("SELECT * FROM product.users")).rowCount,
        0,
      );
    } finally {
      await f.close();
    }
  },
);
