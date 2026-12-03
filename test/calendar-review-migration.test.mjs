import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateCalendarReviews } from "../src/calendar-review-migration.mjs";

const temporary = mkdtempSync(join(tmpdir(), "calendar-reviews-"));
process.env.SRS_DATA_DIR = temporary;
const database = await import("../src/database.mjs");
const { db } = database;
test.after(() => { db.close(); rmSync(temporary, { recursive: true, force: true }); });

test("миграция меняет только дневные due, повтор безопасен, очередь открывается ровно в полночь", () => {
  database.replaceTemplates({ css: "", templates: [0, 1, 2].map((ord) => ({
    ord, name: `Card ${ord}`, front: "{{Word}}", back: "{{Word}}",
  })) });
  const deck = database.createDeck("Calendar");
  database.updateDeckSettings(deck.id, { dailyNewLimit: 0 });
  const note = database.createNote(deck.id, { word: "hectic" });
  const [review, learning, untouched] = database.listCards({ deckId: deck.id });
  db.prepare(`UPDATE cards SET state=2, scheduled_days=10, stability=10, difficulty=5,
    reps=9, last_review='2026-09-28T18:00:00.000Z', due='2026-10-08T18:00:00.000Z' WHERE id=?`).run(review.id);
  db.prepare(`UPDATE cards SET state=1, scheduled_days=0, reps=1,
    last_review='2026-10-07T22:58:00.000Z', due='2026-10-07T23:08:00.000Z' WHERE id=?`).run(learning.id);
  db.prepare(`INSERT INTO review_log (card_id,rating,reviewed_at,due_before,due_after,state_before,
    state_after,scheduled_days,stability,difficulty) VALUES (?,3,'2026-09-28T18:00:00.000Z',
    '2026-09-28T00:00:00.000Z','2026-10-08T18:00:00.000Z',2,2,10,10,5)`).run(review.id);
  const allBefore = db.prepare("SELECT * FROM cards ORDER BY id").all();
  const historyBefore = db.prepare("SELECT * FROM review_log ORDER BY id").all();
  const dry = migrateCalendarReviews(db);
  assert.equal(dry.changed, 1);
  assert.deepEqual(db.prepare("SELECT * FROM cards ORDER BY id").all(), allBefore);
  const applied = migrateCalendarReviews(db, { dryRun: false });
  assert.equal(applied.changed, 1);
  assert.equal(applied.protectedBefore, applied.protectedAfter);
  assert.deepEqual(database.getCard(learning.id), allBefore.find((card) => card.id === learning.id));
  assert.deepEqual(database.getCard(untouched.id), allBefore.find((card) => card.id === untouched.id));
  assert.deepEqual({ ...database.getCard(review.id) }, { ...allBefore.find((card) => card.id === review.id),
    due: "2026-10-07T23:00:00.000Z" });
  assert.deepEqual(db.prepare("SELECT * FROM review_log ORDER BY id").all(), historyBefore);
  assert.equal(database.getNote(note.id).deck_id, deck.id);
  assert.equal(migrateCalendarReviews(db, { dryRun: false }).changed, 0);
  const beforeMidnight = new Date("2026-10-07T22:59:59.999Z");
  const midnight = new Date("2026-10-07T23:00:00.000Z");
  assert.equal(database.nextDueCard(deck.id, beforeMidnight), undefined);
  assert.equal(database.nextDueCard(deck.id, midnight).id, review.id);
  assert.equal(database.listDecks(beforeMidnight).find((d) => d.id === deck.id).review_count, 0);
  assert.equal(database.listDecks(midnight).find((d) => d.id === deck.id).review_count, 1);
  assert.equal(database.listDecks(midnight).find((d) => d.id === deck.id).learning_count, 0);
  assert.equal(database.listDecks(new Date("2026-10-07T23:08:00Z")).find((d) => d.id === deck.id).learning_count, 1);
});

test("неожиданное изменение FSRS-поля триггером откатывает всю миграцию", () => {
  db.prepare("UPDATE cards SET due='2026-10-08T18:00:00.000Z' WHERE state=2").run();
  const before = db.prepare("SELECT * FROM cards ORDER BY id").all();
  db.exec(`CREATE TRIGGER corrupt_stability AFTER UPDATE OF due ON cards BEGIN
    UPDATE cards SET stability=999 WHERE id=NEW.id; END`);
  try {
    assert.throws(() => migrateCalendarReviews(db, { dryRun: false }), /защищённые/);
    assert.deepEqual(db.prepare("SELECT * FROM cards ORDER BY id").all(), before);
  } finally { db.exec("DROP TRIGGER corrupt_stability"); }
});
