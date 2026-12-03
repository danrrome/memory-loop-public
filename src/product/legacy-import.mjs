import { assertMaintenanceDatabase } from "./operations/maintenance-target.mjs";
import { randomUUID } from "node:crypto";
import { legacyTables, legacyAuxiliaryTables } from "./legacy-schema.mjs";
import { validateAgainDelayMinutes } from "../app-settings.mjs";
import {
  digest,
  stableJson,
  readLegacySnapshot,
  inventoryMedia,
  noteMediaReferences,
  hashFile,
} from "./legacy-snapshot.mjs";
import { canonicalValue } from "./legacy-values.mjs";
import {
  assertRehearsalDatabase,
  ProductDatabaseError,
  withProductTransaction,
} from "./database.mjs";

export async function prepareLegacyImport({ sqlitePath, mediaRoot }) {
  const snapshot = await readLegacySnapshot(sqlitePath);
  for (const [name, rows] of Object.entries(snapshot.tables)) {
    for (const row of rows)
      for (const [column, type] of Object.entries(legacyTables[name].columns))
        canonicalValue(row[column], type);
  }
  for (const [name, rows] of Object.entries(snapshot.auxiliaryTables))
    for (const row of rows)
      for (const [column, type] of Object.entries(legacyAuxiliaryTables[name].columns))
        canonicalValue(row[column], type);
  const settings = snapshot.auxiliaryTables.app_settings || [];
  if (settings.length > 1 || settings.some(row => row.id !== 1))
    throw new ProductDatabaseError("INVALID_LEGACY_SETTINGS");
  let againDelayMinutes = Object.hasOwn(snapshot.auxiliaryTables, "app_settings") ? 1 : null;
  if (settings.length) {
    try { againDelayMinutes = validateAgainDelayMinutes(settings[0].again_delay_minutes); }
    catch { throw new ProductDatabaseError("INVALID_LEGACY_SETTINGS"); }
  }
  const media = await inventoryMedia(mediaRoot);
  const files = new Set(media.map((f) => f.legacy_path));
  const references = snapshot.tables.notes.flatMap((note) =>
    noteMediaReferences(note).map((ref) => ({ note_id: note.id, ...ref })),
  );
  if (references.some((ref) => !files.has(ref.path)))
    throw new ProductDatabaseError("MISSING_REFERENCED_MEDIA");
  const counts = Object.fromEntries(
    Object.entries(snapshot.tables).map(([name, rows]) => [name, rows.length]),
  );
  counts.media_assets = media.length;
  counts.note_media = references.length;
  if (Object.keys(snapshot.auxiliaryTables).length) {
    for (const [name, rows] of Object.entries(snapshot.auxiliaryTables)) counts[name] = rows.length;
    counts.legacy_auxiliary_tables = Object.keys(snapshot.auxiliaryTables).length;
    counts.legacy_auxiliary_rows = Object.values(snapshot.auxiliaryTables).reduce((sum, rows) => sum + rows.length, 0);
  }
  return {
    ...snapshot,
    sqlitePath,
    mediaRoot,
    media,
    references,
    counts,
    againDelayMinutes,
    sourceDigest: Object.keys(snapshot.auxiliaryTables).length
      ? digest({ tables: snapshot.tables, auxiliaryTables: snapshot.auxiliaryTables })
      : digest(snapshot.tables),
    mediaDigest: digest(media),
  };
}

// Названия и типы берутся только из нашего allowlist, значения — только параметры.
export async function insertRows(client, table, columns, rows) {
  const defs = Object.entries(columns)
    .map(([name, type]) => `${name} ${type}`)
    .join(",");
  const names = Object.keys(columns).join(",");
  for (let offset = 0; offset < rows.length; offset += 200) {
    await client.query(
      `INSERT INTO product.${table} (${names}) SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS batch(${defs})`,
      [JSON.stringify(rows.slice(offset, offset + 200))],
    );
  }
}

export async function verifyImportedRows(client, prepared, owner) {
  const counts = {};
  for (const [name, spec] of Object.entries(legacyTables)) {
    const { rows } = await client.query(
      `SELECT * FROM product.${name} WHERE user_id=$1 ORDER BY ${spec.key}`,
      [owner],
    );
    const expected = prepared.tables[name];
    if (rows.length !== expected.length)
      throw new ProductDatabaseError("IMPORT_ROW_COUNT_MISMATCH");
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i],
        source = expected[i];
      if (stableJson(row.legacy_payload) !== stableJson(source))
        throw new ProductDatabaseError("IMPORT_PAYLOAD_MISMATCH");
      for (const [column, type] of Object.entries(spec.columns)) {
        if (
          canonicalValue(row[column], type) !==
          canonicalValue(source[column], type)
        )
          throw new ProductDatabaseError("IMPORT_FIELD_MISMATCH");
      }
      if ((name === "notes" || name === "cards") && row.version !== 1)
        throw new ProductDatabaseError("IMPORTED_COLLECTION_CHANGED");
      if (
        name === "decks" &&
        (row.path !== source.name || row.parent_id !== null)
      )
        throw new ProductDatabaseError("IMPORTED_COLLECTION_CHANGED");
    }
    counts[name] = rows.length;
  }
  const media = (
    await client.query(
      "SELECT legacy_path,byte_size,sha256,mime_type FROM product.media_assets WHERE user_id=$1",
      [owner],
    )
  ).rows
    .map((r) => ({ ...r, byte_size: canonicalValue(r.byte_size, "bigint") }))
    .sort((a, b) =>
      a.legacy_path < b.legacy_path
        ? -1
        : a.legacy_path > b.legacy_path
          ? 1
          : 0,
    );
  if (digest(media) !== prepared.mediaDigest)
    throw new ProductDatabaseError("IMPORT_MEDIA_MISMATCH");
  const refs = (
    await client.query(
      "SELECT n.note_id,m.legacy_path AS path,n.role FROM product.note_media n JOIN product.media_assets m ON m.user_id=n.user_id AND m.id=n.asset_id WHERE n.user_id=$1",
      [owner],
    )
  ).rows.map((r) => ({ ...r, note_id: canonicalValue(r.note_id, "bigint") }));
  const sortRefs = (rows) => rows.map(stableJson).sort();
  if (stableJson(sortRefs(refs)) !== stableJson(sortRefs(prepared.references)))
    throw new ProductDatabaseError("IMPORT_MEDIA_LINK_MISMATCH");
  counts.media_assets = media.length;
  counts.note_media = refs.length;
  const auxiliary = (await client.query(
    "SELECT source_table,records FROM product.legacy_auxiliary WHERE user_id=$1 ORDER BY source_table",
    [owner],
  )).rows;
  const expectedAuxiliary = prepared.auxiliaryTables || {};
  if (stableJson(Object.fromEntries(auxiliary.map(row => [row.source_table, row.records]))) !== stableJson(expectedAuxiliary))
    throw new ProductDatabaseError("IMPORT_AUXILIARY_MISMATCH");
  if (Object.keys(expectedAuxiliary).length) {
    for (const row of auxiliary) counts[row.source_table] = row.records.length;
    counts.legacy_auxiliary_tables = auxiliary.length;
    counts.legacy_auxiliary_rows = auxiliary.reduce((sum, row) => sum + row.records.length, 0);
  }
  if (prepared.againDelayMinutes !== null && prepared.againDelayMinutes !== undefined) {
    const setting = (await client.query("SELECT again_delay_minutes FROM product.user_settings WHERE user_id=$1", [owner])).rows[0];
    if (setting?.again_delay_minutes !== prepared.againDelayMinutes)
      throw new ProductDatabaseError("IMPORT_SETTINGS_MISMATCH");
  }
  return counts;
}

export async function importLegacyCollection(
  pool,
  prepared,
  owner,
  { target = null } = {},
) {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(owner))
    throw new ProductDatabaseError("INVALID_OWNER_ID");
  return withProductTransaction(pool, async (client) => {
    if (target) await assertMaintenanceDatabase(client, target);
    else await assertRehearsalDatabase(client);
    if (target)
      await client.query("SELECT set_config('memory_loop.user_id',$1,true)", [
        owner,
      ]);
    const bypassTables = [
      ...Object.keys(legacyTables),
      "media_assets",
      "note_media",
      "legacy_imports",
      "legacy_auxiliary",
    ];
    if (target) {
      const linked = (
        await client.query(
          "SELECT status,auth_issuer,auth_subject FROM product.users WHERE id=$1",
          [owner],
        )
      ).rows[0];
      if (
        !linked ||
        linked.status !== "active" ||
        !linked.auth_issuer ||
        !linked.auth_subject
      )
        throw new ProductDatabaseError("VERIFIED_OWNER_REQUIRED");
      // Only the table owner, only in this transaction; other roles keep RLS.
      // DDL locks serialize the empty-target check and rollback restores FORCE.
      for (const table of bypassTables) {
        const row = (
          await client.query(
            "SELECT relforcerowsecurity,relowner=current_user::regrole AS owns FROM pg_class WHERE oid=$1::regclass",
            ["product." + table],
          )
        ).rows[0];
        if (!row?.owns || !row.relforcerowsecurity)
          throw new ProductDatabaseError("UNSAFE_IMPORT_OWNER");
        await client.query(
          `ALTER TABLE product.${table} NO FORCE ROW LEVEL SECURITY`,
        );
      }
    }
    const apply = async () => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('memory-loop-product-legacy-import'))",
      );
      await client.query(
        "LOCK TABLE product.decks,product.templates,product.notes,product.cards,product.review_log,product.statistics_events,product.media_assets,product.note_media,product.legacy_imports,product.legacy_auxiliary IN SHARE ROW EXCLUSIVE MODE",
      );
      const receipt = (
        await client.query(
          "SELECT * FROM product.legacy_imports WHERE user_id=$1",
          [owner],
        )
      ).rows[0];
      if (receipt) {
        if (
          receipt.source_sha256 !== prepared.databaseSha256 ||
          receipt.source_digest !== prepared.sourceDigest ||
          receipt.media_digest !== prepared.mediaDigest
        )
          throw new ProductDatabaseError("DIFFERENT_IMPORT_SOURCE");
        const counts = await verifyImportedRows(client, prepared, owner);
        return {
          status: "already_imported",
          counts,
          sourceDigest: prepared.sourceDigest,
          mediaDigest: prepared.mediaDigest,
        };
      }
      // Legacy IDs глобальны: начальный перенос допускается только в пустые коллекции.
      for (const name of [
        ...Object.keys(legacyTables),
        "media_assets",
        "note_media",
        "legacy_auxiliary",
      ]) {
        if (
          (
            await client.query(
              `SELECT EXISTS(SELECT 1 FROM product.${name}) AS populated`,
            )
          ).rows[0].populated
        )
          throw new ProductDatabaseError("IMPORT_TARGET_NOT_EMPTY");
      }
      const account = (
        await client.query(
          "SELECT status FROM product.users WHERE id=$1 FOR UPDATE",
          [owner],
        )
      ).rows[0];
      if (account && account.status !== "active")
        throw new ProductDatabaseError("OWNER_NOT_ACTIVE");
      if (!account)
        await client.query("INSERT INTO product.users(id) VALUES($1)", [owner]);
      await client.query(
        "INSERT INTO product.profiles(user_id,display_name) VALUES($1,'Collection owner') ON CONFLICT(user_id) DO NOTHING",
        [owner],
      );
      await client.query(
        "INSERT INTO product.user_settings(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING",
        [owner],
      );
      for (const [name, spec] of Object.entries(legacyTables)) {
        const columns = {
          user_id: "uuid",
          ...spec.columns,
          legacy_payload: "jsonb",
        };
        if (name === "decks") columns.path = "text";
        const rows = prepared.tables[name].map((row) => ({
          user_id: owner,
          ...row,
          legacy_payload: row,
          ...(name === "decks" ? { path: row.name } : {}),
        }));
        await insertRows(client, name, columns, rows);
      }
      await insertRows(client, "legacy_auxiliary", {
        user_id: "uuid", source_table: "text", records: "jsonb",
      }, Object.entries(prepared.auxiliaryTables || {}).map(([name, records]) => ({
        user_id: owner, source_table: name, records,
      })));
      if (prepared.againDelayMinutes !== null && prepared.againDelayMinutes !== undefined)
        await client.query("UPDATE product.user_settings SET again_delay_minutes=$2,updated_at=now() WHERE user_id=$1", [owner, prepared.againDelayMinutes]);
      const assets = prepared.media.map((file) => ({
        id: randomUUID(),
        user_id: owner,
        storage_key: `private/${owner}/${file.legacy_path}`,
        ...file,
      }));
      await insertRows(
        client,
        "media_assets",
        {
          id: "uuid",
          user_id: "uuid",
          storage_key: "text",
          legacy_path: "text",
          byte_size: "bigint",
          sha256: "text",
          mime_type: "text",
        },
        assets,
      );
      const assetsByPath = new Map(assets.map((a) => [a.legacy_path, a.id]));
      await insertRows(
        client,
        "note_media",
        { user_id: "uuid", note_id: "bigint", asset_id: "uuid", role: "text" },
        prepared.references.map((ref) => ({
          user_id: owner,
          note_id: ref.note_id,
          asset_id: assetsByPath.get(ref.path),
          role: ref.role,
        })),
      );
      const counts = await verifyImportedRows(client, prepared, owner);
      for (const name of ["decks", "notes", "cards", "review_log"]) {
        let max = (
          await client.query(
            `SELECT COALESCE(max(id),0)::text AS max FROM product.${name}`,
          )
        ).rows[0].max;
        if (name === "review_log") {
          const events = (
            await client.query(
              "SELECT COALESCE(max(review_id),0)::text AS max FROM product.statistics_events",
            )
          ).rows[0].max;
          if (BigInt(events) > BigInt(max)) max = events;
        }
        // RESTART транзакционен, в отличие от setval; счётчик откатится при ошибке.
        const next = BigInt(max) + 1n;
        if (next > BigInt(Number.MAX_SAFE_INTEGER))
          throw new ProductDatabaseError("UNSAFE_LEGACY_INTEGER");
        await client.query(
          `ALTER TABLE product.${name} ALTER COLUMN id RESTART WITH ${next}`,
        );
      }
      await client.query(
        "INSERT INTO product.legacy_imports(user_id,source_sha256,source_digest,media_digest,counts) VALUES($1,$2,$3,$4,$5)",
        [
          owner,
          prepared.databaseSha256,
          prepared.sourceDigest,
          prepared.mediaDigest,
          JSON.stringify(counts),
        ],
      );
      await verifySourceUnchanged(prepared.sqlitePath, prepared);
      const languages = [...new Set(prepared.tables.notes.map(note=>note.note_type === 'english_context' ? 'en' : 'ja'))].sort();
      if (languages.length) await client.query("UPDATE product.user_settings SET study_languages=$2 WHERE user_id=$1 AND NOT EXISTS(SELECT 1 FROM product.profiles WHERE user_id=$1 AND onboarding_completed)",[owner,languages]);
      await client.query(
        "UPDATE product.profiles SET onboarding_completed=true,version=version+1 WHERE user_id=$1",
        [owner],
      );
      if (prepared.studyTimeZone) {
        new Intl.DateTimeFormat("en", { timeZone: prepared.studyTimeZone });
        await client.query(
          "UPDATE product.user_settings SET study_timezone=$2,day_start_hour=0 WHERE user_id=$1",
          [owner, prepared.studyTimeZone],
        );
      }
      return {
        status: "imported",
        counts,
        sourceDigest: prepared.sourceDigest,
        mediaDigest: prepared.mediaDigest,
      };
    };
    const result = await apply();
    if (target)
      for (const table of bypassTables)
        await client.query(
          `ALTER TABLE product.${table} FORCE ROW LEVEL SECURITY`,
        );
    return result;
  });
}

export async function verifySourceUnchanged(path, prepared) {
  if ((await hashFile(path)).sha256 !== prepared.databaseSha256)
    throw new ProductDatabaseError("SOURCE_FILE_CHANGED");
}
