import { backup, DatabaseSync } from "node:sqlite";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DATABASE_PATH, MEDIA_DIR, db } from "../src/database.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backupRoot = resolve(projectRoot, "backups", "data");
const previousRoot = resolve(backupRoot, "previous");
const latestPath = resolve(backupRoot, "latest");
const createdAt = new Date();
const backupName = `backup-${createdAt.toISOString().replaceAll(":", "-")}`;
const temporaryPath = resolve(backupRoot, `.tmp-${randomUUID()}`);

mkdirSync(previousRoot, { recursive: true, mode: 0o700 });
mkdirSync(temporaryPath, { recursive: false, mode: 0o700 });

try {
  const databaseDestination = resolve(temporaryPath, "english-srs.sqlite");
  await backup(db, databaseDestination);

  const snapshot = new DatabaseSync(databaseDestination, { readOnly: true });
  const integrity = snapshot.prepare("PRAGMA integrity_check").get().integrity_check;
  const noteCount = snapshot.prepare("SELECT COUNT(*) AS count FROM notes").get().count;
  const cardCount = snapshot.prepare("SELECT COUNT(*) AS count FROM cards").get().count;
  const reviewCount = snapshot.prepare("SELECT COUNT(*) AS count FROM review_log").get().count;
  snapshot.close();
  if (integrity !== "ok") throw new Error(`SQLite integrity_check failed: ${integrity}`);

  const mediaDestination = resolve(temporaryPath, "media");
  if (existsSync(MEDIA_DIR)) cpSync(MEDIA_DIR, mediaDestination, { recursive: true });
  const mediaStats = directoryStats(mediaDestination);
  const databaseSha256 = createHash("sha256")
    .update(readFileSync(databaseDestination))
    .digest("hex");

  const manifest = {
    format: 1,
    createdAt: createdAt.toISOString(),
    sourceDatabase: DATABASE_PATH,
    databaseSha256,
    integrityCheck: integrity,
    noteCount,
    cardCount,
    reviewCount,
    mediaFileCount: mediaStats.files,
    mediaBytes: mediaStats.bytes,
  };
  writeFileSync(resolve(temporaryPath, "MANIFEST.json"), `${JSON.stringify(manifest, null, 2)}\n`, {
    mode: 0o600,
  });

  if (existsSync(latestPath)) {
    const previousManifest = JSON.parse(readFileSync(resolve(latestPath, "MANIFEST.json"), "utf8"));
    const previousName = `backup-${previousManifest.createdAt.replaceAll(":", "-")}`;
    renameSync(latestPath, resolve(previousRoot, previousName));
  }
  renameSync(temporaryPath, latestPath);
  console.log(JSON.stringify({ backupPath: latestPath, backupName, ...manifest }));
} catch (error) {
  rmSync(temporaryPath, { recursive: true, force: true });
  throw error;
}

function directoryStats(root) {
  if (!existsSync(root)) return { files: 0, bytes: 0 };
  let files = 0;
  let bytes = 0;
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) stack.push(path);
      if (entry.isFile()) {
        files += 1;
        bytes += statSync(path).size;
      }
    }
  }
  return { files, bytes };
}
