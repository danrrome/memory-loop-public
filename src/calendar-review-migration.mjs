import { createHash } from "node:crypto";
import { calendarReviewDue } from "./scheduler.mjs";
import { configuredStudyTimeZone } from "./day-boundary.mjs";

// Явная разовая операция. Не импортируем database.mjs и не запускаем её
// автоматически при открытии приложения: здесь разрешено менять только due.
export function migrateCalendarReviews(db, { dryRun = true, timeZone = configuredStudyTimeZone() } = {}) {
  const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const snapshot = () => Object.fromEntries(
    ["cards", "notes", "review_log", "decks", "templates", "sqlite_sequence"].map((table) => [
      table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
    ]),
  );
  db.exec(dryRun ? "BEGIN" : "BEGIN IMMEDIATE");
  try {
    const before = snapshot();
    const changes = before.cards.flatMap((card) => {
      if (card.state === 0 || card.scheduled_days === 0) return [];
      const due = calendarReviewDue(card, timeZone).toISOString();
      return due === card.due ? [] : [{ id: card.id, before: card.due, after: due }];
    });
    const planned = new Map(changes.map((item) => [item.id, item.after]));
    const expected = { ...before, cards: before.cards.map((card) => ({
      ...card, due: dryRun ? card.due : (planned.get(card.id) ?? card.due),
    })) };
    if (!dryRun) {
      const update = db.prepare("UPDATE cards SET due = ? WHERE id = ? AND due = ?");
      for (const item of changes) {
        if (update.run(item.after, item.id, item.before).changes !== 1) throw new Error(`Срок ${item.id} изменился во время миграции.`);
      }
    }
    const after = snapshot();
    if (hash(after) !== hash(expected)) throw new Error("Миграция изменила защищённые данные; отмена.");
    const protectedState = (state) => hash({ ...state,
      cards: state.cards.map(({ due, ...card }) => card),
    });
    const protectedBefore = protectedState(before);
    const protectedAfter = protectedState(after);
    db.exec(dryRun ? "ROLLBACK" : "COMMIT");
    return { dryRun, timeZone, changed: changes.length, changes, protectedBefore, protectedAfter };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
