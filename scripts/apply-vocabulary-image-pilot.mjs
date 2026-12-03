import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

// This script intentionally changes only notes.image.  Its protected-state
// fingerprints make a scheduling change a hard error instead of a silent bug.
const dryRun = process.argv.includes("--dry-run");
// Не импортируем database.mjs: запуск приложения выполняет миграции и обновляет
// шаблоны. У этой операции право менять только Image, даже при --dry-run.
const projectRoot = resolve(import.meta.dirname, "..");
const dataDir = resolve(process.env.SRS_DATA_DIR || resolve(projectRoot, "data"));
const databasePath = resolve(process.env.SRS_DATABASE_PATH || resolve(dataDir, "english-srs.sqlite"));
const MEDIA_DIR = resolve(process.env.SRS_MEDIA_DIR || resolve(dataDir, "media"));
const manifestPath = resolve(textArgument("--manifest", "resources/imports/vocabulary-image-pilot-100.json"));
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

// Только явно согласованные партии. Формат 3 заполняет 22 пустые IELTS Image,
// не меняя размер партии Vocabulary и не перезаписывая существующие IELTS фото.
const contracts = {
  1: { deck: "English::Vocabulary", count: 100, prefix: "vocabulary-ai-pilot-100/" },
  2: { deck: "English::Vocabulary", count: 400, prefix: "vocabulary-ai-batch-400/" },
  3: { deck: "English::IELTS", count: 22, prefix: "ielts-ai-missing-22/" },
  4: { deck: "English::Vocabulary", count: 500, prefix: "vocabulary-ai-batch-500/" },
};
const contract = contracts[manifest.format];
if (!contract || manifest.deck !== contract.deck) throw new Error("Некорректный manifest замены Image.");
const expectedCount = contract.count;
const mediaPrefix = contract.prefix;
if (!Array.isArray(manifest.notes) || manifest.notes.length !== expectedCount || manifest.selection.count !== expectedCount) {
  throw new Error(`Manifest должен содержать ровно ${expectedCount} заметок, получено ${manifest.notes?.length ?? 0}.`);
}
if (!existsSync(databasePath)) throw new Error("Существующая база не найдена; пустую базу создавать запрещено.");
const db = new DatabaseSync(databasePath, { readOnly: dryRun });
db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000");

const deck = db.prepare("SELECT id, name FROM decks WHERE name = ?").get(manifest.deck);
if (!deck) throw new Error(`Колода не найдена: ${manifest.deck}`);

const findNote = db.prepare(`
  SELECT id, deck_id, source_guid, word, image
  FROM notes
  WHERE id = ?
`);
const updateImage = db.prepare(`
  UPDATE notes
  SET image = ?
  WHERE id = ? AND deck_id = ? AND source_guid = ? AND image = ?
`);

const ids = manifest.notes.map((item) => Number(item.noteId));
if (ids.some((id) => !Number.isInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
  throw new Error("Manifest содержит некорректные или повторяющиеся noteId.");
}
if (ids.some((id, index) => index > 0 && id <= ids[index - 1])) {
  throw new Error("Заметки manifest должны быть упорядочены по noteId.");
}

// Проверка старых значений и обе контрольные суммы относятся к одному снимку.
// BEGIN IMMEDIATE не даёт чужой записи вклиниться в короткую замену изображений.
db.exec(dryRun ? "BEGIN" : "BEGIN IMMEDIATE");
try {
const plan = manifest.notes.map((item) => {
  const note = findNote.get(item.noteId);
  if (!note || note.deck_id !== deck.id) throw new Error(`Заметка ${item.noteId} отсутствует в ${manifest.deck}.`);
  if (note.source_guid !== item.sourceGuid) throw new Error(`GUID заметки ${item.noteId} изменился.`);
  if (note.word !== item.word) throw new Error(`Word заметки ${item.noteId} изменился.`);
  if (note.image !== item.oldImage) throw new Error(`Старая Image заметки ${item.noteId} не совпадает с manifest.`);
  if (manifest.format === 3 && note.image !== "") throw new Error(`У IELTS ${item.noteId} уже есть Image.`);

  const relativeMediaPath = imageSource(item.newImage);
  if (!relativeMediaPath.startsWith(mediaPrefix) || !/^[a-z0-9/-]+\.webp$/.test(relativeMediaPath) || relativeMediaPath.includes("..")) {
    throw new Error(`Небезопасный новый media path у заметки ${item.noteId}: ${relativeMediaPath}`);
  }
  const mediaPath = resolve(MEDIA_DIR, relativeMediaPath);
  if (!existsSync(mediaPath)) throw new Error(`Новый media-файл отсутствует: ${mediaPath}`);
  if (!realpathSync(mediaPath).startsWith(realpathSync(MEDIA_DIR) + sep)) {
    throw new Error(`Media-файл ${item.noteId} выходит за пределы media через symlink.`);
  }
  if (manifest.format >= 2) {
    if (item.status !== "ready" || !/^[a-f0-9]{64}$/.test(item.runtimeSha256 || "")) {
      throw new Error(`Изображение ${item.noteId} ещё не готово или не проверено.`);
    }
    const bytes = readFileSync(mediaPath);
    if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP"
        || createHash("sha256").update(bytes).digest("hex") !== item.runtimeSha256) {
      throw new Error(`Содержимое WebP ${item.noteId} не совпадает с проверенным файлом.`);
    }
  }

  return {
    id: note.id,
    sourceGuid: note.source_guid,
    oldImage: note.image,
    newImage: String(item.newImage),
    relativeMediaPath,
  };
});

  const before = protectedState(ids);

  if (!dryRun) {
    for (const item of plan) {
      const result = updateImage.run(item.newImage, item.id, deck.id, item.sourceGuid, item.oldImage);
      if (result.changes !== 1) throw new Error(`Image заметки ${item.id} не была изменена ровно один раз.`);
    }
  }

  const after = protectedState(ids);
  for (const key of Object.keys(before)) {
    if (before[key] !== after[key]) {
      throw new Error(`Замена Image изменила защищённое состояние: ${key}`);
    }
  }

  if (!dryRun) {
    const actual = selectedImageRows(ids);
    const expected = plan.map((item) => ({ id: item.id, image: item.newImage }));
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error("Итоговые Image-ссылки не совпадают с manifest.");
    }
    db.exec("COMMIT");
  } else {
    db.exec("ROLLBACK");
  }

  console.log(JSON.stringify({
    event: dryRun ? "audit" : "complete",
    dryRun,
    deck: manifest.deck,
    selectedNotes: plan.length,
    protectedStateUnchanged: true,
    before,
    after,
    first: plan[0],
    last: plan.at(-1),
  }, null, 2));
} catch (error) {
  try {
    db.exec("ROLLBACK");
  } catch {
    // The original error is more useful if SQLite already ended the transaction.
  }
  throw error;
} finally {
  db.close();
}

function protectedState(noteIds) {
  const selected = new Set(noteIds);
  // SELECT * включает и будущие колонки. Исключаем только Image выбранных
  // заметок; картинки других слов, все поля FSRS и вся история защищены тоже.
  const notes = db.prepare("SELECT * FROM notes ORDER BY id").all().map((row) => {
    if (selected.has(Number(row.id))) delete row.image;
    return row;
  });

  return {
    noteCount: Number(db.prepare("SELECT COUNT(*) AS count FROM notes").get().count),
    cardCount: Number(db.prepare("SELECT COUNT(*) AS count FROM cards").get().count),
    reviewCount: Number(db.prepare("SELECT COUNT(*) AS count FROM review_log").get().count),
    allNotesExceptSelectedImages: createHash("sha256").update(JSON.stringify(notes)).digest("hex"),
    allCards: fingerprint("SELECT * FROM cards ORDER BY id"),
    allReviews: fingerprint("SELECT * FROM review_log ORDER BY id"),
    allDecks: fingerprint("SELECT * FROM decks ORDER BY id"),
    allTemplates: fingerprint("SELECT * FROM templates ORDER BY ord"),
    allSequences: fingerprint("SELECT * FROM sqlite_sequence ORDER BY name"),
  };
}

function selectedImageRows(noteIds) {
  const placeholders = noteIds.map(() => "?").join(",");
  return db.prepare(`
    SELECT id, image
    FROM notes
    WHERE id IN (${placeholders})
    ORDER BY id
  `).all(...noteIds).map((row) => ({ id: Number(row.id), image: row.image }));
}

function fingerprint(sql, parameters = []) {
  const rows = db.prepare(sql).all(...parameters);
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

function imageSource(html) {
  const match = String(html ?? "").match(/<img\s+[^>]*src=["']([^"']+)["']/i);
  if (!match) throw new Error(`Image не содержит безопасный img src: ${html}`);
  return match[1].trim();
}

function textArgument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = String(process.argv[index + 1] ?? "").trim();
  if (!value) throw new Error(`После ${name} требуется значение.`);
  return value;
}
