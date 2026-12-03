import { createHash } from "node:crypto";
import {
  constants as fsConstants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

const projectRoot = resolve(import.meta.dirname, "..");
const argumentsSet = new Set(process.argv.slice(2));
const dryRun = argumentsSet.has("--dry-run");
const kaishiPath = resolve(argumentValue("--kaishi") || resolve(
  projectRoot,
  "resources/imports/Kaishi.1.5k-v2.4.2.apkg",
));
const kikuPath = resolve(argumentValue("--kiku") || resolve(
  projectRoot,
  "resources/imports/Kiku_RU_v2.1.0.apkg",
));

for (const path of [kaishiPath, kikuPath]) {
  if (!existsSync(path)) throw new Error(`Файл импорта не найден: ${path}`);
}

const temporaryDirectory = mkdtempSync(resolve(tmpdir(), "memory-loop-japanese-import-"));
try {
  const payloadPath = resolve(temporaryDirectory, "payload.json");
  const stagedMedia = resolve(temporaryDirectory, "media");
  const extraction = spawnSync(
    "python3",
    [
      resolve(projectRoot, "scripts/extract-japanese-apkg.py"),
      kaishiPath,
      kikuPath,
      payloadPath,
      stagedMedia,
    ],
    { cwd: projectRoot, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
  );
  if (extraction.status !== 0) {
    throw new Error(extraction.stderr.trim() || extraction.stdout.trim() || "Ошибка распаковки японской колоды.");
  }
  const payload = JSON.parse(readFileSync(payloadPath, "utf8"));
  const staged = directoryStats(stagedMedia);
  if (dryRun) {
    console.log(JSON.stringify({
      event: "complete",
      dryRun: true,
      source: payload.source,
      stagedMediaFiles: staged.files,
      stagedMediaBytes: staged.bytes,
    }, null, 2));
  } else {
    const database = await import("../src/database.mjs");
    const before = protectedState(database.db);
    const copied = copyMediaTree(stagedMedia, database.MEDIA_DIR);
    const result = database.importJapanesePayload(payload);
    const after = protectedState(database.db, before.maxNoteId, before.maxCardId);
    if (before.cardsFingerprint !== after.cardsFingerprint) {
      throw new Error("Существующие FSRS-карточки изменились во время японского импорта.");
    }
    if (before.notesFingerprint !== after.notesFingerprint) {
      throw new Error("Существующие заметки изменились во время японского импорта.");
    }
    if (before.reviewCount !== after.reviewCount || before.reviewsFingerprint !== after.reviewsFingerprint) {
      throw new Error("История повторений изменилась во время японского импорта.");
    }
    console.log(JSON.stringify({
      event: "complete",
      dryRun: false,
      source: payload.source,
      ...result,
      copiedMediaFiles: copied.copied,
      reusedMediaFiles: copied.reused,
      stagedMediaBytes: staged.bytes,
      protectedEnglishStateUnchanged: true,
    }, null, 2));
  }
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}

function copyMediaTree(sourceRoot, destinationRoot) {
  let copied = 0;
  let reused = 0;
  for (const source of walkFiles(sourceRoot)) {
    const relativePath = relative(sourceRoot, source);
    if (!relativePath || relativePath.startsWith("..") || resolve(sourceRoot, relativePath) !== source) {
      throw new Error(`Небезопасный путь staged media: ${source}`);
    }
    const destination = resolve(destinationRoot, relativePath);
    const safePrefix = resolve(destinationRoot) + sep;
    if (!destination.startsWith(safePrefix)) throw new Error(`Media выходит за пределы каталога: ${relativePath}`);
    mkdirSync(dirname(destination), { recursive: true });
    if (existsSync(destination)) {
      if (fileSha256(source) !== fileSha256(destination)) {
        throw new Error(`Media collision с другим содержимым: ${relativePath}`);
      }
      reused += 1;
      continue;
    }
    copyFileSync(source, destination, fsConstants.COPYFILE_EXCL);
    copied += 1;
  }
  return { copied, reused };
}

function walkFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function directoryStats(directory) {
  const files = walkFiles(directory);
  return {
    files: files.length,
    bytes: files.reduce((sum, path) => sum + statSync(path).size, 0),
  };
}

function protectedState(db, maxNoteId = null, maxCardId = null) {
  const noteBoundary = maxNoteId ?? Number(db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM notes").get().id);
  const cardBoundary = maxCardId ?? Number(db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM cards").get().id);
  return {
    maxNoteId: noteBoundary,
    maxCardId: cardBoundary,
    reviewCount: Number(db.prepare("SELECT COUNT(*) AS count FROM review_log").get().count),
    cardsFingerprint: fingerprint(db, `
      SELECT id, note_id, template_ord, due, stability, difficulty, elapsed_days,
             scheduled_days, learning_steps, reps, lapses, state, last_review
      FROM cards WHERE id <= ? ORDER BY id
    `, cardBoundary),
    notesFingerprint: fingerprint(db, `
      SELECT id, deck_id, source_guid, word, transcription, meaning_en, meaning_ru,
             sentence, audio, audio_meta, image, source, extra, synonyms, created_at,
             note_type, fields_json
      FROM notes WHERE id <= ? ORDER BY id
    `, noteBoundary),
    reviewsFingerprint: fingerprint(db, `SELECT * FROM review_log ORDER BY id`),
  };
}

function fingerprint(db, sql, ...parameters) {
  return createHash("sha256")
    .update(JSON.stringify(db.prepare(sql).all(...parameters)))
    .digest("hex");
}

function fileSha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return "";
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new RangeError(`${name} требует путь.`);
  return value;
}
