import { seedCollection } from "./product-isolation-fixture.mjs";
export const statisticsNow = new Date("2026-10-15T10:00:00Z");
export async function seedStatistics(f) {
  const root = await seedCollection(f, f.a, "root-secret"),
    child = await seedCollection(f, f.a, "child-secret"),
    other = await seedCollection(f, f.b, "other-secret");
  await f.admin.query(
    "UPDATE product.decks SET name='Root',path='Root' WHERE id=$1",
    [root.deck.id],
  );
  await f.admin.query(
    "UPDATE product.decks SET name='Child',path='Root::Child',parent_id=$2 WHERE id=$1",
    [child.deck.id, root.deck.id],
  );
  for (const who of [f.a, f.b])
    await f.admin.query(
      "UPDATE product.profiles SET onboarding_completed=true WHERE user_id=$1",
      [who.context.userId],
    );
  await f.admin.query(
    "UPDATE product.user_settings SET study_timezone='Asia/Tokyo',interface_language='en' WHERE user_id=$1",
    [f.a.context.userId],
  );
  await f.admin.query(
    "UPDATE product.notes SET created_at='2025-10-01T10:00:00Z' WHERE id=$1",
    [root.note.id],
  );
  await f.admin.query(
    "UPDATE product.notes SET created_at='2026-10-15T01:00:00Z' WHERE id=$1",
    [child.note.id],
  );
  const states = [
    [root.cards[0], 0, 0, "2020-01-01T00:00:00Z"],
    [root.cards[1], 1, 0, "2026-10-14T10:00:00Z"],
    [root.cards[2], 2, 28, "2026-10-14T10:00:00Z"],
    [child.cards[0], 2, 7, "2026-10-16T00:00:00Z"],
    [child.cards[1], 3, 0, "2026-10-15T11:00:00Z"],
    [child.cards[2], 0, 0, "2026-10-15T00:00:00Z"],
  ];
  for (const [card, state, days, due] of states)
    await f.admin.query(
      "UPDATE product.cards SET state=$2,scheduled_days=$3,due=$4 WHERE id=$1",
      [card.id, state, days, due],
    );
  const events = [
    [root, 2, "2025-10-01T10:00:00Z", 3, 0, 0],
    [root, 2, "2026-10-14T01:00:00Z", 1, 2, 28],
    [root, 2, "2026-10-14T01:10:00Z", 3, 3, 0],
    [root, 2, "2026-10-15T01:00:00Z", 3, 2, 28],
    [child, 0, "2026-10-15T02:00:00Z", 4, 0, 0],
    [root, 1, "2026-10-15T03:00:00Z", 1, 1, 0],
    [child, 1, "2026-10-15T04:00:00Z", 2, 2, null],
  ];
  for (const [index, [set, ord, date, rating, state, days]] of events.entries())
    await f.admin.query(
      "INSERT INTO product.statistics_events(user_id,review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,scheduled_days_before,capture_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'legacy')",
      [
        f.a.context.userId,
        index + 1,
        set.cards[ord].id,
        set.note.id,
        ord,
        date,
        rating,
        state,
        days,
      ],
    );
  await f.admin.query(
    "INSERT INTO product.statistics_events(user_id,review_id,card_id,note_id,template_ord,occurred_at,rating,state_before,scheduled_days_before,capture_source) VALUES($1,1,$2,$3,0,'2026-10-15T01:00:00Z',4,2,21,'legacy')",
    [f.b.context.userId, other.cards[0].id, other.note.id],
  );
  return { root, child, other };
}
export async function allStatisticsData(f, owner) {
  const args = [owner.context.userId];
  return {
    scope: { deckId: null, name: "Вся коллекция", includesDeleted: true },
    notes: (
      await f.admin.query("SELECT * FROM product.notes WHERE user_id=$1", args)
    ).rows,
    cards: (
      await f.admin.query("SELECT * FROM product.cards WHERE user_id=$1", args)
    ).rows,
    events: (
      await f.admin.query(
        "SELECT * FROM product.statistics_events WHERE user_id=$1 ORDER BY occurred_at,review_id",
        args,
      )
    ).rows,
  };
}
