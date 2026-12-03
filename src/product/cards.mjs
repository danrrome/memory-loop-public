import { plainRich } from "./rich-content.mjs";
import { collectionFilter, ownNote, noteDto, noteMedia } from "./notes.mjs";
import { resourceId } from "./http.mjs";
import { ProductApiError } from "./errors.mjs";
import { noteSearchSql } from "./note-search.mjs";
import { pageOptions, pageResult } from "./pagination.mjs";
export const cardStates = ["new", "learning", "review", "relearning"];
export function apiTimestamp(value) {
  return value instanceof Date
    ? value.toISOString()
    : String(value)
        .replace(" ", "T")
        .replace(/\+00(?::00)?$/, "Z");
}
export function cardSummary(row) {
  return {
    id: String(row.id),
    version: row.version,
    note_id: String(row.note_id),
    note_version: row.note_version,
    deck_id: String(row.deck_id),
    template_ord: row.template_ord,
    state: cardStates[row.state],
    due: apiTimestamp(row.due),
    word: plainRich(row.word),
    inactive_reason:row.inactive_reason || "",
  };
}
export async function listCards(client, context, { query }) {
  const filter = await collectionFilter(client, context, query),
    page = pageOptions(query, context, {
      kind: "cards",
      q: filter.q,
      deckId: filter.deckId,
      children: filter.children,
    });
  // Search each note once before joining its cards. A card-ordered nested loop
  // can otherwise evaluate the rich-text predicate repeatedly for every card.
  // Both relations retain their explicit owner scope and their RLS policies.
  const search = filter.q
    ? `WITH matching_notes AS MATERIALIZED (
 SELECT n.id,n.user_id,n.version,n.deck_id,n.word,n.inactive_reason FROM product.notes n
 WHERE n.user_id=$1 AND($3::bigint[] IS NULL OR n.deck_id=ANY($3)) AND(${noteSearchSql("n.")})
)`
    : "";
  const { rows } = await client.query(
    `${search} SELECT c.id::text,c.version,c.note_id::text,n.version AS note_version,n.deck_id::text,c.template_ord,c.state,c.due,n.word,n.inactive_reason
 FROM product.cards c JOIN ${filter.q ? "matching_notes" : "product.notes"} n ON n.user_id=c.user_id AND n.id=c.note_id
 WHERE c.user_id=$1 AND (n.inactive_reason='' OR c.template_ord=0) AND c.id>$2 AND($3::bigint[] IS NULL OR n.deck_id=ANY($3))
 AND(${filter.q ? "true" : noteSearchSql("n.")}) ORDER BY c.id LIMIT $5`,
    [context.userId, page.after, filter.ids, filter.like, page.limit + 1],
  );
  return pageResult(rows, page, cardSummary);
}
export async function ownCard(client, context, id, lock = false) {
  id = resourceId(id);
  const {
    rows: [card],
  } = await client.query(
    `SELECT * FROM product.cards WHERE user_id=$1 AND id=$2 ${lock ? "FOR UPDATE" : ""}`,
    [context.userId, id],
  );
  if (!card) throw new ProductApiError("NOT_FOUND");
  return card;
}
export function templateKey(ord) {
  return (
    {
      0: "english_cloze",
      1: "english_recognition",
      2: "english_reverse",
      3: "english_typing",
      100: "japanese_mining",
      101: "kana_reading",
      200: "kana_reading",
    }[ord] || "english_recognition"
  );
}
export async function getCardDetail(client, context, { params }) {
  const card = await ownCard(client, context, params[0]),
    note = await ownNote(client, context, String(card.note_id));
  return {
    ...cardSummary({
      ...card,
      note_version: note.version,
      deck_id: note.deck_id,
      word: note.word,
    }),
    template_key: templateKey(card.template_ord),
    note: noteDto(note, await noteMedia(client, context, note.id)),
  };
}
export async function listNoteCards(client, context, { params }) {
  const note = await ownNote(client, context, params[0]);
  const { rows } = await client.query(
    "SELECT * FROM product.cards WHERE user_id=$1 AND note_id=$2 ORDER BY template_ord,id",
    [context.userId, note.id],
  );
  return {
    items: rows.map((card) =>
      cardSummary({
        ...card,
        note_version: note.version,
        deck_id: note.deck_id,
        word: note.word,
      }),
    ),
    next_cursor: null,
  };
}
