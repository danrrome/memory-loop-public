import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { resolve } from "node:path";

const projectRoot = resolve(import.meta.dirname, "..");

// Все проверки ниже работают только с собственной временной SQLite, не с базой
// приложения. Фикстура намеренно содержит Learning, Review и историю ответов.
function imageBatchFixture(t, format = 2) {
  const root = mkdtempSync(resolve(tmpdir(), "memory-loop-image-batch-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dbPath = resolve(root, "fixture.sqlite");
  const mediaDir = resolve(root, "media");
  const prefix = format === 1 ? "vocabulary-ai-pilot-100" : format === 3 ? "ielts-ai-missing-22" : format === 4 ? "vocabulary-ai-batch-500" : "vocabulary-ai-batch-400";
  const deck = format === 3 ? "English::IELTS" : "English::Vocabulary";
  mkdirSync(resolve(mediaDir, prefix), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE decks(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, daily_new_limit INTEGER);
    CREATE TABLE templates(ord INTEGER PRIMARY KEY, front TEXT);
    CREATE TABLE notes(id INTEGER PRIMARY KEY AUTOINCREMENT, deck_id INTEGER, source_guid TEXT, word TEXT, image TEXT, meaning_en TEXT, fields_json TEXT);
    CREATE TABLE cards(id INTEGER PRIMARY KEY AUTOINCREMENT, note_id INTEGER, state INTEGER, due TEXT, stability REAL, difficulty REAL, reps INTEGER);
    CREATE TABLE review_log(id INTEGER PRIMARY KEY AUTOINCREMENT, card_id INTEGER, rating INTEGER, reviewed_at TEXT);
    INSERT INTO decks VALUES(1, 'English::Vocabulary', 20);
    INSERT INTO templates VALUES(0, 'unchanged template');
  `);
  db.prepare("UPDATE decks SET name=? WHERE id=1").run(deck);
  // Достаточно заголовка для проверки контейнера; содержание проверяет SHA-256.
  const webp = Buffer.from("RIFF0000WEBPVP8 test fixture");
  const runtimeSha256 = createHash("sha256").update(webp).digest("hex");
  const count = format === 1 ? 100 : format === 3 ? 22 : format === 4 ? 500 : 400;
  const notes = [];
  db.exec("BEGIN");
  for (let id = 1; id <= count + 1; id++) {
    const word = `word-${id}`;
    const oldImage = format === 3 ? "" : `<img src="english/vocabulary/${id}.jpg" />`;
    db.prepare("INSERT INTO notes VALUES(?,1,?,?,?,?,?)").run(id, `guid-${id}`, word, oldImage, "original definition", "{\"keep\":true}");
    db.prepare("INSERT INTO cards VALUES(?,?,?,?,?,?,?)").run(id, id, id % 4, "2030-01-01T00:00:00Z", 12.5, 4.2, 7);
    db.prepare("INSERT INTO review_log VALUES(?,?,?,?)").run(id, id, 3, "2026-09-26T10:00:00Z");
    if (id > count) continue;
    writeFileSync(resolve(mediaDir, prefix, `${id}.webp`), webp);
    notes.push({ noteId: id, sourceGuid: `guid-${id}`, word, oldImage,
      newImage: `<img src="${prefix}/${id}.webp" />`, status: "ready", runtimeSha256 });
  }
  db.exec("COMMIT");
  db.close();
  const manifest = { format, deck, selection: { count }, notes };
  const file = resolve(root, "manifest.json");
  const save = () => writeFileSync(file, JSON.stringify(manifest));
  save();
  const run = (dryRun = false) => {
    // Дочерний процесс — обычная CLI-команда, не дочерний участник node:test.
    // Не передаём служебный протокол test runner вместо обычного stdout.
    const env = { ...process.env, SRS_DATABASE_PATH: dbPath, SRS_MEDIA_DIR: mediaDir };
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, ["--no-warnings", resolve(projectRoot, "scripts/apply-vocabulary-image-pilot.mjs"), "--manifest", file, ...(dryRun ? ["--dry-run"] : [])], {
      encoding: "utf8", env, timeout: 30_000,
    });
  };
  const snapshot = () => {
    const connection = new DatabaseSync(dbPath, { readOnly: true });
    const result = Object.fromEntries(["notes", "cards", "review_log", "decks", "templates", "sqlite_sequence"].map(table => [table, connection.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()]));
    connection.close();
    return JSON.parse(JSON.stringify(result));
  };
  return { dbPath, manifest, save, run, snapshot, count };
}

for (const [format, count] of [[2, 400], [4, 500]]) {
test(`${count} изображений: dry-run ничего не пишет, применение меняет только выбранные Image`, t => {
  const f = imageBatchFixture(t, format);
  const before = f.snapshot();
  const dry = f.run(true);
  assert.equal(dry.status, 0, dry.stderr);
  assert.deepEqual(f.snapshot(), before);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).selectedNotes, count);
  const after = f.snapshot();
  for (const table of ["cards", "review_log", "decks", "templates", "sqlite_sequence"]) assert.deepEqual(after[table], before[table]);
  for (let i = 0; i < count; i++) before.notes[i].image = f.manifest.notes[i].newImage;
  assert.deepEqual(after.notes, before.notes);
  // Повторный вызов не сбрасывает карточки и не маскирует устаревший manifest.
  assert.notEqual(f.run().status, 0);
  assert.deepEqual(f.snapshot(), after);
});
}

test("Прежний формат пилота на 100 остаётся совместимым", t => {
  const f = imageBatchFixture(t, 1);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).selectedNotes, 100);
});

test("IELTS: 22 пустых Image заполняются без изменения уже изучаемых карточек", t => {
  const f = imageBatchFixture(t, 3);
  const before = f.snapshot();
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).selectedNotes, 22);
  for (let i = 0; i < 22; i++) before.notes[i].image = f.manifest.notes[i].newImage;
  assert.deepEqual(f.snapshot(), before);
});

for (const [title, mutate] of [
  ["чужой GUID", m => { m.notes[0].sourceGuid = "wrong-guid"; }],
  ["неготовая картинка", m => { m.notes[0].status = "pending"; }],
  ["подмена содержимого картинки", m => { m.notes[0].runtimeSha256 = "0".repeat(64); }],
  ["небезопасный путь", m => { m.notes[0].newImage = '<img src="vocabulary-ai-batch-400/../other.webp" />'; }],
  ["неполная партия", m => { m.notes.pop(); }],
]) {
  test(`Защита изображений: ${title} останавливает запись`, t => {
    const f = imageBatchFixture(t);
    const before = f.snapshot();
    mutate(f.manifest);
    f.save();
    assert.notEqual(f.run().status, 0);
    assert.deepEqual(f.snapshot(), before);
  });
}

test("Изменение FSRS даже чужой карточки вызывает полный ROLLBACK изображений", t => {
  const f = imageBatchFixture(t);
  const db = new DatabaseSync(f.dbPath);
  db.exec("CREATE TRIGGER bad_image_trigger AFTER UPDATE OF image ON notes BEGIN UPDATE cards SET state=0, reps=0 WHERE id=401; END;");
  db.close();
  const before = f.snapshot();
  const result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /allCards/);
  assert.deepEqual(f.snapshot(), before);
});
