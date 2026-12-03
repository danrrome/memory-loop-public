import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const projectRoot = resolve(import.meta.dirname, "..");
const sourceDirectory = resolve(process.argv[2] || "/tmp/oewn-2025-json");
const outputPath = resolve(process.argv[3] || resolve(projectRoot, "resources", "oewn-2025.sqlite"));
const sourceArchivePath = resolve(process.argv[4] || "/tmp/english-wordnet-2025-json.zip");

if (!existsSync(sourceDirectory)) {
  throw new Error(`OEWN source directory does not exist: ${sourceDirectory}`);
}

const sourceFiles = readdirSync(sourceDirectory)
  .filter((name) => name.endsWith(".json"))
  .sort();
const entryFiles = sourceFiles.filter((name) => name.startsWith("entries-"));
const synsetFiles = sourceFiles.filter((name) => !name.startsWith("entries-") && name !== "frames.json");
if (!entryFiles.length || !synsetFiles.length) {
  throw new Error("The source directory does not look like the OEWN 2025 JSON release.");
}

mkdirSync(dirname(outputPath), { recursive: true });
if (existsSync(outputPath)) rmSync(outputPath);

const database = new DatabaseSync(outputPath);
database.exec(`
  PRAGMA journal_mode = OFF;
  PRAGMA synchronous = OFF;
  PRAGMA temp_store = MEMORY;

  CREATE TABLE metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE lemmas (
    lookup_key TEXT NOT NULL,
    lemma TEXT NOT NULL,
    part_of_speech TEXT NOT NULL,
    sense_id TEXT NOT NULL,
    synset_id TEXT NOT NULL,
    sense_order INTEGER NOT NULL,
    pronunciations_json TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (lookup_key, part_of_speech, sense_id)
  );

  CREATE TABLE synsets (
    id TEXT PRIMARY KEY,
    part_of_speech TEXT NOT NULL,
    definitions_json TEXT NOT NULL,
    examples_json TEXT NOT NULL,
    members_json TEXT NOT NULL
  );
`);

const insertMetadata = database.prepare("INSERT INTO metadata (key, value) VALUES (?, ?)");
const insertLemma = database.prepare(`
  INSERT OR IGNORE INTO lemmas (
    lookup_key, lemma, part_of_speech, sense_id, synset_id, sense_order, pronunciations_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const insertSynset = database.prepare(`
  INSERT OR REPLACE INTO synsets (
    id, part_of_speech, definitions_json, examples_json, members_json
  ) VALUES (?, ?, ?, ?, ?)
`);

let lemmaSenseCount = 0;
let synsetCount = 0;
database.exec("BEGIN IMMEDIATE");
try {
  for (const filename of entryFiles) {
    const entries = readJson(resolve(sourceDirectory, filename));
    for (const [lemma, entriesByPartOfSpeech] of Object.entries(entries)) {
      for (const [partOfSpeech, entry] of Object.entries(entriesByPartOfSpeech || {})) {
        const pronunciations = Array.isArray(entry?.pronunciation) ? entry.pronunciation : [];
        const senses = Array.isArray(entry?.sense) ? entry.sense : [];
        senses.forEach((sense, senseOrder) => {
          if (!sense?.id || !sense?.synset) return;
          insertLemma.run(
            normalizeLookupKey(lemma),
            lemma,
            partOfSpeech,
            sense.id,
            sense.synset,
            senseOrder,
            JSON.stringify(pronunciations),
          );
          lemmaSenseCount += 1;
        });
      }
    }
  }

  for (const filename of synsetFiles) {
    const synsets = readJson(resolve(sourceDirectory, filename));
    for (const [id, synset] of Object.entries(synsets)) {
      if (!synset?.partOfSpeech || !Array.isArray(synset.definition)) continue;
      insertSynset.run(
        id,
        synset.partOfSpeech,
        JSON.stringify(synset.definition),
        JSON.stringify(Array.isArray(synset.example) ? synset.example : []),
        JSON.stringify(Array.isArray(synset.members) ? synset.members : []),
      );
      synsetCount += 1;
    }
  }

  const archiveSha256 = existsSync(sourceArchivePath)
    ? createHash("sha256").update(readFileSync(sourceArchivePath)).digest("hex")
    : "not-recorded";
  const metadata = {
    release: "Open English WordNet 2025",
    release_date: "2025-12-31",
    source_url: "https://en-word.net/static/english-wordnet-2025-json.zip",
    source_archive_sha256: archiveSha256,
    license: "CC BY 4.0 plus the underlying Princeton WordNet license",
    generated_at: new Date().toISOString(),
    lemma_sense_count: String(lemmaSenseCount),
    synset_count: String(synsetCount),
  };
  for (const [key, value] of Object.entries(metadata)) insertMetadata.run(key, value);
  database.exec("COMMIT");
} catch (error) {
  database.exec("ROLLBACK");
  database.close();
  throw error;
}

database.exec(`
  CREATE INDEX lemmas_lookup_idx ON lemmas (lookup_key, sense_order);
  ANALYZE;
  VACUUM;
`);
database.close();

console.log(JSON.stringify({
  outputPath,
  bytes: statSync(outputPath).size,
  lemmaSenseCount,
  synsetCount,
}, null, 2));

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function normalizeLookupKey(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replaceAll("_", " ")
    .replaceAll("’", "'")
    .toLocaleLowerCase("en-US")
    .replace(/\s+/g, " ")
    .trim();
}
