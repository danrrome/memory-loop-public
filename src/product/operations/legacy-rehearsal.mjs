import { createProductPool } from "../database.mjs";
import { migrateProductDatabase } from "../migrations.mjs";
import { importLegacyCollection } from "../legacy-import.mjs";
import { verifyLegacyCollection } from "../legacy-verify.mjs";
import { prepareSnapshotDirectory } from "./legacy-snapshot.mjs";
import { materializeLegacyMedia } from "./legacy-media.mjs";
const [command, root, media, owner] = process.argv.slice(2);
let pool;
try {
  if (
    !["rehearse", "verify"].includes(command) ||
    !root ||
    !media ||
    !/^[a-f0-9-]{36}$/.test(owner)
  )
    throw Error("INVALID_ARGUMENTS");
  const { prepared, manifest } = await prepareSnapshotDirectory(root);
  pool = createProductPool();
  if (command === "rehearse") {
    await migrateProductDatabase(pool);
    await importLegacyCollection(pool, prepared, owner);
  }
  const copied = await materializeLegacyMedia(pool, prepared, owner, media, {
    verifyOnly: command === "verify",
  });
  const verified = await verifyLegacyCollection(pool, prepared, owner);
  console.log(
    JSON.stringify({
      ok: true,
      mode: "rehearsal",
      owner,
      ...verified,
      physical_media: copied.files,
      study_time_zone: prepared.studyTimeZone,
      frozen: manifest.frozen,
      eligible_for_cutover: false,
    }),
  );
} catch (e) {
  console.error(
    JSON.stringify({
      ok: false,
      code: /^[A-Z0-9_]{3,64}$/.test(e.code || e.message)
        ? e.code || e.message
        : "LEGACY_REHEARSAL_FAILED",
    }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
