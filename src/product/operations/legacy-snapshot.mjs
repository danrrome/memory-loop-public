import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { prepareLegacyImport } from "../legacy-import.mjs";
import { hashFile } from "../legacy-snapshot.mjs";
export async function prepareSnapshotDirectory(root) {
  const manifest = JSON.parse(
    await readFile(join(root, "manifest.json"), "utf8"),
  );
  if (
    manifest.format !== "memory-loop-legacy-snapshot" ||
    manifest.version !== 1 ||
    typeof manifest.frozen !== "boolean" ||
    !Number.isFinite(Date.parse(manifest.captured_at))
  )
    throw Error("INVALID_SNAPSHOT_MANIFEST");
  new Intl.DateTimeFormat("en", { timeZone: manifest.study_time_zone });
  const prepared = await prepareLegacyImport({
    sqlitePath: join(root, "collection.sqlite"),
    mediaRoot: join(root, "media"),
  });
  if (
    prepared.databaseSha256 !== manifest.database_sha256 ||
    (await hashFile(join(root, "inventory.json"))).sha256 !==
      manifest.media_inventory_sha256
  )
    throw Error("SNAPSHOT_HASH_MISMATCH");
  const inventory = JSON.parse(
    await readFile(join(root, "inventory.json"), "utf8"),
  );
  if (!Array.isArray(inventory)) throw Error("SNAPSHOT_MEDIA_MISMATCH");
  const byPath = new Map(inventory.map((i) => [i.path, i]));
  const actual = prepared.media.map((m) => ({
    path: m.legacy_path,
    bytes: m.byte_size,
    sha256: m.sha256,
  }));
  if (
    !Array.isArray(inventory) ||
    new Set(inventory.map((i) => i.path)).size !== inventory.length ||
    actual.some((file) => {
      const expected = byPath.get(file.path);
      return (
        !expected ||
        expected.bytes !== file.bytes ||
        expected.sha256 !== file.sha256
      );
    }) ||
    inventory.length !== manifest.media_files
  )
    throw Error("SNAPSHOT_MEDIA_MISMATCH");
  for (const [key, value] of Object.entries(manifest.counts))
    if (prepared.counts[key] !== value) throw Error("SNAPSHOT_COUNTS_MISMATCH");
  prepared.studyTimeZone = manifest.study_time_zone;
  return { prepared, manifest };
}
