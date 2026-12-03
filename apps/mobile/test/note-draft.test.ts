import test from "node:test";
import assert from "node:assert/strict";
import {
  type Draft,
  emptyDraft,
  validDraft,
  fillEmptyFields,
  applySuggestion,
  createFields,
  isSuggestion,
  editorDraft,
  editedFields,
  editableKeys,
} from "../src/notes/draft";
import type { Note } from "../src/notes/types";
test("assistance fills only empty fields and cannot replace a user word or text", () => {
  const draft: Draft = {
    ...emptyDraft(),
    word: "appeal",
    meaning_ru: "мой перевод",
    sentence: "My sentence.",
  };
  assert.equal(validDraft(draft), true);
  const next = fillEmptyFields(draft, {
    word: "replace",
    meaning_ru: "other",
    meaning_en: "A request",
    sentence: "Generated.",
  });
  assert.equal(next.word, "appeal");
  assert.equal(next.meaning_ru, "мой перевод");
  assert.equal(next.sentence, "My sentence.");
  assert.equal(next.meaning_en, "A request");
  assert.equal(draft.meaning_en, "");
  assert.equal(validDraft({ ...draft, word: " " }), false);
  assert.equal(
    createFields({ ...draft, extra: "x < y & z" }).extra,
    "x &lt; y &amp; z",
  );
  assert.equal(
    isSuggestion({
      status: "ready",
      fields: { audio_meta: "untrusted" },
      sources: [],
      ai_used: false,
      warning_code: null,
    }),
    false,
  );
});
test("editing plain display text patches only changed fields and preserves untouched imported HTML", () => {
  const note: Note = {
    id: "1",
    version: 2,
    deck_id: "1",
    note_type: "english_context",
    fields: {
      word: "appeal",
      meaning_en: "<b>A request</b>",
      extra: "<details><summary>Usage</summary>original</details>",
      audio: "[sound:private.mp3]",
    },
    display_fields: {
      word: "appeal",
      meaning_en: "A request",
      extra: "Usageoriginal",
    },
    media: [],
  };
  const before = editorDraft(note),
    after = { ...before, extra: "Use < and > literally." };
  assert.deepEqual(editedFields(before, after, editableKeys(note.note_type)), {
    extra: "Use &lt; and &gt; literally.",
  });
  assert.equal(note.fields.meaning_en, "<b>A request</b>");
  assert.equal("audio" in before, false);
});

test('applying a reviewed analysis uses its canonical phrase and corrected sentence',()=>{
 const original={...emptyDraft(),word:'opt',sentence:'I opted for it.',meaning_ru:'Старый смысл',synonyms:'old',source:'My source'};
 const result=applySuggestion(original,{word:'opt for',sentence:'I opt for tea.',meaning_ru:'Выбирать',synonyms:''},true);
 assert.equal(result.word,'opt for');assert.equal(result.sentence,'I opt for tea.');assert.equal(result.meaning_ru,'Выбирать');assert.equal(result.synonyms,'');assert.equal(result.source,'My source');
 assert.equal(applySuggestion(original,{word:'opt for',meaning_ru:'Новый смысл'},false).word,'opt');
});
