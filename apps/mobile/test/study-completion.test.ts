import { messages } from "../src/locales/messages";
import test from "node:test";
import assert from "node:assert/strict";
import { completionMessage, nextDueLabel } from "../src/study/completion";
import type { StudyQueue } from "../src/study/types";
const t = messages("en");
test("empty results explain different queue outcomes and format the next due in the owner time zone", () => {
  const base: StudyQueue = {
    card: null,
    server_time: "2026-10-13T20:59:00Z",
    study_date: "2026-10-13",
    study_time_zone: "Europe/Kyiv",
    counters: { new: 0, learn: 0, due: 0 },
    empty_reason: "no_due",
    next_due_at: "2026-10-13T21:00:00Z",
  };
  const messages = new Set(
    [
      "finished",
      "daily_limit",
      "no_due",
      "learning_wait",
      "siblings_buried",
    ].map((reason) =>
      completionMessage(
        { ...base, empty_reason: reason as StudyQueue["empty_reason"] },
        t,
      ),
    ),
  );
  assert.equal(messages.size, 5);
  assert.match(nextDueLabel(base, "en")!, /Oct 14/);
  assert.equal(nextDueLabel({ ...base, next_due_at: null }, "en"), null);
});
