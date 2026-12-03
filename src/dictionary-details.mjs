import { bestOewnPronunciation } from "./dictionary-pronunciation.mjs";
import { textContainsTarget } from "./card-display.mjs";

export const DICTIONARY_MARKER_START = "<!-- memory-loop-dictionary:start -->";
export const DICTIONARY_MARKER_END = "<!-- memory-loop-dictionary:end -->";

const PART_OF_SPEECH_LABELS = {
  n: "noun",
  v: "verb",
  a: "adjective",
  s: "adjective",
  r: "adverb",
};

export function buildDictionaryDetails({
  headword,
  senses = [],
  decision = {},
  wiktionary = null,
  aiTranscription = "",
  contextual = false,
  contextNoteRu = "",
  phraseParts = [],
}) {
  const byId = new Map(senses.map((sense) => [sense.id, sense]));
  const contextSenseId = byId.has(decision.context_sense_id) ? decision.context_sense_id : "";
  const requestedOrder = Array.isArray(decision.sense_order) ? decision.sense_order : [];
  const orderedIds = unique([
    ...(contextSenseId ? [contextSenseId] : []),
    ...requestedOrder.filter((id) => byId.has(id)),
  ]);
  if (!orderedIds.length) orderedIds.push(...senses.slice(0, 4).map((sense) => sense.id));
  const selected = orderedIds.slice(0, 4).map((id) => byId.get(id)).filter(Boolean);
  const translations = new Map(
    (Array.isArray(decision.translations) ? decision.translations : [])
      .filter((item) => byId.has(item?.sense_id) && String(item?.text_ru || "").trim())
      .map((item) => [item.sense_id, String(item.text_ru).trim()]),
  );
  const primary = selected.find((sense) => sense.id === contextSenseId) || selected[0] || null;
  const sourceTranscription = bestOewnPronunciation(selected.length ? selected : senses);
  const transcription = wiktionary?.ipa || sourceTranscription || String(aiTranscription || "").trim();
  const transcriptionSource = wiktionary?.ipa
    ? "Wiktionary"
    : sourceTranscription
      ? "OEWN"
      : transcription
        ? "AI made"
        : "";
  const primarySynonyms = primary?.synonyms?.slice(0, 8) || [];

  const senseItems = selected.map((sense, index) => {
    const translation = translations.get(sense.id) || "";
    const examples = sense.examples
      .filter((example) => textContainsTarget(example, headword))
      .slice(0, 2)
      .map((example) => `<li>${escapeHtml(example)}</li>`)
      .join("");
    const synonyms = sense.synonyms.slice(0, 8);
    return [
      `<li class="dictionary-sense${sense.id === contextSenseId ? " dictionary-sense-context" : ""}">`,
      `<div class="dictionary-sense-heading"><span>${index + 1}.</span> <em>${escapeHtml(partOfSpeechLabel(sense.partOfSpeech))}</em> <small${sense.source === "AI made" ? ' class="dictionary-ai-made"' : ""}>${sense.source === "English Wiktionary" ? "Wiktionary" : sense.source === "AI made" ? "AI made" : "OEWN"}</small>${sense.id === contextSenseId ? " <strong>значение в этом контексте</strong>" : ""}</div>`,
      `<div class="dictionary-definition">${escapeHtml(sense.definitions[0] || "")}</div>`,
      translation ? `<div class="dictionary-translation">${escapeHtml(translation)}</div>` : "",
      examples ? `<ul class="dictionary-examples">${examples}</ul>` : "",
      synonyms.length ? `<div class="dictionary-sense-synonyms"><span>Syn:</span> ${escapeHtml(synonyms.join(", "))}</div>` : "",
      "</li>",
    ].join("");
  }).join("");

  const usageNote = String(decision.usage_note_ru || "").trim();
  const usagePatterns = Array.isArray(decision.usage_patterns)
    ? decision.usage_patterns.slice(0, 10)
    : [];
  const usagePatternItems = usagePatterns.map((item) => {
    const pattern = String(item?.pattern || "").trim();
    if (!pattern) return "";
    const explanation = String(item?.explanation_ru || "").trim();
    const examples = Array.isArray(item?.examples)
      ? item.examples.slice(0, 3).map((example) => `<li>${escapeHtml(example)}</li>`).join("")
      : "";
    const sources = Array.isArray(item?.sources) ? item.sources.filter(Boolean).slice(0, 3) : [];
    return [
      '<li class="dictionary-pattern">',
      `<div class="dictionary-pattern-heading"><code>${escapeHtml(pattern)}</code>${item.ai_made ? '<strong>AI made</strong>' : ""}</div>`,
      explanation ? `<div class="dictionary-pattern-explanation">${escapeHtml(explanation)}</div>` : "",
      examples ? `<ul class="dictionary-pattern-examples">${examples}</ul>` : "",
      sources.length ? `<small>Основание: ${escapeHtml(sources.join(" · "))}</small>` : "",
      "</li>",
    ].join("");
  }).filter(Boolean).join("");
  const hasAiMade = selected.some((sense) => sense.source === "AI made") || transcriptionSource === "AI made";
  const noData = !selected.length
    ? '<p class="dictionary-empty">Для этого выражения структурированных значений в подключённых открытых словарях не найдено.</p>'
    : "";
  const wiktionaryUrl = wiktionary?.sourceUrl || `https://en.wiktionary.org/wiki/${encodeURIComponent(String(headword).replaceAll(" ", "_"))}`;

  const html = [
    DICTIONARY_MARKER_START,
    '<section class="dictionary-details" data-dictionary-version="2">',
    `<div class="dictionary-title">${contextual ? "Значение и употребление по контексту" : "Словарные данные"}</div>`,
    transcription ? `<div class="dictionary-pronunciation"><span>${escapeHtml(transcription)}</span><small>${escapeHtml(transcriptionSource)}</small></div>` : "",
    noData,
    senseItems ? `<ol class="dictionary-senses">${senseItems}</ol>` : "",
    contextNoteRu ? `<div class="dictionary-usage dictionary-context-note">${escapeHtml(contextNoteRu)}</div>` : "",
    phraseParts.length ? `<section class="dictionary-phrase-parts"><h4>Разбор выражения по словам</h4><ul>${phraseParts.map(part=>`<li><strong>${escapeHtml(part.word)}</strong> — ${escapeHtml(part.meaning_ru)}</li>`).join("")}</ul></section>` : "",
    usageNote ? `<div class="dictionary-usage">${contextual ? "" : "<strong>Пояснение:</strong> "}${escapeHtml(usageNote)}</div>` : "",
    usagePatternItems ? `<section class="dictionary-patterns"><h4>Употребление и конструкции</h4><ol>${usagePatternItems}</ol></section>` : "",
    primarySynonyms.length ? `<div class="dictionary-synonyms"><strong>Синонимы:</strong> ${escapeHtml(primarySynonyms.join(", "))}</div>` : "",
    hasAiMade ? '<div class="dictionary-ai-warning"><strong>AI made</strong> — открытые словари не дали данных; этот блок создан ИИ и может требовать ручной проверки.</div>' : "",
    '<div class="dictionary-attribution">Источники: ',
    '<a href="https://en-word.net/" target="_blank" rel="noreferrer">Open English WordNet 2025</a>',
    ' · ',
    `<a href="${escapeAttribute(wiktionaryUrl)}" target="_blank" rel="noreferrer">English Wiktionary</a>`,
    '</div>',
    '</section>',
    DICTIONARY_MARKER_END,
  ].join("");

  return {
    transcription,
    meaning_en: primary?.definitions?.[0] || "",
    meaning_ru: primary ? translations.get(primary.id) || "" : "",
    synonyms: primarySynonyms.join(", "),
    extra: html,
    selectedSenseIds: selected.map((sense) => sense.id),
    contextSenseId,
  };
}

export function mergeDictionaryDetails(existingExtra, dictionaryHtml) {
  const withoutPrevious = String(existingExtra || "")
    .replace(new RegExp(`${escapeRegex(DICTIONARY_MARKER_START)}[\\s\\S]*?${escapeRegex(DICTIONARY_MARKER_END)}`, "g"), "")
    .trim();
  return [withoutPrevious, String(dictionaryHtml || "").trim()].filter(Boolean).join("\n\n");
}

function partOfSpeechLabel(value) {
  return PART_OF_SPEECH_LABELS[value] || String(value || "word");
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
