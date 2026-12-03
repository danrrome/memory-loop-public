import { normalizeDictionaryHeadword } from "./dictionary-headword.mjs";
export { normalizeDictionaryHeadword };
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_DATABASE_PATH = resolve(import.meta.dirname, "..", "resources", "oewn-2025.sqlite");
const SOURCE_URL = "https://en-word.net/";

let openedDatabase = null;
let openedPath = null;

export function oewnIsAvailable() {
  return existsSync(databasePath());
}

export function lookupOpenEnglishWordNet(value, { maxSenses = 12 } = {}) {
  const lookupKey = normalizeDictionaryHeadword(value);
  if (!lookupKey || !oewnIsAvailable()) return [];

  const rows = openDatabase()
    .prepare(`
      SELECT
        l.lemma,
        l.part_of_speech AS entry_part_of_speech,
        l.sense_id,
        l.synset_id,
        l.sense_order,
        l.pronunciations_json,
        s.part_of_speech,
        s.definitions_json,
        s.examples_json,
        s.members_json
      FROM lemmas l
      JOIN synsets s ON s.id = l.synset_id
      WHERE l.lookup_key = ?
      ORDER BY l.sense_order, l.sense_id
      LIMIT ?
    `)
    .all(lookupKey, boundedSenseLimit(maxSenses));

  const seen = new Set();
  return rows.flatMap((row) => {
    if (seen.has(row.sense_id)) return [];
    seen.add(row.sense_id);
    const definitions = parseStringArray(row.definitions_json);
    if (!definitions.length) return [];
    const members = parseStringArray(row.members_json).map(displayLemma);
    const targetKey = normalizeDictionaryHeadword(row.lemma);
    return [{
      id: row.sense_id,
      synsetId: row.synset_id,
      lemma: displayLemma(row.lemma),
      partOfSpeech: row.part_of_speech || row.entry_part_of_speech,
      definitions,
      examples: parseStringArray(row.examples_json),
      synonyms: members.filter((member) => normalizeDictionaryHeadword(member) !== targetKey),
      pronunciations: parsePronunciations(row.pronunciations_json),
      source: "Open English WordNet 2025",
      sourceUrl: SOURCE_URL,
    }];
  });
}



export { bestOewnPronunciation } from "./dictionary-pronunciation.mjs";

function databasePath() {
  return resolve(process.env.OEWN_DATABASE_PATH || DEFAULT_DATABASE_PATH);
}

function openDatabase() {
  const path = databasePath();
  if (openedDatabase && openedPath === path) return openedDatabase;
  if (openedDatabase) openedDatabase.close();
  openedDatabase = new DatabaseSync(path, { readOnly: true });
  openedDatabase.exec("PRAGMA query_only = ON");
  openedPath = path;
  return openedDatabase;
}

function boundedSenseLimit(value) {
  const number = Number(value);
  return Number.isInteger(number) ? Math.min(30, Math.max(1, number)) : 12;
}

function parseStringArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parsePronunciations(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (typeof item === "string") return item ? [{ value: item, variety: "" }] : [];
      if (!item?.value) return [];
      return [{ value: String(item.value), variety: String(item.variety || "") }];
    });
  } catch {
    return [];
  }
}

function displayLemma(value) {
  return String(value).replaceAll("_", " ");
}
