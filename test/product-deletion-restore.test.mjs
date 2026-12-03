import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile, access, symlink } from "node:fs/promises";
import { join } from "node:path";
import { deletionFixture } from "./helpers/product-deletion-fixture.mjs";
import {
  reconcileDeletionLedger,
  assertPrivacyRestoreReady,
  rejectDeletedIdentity,
  ledgerRecords,
} from "../src/product/privacy/ledger.mjs";
import { processAccountDeletion } from "../src/product/privacy/processor.mjs";
import { establishProductSession } from "../src/product/auth/accounts.mjs";
import {
  validateBackupManifest,
  pruneProductBackups,
} from "../src/product/privacy/backup-policy.mjs";
test(
  "a restored account is blocked by the independent ledger before reconciliation and is purged again",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    try {
      const owner = f.a.profile.id,
        privacy = { enabled: true, ledgerRoot: join(f.root, "ledger") };
      await f.request();
      const rows = await ledgerRecords(privacy.ledgerRoot);
      assert.equal(rows.length, 1);
      // Restore the old status/session state as a transaction; full pg_dump rehearsal follows separately.
      await f.admin.query(
        "DELETE FROM product.account_deletions WHERE user_id=$1",
        [owner],
      );
      await f.admin.query(
        "UPDATE product.users SET status='active' WHERE id=$1",
        [owner],
      );
      await f.admin.query(
        "UPDATE product.sessions SET revoked_at=NULL WHERE user_id=$1",
        [owner],
      );
      await assert.rejects(assertPrivacyRestoreReady(f.api, privacy), {
        code: "PRIVACY_NOT_CONFIGURED",
      });
      await assert.rejects(
        rejectDeletedIdentity(f.a.identity, privacy.ledgerRoot),
        { code: "ACCOUNT_UNAVAILABLE" },
      );
      assert.equal(
        await reconcileDeletionLedger(f.worker, {
          ledgerRoot: privacy.ledgerRoot,
          mediaRoot: f.root,
        }),
        1,
      );
      await assertPrivacyRestoreReady(f.api, privacy);
      assert.equal(
        (
          await processAccountDeletion(f.worker, owner, {
            mediaRoot: f.root,
            deleteProvider: async () => {},
          })
        ).status,
        "completed",
      );
      await assert.rejects(establishProductSession(f.api, f.a.identity), {
        code: "ACCOUNT_UNAVAILABLE",
      });
      await mkdir(join(f.root, "private", owner), { recursive: true });
      await writeFile(join(f.root, "private", owner, "restored"), "old file");
      assert.equal(
        await reconcileDeletionLedger(f.worker, {
          ledgerRoot: privacy.ledgerRoot,
          mediaRoot: f.root,
        }),
        1,
      );
      await processAccountDeletion(f.worker, owner, {
        mediaRoot: f.root,
        deleteProvider: async () => {},
      });
      await assert.rejects(access(join(f.root, "private", owner)));
    } finally {
      await f.close();
    }
  },
);
test(
  "restoration older than30 days is refused; cleanup touches only marked dedicated backups",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    try {
      const now = new Date("2026-10-19T12:00:00Z"),
        root = join(f.root, "backups");
      await mkdir(root);
      const old = {
          format: "memory-loop-product-backup",
          version: 1,
          created_at: "2026-09-01T12:00:00.000Z",
          tables: Object.fromEntries(
            Array.from({ length: 100 }, (_, i) => [
              "collection_table_" + i,
              { rows: 0, sha256: "a".repeat(64) },
            ]),
          ),
        },
        fresh = { ...old, created_at: "2026-10-18T12:00:00.000Z" };
      await assert.rejects(async () => validateBackupManifest(old, now));
      assert.ok(Buffer.byteLength(JSON.stringify(old)) > 8192);
      validateBackupManifest(fresh, now);
      for (const [name, m] of [
        ["product-backup-20260901T120000Z", old],
        ["product-backup-20261018T120000Z", fresh],
      ]) {
        await mkdir(join(root, name));
        await writeFile(join(root, name, "manifest.json"), JSON.stringify(m));
      }
      await mkdir(join(root, "unmanaged"));
      await symlink(
        join(root, "unmanaged"),
        join(root, "product-backup-20260801T120000Z"),
      );
      assert.deepEqual((await pruneProductBackups(root, { now })).expired, [
        "product-backup-20260901T120000Z",
      ]);
      await access(join(root, "product-backup-20260901T120000Z"));
      await pruneProductBackups(root, { now, apply: true });
      await assert.rejects(
        access(join(root, "product-backup-20260901T120000Z")),
      );
      await access(join(root, "product-backup-20261018T120000Z"));
      await access(join(root, "unmanaged"));
      await assert.rejects(
        rejectDeletedIdentity(f.a.identity, join(root, "missing")),
        { code: "PRIVACY_NOT_CONFIGURED" },
      );
    } finally {
      await f.close();
    }
  },
);
test(
  "real pg_dump/pg_restore rehearsal cannot revive an accepted deletion",
  {
    skip:
      !process.env.PRODUCT_TEST_PG_BIN ||
      !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL,
  },
  async () => {
    const f = await deletionFixture();
    let restoredAdmin, restoredApi, restoredWorker;
    const { randomUUID } = await import("node:crypto"),
      { execFileSync } = await import("node:child_process"),
      { createProductPool } = await import("../src/product/database.mjs");
    const name =
      "memory_loop_restore_" +
      randomUUID().replaceAll("-", "").slice(0, 12) +
      "_test";
    async function databaseCommand(text) {
      const client = await f.admin.connect();
      try {
        // CREATE/DROP can wait for a whole-cluster disk checkpoint under the full suite.
        // This deadline is only for isolated test-database administration, never product requests.
        await client.query("SET statement_timeout=120000");
        return await client.query({ text, query_timeout: 125000 });
      } finally {
        try {
          await client.query("SET statement_timeout=30000");
        } finally {
          client.release();
        }
      }
    }
    try {
      const url = new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL),
        archive = join(f.root, "snapshot.dump");
      const env = {
        ...process.env,
        PGHOST: process.env.PRODUCT_DATABASE_SOCKET_DIR || url.hostname,
        PGPORT: url.port || "5432",
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        PGDATABASE: url.pathname.slice(1),
      };
      execFileSync(
        join(process.env.PRODUCT_TEST_PG_BIN, "pg_dump"),
        ["--format=custom", "--file", archive],
        { env, stdio: "pipe" },
      );
      await f.request();
      await databaseCommand('CREATE DATABASE "' + name + '"');
      execFileSync(
        join(process.env.PRODUCT_TEST_PG_BIN, "pg_restore"),
        ["--no-owner", "--exit-on-error", "--dbname", name, archive],
        { env, stdio: "pipe" },
      );
      url.pathname = "/" + name;
      restoredAdmin = createProductPool({
        ...process.env,
        PRODUCT_DATABASE_URL: url.toString(),
      });
      url.username = process.env.PRODUCT_API_TEST_ROLE;
      restoredApi = createProductPool({
        ...process.env,
        PRODUCT_DATABASE_URL: url.toString(),
      });
      url.username = process.env.PRODUCT_WORKER_TEST_ROLE;
      restoredWorker = createProductPool({
        ...process.env,
        PRODUCT_DATABASE_URL: url.toString(),
      });
      const privacy = { enabled: true, ledgerRoot: join(f.root, "ledger") };
      await assert.rejects(assertPrivacyRestoreReady(restoredApi, privacy), {
        code: "PRIVACY_NOT_CONFIGURED",
      });
      await reconcileDeletionLedger(restoredWorker, {
        ledgerRoot: privacy.ledgerRoot,
        mediaRoot: f.root,
      });
      await assertPrivacyRestoreReady(restoredApi, privacy);
      assert.equal(
        (
          await processAccountDeletion(restoredWorker, f.a.profile.id, {
            mediaRoot: f.root,
            deleteProvider: async () => {},
          })
        ).status,
        "completed",
      );
      assert.equal(
        (
          await restoredAdmin.query(
            "SELECT count(*)::int n FROM product.notes WHERE user_id=$1",
            [f.a.profile.id],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await restoredAdmin.query(
            "SELECT count(*)::int n FROM product.notes WHERE user_id=$1",
            [f.b.profile.id],
          )
        ).rows[0].n,
        1,
      );
    } finally {
      await restoredApi?.end();
      await restoredWorker?.end();
      await restoredAdmin?.end();
      try {
        await databaseCommand(
          'DROP DATABASE IF EXISTS "' + name + '" WITH (FORCE)',
        );
      } finally {
        await f.close();
      }
    }
  },
);
test(
  "a backup predating the account still recreates a blocked stub for provider cleanup",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    try {
      await f.request();
      await f.admin.query("DELETE FROM product.users WHERE id=$1", [
        f.a.profile.id,
      ]);
      assert.equal(
        await reconcileDeletionLedger(f.worker, {
          ledgerRoot: join(f.root, "ledger"),
          mediaRoot: f.root,
        }),
        1,
      );
      let subject;
      assert.equal(
        (
          await processAccountDeletion(f.worker, f.a.profile.id, {
            mediaRoot: f.root,
            deleteProvider: async (u) => {
              subject = u.auth_subject;
            },
          })
        ).status,
        "completed",
      );
      assert.equal(subject, f.a.identity.subject);
      await assert.rejects(establishProductSession(f.api, f.a.identity), {
        code: "ACCOUNT_UNAVAILABLE",
      });
    } finally {
      await f.close();
    }
  },
);
test(
  "retention removes only completed deletion records after35 days and keeps pending requests",
  { skip: !process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL },
  async () => {
    const f = await deletionFixture();
    try {
      const { pruneDeletionLedger } =
        await import("../src/product/privacy/ledger.mjs");
      await f.request();
      const ledgerRoot = join(f.root, "ledger"),
        future = new Date(Date.now() + 36 * 86400000);
      assert.equal(
        await pruneDeletionLedger(f.worker, { ledgerRoot, now: future }),
        0,
      );
      await processAccountDeletion(f.worker, f.a.profile.id, {
        mediaRoot: f.root,
        deleteProvider: async () => {},
      });
      assert.equal(await pruneDeletionLedger(f.worker, { ledgerRoot }), 0);
      assert.equal(
        await pruneDeletionLedger(f.worker, { ledgerRoot, now: future }),
        1,
      );
      assert.deepEqual(await ledgerRecords(ledgerRoot), []);
      assert.equal(
        (
          await f.admin.query(
            "SELECT count(*)::int n FROM product.users WHERE id=$1",
            [f.a.profile.id],
          )
        ).rows[0].n,
        0,
      );
    } finally {
      await f.close();
    }
  },
);
