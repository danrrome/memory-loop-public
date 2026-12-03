import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "statistics-recording-"));
process.env.SRS_DATA_DIR = dir;
const d = await import("../src/database.mjs");
test.after(() => { d.db.close(); rmSync(dir, { recursive: true, force: true }); });
d.replaceTemplates({ css: "", templates: [0,1,2].map(ord => ({ ord, name: `Card ${ord}`, front: "{{Word}}", back: "{{Word}}" })) });

test("answer event records actual answer time and old interval without changing FSRS timestamps", () => {
  const deck = d.createDeck("Sample");
  const n = d.createNote(deck.id, { word: "sample" });
  const before = d.getCard(d.listCards({ deckId: deck.id })[0].id);
  const after = { ...before, state: 2, reps: 1, scheduled_days: 10, stability: 10,
    due: "2026-10-12T00:00:00Z", last_review: "2026-10-01T22:59:50Z" };
  d.saveReview(before, after, { rating: 3, reviewed_at: after.last_review, statistics_answered_at: "2026-10-01T23:00:10Z" });
  const event = d.db.prepare("SELECT * FROM statistics_events").get();
  assert.equal(event.occurred_at, "2026-10-01T23:00:10.000Z");
  assert.equal(event.scheduled_days_before, 0);
  assert.equal(d.getCard(before.id).last_review, after.last_review);
  assert.throws(() => d.saveReview(before, after, { rating: 3, reviewed_at: after.last_review }), /уже была/);
  assert.equal(d.db.prepare("SELECT COUNT(*) AS n FROM statistics_events").get().n, 1);
  d.deleteNote(n.id);
  assert.equal(d.db.prepare("SELECT COUNT(*) AS n FROM review_log").get().n, 0);
  assert.equal(d.db.prepare("SELECT COUNT(*) AS n FROM statistics_events").get().n, 1);
});

test("failed event insert rolls back the scheduling update and primary review", () => {
  const deck = d.createDeck("Rollback");d.createNote(deck.id, { word: "other" });
  const before = d.getCard(d.listCards({ deckId: deck.id })[0].id);
  d.db.exec("CREATE TRIGGER reject_event BEFORE INSERT ON statistics_events BEGIN SELECT RAISE(ABORT,'test failure'); END");
  try {
    assert.throws(() => d.saveReview(before, { ...before, reps: 1 }, { rating: 3, reviewed_at: "2026-10-02T12:00:00Z" }), /test failure/);
    assert.deepEqual(d.getCard(before.id), before);
    assert.equal(d.db.prepare("SELECT COUNT(*) AS n FROM review_log").get().n, 0);
  } finally { d.db.exec("DROP TRIGGER reject_event"); }
});
