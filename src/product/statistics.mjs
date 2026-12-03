import {
  statisticsActivity,
  statisticsCollection,
  statisticsForecast,
  statisticsRecall,
} from "../statistics.mjs";
import { collectionFilter } from "./notes.mjs";
import { ownDeck } from "./decks.mjs";
import { readProfile } from "./profile.mjs";
import { ProductApiError } from "./errors.mjs";
import { statisticsRange, statisticsDateKey } from "../statistics-dates.mjs";
export async function getOwnerStatistics(client, context, { query, now }) {
  const period = query.get("period") || "30";
  if (!["7", "30", "90", "365", "all"].includes(period))
    throw new ProductApiError("INVALID_REQUEST");
  const filter = await collectionFilter(client, context, query),
    profile = await readProfile(client, context);
  const { rows: notes } = await client.query(
    "SELECT id,deck_id,created_at FROM product.notes WHERE user_id=$1 AND inactive_reason='' AND($2::bigint[] IS NULL OR deck_id=ANY($2))",
    [context.userId, filter.ids],
  );
  const { rows: cards } = await client.query(
    "SELECT c.id,c.note_id,c.state,c.scheduled_days,c.due,c.reps FROM product.cards c JOIN product.notes n ON n.user_id=c.user_id AND n.id=c.note_id WHERE c.user_id=$1 AND n.inactive_reason='' AND($2::bigint[] IS NULL OR n.deck_id=ANY($2))",
    [context.userId, filter.ids],
  );
  // Only two all-time facts are needed for a bounded period: its earliest date
  // and which current notes have ever been studied. Raw old answers stay in PostgreSQL.
  const {
    rows: [history],
  } = await client.query(
    `SELECT min(e.occurred_at) AS first_event,count(DISTINCT n.id)::int AS started_notes
     FROM product.statistics_events e LEFT JOIN product.notes n ON n.user_id=e.user_id AND n.id=e.note_id
     WHERE e.user_id=$1 AND($2::bigint[] IS NULL OR n.deck_id=ANY($2))`,
    [context.userId, filter.ids],
  );
  const firstDate =
    [history.first_event, ...notes.map((n) => n.created_at)]
      .filter(Boolean)
      .map((v) => statisticsDateKey(v, profile.study_time_zone))
      .sort()[0] || null;
  const range = statisticsRange({
    period,
    now,
    firstDate,
    timeZone: profile.study_time_zone,
  });
  const values = [
    context.userId,
    filter.ids,
    range.start,
    range.end,
    range.timeZone,
  ];
  const { rows: events } = await client.query(
    `SELECT e.review_id,e.card_id,e.note_id,e.template_ord,e.occurred_at,e.rating,e.state_before,e.scheduled_days_before,e.last_review_before,e.capture_source
     FROM product.statistics_events e LEFT JOIN product.notes n ON n.user_id=e.user_id AND n.id=e.note_id
     WHERE e.user_id=$1 AND($2::bigint[] IS NULL OR n.deck_id=ANY($2))
       AND e.occurred_at>=($3::date::timestamp AT TIME ZONE $5)
       AND e.occurred_at<(($4::date+1)::timestamp AT TIME ZONE $5)
     ORDER BY e.occurred_at,e.review_id`,
    values,
  );
  const { rows: firstReviews } = await client.query(
    `WITH firsts AS(SELECT min(e.occurred_at) AS first_at FROM product.statistics_events e
     LEFT JOIN product.notes n ON n.user_id=e.user_id AND n.id=e.note_id
     WHERE e.user_id=$1 AND($2::bigint[] IS NULL OR n.deck_id=ANY($2)) GROUP BY e.card_id)
     SELECT to_char(first_at AT TIME ZONE $5,'YYYY-MM-DD') AS date,count(*)::int AS count FROM firsts
     WHERE first_at>=($3::date::timestamp AT TIME ZONE $5) AND first_at<(($4::date+1)::timestamp AT TIME ZONE $5)
     GROUP BY 1 ORDER BY 1`,
    values,
  );
  const data = {
    notes,
    cards,
    events,
    scope: {
      deckId: filter.deckId,
      name: filter.deckId
        ? (await ownDeck(client, context, filter.deckId)).path
        : "Вся коллекция",
      includesDeleted: filter.ids === null,
    },
  };
  const options = { period, now, timeZone: profile.study_time_zone };
  const { periodEvents, ...activity } = statisticsActivity(data, options);
  const firstCounts = new Map(firstReviews.map((row) => [row.date, row.count]));
  for (const day of activity.daily)
    day.introduced = firstCounts.get(day.date) || 0;
  activity.today.introduced = firstCounts.get(activity.range.today) || 0;
  activity.summary.introduced = firstReviews.reduce(
    (sum, row) => sum + row.count,
    0,
  );
  const collection = statisticsCollection(data, activity.range);
  collection.collection.startedNotes = history.started_notes;
  return {
    scope: data.scope,
    ...activity,
    ...collection,
    forecast: statisticsForecast(data, options),
    ...statisticsRecall(periodEvents, activity.range),
  };
}
