import { assertMaintenanceDatabase } from "./operations/maintenance-target.mjs";
import {
  assertRehearsalDatabase,
  ProductDatabaseError,
  withProductTransaction,
} from "./database.mjs";
import { stableJson } from "./legacy-snapshot.mjs";
import { verifyImportedRows, verifySourceUnchanged } from "./legacy-import.mjs";

/** Независимая read-only сверка пригодна и после восстановления pg_dump. */
export async function verifyLegacyCollection(
  pool,
  prepared,
  owner,
  { target = null } = {},
) {
  return withProductTransaction(
    pool,
    async (client) => {
      if (target) {
        await assertMaintenanceDatabase(client, target);
        await client.query("SELECT set_config('memory_loop.user_id',$1,true)", [
          owner,
        ]);
      } else await assertRehearsalDatabase(client);
      const receipt = (
        await client.query(
          "SELECT * FROM product.legacy_imports WHERE user_id=$1",
          [owner],
        )
      ).rows[0];
      if (
        !receipt ||
        receipt.source_sha256 !== prepared.databaseSha256 ||
        receipt.source_digest !== prepared.sourceDigest ||
        receipt.media_digest !== prepared.mediaDigest
      ) {
        throw new ProductDatabaseError("IMPORT_RECEIPT_MISMATCH");
      }
      const account = (
        await client.query("SELECT status FROM product.users WHERE id=$1", [
          owner,
        ])
      ).rows[0];
      if (account?.status !== "active")
        throw new ProductDatabaseError("OWNER_NOT_ACTIVE");
      const profile = (
        await client.query(
          "SELECT EXISTS(SELECT 1 FROM product.profiles WHERE user_id=$1) AS profile, EXISTS(SELECT 1 FROM product.user_settings WHERE user_id=$1) AS settings",
          [owner],
        )
      ).rows[0];
      if (!profile.profile || !profile.settings)
        throw new ProductDatabaseError("OWNER_CONFIG_MISSING");
      const counts = await verifyImportedRows(client, prepared, owner);
      if (stableJson(counts) !== stableJson(receipt.counts))
        throw new ProductDatabaseError("IMPORT_RECEIPT_MISMATCH");
      await verifySourceUnchanged(prepared.sqlitePath, prepared);
      return {
        status: "verified",
        counts,
        sourceDigest: prepared.sourceDigest,
        mediaDigest: prepared.mediaDigest,
      };
    },
    { readOnly: true },
  );
}
