import type { Note } from "../notes/types";
import { editedFields, editableKeys, plainField, type Draft } from "../notes/draft";
import { plainTypingText } from "../../../../src/typing-card-core.mjs";
import { reverseClueLeaks, validateVocabularyHint } from "../../../../src/vocabulary-hint.mjs";

// The first tab covers common corrections. Keep the existing note fields
// available without adding more controls to the study card itself.
export function editSections(type: Note["note_type"]) {
  const main = type === "japanese_kiku"
    ? ["Expression", "ExpressionReading", "MainDefinition", "Sentence", "SentenceTranslation"]
    : type === "japanese_kana"
      ? ["word", "transcription", "meaning_ru", "Question"]
      : ["word", "meaning_ru", "sentence", "meaning_en"];
  const keys = editableKeys(type);
  return { main, more: keys.filter(key => !main.includes(key)), keys };
}

// If the learner edits text around an imported answer, preserve its exact
// surface form. An irregular verb or separated phrase can have several gaps.
// Never reinsert arbitrary HTML or guess which repeated occurrence to hide.
function preserveGaps(original: string, sentence: string) {
  const marks = [...original.matchAll(/<(b|strong|mark)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)];
  let result = "", start = 0;
  for (const mark of marks) {
    const part = plainTypingText(mark[2]);
    const position = sentence.indexOf(part, start);
    if (!part || position < 0 || sentence.indexOf(part, position + 1) !== -1 ||
        /[\p{L}\p{N}]/u.test(sentence[position - 1] || "") ||
        /[\p{L}\p{N}]/u.test(sentence[position + part.length] || "")) return plainField(sentence);
    result += plainField(sentence.slice(start, position)) + "<b>" + plainField(part) + "</b>";
    start = position + part.length;
  }
  return result + plainField(sentence.slice(start));
}

export function studyChanges(note: Note, initial: Draft, draft: Draft) {
  const { keys } = editSections(note.note_type);
  const changes = editedFields(initial, draft, keys);
  if (note.note_type === "english_context" && "sentence" in changes && !("word" in changes)) {
    changes.sentence = preserveGaps(note.fields.sentence || "", draft.sentence);
  }
  const wordKey = note.note_type === "japanese_kiku" ? "Expression" : "word";
  const word = draft[wordKey]?.trim();
  if (!word || word.length > 200 || !/[\p{L}\p{N}]/u.test(word))
    return { changes, issue: "study_edit_word_error" as const };
  if (Object.values(changes).some(value => value.length > 16384))
    return { changes, issue: "study_edit_length_error" as const };
  if (note.note_type === "english_context") {
    if (reverseClueLeaks(word, draft.meaning_ru || "").length)
      return { changes, issue: "study_edit_translation_error" as const };
    try { if (draft.HintEN?.trim()) validateVocabularyHint({ word }, draft.HintEN); }
    catch { return { changes, issue: "study_edit_hint_error" as const }; }
  }
  return { changes, issue: null };
}

// Personal imports can have a separate render snapshot. Update only its
// affected values so an unrelated edit keeps annotated readings and media.
export function studyRendering(raw: string, changes: Draft, fields: Draft, type: Note["note_type"]) {
  const rendering = JSON.parse(raw || "{}") as Draft;
  if (rendering._source_fields_json) {
    const source = JSON.parse(rendering._source_fields_json);
    rendering._source_fields_json = JSON.stringify({ ...source, ...changes });
  }
  if (type === "japanese_kiku") {
    // The library index uses the canonical title. The Japanese card uses
    // the original named field. Keep both in sync when the title changes.
    if ("Expression" in changes) fields.word = fields.Expression;
    if ("Expression" in changes || "ExpressionFurigana" in changes)
      rendering.StudyWord = changes.ExpressionFurigana || fields.Expression;
    if ("Sentence" in changes || "SentenceFurigana" in changes)
      rendering.StudySentence = changes.SentenceFurigana || fields.Sentence || "";
  }
  return JSON.stringify(rendering);
}
