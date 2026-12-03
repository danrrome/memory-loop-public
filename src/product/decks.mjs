import { pageOptions, pageResult } from "./pagination.mjs";
import { objectOnly, resourceId, version, queryVersion } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
export function deckDto(row) {
  return {
    id: String(row.id),
    version: row.version,
    path: row.path,
    daily_new_limit: row.daily_new_limit,
    counters: {
      new: Number(row.new_count || 0),
      learn: Number(row.learn_count || 0),
      due: Number(row.due_count || 0),
    },
  };
}
export async function listDecks(client, context, { query }) {
  const page = pageOptions(query, context, { kind: "decks" });
  const { rows } = await client.query(
    `SELECT d.id::text,d.version,d.path,d.daily_new_limit,
 LEAST(d.daily_new_limit,count(c.id) FILTER(WHERE c.state=0 AND c.due<=now()))::int AS new_count,
 count(c.id) FILTER(WHERE c.state IN(1,3) AND c.due<=now())::int AS learn_count,
 count(c.id) FILTER(WHERE c.state=2 AND c.due<=now())::int AS due_count
 FROM product.decks d LEFT JOIN product.notes n ON n.deck_id=d.id AND n.user_id=d.user_id
 LEFT JOIN product.cards c ON c.note_id=n.id AND c.user_id=n.user_id
 WHERE d.user_id=$1 AND d.id>$2 GROUP BY d.id ORDER BY d.id LIMIT $3`,
    [context.userId, page.after, page.limit + 1],
  );
  const { availableCards, studyCounters } = await import("./study.mjs");
  const cards = await availableCards(client, context);
  const { rows: all } = await client.query(
    "SELECT id::text,path FROM product.decks WHERE user_id=$1",
    [context.userId],
  );
  return pageResult(rows, page, (row) => {
    const ids = new Set([row.id]);
    // Legacy imports retain their original paths without relational parent IDs.
    // The path boundary is authoritative for both imported and new branches.
    const prefix = row.path.toLowerCase() + "::";
    for (const d of all)
      if (d.path.toLowerCase().startsWith(prefix)) ids.add(d.id);
    return {
      ...deckDto(row),
      counters: studyCounters(cards.filter((c) => ids.has(String(c.deck_id)))),
    };
  });
}
export async function ownDeck(client, context, id, lock = false) {
  id = resourceId(id);
  const {
    rows: [row],
  } = await client.query(
    `SELECT id::text,parent_id::text,version,path,daily_new_limit FROM product.decks WHERE user_id=$1 AND id=$2 ${lock ? "FOR UPDATE" : ""}`,
    [context.userId, id],
  );
  if (!row) throw new ProductApiError("NOT_FOUND");
  return row;
}
export async function updateDeck(client, context, { params, body }) {
  objectOnly(
    body,
    ["expected_version", "path", "daily_new_limit"],
    ["expected_version"],
  );
  version(body.expected_version);
  if (Object.keys(body).length < 2)
    throw new ProductApiError("INVALID_REQUEST");
  if (body.daily_new_limit !== undefined) deckLimit(body.daily_new_limit);
  if (body.path !== undefined) deckPath(body.path);
  await lockDeckTree(client, context);
  const current = await ownDeck(client, context, params[0], true);
  if (current.version !== body.expected_version)
    throw new ProductApiError("STALE_VERSION");
  const { rows: tree } = await client.query(
    `WITH RECURSIVE tree AS(SELECT id,path FROM product.decks WHERE user_id=$1 AND id=$2 UNION ALL SELECT d.id,d.path FROM product.decks d JOIN tree t ON d.parent_id=t.id WHERE d.user_id=$1) SELECT id::text,path FROM tree`,
    [context.userId, current.id],
  );
  const path = body.path === undefined ? current.path : deckPath(body.path);
  const parent = await ownParent(client, context, path);
  if (parent.id && tree.some((r) => r.id === parent.id))
    throw new ProductApiError("CONFLICT");
  const name = path.split("::").at(-1),
    canonical = parent.path ? `${parent.path}::${name}` : name;
  const ids = tree.map((r) => r.id);
  for (const item of tree) {
    const next = canonical + item.path.slice(current.path.length);
    if (next.length > 512) throw new ProductApiError("INVALID_REQUEST");
    const conflict = await client.query(
      "SELECT id FROM product.decks WHERE user_id=$1 AND lower(path)=lower($2) AND NOT(id=ANY($3::bigint[]))",
      [context.userId, next, ids],
    );
    if (conflict.rowCount) throw new ProductApiError("CONFLICT");
  }
  if (canonical !== current.path) {
    for (const item of tree)
      await client.query(
        "UPDATE product.decks SET path=$3,version=version+1 WHERE user_id=$1 AND id=$2",
        [
          context.userId,
          item.id,
          canonical + item.path.slice(current.path.length),
        ],
      );
  }
  await client.query(
    `UPDATE product.decks SET parent_id=$3,name=$4,daily_new_limit=COALESCE($5,daily_new_limit),version=version+$6 WHERE user_id=$1 AND id=$2`,
    [
      context.userId,
      current.id,
      parent.id,
      name,
      body.daily_new_limit,
      canonical === current.path ? 1 : 0,
    ],
  );
  return deckDto(await ownDeck(client, context, current.id));
}
export async function deleteDeck(client, context, { params, query }) {
  const expected = queryVersion(query.get("expected_version"));
  await lockDeckTree(client, context);
  const current = await ownDeck(client, context, params[0], true);
  if (current.version !== expected) throw new ProductApiError("STALE_VERSION");
  const occupied = await client.query(
    "SELECT 1 FROM product.notes WHERE user_id=$1 AND deck_id=$2 UNION ALL SELECT 1 FROM product.decks WHERE user_id=$1 AND parent_id=$2 LIMIT 1",
    [context.userId, current.id],
  );
  if (occupied.rowCount) throw new ProductApiError("CONFLICT");
  await client.query("DELETE FROM product.decks WHERE user_id=$1 AND id=$2", [
    context.userId,
    current.id,
  ]);
  return null;
}
export async function scopeDeckIds(client, context, id, children = false) {
  if (id === null) return null;
  const deck = await ownDeck(client, context, id);
  if (!children) return [deck.id];
  const { rows } = await client.query(
    "SELECT id::text FROM product.decks WHERE user_id=$1 AND (id=$2 OR left(lower(path),length($3))=$3) ORDER BY id",
    [context.userId, deck.id, deck.path.toLowerCase() + "::"],
  );
  return rows.map((r) => r.id);
}
export function deckPath(value) {
  if (typeof value !== "string" || value.length > 512)
    throw new ProductApiError("INVALID_REQUEST");
  const parts = value.split("::").map((s) => s.trim());
  if (parts.some((s) => !s || s.length > 80 || /[\u0000-\u001f]/.test(s)))
    throw new ProductApiError("INVALID_REQUEST");
  return parts.join("::");
}
export function deckLimit(value) {
  if (!Number.isInteger(value) || value < 0 || value > 10000)
    throw new ProductApiError("INVALID_REQUEST");
  return value;
}
export const lockDeckTree = (client, context) =>
  client.query("SELECT pg_advisory_xact_lock(hashtext('decks'),hashtext($1))", [
    context.userId,
  ]);
export async function ownParent(client, context, path) {
  const parts = path.split("::");
  if (parts.length === 1) return { id: null, path: null };
  const parentPath = parts.slice(0, -1).join("::");
  const {
    rows: [parent],
  } = await client.query(
    "SELECT id::text,path FROM product.decks WHERE user_id=$1 AND lower(path)=lower($2)",
    [context.userId, parentPath],
  );
  if (!parent) throw new ProductApiError("NOT_FOUND");
  return parent;
}
export async function createDeck(client, context, { body }) {
  objectOnly(body, ["path", "daily_new_limit"], ["path", "daily_new_limit"]);
  const path = deckPath(body.path),
    limit = deckLimit(body.daily_new_limit);
  await lockDeckTree(client, context);
  const parent = await ownParent(client, context, path);
  const name = path.split("::").at(-1),
    canonical = parent.path ? `${parent.path}::${name}` : name;
  const conflict = await client.query(
    "SELECT id FROM product.decks WHERE user_id=$1 AND lower(path)=lower($2)",
    [context.userId, canonical],
  );
  if (conflict.rowCount) throw new ProductApiError("CONFLICT");
  const {
    rows: [row],
  } = await client.query(
    "INSERT INTO product.decks(user_id,parent_id,name,path,daily_new_limit) VALUES($1,$2,$3,$4,$5) RETURNING id::text,version,path,daily_new_limit",
    [context.userId, parent.id, name, canonical, limit],
  );
  return deckDto(row);
}

/** Read one owned deck and the actual server queue for the selected branch. */
export async function getDeck(client, context, { params, query, now }) {
  const value = query.get('include_children');
  if (value !== null && !['true', 'false'].includes(value)) throw new ProductApiError('INVALID_REQUEST');
  const deck = await ownDeck(client, context, params[0]);
  const ids = await scopeDeckIds(client, context, deck.id, value !== 'false');
  const { availableCards, studyCounters } = await import('./study.mjs');
  return { ...deckDto(deck), counters: studyCounters(await availableCards(client, context, { ids, now })) };
}
