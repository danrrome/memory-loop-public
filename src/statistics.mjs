import { statisticsDateKey, statisticsRange, shiftStatisticsDate, STATISTICS_PERIODS } from "./statistics-dates.mjs";
import { configuredStudyTimeZone } from "./day-boundary.mjs";

export function readStatisticsData(database, { deckId = null } = {}) {
  const decks = database.prepare("SELECT id,name FROM decks ORDER BY name").all();
  const deck = deckId === null ? null : decks.find(d => d.id === deckId);
  if (deckId !== null && !deck) throw new RangeError("Колода не найдена.");
  const name = deck?.name.toLocaleLowerCase();
  const ids = new Set(decks.filter(d => !name || d.name.toLocaleLowerCase() === name
    || d.name.toLocaleLowerCase().startsWith(`${name}::`)).map(d => d.id));
  const notes = database.prepare("SELECT id,deck_id,created_at FROM notes").all().filter(n => ids.has(n.deck_id));
  const noteIds = new Set(notes.map(n => n.id));
  const cards = database.prepare("SELECT id,note_id,state,scheduled_days,due,reps FROM cards").all().filter(c => noteIds.has(c.note_id));
  // Collection history includes deleted cards; deck history follows live notes.
  const events = database.prepare("SELECT * FROM statistics_events ORDER BY occurred_at,review_id").all()
    .filter(e => deckId === null || noteIds.has(e.note_id));
  return { notes, cards, events, scope: { deckId, name: deck?.name || "Вся коллекция", includesDeleted: deckId === null } };
}

export function statisticsActivity(data, { period = "30", now = new Date(),
  timeZone = configuredStudyTimeZone() } = {}) {
  const dated = data.events.map(e => ({ ...e, date: statisticsDateKey(e.occurred_at, timeZone) }));
  const firstDate = [...dated.map(e => e.date), ...(data.notes || []).filter(n => n.created_at).map(n => statisticsDateKey(n.created_at,timeZone))]
    .reduce((first, date) => !first || date < first ? date : first, null);
  const range = statisticsRange({ period, now, firstDate, timeZone });
  const daily = new Map(range.dates.map(date => [date, { date, answers: 0, learning: 0, review: 0, relearning: 0, introduced: 0 }]));
  const firstCard = new Map();
  for (const e of dated) if (!firstCard.has(e.card_id)) firstCard.set(e.card_id, e.date);
  const periodEvents = [];
  for (const e of dated) {
    const day = daily.get(e.date);if (!day) continue;
    day.answers++;
    day[e.state_before === 2 ? "review" : e.state_before === 3 ? "relearning" : "learning"]++;
    periodEvents.push(e);
  }
  for (const date of firstCard.values()) if (daily.has(date)) daily.get(date).introduced++;
  function counts(events) {
    return { answers: events.length, cards: new Set(events.map(e => e.card_id)).size,
      notes: new Set(events.map(e => e.note_id)).size,
      again: events.filter(e => e.rating === 1).length };
  }
  const days = [...daily.values()];
  const today = counts(periodEvents.filter(e => e.date === range.today));
  today.introduced = daily.get(range.today).introduced;
  return { range, daily: days, today,
    summary: { ...counts(periodEvents), activeDays: days.filter(d => d.answers > 0).length,
      introduced: days.reduce((sum,d) => sum+d.introduced,0) }, periodEvents };
}

export function getStatistics(database, options = {}) {
  options = { now: new Date(), ...options };
  database.exec("BEGIN");
  let data;
  try { data = readStatisticsData(database, options);database.exec("COMMIT"); }
  catch (error) { database.exec("ROLLBACK");throw error; }
  const { periodEvents, ...activity } = statisticsActivity(data, options);
  return { scope: data.scope, ...activity, ...statisticsCollection(data, activity.range),
    forecast: statisticsForecast(data, options), ...statisticsRecall(periodEvents,activity.range) };
}

export function parseStatisticsQuery(searchParams) {
  const period = searchParams.get("period") ?? "30";
  if (!STATISTICS_PERIODS.has(period)) throw new RangeError("Период: 7, 30, 90, 365 или all.");
  const value = searchParams.get("deckId");
  let deckId = null;
  if (value !== null && value !== "") {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      throw new RangeError("Некорректная колода статистики.");
    }
    deckId = Number(value);
  }
  return { period, deckId };
}

export function statisticsRecall(events, range) {
  const result = () => ({ passed: 0, failed: 0, total: 0, percent: null });
  const recall = { ...result(), young: result(), mature: result(), unknown: result() };
  const daily = new Map(range.dates.map(date => [date, { date, ...result() }]));
  const counts = new Map([[1,0],[2,0],[3,0],[4,0]]);
  const seen = new Set();
  for (const e of events) {
    if (!counts.has(e.rating)) continue;
    counts.set(e.rating,counts.get(e.rating)+1);
    if (e.state_before !== 2 && !(e.scheduled_days_before >= 1)) continue;
    const key = `${e.card_id}:${e.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bucket = e.scheduled_days_before === null || e.scheduled_days_before === undefined ? "unknown"
      : e.scheduled_days_before >= 21 ? "mature" : "young";
    for (const target of [recall,recall[bucket],daily.get(e.date)]) {
      target.total++;target[e.rating===1?"failed":"passed"]++;
    }
  }
  for (const target of [recall,recall.young,recall.mature,recall.unknown,...daily.values()]) {
    target.percent = target.total ? 100*target.passed/target.total : null;
  }
  const labels = { 1:"Забыл",2:"Трудно",3:"Знаю",4:"Помню" };
  return { recall: { ...recall, daily:[...daily.values()] },
    ratings:[...counts].filter(([rating,count])=>rating!==2||count>0)
      .map(([rating,count])=>({rating,label:labels[rating],count,percent:events.length?100*count/events.length:0})) };
}

export function statisticsForecast(data, { now = new Date(), timeZone = configuredStudyTimeZone() } = {}) {
  const today = statisticsDateKey(now, timeZone);
  const daily = new Map(Array.from({ length: 30 }, (_,i) => [shiftStatisticsDate(today,i),0]));
  let overdue = 0, dueNow = 0, beyond = 0;
  for (const card of data.cards) {
    // The initial technical due of unseen cards is not a scheduled review.
    if (card.state === 0) continue;
    const date = statisticsDateKey(card.due,timeZone);
    if (new Date(card.due) <= new Date(now)) dueNow++;
    if (date < today) overdue++;
    else if (daily.has(date)) daily.set(date,daily.get(date)+1);
    else beyond++;
  }
  return { days: [...daily].map(([date,cards]) => ({date,cards})), overdue, dueNow, beyond,
    today: daily.get(today), scheduled: [...daily.values()].reduce((a,b)=>a+b,0) };
}

export function statisticsCollection(data, range) {
  const labels = { new: "Новые", learning: "Изучаю", young: "Молодые", mature: "Зрелые", relearning: "Переучиваю" };
  const counts = Object.fromEntries(Object.keys(labels).map(key => [key, 0]));
  for (const card of data.cards) {
    const key = card.state === 0 ? "new" : card.state === 1 ? "learning" : card.state === 3 ? "relearning"
      : card.scheduled_days >= 21 ? "mature" : "young";
    counts[key]++;
  }
  const noteIds = new Set(data.notes.map(n => n.id));
  const startedNotes = new Set(data.events.filter(e => noteIds.has(e.note_id)).map(e => e.note_id)).size;
  const added = new Map(range.dates.map(date => [date, 0]));
  for (const note of data.notes) {
    // Older portable collections did not retain creation timestamps. Never
    // turn a missing date into 1970 or the date of a later app update.
    if (!note.created_at) continue;
    const date = statisticsDateKey(note.created_at, range.timeZone);
    if (added.has(date)) added.set(date, added.get(date) + 1);
  }
  return { collection: { cards: data.cards.length, notes: data.notes.length, startedNotes,
    composition: Object.entries(counts).map(([key,count]) => ({ key, label: labels[key], count })) },
    added: [...added].map(([date,notes]) => ({ date, notes })) };
}
