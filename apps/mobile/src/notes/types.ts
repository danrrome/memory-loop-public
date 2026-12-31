export type CardSummary = {
  id: string;
  version: number;
  note_id: string;
  note_version: number;
  deck_id: string;
  template_ord: number;
  automaticity?: number;
  study_meaning?: string;
  state: "new" | "learning" | "review" | "relearning";
  due: string;
  word: string;
  inactive_reason?:string;
};
export type CardPage = { items: CardSummary[]; next_cursor: string | null };
export type BrowserFilter = {
  q: string;
  deck_id: string;
  include_children: boolean;
};
export type Note = {
  id: string;
  version: number;
  deck_id: string;
  note_type: "english_context" | "japanese_kiku" | "japanese_kana";
  fields: Record<string, string>;
  display_fields?: Record<string, string>;
  image_style?: string;
  // Personal exposes editable text only, never file paths or mutable card IDs.
  meanings?: Record<string,string>[];
  editorMedia?: {meanings?: Record<number,{id:string;mime:string}>; image?: {id:string;mime:string}; audio?: {id:string;mime:string}};
  inactive_reason?:string;
  media: Array<{ id: string; kind: "image" | "audio"; field: string }>;
};
export function isNote(v: unknown): v is Note {
  const n = v as Note;
  return (
    !!n &&
    validId(n.id) &&
    validId(n.deck_id) &&
    Number.isSafeInteger(n.version) &&
    n.version > 0 &&
    ["english_context", "japanese_kiku", "japanese_kana"].includes(
      n.note_type,
    ) &&
    (n.image_style === undefined || (typeof n.image_style === "string" && n.image_style.length <= 4000)) &&
    (n.inactive_reason===undefined || (typeof n.inactive_reason==="string" && n.inactive_reason.length<=80)) &&
    !!n.fields &&
    typeof n.fields === "object" &&
    !Array.isArray(n.fields) &&
    Object.values(n.fields).every((v) => typeof v === "string") &&
    (n.display_fields === undefined ||
      (!!n.display_fields &&
        typeof n.display_fields === "object" &&
        !Array.isArray(n.display_fields) &&
        Object.values(n.display_fields).every((v) => typeof v === "string"))) &&
    Array.isArray(n.media) &&
    n.media.every(
      (m) =>
        m &&
        /^[0-9a-f-]{36}$/.test(m.id) &&
        ["image", "audio"].includes(m.kind) &&
        typeof m.field === "string",
    )
  );
}
export function notePath(id: string) {
  if (!validId(id)) throw new Error("Invalid note ID");
  return "/notes/" + id;
}
export const validId = (v: unknown): v is string =>
  typeof v === "string" && /^[1-9]\d*$/.test(v);
export function isCard(v: unknown): v is CardSummary {
  const c = v as CardSummary;
  return (
    !!c &&
    validId(c.id) &&
    validId(c.note_id) &&
    validId(c.deck_id) &&
    Number.isSafeInteger(c.version) &&
    c.version > 0 &&
    Number.isSafeInteger(c.note_version) &&
    c.note_version > 0 &&
    Number.isSafeInteger(c.template_ord) &&
    ["new", "learning", "review", "relearning"].includes(c.state) &&
    (c.inactive_reason===undefined || (typeof c.inactive_reason==="string" && c.inactive_reason.length<=80)) &&
    typeof c.word === "string" &&
    Number.isFinite(Date.parse(c.due))
  );
}
export function isCardPage(v: unknown): v is CardPage {
  const p = v as CardPage;
  return (
    !!p &&
    Array.isArray(p.items) &&
    p.items.length <= 100 &&
    p.items.every(isCard) &&
    (p.next_cursor === null ||
      (typeof p.next_cursor === "string" && p.next_cursor.length <= 2048))
  );
}
export function cardsPath(filter: BrowserFilter, cursor: string | null = null) {
  if (filter.q.length > 512 || (filter.deck_id && !validId(filter.deck_id)))
    throw Error("Invalid search");
  const query = new URLSearchParams({
    limit: "30",
    q: filter.q.trim(),
    include_children: String(filter.include_children),
  });
  if (filter.deck_id) query.set("deck_id", filter.deck_id);
  if (cursor) query.set("cursor", cursor);
  return "/cards?" + query;
}
export function templateLabel(ord: number) {
  if(ord>=1000)return "TYPING";
  return (
    (
      {
        0: "CLOZE",
        1: "RECOGNITION",
        2: "REVERSE",
        3: "TYPING",
        100: "JAPANESE",
        101: "KANA",
        200: "KANA",
      } as Record<number, string>
    )[ord] || String(ord)
  );
}
