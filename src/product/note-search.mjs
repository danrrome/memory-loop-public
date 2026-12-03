// Aliases are fixed by our SQL callers. User text is always the bound $4 value.
export function noteSearchSql(alias = "") {
  if (!["", "n."].includes(alias)) throw new Error("Invalid note alias");
  return [
    "word",
    "transcription",
    "sentence",
    "meaning_en",
    "meaning_ru",
    "extra",
    "synonyms",
    "source",
    "fields_json",
  ]
    .map((field) => `${alias}${field} ILIKE $4 ESCAPE E'\\\\'`)
    .join(" OR ");
}
