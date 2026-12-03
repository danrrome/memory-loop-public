import test from "node:test";
import assert from "node:assert/strict";
import {
  finalizeVocabularyNote,
  prepareVocabularyNote,
  responseOutputText,
  vocabularyBatchLine,
} from "../src/english-vocabulary.mjs";

const note = {
  sourceGuid: "afraid-guid",
  sourceOrder: 0,
  fields: {
    Word: "afraid",
    Definition: "When someone is afraid, they feel fear.",
    Class: "adjective",
    Register: "",
    "CEFR Level": "A2",
    IPA: "/əˈfreɪd/",
    Image: '<img src="english/vocabulary/afraid.jpg">',
    Example: "The woman was afraid of what she saw.",
    "Cambridge Examples": "• I've always been afraid of flying.<br>• She was afraid for her children.",
    Audio: "[sound:english/vocabulary/afraid.mp3]",
    "Definition Audio": "[sound:english/vocabulary/afraid_meaning.mp3]",
    "Example Audio": "[sound:english/vocabulary/afraid_example.mp3]",
    Explanation: "",
    Morphology: "",
    Etymology: "",
    "Connected Words": "",
  },
};

test("batch line содержит один независимый Responses API запрос", () => {
  const line = vocabularyBatchLine(note, 7, "gpt-test");
  assert.equal(line.custom_id, "vocabulary-7");
  assert.equal(line.method, "POST");
  assert.equal(line.url, "/v1/responses");
  assert.equal(line.body.model, "gpt-test");
  assert.equal(line.body.text.format.type, "json_schema");
  assert.match(line.body.input[0].content[0].text, /Primary example: The woman was afraid/);
});

test("финализация создаёт трикарточечные поля и сохраняет исходные media", () => {
  const prepared = prepareVocabularyNote(note);
  const sourceExample = prepared.evidence.find((item) =>
    item.kind === "example" && item.text === "The woman was afraid of what she saw.");
  const result = finalizeVocabularyNote(note, {
    translations: prepared.senses.map((sense) => ({
      sense_id: sense.id,
      text_ru: sense.id === prepared.sourceSense.id ? "испуганный" : "перевод значения",
    })),
    usage_note_ru: "Обычно употребляется после глагола-связки.",
    example_target: "afraid",
    usage_patterns: [{
      pattern: "be afraid of + noun/-ing",
      explanation_ru: "Бояться кого-то, чего-то или какого-то действия.",
      evidence_ids: [sourceExample.id],
      example_ids: [sourceExample.id],
    }],
  });
  assert.equal(result.fields.word, "afraid");
  assert.equal(result.fields.meaning_ru, "испуганный");
  assert.equal(result.fields.sentence, "The woman was <b>afraid</b> of what she saw.");
  assert.equal(result.fields.audio, "[sound:english/vocabulary/afraid.mp3]");
  assert.match(result.fields.image, /english\/vocabulary\/afraid\.jpg/);
  assert.match(result.fields.extra, /be afraid of \+ noun\/-ing/);
  assert.match(result.fields.extra, /afraid_example\.mp3/);
});

test("batch output text извлекается из сырого Responses JSON", () => {
  assert.equal(responseOutputText({
    output: [{ type: "message", content: [{ type: "output_text", text: '{"ok":true}' }] }],
  }), '{"ok":true}');
});

test("финализация находит множественную и неправильную форму в исходных примерах", () => {
  const cases = [{
    word: "hill",
    example: "The sun was rising above the green hills.",
    extraExample: "",
    requested: "hill",
    expected: "green <b>hills</b>",
  }, {
    word: "kneel",
    example: "Daryl got down on one knee.",
    extraExample: "He knelt before the king.",
    requested: "kneel",
    expected: "He <b>knelt</b> before the king.",
  }];
  for (const item of cases) {
    const sourceNote = {
      sourceGuid: `${item.word}-guid`,
      sourceOrder: 1,
      fields: {
        ...note.fields,
        Word: item.word,
        Definition: `${item.word} definition`,
        Example: item.example,
        "Cambridge Examples": item.extraExample,
      },
    };
    const prepared = prepareVocabularyNote(sourceNote);
    const finalized = finalizeVocabularyNote(sourceNote, {
      translations: prepared.senses.map((sense) => ({ sense_id: sense.id, text_ru: "перевод" })),
      usage_note_ru: "",
      example_target: item.requested,
      usage_patterns: [],
    });
    assert.match(finalized.fields.sentence, new RegExp(item.expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("выражение с placeholder sth выделяется по фактической многословной форме", () => {
  const sourceNote = {
    sourceGuid: "consist-guid",
    sourceOrder: 2,
    fields: {
      ...note.fields,
      Word: "consist of sth",
      Definition: "To consist of something is to be formed from it.",
      Example: 'Lunch <span class="hide">consisted of</span> pizza and salad.',
      "Cambridge Examples": "",
    },
  };
  const prepared = prepareVocabularyNote(sourceNote);
  const finalized = finalizeVocabularyNote(sourceNote, {
    translations: prepared.senses.map((sense) => ({ sense_id: sense.id, text_ru: "состоять из" })),
    usage_note_ru: "",
    example_target: "consisted of",
    usage_patterns: [],
  });
  assert.equal(finalized.fields.sentence, "Lunch <b>consisted of</b> pizza and salad.");
});
