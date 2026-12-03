import test from "node:test";
import assert from "node:assert/strict";
import {
  DICTIONARY_MARKER_START,
  buildDictionaryDetails,
  mergeDictionaryDetails,
} from "../src/dictionary-details.mjs";
import { buildUsageEvidence, validateDecision } from "../src/ai.mjs";

const senses = [{
  id: "safe%1",
  partOfSpeech: "a",
  definitions: ["verified <definition>"],
  examples: ["a verified example"],
  synonyms: ["trusted", "sound"],
  pronunciations: [{ value: "seɪf" }],
}];

test("неизвестные AI sense ID отбрасываются до сборки карточки", () => {
  const decision = validateDecision({
    context_sense_id: "invented%9",
    sense_order: ["invented%9", "safe%1"],
    translations: [
      { sense_id: "invented%9", text_ru: "выдумка" },
      { sense_id: "safe%1", text_ru: "безопасный <перевод>" },
    ],
    usage_note_ru: "Только по источнику.",
    sentence: "",
  }, senses);
  assert.equal(decision.context_sense_id, "");
  assert.deepEqual(decision.sense_order, ["safe%1"]);
  assert.deepEqual(decision.translations, [{ sense_id: "safe%1", text_ru: "безопасный <перевод>" }]);

  const details = buildDictionaryDetails({ headword: "safe", senses, decision });
  assert.match(details.extra, /verified &lt;definition&gt;/);
  assert.match(details.extra, /безопасный &lt;перевод&gt;/);
  assert.doesNotMatch(details.extra, /выдумка/);
});

test("повторный backfill заменяет свой блок и сохраняет пользовательское пояснение", () => {
  const first = buildDictionaryDetails({ headword: "safe", senses, decision: {} }).extra;
  const merged = mergeDictionaryDetails("Моя заметка", first);
  const second = mergeDictionaryDetails(merged, first.replace("Словарные данные", "Обновлено"));
  assert.match(second, /^Моя заметка/);
  assert.equal(second.split(DICTIONARY_MARKER_START).length - 1, 1);
  assert.match(second, /Обновлено/);
});

test("словарный блок не показывает пример с одним лишь синонимом вместо изучаемого слова", () => {
  const gradeSense = {
    id: "grade%2:31:00",
    partOfSpeech: "v",
    definitions: ["assign a rank or rating to"],
    examples: ["How would you rank these students?", "The teacher graded the papers."],
    synonyms: ["rank", "rate"],
    pronunciations: [],
    source: "Open English WordNet 2025",
  };
  const details = buildDictionaryDetails({
    headword: "grade",
    senses: [gradeSense],
    decision: { sense_order: [gradeSense.id] },
  });
  assert.doesNotMatch(details.extra, /rank these students/);
  assert.match(details.extra, /teacher graded the papers/);
});

test("последний AI fallback явно помечается внутри карточки", () => {
  const aiSense = {
    id: "ai-made:rare phrase:1",
    partOfSpeech: "phrase",
    definitions: ["AI fallback definition"],
    examples: ["An AI fallback example."],
    synonyms: ["fallback"],
    pronunciations: [],
    source: "AI made",
  };
  const details = buildDictionaryDetails({
    headword: "rare phrase",
    senses: [aiSense],
    decision: {
      context_sense_id: aiSense.id,
      sense_order: [aiSense.id],
      translations: [{ sense_id: aiSense.id, text_ru: "резервное значение" }],
    },
    aiTranscription: "/reə freɪz/",
  });
  assert.match(details.extra, /AI made/);
  assert.match(details.extra, /создан ИИ/);
  assert.equal(details.transcription, "/reə freɪz/");
});

test("конструкции принимают только точные evidence IDs и копируют исходный пример", () => {
  const wiktionary = {
    usageNotes: ["Afraid is often followed by of, an infinitive, or a dependent clause."],
    senses: [{
      id: "wiktionary:afraid:adjective:1",
      partOfSpeech: "adjective",
      definitions: ["Impressed with fear or apprehension; in fear."],
      examples: ["He is afraid of death."],
      source: "English Wiktionary",
    }],
  };
  const evidence = buildUsageEvidence({
    word: "afraid",
    senses: wiktionary.senses,
    wiktionary,
    sentence: "I'm <b>afraid</b> I can't do that.",
  });
  const usageNote = evidence.find((item) => item.kind === "usage_note");
  const dictionaryExample = evidence.find((item) => item.text === "He is afraid of death.");
  const filmExample = evidence.find((item) => item.source === "Контекст фильма");
  const decision = validateDecision({
    context_sense_id: "",
    sense_order: [],
    translations: [],
    usage_note_ru: "",
    sentence: "",
    source_title: "",
    usage_patterns: [{
      pattern: "be afraid of + noun/-ing",
      explanation_ru: "После of ставится объект страха или действие с -ing.",
      evidence_ids: [usageNote.id, dictionaryExample.id, "invented-id"],
      example_ids: [dictionaryExample.id, "invented-id"],
    }, {
      pattern: "I'm afraid + clause",
      explanation_ru: "Вводит неприятную информацию.",
      evidence_ids: [filmExample.id],
      example_ids: [filmExample.id],
    }, {
      pattern: "unsupported pattern",
      explanation_ru: "Не должно пройти.",
      evidence_ids: ["invented-id"],
      example_ids: [],
    }],
  }, [], evidence);

  assert.equal(decision.usage_patterns.length, 2);
  assert.deepEqual(decision.usage_patterns[0].examples, ["He is afraid of death."]);
  assert.deepEqual(decision.usage_patterns[0].sources, ["English Wiktionary"]);
  assert.equal(decision.usage_patterns[0].ai_made, false);
  assert.equal(decision.usage_patterns[1].ai_made, true);

  const details = buildDictionaryDetails({ headword: "afraid", senses: [], decision });
  assert.match(details.extra, /data-dictionary-version="2"/);
  assert.match(details.extra, /be afraid of \+ noun\/-ing/);
  assert.match(details.extra, /He is afraid of death\./);
  assert.match(details.extra, /Контекст фильма/);
  assert.match(details.extra, /AI made/);
  assert.doesNotMatch(details.extra, /unsupported pattern/);
});

test("предложение фильма считается точным примером даже с неправильной формой глагола", () => {
  const evidence = buildUsageEvidence({
    word: "strike down",
    sentence: "Many of his men have been <b>struck down</b>.",
  });
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].text, "Many of his men have been struck down.");
  assert.equal(evidence[0].target_present, true);
  assert.equal(evidence[0].source, "Контекст фильма");
});

test("фильтр убирает голое слово и обычное adjective + noun", () => {
  const adjectiveSense = {
    id: "atrocious%3",
    partOfSpeech: "a",
    definitions: ["shockingly bad"],
    examples: ["atrocious taste"],
  };
  const evidence = buildUsageEvidence({ word: "atrocious", senses: [adjectiveSense] });
  const exampleId = evidence.find((item) => item.kind === "example").id;
  const decision = validateDecision({
    context_sense_id: adjectiveSense.id,
    sense_order: [adjectiveSense.id],
    translations: [],
    usage_note_ru: "",
    sentence: "",
    source_title: "",
    usage_patterns: [{
      pattern: "atrocious",
      explanation_ru: "Голое слово.",
      evidence_ids: [exampleId],
      example_ids: [exampleId],
    }, {
      pattern: "atrocious + noun",
      explanation_ru: "Обычное положение прилагательного.",
      evidence_ids: [exampleId],
      example_ids: [exampleId],
    }, {
      pattern: "be atrocious at + noun/-ing",
      explanation_ru: "Иметь очень плохие способности в чём-то.",
      evidence_ids: [exampleId],
      example_ids: [exampleId],
    }],
  }, [adjectiveSense], evidence, "atrocious");
  assert.deepEqual(decision.usage_patterns.map((item) => item.pattern), ["be atrocious at + noun/-ing"]);
});

test("готовое многословное выражение не считается бесполезным голым словом", () => {
  const sense = {
    id: "go-on-record%2",
    partOfSpeech: "verb",
    definitions: ["To make an official public statement."],
    examples: ["They go on record with their objections."],
  };
  const evidence = buildUsageEvidence({ word: "go on record", senses: [sense] });
  const exampleId = evidence.find((item) => item.kind === "example").id;
  const decision = validateDecision({
    context_sense_id: sense.id,
    sense_order: [sense.id],
    translations: [],
    usage_note_ru: "",
    sentence: "",
    source_title: "",
    usage_patterns: [{
      pattern: "go on record",
      explanation_ru: "Публично и официально заявить свою позицию.",
      evidence_ids: [exampleId],
      example_ids: [exampleId],
    }],
  }, [sense], evidence, "go on record");
  assert.deepEqual(decision.usage_patterns.map((item) => item.pattern), ["go on record"]);
});

test('context section renders the explanation as learning text without an editorial subheading',()=>{
  const result=buildDictionaryDetails({headword:'smarm',contextual:true,contextNoteRu:'Sheathe your smarm — прибереги свою елейность. <img src=x>',decision:{usage_note_ru:'Существительное обозначает неискреннюю лесть.'}});
  assert.match(result.extra,/Значение и употребление по контексту/);assert.match(result.extra,/dictionary-context-note/);assert.match(result.extra,/Sheathe your smarm/);assert.match(result.extra,/&lt;img/);assert.doesNotMatch(result.extra,/<img|Пояснение:/);
});
