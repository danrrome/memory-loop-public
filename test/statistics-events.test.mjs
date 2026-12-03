import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { migrateStatisticsEvents } from "../src/statistics-events.mjs";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE notes(id INTEGER PRIMARY KEY,word TEXT);
    CREATE TABLE cards(id INTEGER PRIMARY KEY,note_id INTEGER,template_ord INTEGER,scheduled_days INTEGER);
    CREATE TABLE review_log(id INTEGER PRIMARY KEY,card_id INTEGER,reviewed_at TEXT,rating INTEGER,state_before INTEGER,scheduled_days INTEGER);
    CREATE TABLE decks(id INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE templates(ord INTEGER PRIMARY KEY,name TEXT);
    INSERT INTO notes VALUES(1,'sample'); INSERT INTO cards VALUES(1,1,0,30);
    INSERT INTO review_log VALUES(1,1,'2026-09-01T12:00:00Z',3,0,10);
    INSERT INTO review_log VALUES(2,1,'2026-09-11T12:00:00Z',4,2,30);`);
  return db;
}

test("backfill preserves scheduling and reconstructs the interval before each answer", () => {
  const db = fixture();
  const before = db.prepare("SELECT * FROM cards").all();
  assert.equal(migrateStatisticsEvents(db).migrated, 2);
  assert.deepEqual(db.prepare("SELECT * FROM cards").all(), before);
  assert.deepEqual(db.prepare("SELECT scheduled_days_before FROM statistics_events ORDER BY review_id").all().map(r => r.scheduled_days_before), [0, 10]);
  assert.equal(migrateStatisticsEvents(db).migrated, 0);
  db.exec("DELETE FROM review_log; DELETE FROM cards; DELETE FROM notes;");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM statistics_events").get().n, 2);
  db.close();
});

test("unexpected scheduling change during migration rolls back the journal and the card", () => {
  const db = fixture();migrateStatisticsEvents(db);
  db.exec(`INSERT INTO review_log VALUES(3,1,'2026-10-11T12:00:00Z',3,2,60);
    CREATE TRIGGER damage AFTER INSERT ON statistics_events BEGIN
      UPDATE cards SET scheduled_days=999 WHERE id=NEW.card_id; END;`);
  assert.throws(() => migrateStatisticsEvents(db), /защищённые/);
  assert.equal(db.prepare("SELECT scheduled_days FROM cards").get().scheduled_days, 30);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM statistics_events").get().n, 2);
  db.close();
});
