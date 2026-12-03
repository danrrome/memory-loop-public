import { readSchedulingSettings } from "./scheduling-settings.mjs";
import { buildPresentation } from "./presentation.mjs";
import { presentationAssets } from "./presentation-media.mjs";
import { richText } from "./rich-content.mjs";
import { studyDayBounds } from "../day-boundary.mjs";
import { statisticsDateKey } from "../statistics-dates.mjs";
import { readProfile } from "./profile.mjs";
import { collectionFilter, noteMedia, ownNote } from "./notes.mjs";
import { templateKey, cardStates } from "./cards.mjs";
import { ownCard } from "./cards.mjs";
import { previewProductRatings } from "./study-scheduler.mjs";
export async function availableCards(
  client,
  context,
  { ids = null, now = new Date(), timeZone, includeFuture = false, cardId = null } = {},
) {
  timeZone =
    timeZone || (await readSchedulingSettings(client, context)).time_zone;
  const { start, end } = studyDayBounds(now, timeZone);
  const { rows } = await client.query(
    `WITH introduced AS(
  SELECT n.deck_id,count(DISTINCT e.card_id)::int AS count FROM product.statistics_events e
  JOIN product.notes n ON n.user_id=e.user_id AND n.id=e.note_id WHERE e.user_id=$1 AND e.state_before=0 AND e.occurred_at>=$2 AND e.occurred_at<$3 GROUP BY n.deck_id)
 SELECT c.id,c.note_id,c.template_ord,c.version,c.state,c.due,n.deck_id,n.version AS note_version,
 GREATEST(0,d.daily_new_limit-COALESCE(i.count,0)) AS remaining_new_limit
 FROM product.cards c JOIN product.notes n ON n.user_id=c.user_id AND n.id=c.note_id
 JOIN product.decks d ON d.user_id=n.user_id AND d.id=n.deck_id LEFT JOIN introduced i ON i.deck_id=d.id
 WHERE c.user_id=$1 AND n.inactive_reason='' AND ($6::boolean OR c.due<=$4) AND($5::bigint[] IS NULL OR n.deck_id=ANY($5))
 AND($7::bigint IS NULL OR c.id=$7)
 AND(c.state<>0 OR COALESCE(i.count,0)<d.daily_new_limit)
 AND NOT EXISTS(SELECT 1 FROM product.statistics_events e WHERE e.user_id=$1 AND e.note_id=c.note_id AND e.card_id<>c.id AND e.occurred_at>=$2 AND e.occurred_at<$3)
 ORDER BY CASE c.state WHEN 1 THEN 0 WHEN 3 THEN 0 WHEN 2 THEN 1 ELSE 2 END,CASE WHEN c.state=0 THEN random() END,c.due,c.id`,
    [
      context.userId,
      start.toISOString(),
      end.toISOString(),
      now.toISOString(),
      ids,
      includeFuture,
      cardId,
    ],
  );
  return rows;
}
export function studyCounters(rows) {
  const news = new Map();
  let learn = 0,
    due = 0;
  for (const c of rows) {
    if (c.state === 0) {
      const d = news.get(String(c.deck_id)) || {
        count: 0,
        limit: c.remaining_new_limit,
      };
      d.count++;
      news.set(String(c.deck_id), d);
    } else if (c.state === 2) due++;
    else learn++;
  }
  return {
    new: [...news.values()].reduce(
      (sum, x) => sum + Math.min(x.count, x.limit),
      0,
    ),
    learn,
    due,
  };
}
const escape = (value) =>
  String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export async function studyCardDto(client, context, card, now, config) {
  // Queue/count queries carry only scheduling identifiers, never every note's content.
  const note = await ownNote(client, context, String(card.note_id));
  card = { ...await ownCard(client, context, String(card.id)), note_version: note.version };
  const presentation = buildPresentation(
    card,
    note,
    await presentationAssets(client, context, card.note_id),
  );
  const front = presentation.front.blocks
    .map((b) => richText(b.nodes))
    .join("\n");
  const back = presentation.back.blocks
    .map((b) => richText(b.nodes))
    .join("\n");
  return {
    id: String(card.id),
    version: card.version,
    note_id: String(card.note_id),
    note_version: card.note_version,
    template_key: templateKey(card.template_ord),
    state: cardStates[card.state],
    front_html: `<p>${escape(front)}</p>`,
    back_html: `<p>${escape(back)}</p>`,
    presentation,
    media: await noteMedia(client, context, card.note_id),
    grade_options: previewProductRatings(card, now, config),
  };
}
export async function nextStudy(client, context, { query, now }) {
  const filter = await collectionFilter(client, context, query),
    config = await readSchedulingSettings(client, context),
    rows = await availableCards(client, context, {
      ids: filter.ids,
      now,
      timeZone: config.time_zone,
    });
  let reason = null,
    nextDue = null;
  if (!rows.length) {
    const future = await availableCards(client, context, {
      ids: filter.ids,
      now,
      timeZone: config.time_zone,
      includeFuture: true,
    });
    const earliest = future.sort(
      (a, b) => new Date(a.due) - new Date(b.due),
    )[0];
    const { start, end } = studyDayBounds(now, config.time_zone);
    const {
      rows: [counts],
    } = await client.query(
      `WITH introduced AS(SELECT n.deck_id,count(DISTINCT e.card_id)::int AS count FROM product.statistics_events e JOIN product.notes n ON n.user_id=e.user_id AND n.id=e.note_id WHERE e.user_id=$1 AND e.state_before=0 AND e.occurred_at>=$3 AND e.occurred_at<$4 GROUP BY n.deck_id)
      SELECT count(*)::int AS total,
      count(*) FILTER(WHERE c.state=0 AND c.due<=$2 AND COALESCE(i.count,0)>=d.daily_new_limit AND NOT EXISTS(SELECT 1 FROM product.statistics_events e WHERE e.user_id=$1 AND e.note_id=c.note_id AND e.card_id<>c.id AND e.occurred_at>=$3 AND e.occurred_at<$4))::int AS quota,
      count(*) FILTER(WHERE c.due<=$2 AND EXISTS(SELECT 1 FROM product.statistics_events e WHERE e.user_id=$1 AND e.note_id=c.note_id AND e.card_id<>c.id AND e.occurred_at>=$3 AND e.occurred_at<$4))::int AS buried
      FROM product.cards c JOIN product.notes n ON n.user_id=c.user_id AND n.id=c.note_id JOIN product.decks d ON d.user_id=n.user_id AND d.id=n.deck_id LEFT JOIN introduced i ON i.deck_id=d.id WHERE c.user_id=$1 AND n.inactive_reason='' AND($5::bigint[] IS NULL OR n.deck_id=ANY($5))`,
      [
        context.userId,
        now.toISOString(),
        start.toISOString(),
        end.toISOString(),
        filter.ids,
      ],
    );
    reason = !counts.total
      ? "finished"
      : earliest && [1, 3].includes(earliest.state)
        ? "learning_wait"
        : counts.quota
          ? "daily_limit"
          : counts.buried
            ? "siblings_buried"
            : "no_due";
    const candidates = [
      ...(earliest ? [new Date(earliest.due)] : []),
      ...(counts.quota || counts.buried ? [end] : []),
    ];
    if (candidates.length)
      nextDue = new Date(
        Math.min(...candidates.map((d) => d.getTime())),
      ).toISOString();
  }
  return {
    card: rows.length
      ? await studyCardDto(client, context, rows[0], now, config)
      : null,
    server_time: now.toISOString(),
    study_date: statisticsDateKey(now, config.time_zone),
    study_time_zone: config.time_zone,
    counters: studyCounters(rows),
    empty_reason: reason,
    next_due_at: nextDue,
    review_continuation: true,
  };
}
export async function previewCard(client, context, { params, now }) {
  const card = await ownCard(client, context, params[0]);
  const config = await readSchedulingSettings(client, context);
  return {
    card_id: String(card.id),
    card_version: card.version,
    grade_options: previewProductRatings(card, now, config),
  };
}
