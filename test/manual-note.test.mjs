import test from "node:test";
import assert from "node:assert/strict";
import { normalizeManualNoteFields } from "../src/manual-note.mjs";

test("ручная заметка выделяет слово для Cloze и не создаёт Image или Audio", () => {
  const fields = normalizeManualNoteFields({
    word: "grouchy",
    transcription: "/ˈɡraʊtʃi/",
    meaning_en: "bad-tempered",
    meaning_ru: "ворчливый",
    sentence: "The librarian was Grouchy after closing time.",
    source: "A fictional book <chapter 2>",
  });
  assert.equal(fields.sentence, "The librarian was <b>Grouchy</b> after closing time.");
  assert.equal(fields.image, "");
  assert.equal(fields.audio, "");
  assert.equal(fields.source, "A fictional book &lt;chapter 2&gt;");
});

test("ручная заметка поддерживает фразу и не выделяет часть другого слова", () => {
  const fields = normalizeManualNoteFields({
    word: "take over",
    meaning_ru: "захватить управление",
    sentence: "They planned to take over the company.",
  });
  assert.match(fields.sentence, /<b>take over<\/b>/);
  assert.throws(
    () => normalizeManualNoteFields({
      word: "he",
      meaning_ru: "он",
      sentence: "The book was open.",
    }),
    /должно содержать/,
  );
});

test("ручная заметка разрешает пустой перевод, но требует предложение с целевым словом", () => {
  assert.throws(() => normalizeManualNoteFields({ word: "quell" }), /предложение/);
  assert.equal(
    normalizeManualNoteFields({ word: "quell", sentence: "They tried to quell it." }).meaning_ru,
    "",
  );
  assert.throws(
    () => normalizeManualNoteFields({ word: "quell", meaning_ru: "подавлять", sentence: "No target here." }),
    /должно содержать/,
  );
});

test('AI-backed creation can resolve a typo or generate a missing example before strict persistence',()=>{
  const corrected=normalizeManualNoteFields({word:'subsuquent',sentence:'The subsequent events.'},{allowContextResolution:true});
  assert.equal(corrected.sentence,'The subsequent events.');
  assert.equal(normalizeManualNoteFields({word:'vessel'},{allowContextResolution:true}).sentence,'');
  assert.throws(()=>normalizeManualNoteFields({word:'subsuquent',sentence:'The subsequent events.'}));
});
