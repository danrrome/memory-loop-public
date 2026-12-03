import test from "node:test";
import assert from "node:assert/strict";
import { applyRating, fsrsCardToRow, previewRatings, rowToFsrsCard, calendarReviewDue } from "../src/scheduler.mjs";
import { fsrs } from "ts-fsrs";
import { studyDayAfter } from "../src/day-boundary.mjs";

const reviewedAt = new Date("2026-08-29T12:00:00.000Z");
const newCard = {
  due: reviewedAt.toISOString(),
  stability: 0,
  difficulty: 0,
  elapsed_days: 0,
  scheduled_days: 0,
  learning_steps: 0,
  reps: 0,
  lapses: 0,
  state: 0,
  last_review: null,
};

test("FSRS показывает четыре оценки Anki", () => {
  const previews = previewRatings(newCard, reviewedAt);
  assert.deepEqual(Object.keys(previews), ["1", "2", "3", "4"]);
  assert.equal(previews[1].label, "Снова");
  assert.equal(previews[2].label, "Трудно");
  assert.equal(previews[3].label, "Хорошо");
  assert.equal(previews[4].label, "Легко");
});

test("оценка FSRS увеличивает число повторений и назначает срок", () => {
  const result = applyRating(newCard, 3, reviewedAt);
  const saved = fsrsCardToRow(result.card);
  assert.equal(saved.reps, 1);
  assert.ok(new Date(saved.due) > reviewedAt);
  assert.equal(saved.last_review, reviewedAt.toISOString());
});

test("недопустимая оценка отклоняется", () => {
  assert.throws(() => applyRating(newCard, 5, reviewedAt), RangeError);
});

test("preview и запись совпадают; дневная подпись не превращается в часы до полуночи", () => {
  const at = new Date("2026-09-28T18:00:00Z");
  const reviewCard = { ...newCard, state: 2, stability: 1, difficulty: 5, reps: 4,
    scheduled_days: 1, last_review: "2026-09-27T18:00:00Z" };
  for (const card of [newCard, reviewCard, { ...reviewCard, state: 1 }, { ...reviewCard, state: 3 }]) {
    const previews = previewRatings(card, at);
    for (const rating of [1, 2, 3, 4]) {
      const result = applyRating(card, rating, at);
      assert.equal(previews[rating].due, result.card.due.toISOString());
      assert.equal(result.card.last_review.toISOString(), at.toISOString());
      if (result.card.scheduled_days > 0) {
        assert.equal(result.card.due.toISOString(), studyDayAfter(at, result.card.scheduled_days).toISOString());
        assert.equal(previews[rating].interval, `${result.card.scheduled_days} д`);
      }
    }
  }
  const oneDayCard = { ...reviewCard, stability: 0.1, last_review: at.toISOString() };
  assert.equal(previewRatings(oneDayCard, at)[2].interval, "1 д");
});

test("число дней и параметры памяти совпадают с ts-fsrs; меняется только due", () => {
  const raw = fsrs({ request_retention: 0.9, maximum_interval: 36500, enable_fuzz: true,
    enable_short_term: true, learning_steps: ["1m", "10m"], relearning_steps: ["10m"] });
  for (const state of [0, 1, 2, 3]) {
    const card = state === 0 ? newCard : { ...newCard, state, reps: 7, stability: 12,
      difficulty: 5, scheduled_days: 9, last_review: "2026-08-20T12:00:00Z" };
    for (const rating of [1, 2, 3, 4]) {
      const original = raw.next(rowToFsrsCard(card), reviewedAt, rating);
      const actual = applyRating(card, rating, reviewedAt);
      const { due: oldDue, ...originalMemory } = fsrsCardToRow(original.card);
      const { due: newDue, ...actualMemory } = fsrsCardToRow(actual.card);
      assert.deepEqual(actualMemory, originalMemory);
      assert.deepEqual(actual.log, original.log);
      if (!actual.card.scheduled_days) assert.equal(newDue, oldDue);
    }
  }
});

test("счётчик FSRS elapsed_days следует учебной дате, даже когда UTC-дата ещё прежняя", () => {
  const card = { ...newCard, state: 2, stability: 2, difficulty: 5, reps: 3,
    scheduled_days: 1, last_review: "2026-09-28T18:00:00Z" };
  const at = new Date("2026-09-28T23:01:00Z");
  const result = applyRating(card, 3, at);
  assert.equal(result.card.elapsed_days, 1);
  assert.equal(result.log.elapsed_days, 1);
  assert.equal(result.log.due.toISOString(), card.last_review.replace("Z", ".000Z"));
  assert.equal(result.card.last_review.toISOString(), at.toISOString());
});

test("elapsed_days не добавляет день при смене только UTC-даты и учитывает DST", () => {
  for (const [last, now, days] of [
    ["2026-09-28T23:30:00Z", "2026-09-29T00:30:00Z", 0],
    ["2026-03-29T00:30:00Z", "2026-03-29T23:30:00Z", 1],
    ["2026-10-24T23:30:00Z", "2026-10-25T23:30:00Z", 0],
  ]) {
    const card = { ...newCard, state: 2, stability: 2, difficulty: 5, reps: 3,
      scheduled_days: 1, last_review: last };
    assert.equal(applyRating(card, 3, new Date(now)).card.elapsed_days, days);
  }
});

test("минутный шаг через полночь остаётся десятью минутами", () => {
  const at = new Date("2026-09-28T22:58:00Z");
  const result = applyRating(newCard, 3, at);
  assert.equal(result.card.scheduled_days, 0);
  assert.equal(result.card.due.getTime() - at.getTime(), 10 * 60000);
  assert.equal(previewRatings(newCard, at)[3].interval, "10 мин");
  assert.throws(() => calendarReviewDue({ ...newCard, state: 2, scheduled_days: 1 }), /last_review/);
});

test('configured Again delay is identical in preview and grading in every learning state',()=>{
 for(const state of [0,1,2,3]){
  const card=state===0?newCard:{...newCard,state,reps:7,stability:12,difficulty:5,scheduled_days:9,last_review:'2026-08-20T12:00:00Z'};
  for(const minutes of [1,5,30,1440]){
   const settings={againDelayMinutes:minutes},preview=previewRatings(card,reviewedAt,settings),result=applyRating(card,1,reviewedAt,settings);
   assert.equal(result.card.due.getTime()-reviewedAt.getTime(),minutes*60000);assert.equal(preview[1].due,result.card.due.toISOString());assert.equal(result.card.scheduled_days,0);
   const original=applyRating(card,1,reviewedAt);const{due:a,...memory}=fsrsCardToRow(original.card),{due:b,...configured}=fsrsCardToRow(result.card);assert.deepEqual(configured,memory);assert.deepEqual(result.log,original.log);
   for(const rating of [2,3,4]){assert.deepEqual(applyRating(card,rating,reviewedAt,settings),applyRating(card,rating,reviewedAt));assert.equal(preview[rating].due,previewRatings(card,reviewedAt)[rating].due);}
  }
 }
});
test('custom Again pause remains exact across midnight and daylight saving changes',()=>{
 for(const timestamp of ['2026-11-04T21:58:00Z','2026-10-25T00:55:00Z','2026-03-29T00:55:00Z']){
  const time=new Date(timestamp),result=applyRating(newCard,1,time,{againDelayMinutes:20});assert.equal(result.card.due-time,20*60000);
 }
 assert.throws(()=>applyRating(newCard,1,reviewedAt,{againDelayMinutes:0}),RangeError);
});
