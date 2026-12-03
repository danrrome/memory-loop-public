import { buildUsageEvidence, validateDecision } from "./ai.mjs";
import { buildDictionaryDetails } from "./dictionary-details.mjs";
import { lookupOpenEnglishWordNet, normalizeDictionaryHeadword } from "./oewn.mjs";

const SOURCE_NAME = "4000 Essential English Words";
const SOURCE_URL = "https://ankiweb.net/shared/info/413429709";

export const VOCABULARY_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    translations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          sense_id: { type: "string" },
          text_ru: { type: "string" },
        },
        required: ["sense_id", "text_ru"],
        additionalProperties: false,
      },
    },
    usage_note_ru: { type: "string" },
    example_target: { type: "string" },
    usage_patterns: {
      type: "array",
      items: {
        type: "object",
        properties: {
          pattern: { type: "string" },
          explanation_ru: { type: "string" },
          evidence_ids: { type: "array", items: { type: "string" } },
          example_ids: { type: "array", items: { type: "string" } },
        },
        required: ["pattern", "explanation_ru", "evidence_ids", "example_ids"],
        additionalProperties: false,
      },
    },
  },
  required: ["translations", "usage_note_ru", "example_target", "usage_patterns"],
  additionalProperties: false,
};

export const VOCABULARY_INSTRUCTIONS = [
  "You prepare source-grounded English vocabulary data for a Russian-speaking learner.",
  "Translate every supplied sense definition naturally into Russian and return its exact sense_id.",
  "Do not create, alter, or omit a sense ID. Do not invent English definitions, examples, synonyms, IPA, or facts.",
  "example_target must be the exact case-preserving substring in Primary example that represents the target word or its inflected form; return an empty string only if none exists.",
  "Extract up to six useful patterns supported by evidence: required prepositions or particles, complementation, transitivity, restricted syntax, phrasal forms, or genuinely fixed expressions.",
  "Do not output the bare target, ordinary adjective + noun, incidental coordination, optional time/place words, or arbitrary neighbors.",
  "Each pattern needs valid evidence_ids and at least one exact target_present example_id. Copy only IDs; the server copies source examples itself.",
  "Use canonical reusable formulas with someone, something, noun, -ing, infinitive, or clause.",
  "Explain patterns concisely and naturally in Russian without literal calques. Not every word needs a pattern.",
].join(" ");

export function prepareVocabularyNote(note) {
  const fields = note?.fields || {};
  const word = plainText(fields.Word);
  if (!word) throw new Error("Исходная заметка не содержит Word.");
  const sourceExamples = unique([
    plainText(fields.Example),
    ...splitExamples(fields["Cambridge Examples"]),
  ]).slice(0, 10);
  const sourceSense = {
    id: `eew:${note.sourceGuid}`,
    synsetId: "",
    lemma: normalizeDictionaryHeadword(word),
    partOfSpeech: plainText(fields.Class) || "word",
    definitions: [plainText(fields.Definition)].filter(Boolean),
    examples: sourceExamples,
    synonyms: splitTerms(fields["Connected Words"]),
    pronunciations: plainText(fields.IPA) ? [{ value: plainText(fields.IPA), variety: "source" }] : [],
    source: SOURCE_NAME,
    sourceUrl: SOURCE_URL,
  };
  if (!sourceSense.definitions.length) throw new Error(`У ${word} нет исходного определения.`);
  const oewnSenses = lookupOpenEnglishWordNet(word, { maxSenses: 4 });
  const senses = uniqueSenses([sourceSense, ...oewnSenses]).slice(0, 5);
  const evidence = buildUsageEvidence({ word, senses });
  return { word, fields, sourceSense, senses, evidence };
}

export function vocabularyBatchLine(note, index, model) {
  const prepared = prepareVocabularyNote(note);
  return {
    custom_id: `vocabulary-${index}`,
    method: "POST",
    url: "/v1/responses",
    body: {
      model,
      store: false,
      instructions: VOCABULARY_INSTRUCTIONS,
      input: [{
        role: "user",
        content: [{
          type: "input_text",
          text: [
            `Target: ${prepared.word}`,
            `Primary example: ${plainText(prepared.fields.Example)}`,
            `Verified senses: ${JSON.stringify(prepared.senses.map((sense) => ({
              id: sense.id,
              part_of_speech: sense.partOfSpeech,
              definitions: sense.definitions,
              examples: sense.examples,
              synonyms: sense.synonyms,
              source: sense.source,
            })))}`,
            `Verified usage evidence: ${JSON.stringify(prepared.evidence)}`,
          ].join("\n"),
        }],
      }],
      text: {
        format: {
          type: "json_schema",
          name: "memory_loop_vocabulary_enrichment",
          strict: true,
          schema: VOCABULARY_RESPONSE_SCHEMA,
        },
      },
      max_output_tokens: 3600,
    },
  };
}

export function finalizeVocabularyNote(note, responseValue) {
  const prepared = prepareVocabularyNote(note);
  const source = responseValue && typeof responseValue === "object" ? responseValue : {};
  const decision = validateDecision({
    context_sense_id: prepared.sourceSense.id,
    sense_order: prepared.senses.map((sense) => sense.id),
    translations: source.translations,
    usage_note_ru: source.usage_note_ru,
    usage_patterns: source.usage_patterns,
    sentence: "",
    source_title: "",
  }, prepared.senses, prepared.evidence, prepared.word);
  const translatedIds = new Set(decision.translations.map((item) => item.sense_id));
  const missingTranslations = prepared.senses.filter((sense) => !translatedIds.has(sense.id));
  if (missingTranslations.length) {
    throw new Error(`${prepared.word}: отсутствуют переводы ${missingTranslations.length} словарных значений.`);
  }
  const translation = decision.translations.find((item) => item.sense_id === prepared.sourceSense.id)?.text_ru || "";
  if (!translation) throw new Error(`${prepared.word}: отсутствует русский перевод исходного значения.`);
  const sentence = selectHighlightedExample(prepared.sourceSense.examples, source.example_target, prepared.word);
  if (!sentence.includes("<b>")) throw new Error(`${prepared.word}: не удалось выделить слово в исходном примере.`);
  const dictionary = buildDictionaryDetails({
    headword: prepared.word,
    senses: prepared.senses,
    decision,
  });
  return {
    sourceGuid: note.sourceGuid,
    sourceOrder: note.sourceOrder,
    fields: {
      word: prepared.word,
      transcription: dictionary.transcription || plainText(prepared.fields.IPA),
      meaning_en: plainText(prepared.fields.Definition),
      meaning_ru: translation,
      sentence,
      audio: String(prepared.fields.Audio || "").trim(),
      audio_meta: JSON.stringify({
        version: 1,
        status: "imported",
        provider: SOURCE_NAME,
        accent: "не подтверждён",
        isUk: false,
      }),
      image: String(prepared.fields.Image || "").trim(),
      source: SOURCE_NAME,
      extra: `${sourceDetails(prepared.fields)}\n\n${dictionary.extra}`.trim(),
      synonyms: dictionary.synonyms,
      fields_json: JSON.stringify({
        CEFRLevel: plainText(prepared.fields["CEFR Level"]),
        PartOfSpeech: plainText(prepared.fields.Class),
        Register: plainText(prepared.fields.Register),
        SourceAnkiWebId: "413429709",
      }),
    },
  };
}

export function responseOutputText(responseBody) {
  for (const item of responseBody?.output || []) {
    if (item?.type !== "message") continue;
    for (const content of item.content || []) {
      if (content?.type === "output_text" && content.text) return content.text;
    }
  }
  return "";
}

function sourceDetails(fields) {
  const facts = [
    plainText(fields["CEFR Level"]) ? `<span>CEFR ${escapeHtml(plainText(fields["CEFR Level"]))}</span>` : "",
    plainText(fields.Class) ? `<span>${escapeHtml(plainText(fields.Class))}</span>` : "",
    plainText(fields.Register) ? `<span>${escapeHtml(plainText(fields.Register))}</span>` : "",
  ].filter(Boolean).join(" · ");
  const examples = splitExamples(fields["Cambridge Examples"])
    .slice(0, 6)
    .map((example) => `<li>${escapeHtml(example)}</li>`)
    .join("");
  const notes = ["Explanation", "Morphology", "Etymology", "Connected Words"]
    .flatMap((name) => {
      const value = plainText(fields[name]);
      return value ? [`<div><strong>${escapeHtml(name)}:</strong> ${escapeHtml(value)}</div>`] : [];
    })
    .join("");
  const audio = [
    fields["Definition Audio"] ? `<div><span>Определение</span>${fields["Definition Audio"]}</div>` : "",
    fields["Example Audio"] ? `<div><span>Пример</span>${fields["Example Audio"]}</div>` : "",
  ].filter(Boolean).join("");
  return [
    '<section class="vocabulary-source-details">',
    facts ? `<div class="vocabulary-source-meta">${facts}</div>` : "",
    examples ? `<h4>Дополнительные примеры</h4><ul>${examples}</ul>` : "",
    notes,
    audio ? `<div class="vocabulary-source-audio">${audio}</div>` : "",
    `<small>Исходные данные: <a href="${SOURCE_URL}" target="_blank" rel="noreferrer">${SOURCE_NAME}</a></small>`,
    "</section>",
  ].join("");
}

function selectHighlightedExample(examples, requestedTarget, word) {
  for (const [index, sentence] of examples.entries()) {
    const highlighted = highlightExample(sentence, index === 0 ? requestedTarget : "", word);
    if (highlighted.includes("<b>")) return highlighted;
  }
  return escapeHtml(examples[0] || "");
}

function highlightExample(sentence, requestedTarget, word) {
  const candidates = unique([plainText(requestedTarget).slice(0, 120), ...wordForms(word)]);
  for (const candidate of candidates.filter((item) => /\s/.test(item))) {
    const index = String(sentence).toLocaleLowerCase("en-US").indexOf(candidate.toLocaleLowerCase("en-US"));
    if (index >= 0) return highlightAt(sentence, index, candidate.length);
  }
  const tokens = [...String(sentence).matchAll(/[A-Za-z]+(?:['’][A-Za-z]+)*/g)];
  for (const candidate of candidates) {
    const match = tokens.find((token) => token[0].toLocaleLowerCase("en-US") === candidate.toLocaleLowerCase("en-US"));
    if (match) return highlightAt(sentence, match.index, match[0].length);
  }
  const base = plainText(word);
  const index = String(sentence).toLocaleLowerCase("en-US").indexOf(base.toLocaleLowerCase("en-US"));
  if (base && index >= 0) return highlightAt(sentence, index, base.length);
  return escapeHtml(sentence);
}

function highlightAt(sentence, index, length) {
  return `${escapeHtml(sentence.slice(0, index))}<b>${escapeHtml(sentence.slice(index, index + length))}</b>${escapeHtml(sentence.slice(index + length))}`;
}

function wordForms(value) {
  const word = normalizeDictionaryHeadword(value);
  if (!word || word.includes(" ")) return [word];
  const forms = new Set([
    word,
    `${word}s`,
    `${word}es`,
    `${word}ed`,
    `${word}ing`,
    `${word}er`,
    `${word}est`,
  ]);
  if (word.endsWith("e")) {
    forms.add(`${word}d`);
    forms.add(`${word.slice(0, -1)}ing`);
  }
  if (/[^aeiou]y$/i.test(word)) {
    forms.add(`${word.slice(0, -1)}ies`);
    forms.add(`${word.slice(0, -1)}ied`);
  }
  if (/[bcdfgklmnprst]$/i.test(word)) {
    const last = word.at(-1);
    forms.add(`${word}${last}ed`);
    forms.add(`${word}${last}ing`);
  }
  const irregular = {
    seek: ["sought"],
    withdraw: ["withdrew", "withdrawn"],
    kneel: ["knelt", "kneeled"],
    hang: ["hung"],
  };
  for (const form of irregular[word] || []) forms.add(form);
  return [...forms].sort((left, right) => right.length - left.length);
}

function splitExamples(value) {
  const normalized = String(value || "")
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&");
  return unique(normalized.split(/\n|•/).map((item) => plainText(item)).filter(Boolean));
}

function splitTerms(value) {
  return unique(plainText(value).split(/[,;|]/).map((item) => item.trim()).filter(Boolean)).slice(0, 12);
}

function plainText(value) {
  return String(value ?? "")
    .replace(/<br\s*\/?\s*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function uniqueSenses(values) {
  const seen = new Set();
  return values.filter((sense) => {
    const definition = plainText(sense?.definitions?.[0]).toLocaleLowerCase("en-US");
    const key = String(sense?.id || definition);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
