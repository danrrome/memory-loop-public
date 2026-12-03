export const englishEditable = [
  "word",
  "transcription",
  "meaning_en",
  "meaning_ru",
  "sentence",
  "HintEN",
  "extra",
  "synonyms",
  "source",
] as const;
export type Draft = Record<string, string>;
import type { Note } from "./types";
export function editableKeys(type: Note["note_type"]): readonly string[] {
  if (type === "english_context") return englishEditable;
  if (type === "japanese_kiku")
    return [
      "Expression",
      "ExpressionReading",
      "ExpressionFurigana",
      "MainDefinition",
      "Sentence",
      "SentenceFurigana",
      "SentenceTranslation",
      "Notes",
      "PitchAccent",
      "PitchAccentNotes",
      "Frequency",
      "KanjiDetails",
      "RelatedWords",
    ];
  return [
    ...englishEditable.filter((k) => k !== "HintEN"),
    "ScriptTitle",
    "Category",
    "Question",
    "AudioLabel",
    "VoiceLabel",
  ];
}
export function editorDraft(note: Note): Draft {
  return Object.fromEntries(
    editableKeys(note.note_type).map((k) => [
      k,
      note.display_fields?.[k] ?? note.fields[k] ?? "",
    ]),
  );
}
// Send only changed fields. Unchanged imported HTML and hidden media metadata stay byte-for-byte intact.
export function editedFields(
  baseline: Draft,
  draft: Draft,
  keys: readonly string[],
): Draft {
  return Object.fromEntries(
    keys
      .filter((k) => draft[k] !== baseline[k])
      .map((k) => [k, plainField(draft[k] || "")]),
  );
}
export const emptyDraft = (): Draft =>
  Object.fromEntries(englishEditable.map((k) => [k, ""]));
export function validDraft(draft: Draft) {
  return (
    !!draft.word?.trim() &&
    draft.word.length <= 200 &&
    Object.values(draft).every(
      (v) => typeof v === "string" && v.length <= 16384,
    )
  );
}
export function fillEmptyFields(draft: Draft, suggestions: Draft) {
  const result = { ...draft };
  for (const key of englishEditable)
    if (
      key !== "word" &&
      !result[key]?.trim() &&
      typeof suggestions[key] === "string"
    )
      result[key] = suggestions[key];
  return result;
}
export function applySuggestion(draft: Draft, fields: Draft, reviewed = false) {
  if (!reviewed) return fillEmptyFields(draft, fields);
  const next = { ...draft };
  for (const key of englishEditable)
    if (key !== 'source' && typeof fields[key] === 'string') next[key] = fields[key];
  return next;
}
export function plainField(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
export function createFields(draft: Draft) {
  return Object.fromEntries(
    englishEditable.map((key) => [key, plainField(draft[key] || "")]),
  );
}
export type Suggestion = {
  quality_review?: { status: 'approved' };
  status: "ready" | "empty" | "unavailable";
  fields: Draft;
  sources: string[];
  ai_used: boolean;
  warning_code: null | string;
};
export function isSuggestion(v: unknown): v is Suggestion {
  const s = v as Suggestion;
  return (
    !!s &&
    ["ready", "empty", "unavailable"].includes(s.status) &&
    !!s.fields &&
    typeof s.fields === "object" &&
    !Array.isArray(s.fields) &&
    Object.keys(s.fields).every((k) =>
      englishEditable.includes(k as (typeof englishEditable)[number]),
    ) &&
    Object.values(s.fields).every(
      (v) => typeof v === "string" && v.length <= 16384,
    ) &&
    Array.isArray(s.sources) &&
    s.sources.every((v) => typeof v === "string") &&
    typeof s.ai_used === "boolean" &&
    (s.quality_review === undefined || s.quality_review?.status === 'approved') &&
    (s.warning_code === null || typeof s.warning_code === "string")
  );
}
