import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { workerFixture } from "./product-worker-fixture.mjs";
import { seedCollection } from "./product-isolation-fixture.mjs";
import { withUserTransaction } from "../../src/product/user-transaction.mjs";
import {
  verifyDeletion,
  requestDeletion,
} from "../../src/product/privacy/deletion.mjs";
export async function deletionFixture() {
  const f = await workerFixture(),
    root = await mkdtemp(join(tmpdir(), "ml-account-purge-"));
  try {
    const a = await seedCollection(f, f.a, "erase-me"),
      b = await seedCollection(f, f.b, "keep-me");
    return {
      ...f,
      root,
      collections: { a, b },
      async request() {
        const privacy = { enabled: true, ledgerRoot: join(root, "ledger") },
          now = new Date();
        const proof = await withUserTransaction(f.api, f.a.context, (c) =>
          verifyDeletion(c, f.a.context, {
            privacy,
            now,
            authService: { reauthenticate: async () => {} },
            body: { email: "test@example.test", password: "synthetic" },
          }),
        );
        return withUserTransaction(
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
        );
      },
      async close() {
        await f.admin.query(
          "DELETE FROM product.users WHERE id=ANY($1::uuid[])",
          [[f.a.profile.id, f.b.profile.id]],
        );
        await f.admin.query(
          "DELETE FROM product.account_deletions WHERE user_id=ANY($1::uuid[])",
          [[f.a.profile.id, f.b.profile.id]],
        );
        await f.close();
        await rm(root, { recursive: true, force: true });
      },
    };
  } catch (e) {
    await f.close();
    await rm(root, { recursive: true, force: true });
    throw e;
  }
}
