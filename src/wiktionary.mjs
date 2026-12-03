import { normalizeDictionaryHeadword } from "./dictionary-headword.mjs";

const API_URL = "https://en.wiktionary.org/w/api.php";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map();

export async function lookupWiktionaryPronunciation(value, options = {}) {
  const headword = normalizeDictionaryHeadword(value);
  if (!headword) return emptyResult(headword);

  const useCache = !options.fetchImpl;
  const cached = cache.get(headword);
  if (useCache && cached && cached.expiresAt > Date.now()) return cached.value;

  const valuePromise = fetchEntry(headword, options);
  if (useCache) cache.set(headword, { value: valuePromise, expiresAt: Date.now() + CACHE_TTL_MS });
  try {
    return await valuePromise;
  } catch (error) {
    if (useCache) cache.delete(headword);
    throw error;
  }
}

export function extractWiktionaryPronunciation(wikitext, headword = "") {
  const english = extractEnglishSection(wikitext);
  if (!english) return emptyResult(headword);

  const candidates = [];
  const audioCandidates = [];
  for (const line of pronunciationLines(english)) {
    for (const template of extractTemplates(line, "IPA")) {
      const parts = splitTemplate(template);
      if (String(parts[1] || "").trim().toLowerCase() !== "en") continue;
      const named = Object.fromEntries(parts.slice(2).flatMap((part) => {
        const index = part.indexOf("=");
        return index > 0 ? [[part.slice(0, index).trim(), part.slice(index + 1).trim()]] : [];
      }));
      const values = parts.slice(2)
        .filter((part) => !/^[a-z][a-z0-9_-]*\s*=/i.test(part))
        .map((part) => part.trim())
        .filter((part) => /^\/.+\/$|^\[.+\]$/.test(part));
      if (!values.length) continue;
      const label = `${line.slice(0, Math.max(0, line.indexOf(template) - 2))} ${named.a || ""}`;
      candidates.push({ values, label, priority: pronunciationPriority(label) });
    }
    for (const template of extractTemplates(line, "audio")) {
      const audio = parseAudioTemplate(template, line);
      if (audio) audioCandidates.push(audio);
    }
  }

  const usable = candidates.filter((candidate) => candidate.priority < 3);
  usable.sort((left, right) => left.priority - right.priority);
  const best = usable[0];
  const senses = extractEnglishSenses(english, headword);
  const usageNotes = extractUsageNotes(english);
  const lemmas = extractFormOfLemmas(english);
  const rankedAudio = uniqueAudioCandidates(audioCandidates);
  if (!best) return {
    ...emptyResult(headword, true),
    senses,
    usageNotes,
    lemmas,
    audioCandidates: rankedAudio,
  };
  return {
    headword,
    ipa: [...new Set(best.values)].slice(0, 3).join(", "),
    variety: best.priority === 0 ? "British English" : "General English",
    pageFound: true,
    source: "English Wiktionary",
    sourceUrl: wiktionaryPageUrl(headword),
    senses,
    usageNotes,
    lemmas,
    audioCandidates: rankedAudio,
  };
}

export function wiktionaryPageUrl(value) {
  const headword = normalizeDictionaryHeadword(value);
  return `https://en.wiktionary.org/wiki/${encodeURIComponent(headword.replaceAll(" ", "_"))}`;
}

async function fetchEntry(headword, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const url = new URL(API_URL);
  url.search = new URLSearchParams({
    action: "query",
    prop: "revisions",
    rvprop: "content",
    rvslots: "main",
    format: "json",
    formatversion: "2",
    redirects: "1",
    titles: headword,
  }).toString();
  let response;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    response = await fetchImpl(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "MemoryLoop/0.1 (personal vocabulary application; contact: local user)",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status !== 429 || attempt === 2) break;
    await sleep(retryDelayMs(response.headers?.get?.("retry-after"), attempt));
  }
  if (!response.ok) throw new Error(`Wiktionary HTTP ${response.status}`);
  const payload = await response.json();
  const page = payload?.query?.pages?.[0];
  const wikitext = page?.revisions?.[0]?.slots?.main?.content;
  if (page?.missing || typeof wikitext !== "string") return emptyResult(headword);
  return extractWiktionaryPronunciation(wikitext, headword);
}

function retryDelayMs(retryAfter, attempt) {
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(10_000, Math.max(1000, seconds * 1000));
  return 1500 * (attempt + 1);
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function extractEnglishSection(value) {
  const text = String(value || "");
  const headings = [...text.matchAll(/^==([^=\n]+)==\s*$/gm)];
  const englishIndex = headings.findIndex((match) => match[1].trim() === "English");
  if (englishIndex < 0) return "";
  const start = headings[englishIndex].index + headings[englishIndex][0].length;
  const end = headings[englishIndex + 1]?.index ?? text.length;
  return text.slice(start, end);
}

function pronunciationLines(english) {
  const lines = String(english).split(/\r?\n/);
  const selected = [];
  let headingLevel = 0;
  let active = false;
  for (const line of lines) {
    const heading = line.match(/^(={3,6})([^=]+)\1\s*$/);
    if (heading) {
      const level = heading[1].length;
      if (active && level <= headingLevel) active = false;
      if (heading[2].trim() === "Pronunciation") {
        active = true;
        headingLevel = level;
      }
      continue;
    }
    if (active && /\{\{(?:IPA|audio)\|/i.test(line)) selected.push(line);
  }
  return selected;
}

function parseAudioTemplate(template, line) {
  const parts = splitTemplate(template);
  const named = Object.fromEntries(parts.slice(1).flatMap((part) => {
    const index = part.indexOf("=");
    return index > 0 ? [[part.slice(0, index).trim().toLowerCase(), part.slice(index + 1).trim()]] : [];
  }));
  const first = String(parts[1] || "").trim();
  const modern = first.toLowerCase() === "en";
  const language = modern ? first : String(named.lang || "").trim();
  if (language.toLowerCase() !== "en") return null;

  const filename = String(parts[modern ? 2 : 1] || "").trim().replace(/^File:/i, "");
  if (!filename || !/\.(?:flac|mp3|oga|ogg|opus|wav)$/i.test(filename)) return null;
  if (/^(?:1|yes|true)$/i.test(String(named.bad || ""))) return null;

  const captionIndex = modern ? 3 : 2;
  const caption = parts.slice(captionIndex)
    .find((part) => part && !/^[a-z][a-z0-9_-]*\s*=/i.test(part)) || "";
  const linePrefix = line.slice(0, Math.max(0, line.indexOf(template)));
  const evidence = [named.a, named.q, caption, linePrefix, filename].filter(Boolean).join(" ");
  const accent = classifyAudioAccent(evidence);
  return {
    filename,
    accent: accent.label,
    country: accent.country,
    countryCode: accent.countryCode,
    isUk: accent.isUk,
    priority: accent.priority,
  };
}

function classifyAudioAccent(value) {
  const text = String(value || "");
  const matches = (pattern) => pattern.test(text);
  if (matches(/\b(RP|Received Pronunciation)\b/i)) {
    return accentResult("UK · Received Pronunciation", "United Kingdom", "GB", true, 0);
  }
  if (matches(/\b(Standard Southern British|SSB)\b/i)) {
    return accentResult("UK · Standard Southern British", "United Kingdom", "GB", true, 0);
  }
  if (matches(/\b(Southern England|England|en[-_ ]?uk|UK|British)\b/i)) {
    return accentResult("UK", "United Kingdom", "GB", true, 1);
  }
  if (matches(/\b(Scotland|Scottish)\b/i)) {
    return accentResult("UK · Scotland", "United Kingdom", "GB", true, 1);
  }
  if (matches(/\b(Wales|Welsh)\b/i)) {
    return accentResult("UK · Wales", "United Kingdom", "GB", true, 1);
  }
  if (matches(/\b(Northern Ireland)\b/i)) {
    return accentResult("UK · Northern Ireland", "United Kingdom", "GB", true, 1);
  }
  if (matches(/\b(General American|GA|United States|American|en[-_ ]?us|US)\b/i)) {
    return accentResult("US · General American", "United States", "US", false, 2);
  }
  if (matches(/\b(Canada|Canadian|en[-_ ]?ca)\b/i)) {
    return accentResult("Canada", "Canada", "CA", false, 2);
  }
  if (matches(/\b(Australia|Australian|en[-_ ]?au)\b/i)) {
    return accentResult("Australia", "Australia", "AU", false, 2);
  }
  if (matches(/\b(New Zealand|en[-_ ]?nz)\b/i)) {
    return accentResult("New Zealand", "New Zealand", "NZ", false, 2);
  }
  if (matches(/\b(Ireland|Irish|en[-_ ]?ie)\b/i)) {
    return accentResult("Ireland", "Ireland", "IE", false, 2);
  }
  if (matches(/\b(India|Indian|en[-_ ]?in)\b/i)) {
    return accentResult("India", "India", "IN", false, 2);
  }
  if (matches(/\b(South Africa|South African|en[-_ ]?za)\b/i)) {
    return accentResult("South Africa", "South Africa", "ZA", false, 2);
  }
  return accentResult("Country/accent not specified", "", "", false, 3);
}

function accentResult(label, country, countryCode, isUk, priority) {
  return { label, country, countryCode, isUk, priority };
}

function uniqueAudioCandidates(candidates) {
  const seen = new Set();
  return candidates
    .filter((candidate) => {
      const key = candidate.filename.toLocaleLowerCase("en-US");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => left.priority - right.priority);
}

function extractEnglishSenses(english, headword) {
  const lines = String(english).split(/\r?\n/);
  const senses = [];
  let partOfSpeech = "";
  let partOfSpeechLevel = 0;
  let subsection = "";
  let lastSense = null;
  let senseNumber = 0;

  for (const line of lines) {
    const heading = line.match(/^(={3,6})([^=]+)\1\s*$/);
    if (heading) {
      const level = heading[1].length;
      const title = heading[2].trim();
      const normalizedPartOfSpeech = wiktionaryPartOfSpeech(title);
      if (normalizedPartOfSpeech) {
        partOfSpeech = normalizedPartOfSpeech;
        partOfSpeechLevel = level;
        subsection = "definitions";
        lastSense = null;
      } else if (partOfSpeech && level > partOfSpeechLevel) {
        subsection = title.toLowerCase();
      } else if (level <= partOfSpeechLevel) {
        partOfSpeech = "";
        partOfSpeechLevel = 0;
        subsection = "";
        lastSense = null;
      }
      continue;
    }
    if (!partOfSpeech) continue;

    const definition = line.match(/^#(?![#*:])\s*(.+)$/);
    if (definition) {
      const text = cleanWikitext(definition[1]);
      if (!text) continue;
      senseNumber += 1;
      lastSense = {
        id: `wiktionary:${normalizeDictionaryHeadword(headword)}:${partOfSpeech}:${senseNumber}`,
        synsetId: "",
        lemma: normalizeDictionaryHeadword(headword),
        partOfSpeech,
        definitions: [text],
        examples: [],
        synonyms: [],
        pronunciations: [],
        source: "English Wiktionary",
        sourceUrl: wiktionaryPageUrl(headword),
      };
      senses.push(lastSense);
      continue;
    }

    const example = line.match(/^#:\s*(.+)$/);
    if (example && lastSense) {
      const text = cleanUsageExample(example[1]);
      if (text && !lastSense.examples.includes(text)) lastSense.examples.push(text);
      continue;
    }

    if (subsection === "synonyms" && /^\*\s*/.test(line)) {
      const terms = extractLinkedTerms(line);
      const related = senses.filter((sense) => sense.partOfSpeech === partOfSpeech);
      for (const sense of related) sense.synonyms = unique([...sense.synonyms, ...terms]).slice(0, 12);
    }
  }
  return senses.slice(0, 16);
}

function extractUsageNotes(english) {
  const lines = String(english).split(/\r?\n/);
  const notes = [];
  let active = false;
  let headingLevel = 0;
  let current = "";
  const flush = () => {
    const value = cleanWikitext(current).slice(0, 1200);
    if (value && !notes.includes(value)) notes.push(value);
    current = "";
  };

  for (const line of lines) {
    const heading = line.match(/^(={3,6})([^=]+)\1\s*$/);
    if (heading) {
      const level = heading[1].length;
      if (active && level <= headingLevel) {
        flush();
        active = false;
      }
      if (heading[2].trim().toLowerCase() === "usage notes") {
        flush();
        active = true;
        headingLevel = level;
      }
      continue;
    }
    if (!active) continue;

    const bullet = line.match(/^\*+\s*(.+)$/);
    if (bullet) {
      flush();
      current = bullet[1];
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (current && !/^[#*:;]/.test(line)) current += ` ${line.trim()}`;
  }
  flush();
  return notes.slice(0, 16);
}

function extractFormOfLemmas(english) {
  const names = [
    "inflection of",
    "infl of",
    "present participle of",
    "past participle of",
    "simple past of",
    "past of",
    "plural of",
    "comparative of",
    "superlative of",
  ];
  const lemmas = [];
  for (const line of String(english).split(/\r?\n/)) {
    for (const name of names) {
      for (const template of extractTemplates(line, name)) {
        const parts = splitTemplate(template);
        if (String(parts[1] || "").trim().toLowerCase() !== "en") continue;
        const lemma = normalizeDictionaryHeadword(cleanWikitext(parts[2] || ""));
        if (lemma && !lemmas.includes(lemma)) lemmas.push(lemma);
      }
    }
  }
  return lemmas.slice(0, 4);
}

function wiktionaryPartOfSpeech(value) {
  const known = new Map([
    ["noun", "noun"],
    ["proper noun", "proper noun"],
    ["verb", "verb"],
    ["adjective", "adjective"],
    ["adverb", "adverb"],
    ["interjection", "interjection"],
    ["preposition", "preposition"],
    ["conjunction", "conjunction"],
    ["determiner", "determiner"],
    ["pronoun", "pronoun"],
    ["phrase", "phrase"],
    ["proverb", "proverb"],
  ]);
  return known.get(String(value).toLowerCase()) || "";
}

function cleanUsageExample(value) {
  for (const name of ["ux", "uxi", "usex"]) {
    const template = extractTemplates(String(value), name)[0];
    if (!template) continue;
    const parts = splitTemplate(template);
    const sentence = parts.slice(2).find((part) => !/^[a-z][a-z0-9_-]*\s*=/i.test(part));
    if (sentence) return cleanWikitext(sentence);
  }
  return cleanWikitext(value);
}

function cleanWikitext(value) {
  let text = String(value || "");
  for (let pass = 0; pass < 8 && /\{\{[^{}]+\}\}/.test(text); pass += 1) {
    text = text.replace(/\{\{([^{}]+)\}\}/g, (_match, content) => {
      const parts = content.split("|").map((part) => part.trim());
      const name = String(parts[0] || "").toLowerCase();
      if (["lb", "label", "q", "qualifier", "sense", "gloss"].includes(name)) {
        const labels = parts.slice(name === "lb" || name === "label" ? 2 : 1)
          .filter((part) => part && !part.includes("="));
        return labels.length ? `(${labels.join(", ")})` : "";
      }
      if (["l", "link", "m", "mention"].includes(name)) return parts[3] || parts[2] || "";
      if (["ux", "uxi", "usex"].includes(name)) return parts[2] || "";
      if (name === "w") return parts[2] || parts[1] || "";
      if (name === "non-gloss definition") return parts[1] || "";
      if (["defdate", "rfdef", "attention", "topics", "topic", "c"].includes(name)) return "";
      return "";
    });
  }
  return decodeHtmlEntities(text)
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/'{2,5}/g, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

function extractLinkedTerms(line) {
  const terms = [];
  for (const name of ["l", "link", "m", "mention"]) {
    for (const template of extractTemplates(line, name)) {
      const parts = splitTemplate(template);
      const term = cleanWikitext(parts[3] || parts[2] || "");
      if (term) terms.push(term);
    }
  }
  for (const match of line.matchAll(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g)) {
    const term = cleanWikitext(match[1]);
    if (term && !/^Thesaurus:/i.test(term)) terms.push(term);
  }
  return unique(terms);
}

function extractTemplates(line, name) {
  const templates = [];
  const lower = line.toLowerCase();
  const needle = `{{${name.toLowerCase()}|`;
  let cursor = 0;
  while (cursor < line.length) {
    const start = lower.indexOf(needle, cursor);
    if (start < 0) break;
    let depth = 0;
    let end = -1;
    for (let index = start; index < line.length - 1; index += 1) {
      const pair = line.slice(index, index + 2);
      if (pair === "{{") {
        depth += 1;
        index += 1;
      } else if (pair === "}}") {
        depth -= 1;
        index += 1;
        if (depth === 0) {
          end = index + 1;
          break;
        }
      }
    }
    if (end < 0) break;
    templates.push(line.slice(start, end));
    cursor = end;
  }
  return templates;
}

function splitTemplate(template) {
  const content = template.slice(2, -2);
  const parts = [];
  let start = 0;
  let curlyDepth = 0;
  let squareDepth = 0;
  for (let index = 0; index < content.length; index += 1) {
    const pair = content.slice(index, index + 2);
    if (pair === "{{") {
      curlyDepth += 1;
      index += 1;
      continue;
    }
    if (pair === "}}" && curlyDepth > 0) {
      curlyDepth -= 1;
      index += 1;
      continue;
    }
    if (pair === "[[") {
      squareDepth += 1;
      index += 1;
      continue;
    }
    if (pair === "]]" && squareDepth > 0) {
      squareDepth -= 1;
      index += 1;
      continue;
    }
    if (content[index] === "|" && curlyDepth === 0 && squareDepth === 0) {
      parts.push(content.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(content.slice(start));
  return parts;
}

function pronunciationPriority(label) {
  const value = String(label);
  if (/\b(RP|Received Pronunciation|UK|British|Standard Southern British|Southern England|non-rhotic)\b/i.test(value)) {
    return 0;
  }
  if (/\b(US|General American|GA|Canada|Australian|New Zealand|India|rhotic)\b/i.test(value)) {
    return 3;
  }
  return 1;
}

function emptyResult(headword, pageFound = false) {
  return {
    headword,
    ipa: "",
    variety: "",
    pageFound,
    source: "English Wiktionary",
    sourceUrl: wiktionaryPageUrl(headword),
    senses: [],
    usageNotes: [],
    lemmas: [],
    audioCandidates: [],
  };
}

function decodeHtmlEntities(value) {
  return String(value)
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'");
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}
