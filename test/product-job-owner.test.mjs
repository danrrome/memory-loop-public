import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test(
  "generation job reads and cancellation cannot cross owners or promise rollback",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a),
        b = await seedCollection(f, f.b);
      const ids = {};
      for (const [name, who, data] of [
        ["a", f.a, a],
        ["b", f.b, b],
      ]) {
        ids[name] = randomUUID();
        await f.admin.query(
          "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,note_id,payload) VALUES($1,$2,'image',$3,$4,$5)",
          [
            ids[name],
            who.context.userId,
            randomUUID(),
            data.note.id,
            { private_prompt: `secret-${name}` },
          ],
        );
      }
      assert.equal(
        (await apiRequest(f, "GET", `/api/v1/jobs/${ids.b}`)).status,
        404,
      );
      assert.equal(
        (await apiRequest(f, "DELETE", `/api/v1/jobs/${ids.b}`)).status,
        404,
      );
      const own = await apiRequest(f, "GET", `/api/v1/jobs/${ids.a}`);
      assert.equal(own.status, 200);
      assert.equal(own.data.includes(Buffer.from("private_prompt")), false);
      assert.equal(
        (await apiRequest(f, "DELETE", `/api/v1/jobs/${ids.a}`)).json().status,
        "cancelled",
      );
      await f.admin.query(
        "UPDATE product.jobs SET status='running' WHERE id=$1",
        [ids.a],
      );
      const running = await apiRequest(f, "DELETE", `/api/v1/jobs/${ids.a}`);
      assert.equal(running.json().status, "running");
      assert.equal(running.json().cancel_requested, true);
      await f.admin.query(
        "UPDATE product.jobs SET status='completed' WHERE id=$1",
        [ids.a],
      );
      assert.equal(
        (await apiRequest(f, "DELETE", `/api/v1/jobs/${ids.a}`)).status,
        409,
      );
      assert.equal(
        (
          await f.admin.query("SELECT status FROM product.jobs WHERE id=$1", [
            ids.b,
          ])
        ).rows[0].status,
        "queued",
      );
    } finally {
      await f.close();
    }
  },
);
