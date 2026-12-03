import { createHash } from "node:crypto";

function protectedTables(database) {
  return Object.fromEntries(["notes", "cards", "review_log", "decks", "templates"].map(table => {
    const order = table === "templates" ? "ord" : "id";
    const rows = database.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all();
    return [table, createHash("sha256").update(JSON.stringify(rows)).digest("hex")];
  }));
}

// This journal deliberately has no foreign keys to disposable cards/review_log.
// IDs are retained for collection counts after a note is deleted.
export function migrateStatisticsEvents(database) {
  const exists = database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='statistics_events'").get();
  if (exists && !database.prepare(`SELECT 1 FROM review_log r LEFT JOIN statistics_events e
    ON e.review_id=r.id WHERE e.review_id IS NULL LIMIT 1`).get()) return { migrated: 0 };
  database.exec("BEGIN IMMEDIATE");
  try {
    const before = protectedTables(database);
    database.exec(`CREATE TABLE IF NOT EXISTS statistics_events (
      review_id INTEGER PRIMARY KEY,
      card_id INTEGER NOT NULL,
      note_id INTEGER NOT NULL,
      template_ord INTEGER NOT NULL,
      occurred_at TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),
      state_before INTEGER NOT NULL CHECK (state_before BETWEEN 0 AND 3),
      scheduled_days_before INTEGER,
      last_review_before TEXT,
      capture_source TEXT NOT NULL CHECK (capture_source IN ('legacy','live'))
    );
    CREATE INDEX IF NOT EXISTS statistics_events_date ON statistics_events(occurred_at);
    CREATE INDEX IF NOT EXISTS statistics_events_card ON statistics_events(card_id,occurred_at);`);
    // Use the preceding event before filtering: its interval is the OLD one.
    const result = database.prepare(`WITH history AS (
      SELECT r.*, LAG(r.scheduled_days) OVER (PARTITION BY card_id ORDER BY reviewed_at,id) AS old_interval,
        LAG(r.reviewed_at) OVER (PARTITION BY card_id ORDER BY reviewed_at,id) AS old_review
      FROM review_log r
    ) INSERT OR IGNORE INTO statistics_events
      (review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,
       scheduled_days_before,last_review_before,capture_source)
    SELECT h.id,h.card_id,c.note_id,c.template_ord,h.reviewed_at,h.rating,h.state_before,
      CASE WHEN h.state_before=0 THEN 0 ELSE h.old_interval END,h.old_review,'legacy'
    FROM history h JOIN cards c ON c.id=h.card_id WHERE h.rating BETWEEN 1 AND 4`).run();
    if (JSON.stringify(before) !== JSON.stringify(protectedTables(database))) {
      throw new Error("Миграция статистики изменила защищённые таблицы.");
    }
    database.exec("COMMIT");
    return { migrated: Number(result.changes), protectedSha256: before };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function recordStatisticsEvent(database, { reviewId, cardBefore, rating, occurredAt }) {
  database.prepare(`INSERT INTO statistics_events
    (review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,
      scheduled_days_before,last_review_before,capture_source)
    VALUES (?,?,?,?,?,?,?,?,?,'live')`).run(
    reviewId, cardBefore.id, cardBefore.note_id, cardBefore.template_ord,
    new Date(occurredAt).toISOString(), rating, cardBefore.state,
    cardBefore.scheduled_days, cardBefore.last_review,
  );
}
