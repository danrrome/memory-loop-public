import { initializeAppSettings, getAppSettings } from './app-settings.mjs';
import { mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { studyDayBounds } from "./day-boundary.mjs";
import { migrateStatisticsEvents, recordStatisticsEvent } from "./statistics-events.mjs";
import { normalizeDictionaryHeadword } from "./oewn.mjs";
import { ENGLISH_CARD_ORDS, TYPING_TEMPLATE_ORD, buildTypingCard, normalizeTypedAnswer, typingVersion } from "./typing-card.mjs";
import { migrateTypingCards } from "./typing-migration.mjs";
import { assertReviewedVocabulary } from "./vocabulary-quality.mjs";
import { applyRating, fsrsCardToRow } from "./scheduler.mjs";
import { KANA_NOTE_TYPE, KANA_TEMPLATE } from "./kana-template.mjs";
import {
  JAPANESE_NOTE_TYPE,
  JAPANESE_TEMPLATE,
  JAPANESE_TEMPLATE_ORD,
} from "./japanese-template.mjs";

let transactionDepth = 0;
const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.SRS_DATA_DIR
  ? resolve(process.env.SRS_DATA_DIR)
  : resolve(PROJECT_ROOT, "data");
export const MEDIA_DIR = process.env.SRS_MEDIA_DIR
  ? resolve(process.env.SRS_MEDIA_DIR)
  : resolve(DATA_DIR, "media");
export const DATABASE_PATH = process.env.SRS_DATABASE_PATH
  ? resolve(process.env.SRS_DATABASE_PATH)
  : resolve(DATA_DIR, "english-srs.sqlite");

mkdirSync(MEDIA_DIR, { recursive: true });

export const db = new DatabaseSync(DATABASE_PATH);
db.exec("PRAGMA foreign_keys = ON");
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA busy_timeout = 5000");

db.exec(`
  CREATE TABLE IF NOT EXISTS decks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    daily_new_limit INTEGER NOT NULL DEFAULT 10,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS templates (
    ord INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    front TEXT NOT NULL,
    back TEXT NOT NULL,
    css TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
    source_guid TEXT UNIQUE,
    word TEXT NOT NULL,
    transcription TEXT NOT NULL DEFAULT '',
    meaning_en TEXT NOT NULL DEFAULT '',
    meaning_ru TEXT NOT NULL DEFAULT '',
    sentence TEXT NOT NULL DEFAULT '',
    audio TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    extra TEXT NOT NULL DEFAULT '',
    synonyms TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    template_ord INTEGER NOT NULL REFERENCES templates(ord),
    due TEXT NOT NULL,
    stability REAL NOT NULL DEFAULT 0,
    difficulty REAL NOT NULL DEFAULT 0,
    elapsed_days INTEGER NOT NULL DEFAULT 0,
    scheduled_days INTEGER NOT NULL DEFAULT 0,
    learning_steps INTEGER NOT NULL DEFAULT 0,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    state INTEGER NOT NULL DEFAULT 0,
    last_review TEXT,
    UNIQUE(note_id, template_ord)
  );

  CREATE TABLE IF NOT EXISTS review_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    rating INTEGER NOT NULL,
    reviewed_at TEXT NOT NULL,
    due_before TEXT NOT NULL,
    due_after TEXT NOT NULL,
    state_before INTEGER NOT NULL,
    state_after INTEGER NOT NULL,
    scheduled_days INTEGER NOT NULL,
    stability REAL NOT NULL,
    difficulty REAL NOT NULL
  );

  CREATE INDEX IF NOT EXISTS cards_due_idx ON cards(due, state);
  CREATE INDEX IF NOT EXISTS cards_note_idx ON cards(note_id);
  CREATE INDEX IF NOT EXISTS notes_deck_idx ON notes(deck_id);
`);

initializeAppSettings(db);
ensureDeckSettingsColumns();
ensureDeckHierarchyRows();
ensureNoteAudioMetadataColumn();
ensureNoteCustomFieldsColumns();
migrateStatisticsEvents(db);

const NOTE_COLUMNS = [
  "word",
  "transcription",
  "meaning_en",
  "meaning_ru",
  "sentence",
  "audio",
  "audio_meta",
  "image",
  "source",
  "extra",
  "synonyms",
];

const EDITABLE_NOTE_COLUMNS = [
  "word",
  "transcription",
  "meaning_en",
  "meaning_ru",
  "sentence",
  "source",
  "extra",
  "synonyms",
];

const JAPANESE_FIELD_NAMES = [
  "Expression",
  "ExpressionReading",
  "ExpressionFurigana",
  "ExpressionAudio",
  "MainDefinition",
  "Sentence",
  "SentenceFurigana",
  "SentenceTranslation",
  "SentenceAudio",
  "Picture",
  "Notes",
  "PitchAccent",
  "PitchAccentNotes",
  "Frequency",
  "KanjiDetails",
  "RelatedWords",
];

const IMAGE_TEMPLATE_BLOCK = `{{#Image}}
<div class="image">{{Image}}</div>
{{/Image}}`;

const AUDIO_INFO_TEMPLATE_BLOCK = `{{#AudioInfo}}
<div class="audio-info">{{AudioInfo}}</div>
{{/AudioInfo}}`;

const DICTIONARY_STYLE_MARKER = "/* memory-loop-dictionary-v1 */";
const PRONUNCIATION_AUDIO_STYLE_MARKER = "/* memory-loop-pronunciation-audio-v1 */";
const USAGE_PATTERN_STYLE_MARKER = "/* memory-loop-usage-patterns-v1 */";
const VOCABULARY_SOURCE_STYLE_MARKER = "/* memory-loop-vocabulary-source-v1 */";
const CLOZE_HINT_V2_MARKER = "<!-- memory-loop-cloze-hint-v2 -->";
const DICTIONARY_CARD_CSS = `${DICTIONARY_STYLE_MARKER}
.dictionary-details {
  margin: 18px 0 0;
  padding: 18px;
  border: 1px solid rgba(139, 224, 165, 0.28);
  border-radius: 12px;
  background: #173b31;
  color: #b8e8bd;
  text-align: left;
  font-size: 16px;
  line-height: 1.55;
}
.dictionary-title {
  margin-bottom: 10px;
  color: #eef9f0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.dictionary-pronunciation {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 12px;
  color: #f1faf3;
  font-size: 20px;
}
.dictionary-pronunciation small {
  color: #83b990;
  font-size: 11px;
  text-transform: uppercase;
}
.dictionary-senses {
  margin: 0;
  padding: 0;
  list-style: none;
}
.dictionary-sense {
  margin: 0 0 14px;
  padding: 0 0 14px;
  border-bottom: 1px solid rgba(184, 232, 189, 0.13);
}
.dictionary-sense:last-child { margin-bottom: 0; border-bottom: 0; }
.dictionary-sense-context { border-left: 3px solid #8be0a5; padding-left: 12px; }
.dictionary-sense-heading { color: #a7dfa9; }
.dictionary-sense-heading small { margin-left: 5px; color: #6fa57d; font-size: 10px; text-transform: uppercase; }
.dictionary-sense-heading .dictionary-ai-made { color: #ffd27a; }
.dictionary-sense-heading strong {
  margin-left: 6px;
  color: #172b24;
  background: #8be0a5;
  border-radius: 4px;
  padding: 2px 5px;
  font-size: 10px;
  font-style: normal;
  text-transform: uppercase;
}
.dictionary-definition { margin-top: 4px; color: #d4f1d8; }
.dictionary-translation { margin-top: 3px; color: #ffffff; font-weight: 600; }
.dictionary-examples { margin: 7px 0 0 18px; padding: 0; color: #9fd6aa; font-style: italic; }
.dictionary-sense-synonyms { margin-top: 7px; color: #9fd6aa; }
.dictionary-sense-synonyms span { color: #e7f6e9; font-weight: 700; }
.dictionary-usage, .dictionary-synonyms {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(13, 32, 27, 0.46);
}
.dictionary-ai-warning {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid rgba(255, 210, 122, 0.45);
  border-radius: 8px;
  background: rgba(90, 59, 16, 0.42);
  color: #ffe2a8;
}
.dictionary-empty { margin: 0; color: #cde9d1; }
.dictionary-attribution {
  margin-top: 14px;
  color: #79a987;
  font-size: 10px;
}
.dictionary-attribution a { color: #9fd6aa; }
`;

const PRONUNCIATION_AUDIO_CSS = `${PRONUNCIATION_AUDIO_STYLE_MARKER}
.audio-info {
  max-width: 680px;
  margin: 8px auto 14px;
  color: #a8cbb1;
  font-size: 12px;
  line-height: 1.45;
  text-align: center;
}
.audio-info-label { display: block; color: #d8efdd; }
.audio-info-unavailable { color: #c3b995; }
.audio-info small { display: block; margin-top: 3px; color: #789c83; font-size: 10px; }
.audio-info a { color: #9fd6aa; }
`;

const USAGE_PATTERN_CSS = `${USAGE_PATTERN_STYLE_MARKER}
.dictionary-patterns {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid rgba(184, 232, 189, 0.2);
}
.dictionary-patterns h4 {
  margin: 0 0 10px;
  color: #eef9f0;
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.dictionary-patterns > ol { margin: 0; padding: 0; list-style: none; }
.dictionary-pattern {
  margin-top: 9px;
  padding: 12px;
  border: 1px solid rgba(139, 224, 165, 0.22);
  border-radius: 9px;
  background: rgba(10, 28, 23, 0.5);
}
.dictionary-pattern-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.dictionary-pattern-heading code {
  color: #ffffff;
  font-family: inherit;
  font-size: 17px;
  font-weight: 700;
  white-space: normal;
}
.dictionary-pattern-heading strong {
  flex: 0 0 auto;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(90, 59, 16, 0.7);
  color: #ffd27a;
  font-size: 10px;
}
.dictionary-pattern-explanation { margin-top: 5px; color: #cde9d1; }
.dictionary-pattern-examples {
  margin: 7px 0 0 18px;
  padding: 0;
  color: #9fd6aa;
  font-style: italic;
}
.dictionary-pattern small {
  display: block;
  margin-top: 7px;
  color: #72a27e;
  font-size: 10px;
}
`;

const VOCABULARY_SOURCE_CSS = `${VOCABULARY_SOURCE_STYLE_MARKER}
.vocabulary-source-details {
  margin: 14px 0;
  padding: 14px;
  border: 1px solid rgba(128, 164, 255, 0.28);
  border-radius: 10px;
  background: rgba(24, 32, 65, 0.72);
  color: #cbd5f6;
  text-align: left;
  line-height: 1.5;
}
.vocabulary-source-meta { color: #9db5ff; font-size: 12px; font-weight: 700; }
.vocabulary-source-details h4 { margin: 12px 0 6px; color: #eef2ff; font-size: 12px; }
.vocabulary-source-details ul { margin: 0 0 0 18px; padding: 0; }
.vocabulary-source-details li { margin: 5px 0; }
.vocabulary-source-audio { display: grid; gap: 8px; margin-top: 12px; }
.vocabulary-source-audio div { display: grid; gap: 4px; }
.vocabulary-source-audio span { color: #9db5ff; font-size: 11px; }
.vocabulary-source-details small { display: block; margin-top: 12px; color: #7f91c6; }
.vocabulary-source-details a { color: #a9bdff; }
`;

upgradeStoredTemplates();
migrateTypingCards(db);

export function listDecks(now = new Date()) {
  const { start, end } = studyDayBounds(now);
  const rawRows = db
    .prepare(`
      WITH first_reviews AS (
        SELECT n.deck_id, c.id AS card_id, MIN(rl.reviewed_at) AS first_review
        FROM review_log rl
        JOIN cards c ON c.id = rl.card_id
        JOIN notes n ON n.id = c.note_id
        GROUP BY n.deck_id, c.id
      ), introduced_today AS (
        SELECT deck_id, COUNT(*) AS count
        FROM first_reviews
        WHERE first_review >= ? AND first_review < ?
        GROUP BY deck_id
      ), reviewed_cards_today AS (
        SELECT DISTINCT c3.note_id, c3.id AS card_id
        FROM review_log rl2
        JOIN cards c3 ON c3.id = rl2.card_id
        WHERE rl2.reviewed_at >= ?
          AND rl2.reviewed_at < ?
      ), card_totals AS (
        SELECT n.deck_id, COUNT(c.id) AS total_cards
        FROM notes n
        JOIN cards c ON c.note_id = n.id
        GROUP BY n.deck_id
      ), eligible_cards AS (
        SELECT
          c.id,
          c.note_id,
          n.deck_id,
          c.state,
          c.scheduled_days,
          c.due,
          c.reps
        FROM cards c
        JOIN notes n ON n.id = c.note_id
        JOIN decks d ON d.id = n.deck_id
        LEFT JOIN introduced_today today ON today.deck_id = n.deck_id
        WHERE c.due <= ?
          AND NOT EXISTS (
            SELECT 1
            FROM reviewed_cards_today reviewed_today
            WHERE reviewed_today.note_id = c.note_id
              AND reviewed_today.card_id != c.id
          )
          AND (
            c.state != 0
            OR COALESCE(today.count, 0) < d.daily_new_limit
          )
      ), queue_counts AS (
        SELECT
          deck_id,
          SUM(CASE WHEN state = 0 THEN 1 ELSE 0 END) AS raw_new_count,
          SUM(CASE WHEN state IN (1, 3) AND scheduled_days = 0 THEN 1 ELSE 0 END) AS learning_count,
          SUM(CASE WHEN state = 2 OR (state IN (1, 3) AND scheduled_days > 0) THEN 1 ELSE 0 END) AS review_count
        FROM eligible_cards
        GROUP BY deck_id
      )
      SELECT
        d.id,
        d.name,
        d.daily_new_limit,
        COALESCE(today.count, 0) AS introduced_today,
        COALESCE(totals.total_cards, 0) AS total_cards,
        COALESCE(queue.raw_new_count, 0) AS raw_new_count,
        COALESCE(queue.learning_count, 0) AS learning_count,
        COALESCE(queue.review_count, 0) AS review_count
      FROM decks d
      LEFT JOIN introduced_today today ON today.deck_id = d.id
      LEFT JOIN card_totals totals ON totals.deck_id = d.id
      LEFT JOIN queue_counts queue ON queue.deck_id = d.id
      ORDER BY d.name COLLATE NOCASE
    `)
    .all(
      start.toISOString(),
      end.toISOString(),
      start.toISOString(),
      end.toISOString(),
      now.toISOString(),
    );

  const ownRows = rawRows.map((row) => {
    const introducedToday = Number(row.introduced_today);
    const remainingNewLimit = Math.max(0, Number(row.daily_new_limit) - introducedToday);
    const newCount = Math.min(Number(row.raw_new_count), remainingNewLimit);
    const learningCount = Number(row.learning_count);
    const reviewCount = Number(row.review_count);
    const { raw_new_count: _rawNewCount, ...deck } = row;
    return {
      ...deck,
      introduced_today: introducedToday,
      total_cards: Number(row.total_cards),
      new_count: newCount,
      learning_count: learningCount,
      review_count: reviewCount,
      due_count: newCount + learningCount + reviewCount,
    };
  });

  const byName = new Map(ownRows.map((deck) => [deck.name.toLocaleLowerCase(), deck]));
  const childCounts = new Map(ownRows.map((deck) => [deck.id, 0]));
  for (const deck of ownRows) {
    const parent = byName.get(parentDeckName(deck.name).toLocaleLowerCase());
    if (parent) childCounts.set(parent.id, childCounts.get(parent.id) + 1);
  }

  return ownRows.map((deck) => {
    const descendants = ownRows.filter((candidate) => isDeckInBranch(deck.name, candidate.name));
    const aggregate = (field) => descendants.reduce((sum, candidate) => sum + Number(candidate[field]), 0);
    const limitDecks = descendants.filter((candidate) =>
      Number(candidate.total_cards) > 0 || childCounts.get(candidate.id) === 0,
    );
    const parent = byName.get(parentDeckName(deck.name).toLocaleLowerCase());
    const hasChildren = childCounts.get(deck.id) > 0;
    return {
      ...deck,
      path: deck.name,
      display_name: deckDisplayName(deck.name),
      depth: deckDepth(deck.name),
      parent_id: parent?.id ?? null,
      has_children: hasChildren,
      can_set_limit: Number(deck.total_cards) > 0 || !hasChildren,
      own_total_cards: Number(deck.total_cards),
      own_new_count: Number(deck.new_count),
      own_learning_count: Number(deck.learning_count),
      own_review_count: Number(deck.review_count),
      own_due_count: Number(deck.due_count),
      own_introduced_today: Number(deck.introduced_today),
      total_cards: aggregate("total_cards"),
      new_count: aggregate("new_count"),
      learning_count: aggregate("learning_count"),
      review_count: aggregate("review_count"),
      due_count: aggregate("due_count"),
      introduced_today: aggregate("introduced_today"),
      aggregate_daily_new_limit: limitDecks.reduce(
        (sum, candidate) => sum + Number(candidate.daily_new_limit),
        0,
      ),
    };
  });
}

export function getDeck(deckId) {
  return db.prepare("SELECT id, name, daily_new_limit FROM decks WHERE id = ?").get(deckId);
}

export function createDeck(name, { parentId = null } = {}) {
  const normalized = String(name ?? "").trim();
  if (!normalized) throw new RangeError("Введите название колоды.");
  let fullName = normalized;
  if (parentId !== null) {
    const parent = getDeck(parentId);
    if (!parent) throw new RangeError("Родительская колода не найдена.");
    if (normalized.includes("::")) {
      throw new RangeError("В названии вложенной колоды нельзя использовать ::.");
    }
    fullName = `${parent.name}::${normalized}`;
  }
  const parts = fullName.split("::").map((part) => part.trim());
  if (parts.some((part) => !part)) throw new RangeError("Название колоды содержит пустой уровень.");
  if (parts.some((part) => part.length > 120)) {
    throw new RangeError("Каждый уровень названия должен быть короче 120 символов.");
  }
  return inTransaction(() => ensureDeckPath(parts));
}

export function updateDeckSettings(deckId, { dailyNewLimit }) {
  const limit = Number(dailyNewLimit);
  if (!Number.isInteger(limit) || limit < 0 || limit > 1000) {
    throw new RangeError("Лимит новых слов должен быть целым числом от 0 до 1000.");
  }
  const updated = db.prepare("UPDATE decks SET daily_new_limit = ? WHERE id = ?").run(limit, deckId);
  return updated.changes === 1 ? getDeck(deckId) : null;
}

export function replaceTemplates(templateSet) {
  inTransaction(() => {
    const upsert = db.prepare(
      `INSERT INTO templates (ord, name, front, back, css) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(ord) DO UPDATE SET
         name = excluded.name,
         front = excluded.front,
         back = excluded.back,
         css = excluded.css`,
    );
    for (const originalTemplate of templateSet.templates) {
      const template = withClozeHint(withAudioInfo(withRequiredImages(originalTemplate)));
      upsert.run(
        template.ord,
        template.name,
        template.front,
        template.back,
        withVocabularySourceStyles(withUsagePatternStyles(withPronunciationAudioStyles(withDictionaryStyles(templateSet.css)))),
      );
    }
  });
  migrateTypingCards(db, { manageTransaction: transactionDepth === 0 });
}

export function templateCount() {
  return db.prepare("SELECT COUNT(*) AS count FROM templates WHERE ord IN (0, 1, 2)").get().count;
}

export function createNote(deckId, fields, { sourceGuid = null, now = new Date() } = {}) {
  const deck = getDeck(deckId);
  if (!deck) throw new RangeError("Колода не найдена.");
  if (!String(fields.word ?? "").trim()) throw new RangeError("Введите слово или выражение.");
  if (templateCount() !== 3) throw new Error("Три шаблона карточек ещё не импортированы.");

  let custom;
  try { custom = JSON.parse(fields.fields_json || "{}"); }
  catch { throw new RangeError("Некорректные дополнительные поля английской заметки."); }
  if (!custom || typeof custom !== "object" || Array.isArray(custom)) throw new RangeError("Некорректные дополнительные поля английской заметки.");
  if (fields.hint_en) custom.HintEN = String(fields.hint_en);
  return inTransaction(() => {
    const values = Object.fromEntries(
      NOTE_COLUMNS.map((key) => [key, String(fields[key] ?? "").trim()]),
    );
    const result = db
      .prepare(`
        INSERT INTO notes (
          deck_id, source_guid, word, transcription, meaning_en, meaning_ru,
          sentence, audio, audio_meta, image, source, extra, synonyms, created_at,
          note_type, fields_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'english_context', ?)
      `)
      .run(
        deckId,
        sourceGuid,
        values.word,
        values.transcription,
        values.meaning_en,
        values.meaning_ru,
        values.sentence,
        values.audio,
        values.audio_meta,
        values.image,
        values.source,
        values.extra,
        values.synonyms,
        now.toISOString(),
        JSON.stringify(custom),
      );
    const noteId = Number(result.lastInsertRowid);
    const insertCard = db.prepare(`
      INSERT INTO cards (
        note_id, template_ord, due, stability, difficulty, elapsed_days,
        scheduled_days, learning_steps, reps, lapses, state, last_review
      ) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, NULL)
    `);
    for (const ord of ENGLISH_CARD_ORDS) insertCard.run(noteId, ord, now.toISOString());
    return getNote(noteId);
  });
}

export function getNote(noteId) {
  return db.prepare("SELECT * FROM notes WHERE id = ?").get(noteId);
}

// A display-only comparison. Adding a word never deletes or replaces a note.
// Read current rows so the notice disappears after a manual deletion/rename.
export function getOlderDuplicateNotes(noteId) {
  const note = getNote(noteId);
  if (!note || note.note_type !== "english_context") return [];
  const key = normalizeDictionaryHeadword(note.word);
  if (!key) return [];
  return db.prepare(`SELECT n.id, n.word, d.name AS deckName
    FROM notes n JOIN decks d ON d.id = n.deck_id
    WHERE n.note_type = 'english_context'
      AND (n.created_at < ? OR (n.created_at = ? AND n.id < ?))
    ORDER BY n.created_at DESC, n.id DESC`)
    .all(note.created_at, note.created_at, note.id)
    .filter((other) => normalizeDictionaryHeadword(other.word) === key);
}

export function findNoteBySourceGuid(sourceGuid) {
  return db.prepare("SELECT * FROM notes WHERE source_guid = ?").get(sourceGuid);
}

export function listCards({ deckId = null, query = "" } = {}) {
  const conditions = [];
  const parameters = [];
  if (deckId !== null) {
    const scopeIds = deckScopeIds(deckId);
    if (!scopeIds.length) return [];
    conditions.push(`n.deck_id IN (${scopeIds.map(() => "?").join(", ")})`);
    parameters.push(...scopeIds);
  }

  const searchableColumns = [
    "n.word",
    "n.transcription",
    "n.meaning_en",
    "n.meaning_ru",
    "n.sentence",
    "n.source",
    "n.extra",
    "n.synonyms",
    "n.fields_json",
  ];
  const terms = String(query ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8);
  for (const term of terms) {
    const pattern = `%${term}%`;
    conditions.push(`(${searchableColumns.map((column) => `${column} LIKE ?`).join(" OR ")})`);
    parameters.push(...searchableColumns.map(() => pattern));
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  return db
    .prepare(`
      SELECT
        c.id,
        c.note_id,
        c.template_ord,
        c.state,
        c.due,
        c.reps,
        c.lapses,
        n.word,
        n.transcription,
        n.note_type,
        n.created_at,
        n.deck_id,
        d.name AS deck_name,
        t.name AS template_name
      FROM cards c
      JOIN notes n ON n.id = c.note_id
      JOIN decks d ON d.id = n.deck_id
      JOIN templates t ON t.ord = c.template_ord
      ${where}
      ORDER BY n.created_at DESC, n.id DESC, c.template_ord
    `)
    .all(...parameters);
}

export function getCardDetails(cardId) {
  return db
    .prepare(`
      SELECT
        c.*,
        n.deck_id,
        n.created_at,
        n.word,
        n.transcription,
        n.meaning_en,
        n.meaning_ru,
        n.sentence,
        n.audio,
        n.audio_meta,
        n.note_type,
        n.fields_json,
        n.image,
        n.source,
        n.extra,
        n.synonyms,
        t.name AS template_name,
        t.front AS front_template,
        t.back AS back_template,
        t.css AS template_css
      FROM cards c
      JOIN notes n ON n.id = c.note_id
      JOIN templates t ON t.ord = c.template_ord
      WHERE c.id = ?
    `)
    .get(cardId);
}

export function updateNote(noteId, fields, { deckId = null } = {}) {
  const current = getNote(noteId);
  if (!current) return null;
  const destinationDeckId = deckId === null ? current.deck_id : Number(deckId);
  if (!Number.isInteger(destinationDeckId) || !getDeck(destinationDeckId)) {
    throw new RangeError("Колода назначения не найдена.");
  }
  const values = Object.fromEntries(
    EDITABLE_NOTE_COLUMNS.map((key) => [
      key,
      Object.hasOwn(fields, key) ? String(fields[key] ?? "").trim() : current[key],
    ]),
  );
  if (!values.word) throw new RangeError("Слово или выражение не может быть пустым.");
  const fieldsJson = current.note_type === JAPANESE_NOTE_TYPE
    ? synchronizeJapaneseFields(current.fields_json, values, fields)
    : current.fields_json;

  db.prepare(`
    UPDATE notes SET
      deck_id = ?, word = ?, transcription = ?, meaning_en = ?, meaning_ru = ?,
      sentence = ?, source = ?, extra = ?, synonyms = ?, fields_json = ?
    WHERE id = ?
  `).run(
    destinationDeckId,
    values.word,
    values.transcription,
    values.meaning_en,
    values.meaning_ru,
    values.sentence,
    values.source,
    values.extra,
    values.synonyms,
    fieldsJson,
    noteId,
  );
  return getNote(noteId);
}

export function updateNoteAudio(noteId, { audio = "", audioMeta = "" } = {}) {
  const updated = db.prepare(`
    UPDATE notes SET audio = ?, audio_meta = ? WHERE id = ?
  `).run(String(audio ?? "").trim(), String(audioMeta ?? "").trim(), noteId);
  return updated.changes === 1 ? getNote(noteId) : null;
}

export function deleteNote(noteId) {
  const current = getNote(noteId);
  if (!current) return null;
  const cardsDeleted = db.prepare("SELECT COUNT(*) AS count FROM cards WHERE note_id = ?")
    .get(noteId).count;
  const reviewsDeleted = db.prepare(`
    SELECT COUNT(*) AS count
    FROM review_log rl
    JOIN cards c ON c.id = rl.card_id
    WHERE c.note_id = ?
  `).get(noteId).count;

  return inTransaction(() => {
    const deleted = db.prepare("DELETE FROM notes WHERE id = ?").run(noteId);
    if (deleted.changes !== 1) throw new Error("Заметка не была удалена.");
    return {
      noteId,
      word: current.word,
      cardsDeleted,
      reviewsDeleted,
      mediaKept: true,
    };
  });
}

export function nextDueCard(deckId, now = new Date(), { includeTyping = true } = {}) {
  const deck = getDeck(deckId);
  if (!deck) return undefined;
  const scopeIds = deckScopeIds(deckId);
  const { start, end } = studyDayBounds(now);
  return db
    .prepare(`
      WITH first_reviews AS (
        SELECT n2.deck_id, c2.id AS card_id, MIN(rl.reviewed_at) AS first_review
        FROM review_log rl
        JOIN cards c2 ON c2.id = rl.card_id
        JOIN notes n2 ON n2.id = c2.note_id
        GROUP BY n2.deck_id, c2.id
      ), introduced_today AS (
        SELECT deck_id, COUNT(*) AS count
        FROM first_reviews
        WHERE first_review >= ? AND first_review < ?
        GROUP BY deck_id
      ), reviewed_cards_today AS (
        SELECT DISTINCT c3.note_id, c3.id AS card_id
        FROM review_log rl2
        JOIN cards c3 ON c3.id = rl2.card_id
        WHERE rl2.reviewed_at >= ?
          AND rl2.reviewed_at < ?
      )
      SELECT
        c.*,
        n.deck_id,
        d.name AS deck_name,
        n.created_at,
        n.word,
        n.transcription,
        n.meaning_en,
        n.meaning_ru,
        n.sentence,
        n.audio,
        n.audio_meta,
        n.note_type,
        n.fields_json,
        n.image,
        n.source,
        n.extra,
        n.synonyms,
        t.name AS template_name,
        t.front AS front_template,
        t.back AS back_template,
        t.css AS template_css
      FROM cards c
      JOIN notes n ON n.id = c.note_id
      JOIN decks d ON d.id = n.deck_id
      JOIN templates t ON t.ord = c.template_ord
      LEFT JOIN introduced_today today ON today.deck_id = n.deck_id
      WHERE n.deck_id IN (${scopeIds.map(() => "?").join(", ")}) AND c.due <= ?
        ${includeTyping ? "" : "AND c.template_ord != 3"}
        AND NOT EXISTS (
          SELECT 1
          FROM reviewed_cards_today reviewed_today
          WHERE reviewed_today.note_id = c.note_id
            AND reviewed_today.card_id != c.id
        )
        AND (
          c.state != 0
          OR COALESCE(today.count, 0) < d.daily_new_limit
        )
      ORDER BY
        CASE c.state WHEN 1 THEN 0 WHEN 3 THEN 0 WHEN 2 THEN 1 ELSE 2 END,
        CASE WHEN c.state = 0 THEN RANDOM() END,
        c.due,
        c.id
      LIMIT 1
    `)
    .get(
      start.toISOString(),
      end.toISOString(),
      start.toISOString(),
      end.toISOString(),
      ...scopeIds,
      now.toISOString(),
    );
}

export function getCard(cardId) {
  return db.prepare("SELECT * FROM cards WHERE id = ?").get(cardId);
}

export function saveReview(cardBefore, cardAfter, log) {
  return inTransaction(() => writeReview(cardBefore, cardAfter, log));
}

function writeReview(cardBefore, cardAfter, log) {
    const updated = db
      .prepare(`
        UPDATE cards SET
          due = ?, stability = ?, difficulty = ?, elapsed_days = ?,
          scheduled_days = ?, learning_steps = ?, reps = ?, lapses = ?,
          state = ?, last_review = ?
        WHERE id = ? AND reps = ?
      `)
      .run(
        cardAfter.due,
        cardAfter.stability,
        cardAfter.difficulty,
        cardAfter.elapsed_days,
        cardAfter.scheduled_days,
        cardAfter.learning_steps,
        cardAfter.reps,
        cardAfter.lapses,
        cardAfter.state,
        cardAfter.last_review,
        cardBefore.id,
        cardBefore.reps,
      );
    if (updated.changes !== 1) throw new Error("Карточка уже была оценена.");

    const review = db.prepare(`
      INSERT INTO review_log (
        card_id, rating, reviewed_at, due_before, due_after, state_before,
        state_after, scheduled_days, stability, difficulty
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cardBefore.id,
      log.rating,
      log.reviewed_at,
      cardBefore.due,
      cardAfter.due,
      cardBefore.state,
      cardAfter.state,
      cardAfter.scheduled_days,
      cardAfter.stability,
      cardAfter.difficulty,
    );
    recordStatisticsEvent(db, {
      reviewId: Number(review.lastInsertRowid), cardBefore, rating: log.rating,
      occurredAt: log.statistics_answered_at || log.reviewed_at,
    });
}

export function submitTypingAnswer(cardId, { answer = "", giveUp = false, requestId, version }, now = new Date()) {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(requestId || ""))) throw new RangeError("Некорректный идентификатор ответа.");
  if (typeof answer !== "string" || answer.length > 512 || typeof giveUp !== "boolean") throw new RangeError("Некорректный ответ.");
  const normalized = giveUp ? "" : normalizeTypedAnswer(answer);
  const payloadHash = createHash("sha256").update(JSON.stringify([cardId, version, normalized, giveUp])).digest("hex");
  const conflict = message => Object.assign(new Error(message), { statusCode: 409 });
  return inTransaction(() => {
    const receipt = db.prepare("SELECT * FROM typing_review_receipts WHERE request_id=?").get(requestId);
    if (receipt) {
      if (receipt.payload_hash !== payloadHash) throw conflict("Этот ответ уже сохранён с другим содержимым.");
      return JSON.parse(receipt.result_json);
    }
    const card = getCardDetails(cardId);
    if (!card || card.template_ord !== TYPING_TEMPLATE_ORD || card.note_type !== "english_context") throw new RangeError("Это не карточка ввода.");
    if (version !== typingVersion(card)) throw conflict("Карточка изменилась или уже оценена. Открой её заново.");
    const typing = buildTypingCard(card);
    if (!giveUp && normalized !== normalizeTypedAnswer(typing.answer)) return { correct: false, recorded: false, message: "Неправильно. Попробуй ещё раз." };
    const rating = giveUp ? 1 : 4;
    const next = fsrsCardToRow(applyRating(card, rating, now, getAppSettings(db)).card);
    writeReview(card, next, { rating, reviewed_at: now.toISOString(), statistics_answered_at: now.toISOString() });
    const result = { correct: !giveUp, recorded: true, rating, cardId, answer: typing.answer };
    db.prepare("INSERT INTO typing_review_receipts(request_id,card_id,payload_hash,result_json,created_at) VALUES(?,?,?,?,?)")
      .run(requestId, cardId, payloadHash, JSON.stringify(result), now.toISOString());
    return result;
  });
}

export function importPayload(payload) {
  if (!payload?.templateSet || !Array.isArray(payload.notes)) {
    throw new TypeError("Некорректный файл импорта.");
  }
  return inTransaction(() => {
  replaceTemplates(payload.templateSet);
  const deck = createDeck(payload.deckName);
  let imported = 0;
  let skipped = 0;
  for (const item of payload.notes) {
    if (item.sourceGuid && findNoteBySourceGuid(item.sourceGuid)) {
      skipped += 1;
      continue;
    }
    assertReviewedVocabulary(item.fields);
    createNote(deck.id, item.fields, { sourceGuid: item.sourceGuid });
    imported += 1;
  }
  return { deck, imported, skipped, cardsCreated: imported * ENGLISH_CARD_ORDS.length };
  });
}

// Новый тип сохраняет чтение/пояснения в обычных колонках notes, поэтому редактор
// работает без второго дублирующего набора полей в fields_json.
export function importKanaPayload(payload, { now = new Date() } = {}) {
  if (payload?.format !== 1 || !Array.isArray(payload.decks) || payload.decks.length !== 2) {
    throw new TypeError("Нужны две проверенные колоды каны.");
  }
  const expectedDecks = new Set(["Japanese::Hiragana", "Japanese::Katakana"]);
  const guids = new Set();
  for (const deck of payload.decks) {
    if (!expectedDecks.delete(deck.name) || !Array.isArray(deck.notes) || !deck.notes.length
        || !Number.isInteger(deck.dailyNewLimit) || deck.dailyNewLimit < 0 || deck.dailyNewLimit > 1000) {
      throw new TypeError("Некорректная колода каны.");
    }
    const prefix = `kana:${deck.name.endsWith("Hiragana") ? "hiragana" : "katakana"}:`;
    for (const item of deck.notes) {
      if (!item.sourceGuid?.startsWith(prefix) || guids.has(item.sourceGuid)) throw new TypeError("Повторяющийся или неверный kana GUID.");
      guids.add(item.sourceGuid);
      for (const name of ["word", "transcription", "meaning_ru", "audio", "audio_meta", "fields_json"]) {
        if (!String(item.fields?.[name] || "").trim()) throw new TypeError(`Kana: отсутствует ${name}.`);
      }
      const custom = JSON.parse(item.fields.fields_json);
      if (!custom || typeof custom !== "object" || Array.isArray(custom)) throw new TypeError("Некорректные kana fields.");
      // Не позволяем custom-полям затереть основные значения при publicCard().
      for (const name of ["Word", "Transcription", "MeaningRU", "Audio", "Extra", "Sentence"]) {
        if (Object.hasOwn(custom, name)) throw new TypeError(`Kana custom field ${name} запрещён.`);
      }
    }
  }
  return inTransaction(() => {
    // Проверяем старые строки внутри той же блокировки записи: ответы другого
    // клиента не могут вклиниться между контрольными суммами до и после.
    const noteBoundary=Number(db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM notes").get().id);
    const cardBoundary=Number(db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM cards").get().id);
    const protectedKanaState=() => createHash("sha256").update(JSON.stringify({
      notes:db.prepare("SELECT * FROM notes WHERE id<=? ORDER BY id").all(noteBoundary),
      cards:db.prepare("SELECT * FROM cards WHERE id<=? ORDER BY id").all(cardBoundary),
      reviews:db.prepare("SELECT * FROM review_log ORDER BY id").all(),
    })).digest("hex");
    const protectedBefore=protectedKanaState();
    db.prepare(`INSERT INTO templates(ord,name,front,back,css) VALUES (?,?,?,?,?)
      ON CONFLICT(ord) DO UPDATE SET name=excluded.name,front=excluded.front,back=excluded.back,css=excluded.css`)
      .run(KANA_TEMPLATE.ord,KANA_TEMPLATE.name,KANA_TEMPLATE.front,KANA_TEMPLATE.back,KANA_TEMPLATE.css);
    const insert = db.prepare(`INSERT INTO notes(deck_id,source_guid,word,transcription,meaning_en,meaning_ru,
      sentence,audio,audio_meta,image,source,extra,synonyms,created_at,note_type,fields_json)
      VALUES (?,?,?,?,?,?,?,?,?,'',?,?, '',?,?,?)`);
    const insertCard = db.prepare(`INSERT INTO cards(note_id,template_ord,due,stability,difficulty,elapsed_days,
      scheduled_days,learning_steps,reps,lapses,state,last_review) VALUES(?,?,?,0,0,0,0,0,0,0,0,NULL)`);
    const results = [];
    for (const entry of payload.decks) {
      const existed = db.prepare("SELECT id FROM decks WHERE name=? COLLATE NOCASE").get(entry.name);
      const deck = ensureDeckPath(entry.name.split("::"));
      // Повторный импорт не отменяет лимит, который пользователь изменил в UI.
      if (!existed) db.prepare("UPDATE decks SET daily_new_limit=? WHERE id=?").run(entry.dailyNewLimit,deck.id);
      let imported=0, skipped=0;
      for (const [index,item] of entry.notes.entries()) {
        if (findNoteBySourceGuid(item.sourceGuid)) { skipped++; continue; }
        const f=item.fields;
        const createdAt=new Date(now.getTime()+index).toISOString();
        const result=insert.run(deck.id,item.sourceGuid,f.word,f.transcription,f.meaning_en||"",f.meaning_ru,
          f.sentence||"",f.audio,f.audio_meta,f.source||"",f.extra||"",createdAt,KANA_NOTE_TYPE,f.fields_json);
        insertCard.run(Number(result.lastInsertRowid),KANA_TEMPLATE.ord,createdAt);
        imported++;
      }
      results.push({deck:getDeck(deck.id),imported,skipped,cardsCreated:imported});
    }
    if (protectedBefore!==protectedKanaState()) throw new Error("Импорт каны изменил прежние notes/cards/reviews.");
    return {decks:results,previousStateUnchanged:true,protectedFingerprint:protectedBefore};
  });
}

export function importJapanesePayload(payload, { now = new Date() } = {}) {
  if (
    payload?.format !== 1
    || payload?.noteType !== JAPANESE_NOTE_TYPE
    || !Array.isArray(payload.notes)
    || !String(payload.deckPath || "").trim()
  ) {
    throw new TypeError("Некорректный японский import payload.");
  }
  const deckParts = String(payload.deckPath).split("::").map((part) => part.trim());
  if (deckParts.some((part) => !part)) throw new RangeError("Некорректный путь японской колоды.");

  return inTransaction(() => {
    db.prepare(`
      INSERT INTO templates (ord, name, front, back, css) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(ord) DO UPDATE SET
        name = excluded.name,
        front = excluded.front,
        back = excluded.back,
        css = excluded.css
    `).run(
      JAPANESE_TEMPLATE.ord,
      JAPANESE_TEMPLATE.name,
      JAPANESE_TEMPLATE.front,
      JAPANESE_TEMPLATE.back,
      JAPANESE_TEMPLATE.css,
    );
    const deck = ensureDeckPath(deckParts);
    const findSource = db.prepare("SELECT id FROM notes WHERE source_guid = ?");
    const insertNote = db.prepare(`
      INSERT INTO notes (
        deck_id, source_guid, word, transcription, meaning_en, meaning_ru,
        sentence, audio, audio_meta, image, source, extra, synonyms, created_at,
        note_type, fields_json
      ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, '', ?, ?, ?)
    `);
    const insertCard = db.prepare(`
      INSERT INTO cards (
        note_id, template_ord, due, stability, difficulty, elapsed_days,
        scheduled_days, learning_steps, reps, lapses, state, last_review
      ) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, NULL)
    `);

    let imported = 0;
    let skipped = 0;
    const ordered = [...payload.notes].sort((left, right) =>
      Number(left.sourceOrder || 0) - Number(right.sourceOrder || 0),
    );
    for (const [index, item] of ordered.entries()) {
      const fields = normalizedJapaneseFields(item?.fields);
      const sourceGuid = `kaishi:${String(item?.sourceGuid || "").trim()}`;
      if (sourceGuid === "kaishi:") throw new RangeError("У японской заметки отсутствует GUID.");
      if (findSource.get(sourceGuid)) {
        skipped += 1;
        continue;
      }
      const createdAt = new Date(now.getTime() + index).toISOString();
      const result = insertNote.run(
        deck.id,
        sourceGuid,
        fields.Expression,
        fields.ExpressionReading,
        fields.MainDefinition,
        fields.Sentence,
        fields.ExpressionAudio,
        JSON.stringify({ status: "imported", provider: "Kaishi 1.5k", version: "2.4.2" }),
        fields.Picture,
        "Kaishi 1.5k v2.4.2",
        fields.Notes,
        createdAt,
        JAPANESE_NOTE_TYPE,
        JSON.stringify(fields),
      );
      insertCard.run(Number(result.lastInsertRowid), JAPANESE_TEMPLATE_ORD, createdAt);
      imported += 1;
    }
    return { deck, imported, skipped, cardsCreated: imported, templateOrd: JAPANESE_TEMPLATE_ORD };
  });
}

export function importEnglishVocabularyPayload(payload, { now = new Date() } = {}) {
  if (
    payload?.format !== 1
    || payload?.noteType !== "english_context"
    || !Array.isArray(payload.notes)
    || !String(payload.deckPath || "").trim()
  ) {
    throw new TypeError("Некорректный English Vocabulary import payload.");
  }
  if (templateCount() !== 3) throw new Error("Три шаблона Context Card ещё не установлены.");
  const deckParts = String(payload.deckPath).split("::").map((part) => part.trim());
  if (deckParts.some((part) => !part)) throw new RangeError("Некорректный путь English Vocabulary.");
  const sourceNamespace = String(payload.sourceNamespace || "4000eew").trim().toLocaleLowerCase("en-US");
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(sourceNamespace)) {
    throw new RangeError("Некорректный namespace English Vocabulary.");
  }
  const requestedLimit = payload.dailyNewLimit === undefined ? 10 : Number(payload.dailyNewLimit);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 0 || requestedLimit > 1000) {
    throw new RangeError("Некорректный дневной лимит English Vocabulary.");
  }

  return inTransaction(() => {
    const existingDeck = db.prepare("SELECT id FROM decks WHERE name = ?").get(deckParts.join("::"));
    const deck = ensureDeckPath(deckParts);
    if (!existingDeck || Object.hasOwn(payload, "dailyNewLimit")) {
      db.prepare("UPDATE decks SET daily_new_limit = ? WHERE id = ?").run(requestedLimit, deck.id);
    }

    const findSource = db.prepare("SELECT id FROM notes WHERE source_guid = ?");
    const insertNote = db.prepare(`
      INSERT INTO notes (
        deck_id, source_guid, word, transcription, meaning_en, meaning_ru,
        sentence, audio, audio_meta, image, source, extra, synonyms, created_at,
        note_type, fields_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'english_context', ?)
    `);
    const insertCard = db.prepare(`
      INSERT INTO cards (
        note_id, template_ord, due, stability, difficulty, elapsed_days,
        scheduled_days, learning_steps, reps, lapses, state, last_review
      ) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, NULL)
    `);

    let imported = 0;
    let skipped = 0;
    const ordered = [...payload.notes].sort((left, right) =>
      Number(left.sourceOrder || 0) - Number(right.sourceOrder || 0),
    );
    for (const [index, item] of ordered.entries()) {
      const sourceGuid = `${sourceNamespace}:${String(item?.sourceGuid || "").trim()}`;
      if (sourceGuid === `${sourceNamespace}:`) throw new RangeError("У English Vocabulary заметки отсутствует GUID.");
      if (findSource.get(sourceGuid)) {
        skipped += 1;
        continue;
      }
      const fields = normalizedEnglishVocabularyFields(item?.fields);
      assertReviewedVocabulary(fields);
      const createdAt = new Date(now.getTime() + index).toISOString();
      const result = insertNote.run(
        deck.id,
        sourceGuid,
        fields.word,
        fields.transcription,
        fields.meaning_en,
        fields.meaning_ru,
        fields.sentence,
        fields.audio,
        fields.audio_meta,
        fields.image,
        fields.source,
        fields.extra,
        fields.synonyms,
        createdAt,
        fields.fields_json,
      );
      const noteId = Number(result.lastInsertRowid);
      for (const templateOrd of ENGLISH_CARD_ORDS) insertCard.run(noteId, templateOrd, createdAt);
      imported += 1;
    }
    return {
      deck: getDeck(deck.id),
      imported,
      skipped,
      cardsCreated: imported * ENGLISH_CARD_ORDS.length,
      limits: { importedDeck: requestedLimit },
    };
  });
}

export function resetDatabaseForTests() {
  db.exec("DELETE FROM app_settings; DELETE FROM typing_review_receipts; DELETE FROM statistics_events; DELETE FROM review_log; DELETE FROM cards; DELETE FROM notes; DELETE FROM decks; DELETE FROM templates;");
}

function upgradeStoredTemplates() {
  // Обновляется только оформление японского типа, не его заметки или FSRS.
  const japanese=db.prepare("SELECT front,back,css FROM templates WHERE ord=?").get(JAPANESE_TEMPLATE.ord);
  if(japanese&&(japanese.front!==JAPANESE_TEMPLATE.front||japanese.back!==JAPANESE_TEMPLATE.back||japanese.css!==JAPANESE_TEMPLATE.css)) {
    db.prepare("UPDATE templates SET name=?,front=?,back=?,css=? WHERE ord=?").run(JAPANESE_TEMPLATE.name,JAPANESE_TEMPLATE.front,JAPANESE_TEMPLATE.back,JAPANESE_TEMPLATE.css,JAPANESE_TEMPLATE.ord);
  }
  const templates = db.prepare(
    "SELECT ord, name, front, back, css FROM templates WHERE ord IN (0, 1, 2)",
  ).all();
  if (!templates.length) return;
  const update = db.prepare("UPDATE templates SET front = ?, back = ?, css = ? WHERE ord = ?");
  inTransaction(() => {
    for (const originalTemplate of templates) {
      const template = withClozeHint(withAudioInfo(withRequiredImages(originalTemplate)));
      const css = withVocabularySourceStyles(withUsagePatternStyles(withPronunciationAudioStyles(withDictionaryStyles(originalTemplate.css))));
      if (
        template.front !== originalTemplate.front
        || template.back !== originalTemplate.back
        || css !== originalTemplate.css
      ) {
        update.run(template.front, template.back, css, template.ord);
      }
    }
  });
}

function withClozeHint(template) {
  if (Number(template.ord) !== 0 || String(template.front).includes(CLOZE_HINT_V2_MARKER)) return template;
  const original = String(template.front ?? "");
  const hint = `<div class="hint-def">${CLOZE_HINT_V2_MARKER}{{#HintEN}}{{HintEN}}{{/HintEN}}{{^HintEN}}{{MeaningEN}}{{/HintEN}}</div>`;
  const front = original.replace(/<div class=["']hint-def["']>\s*{{MeaningEN}}\s*<\/div>/i, hint);
  return { ...template, front };
}

function ensureDeckSettingsColumns() {
  const columns = db.prepare("PRAGMA table_info(decks)").all().map((column) => column.name);
  if (!columns.includes("daily_new_limit")) {
    db.exec("ALTER TABLE decks ADD COLUMN daily_new_limit INTEGER NOT NULL DEFAULT 10");
  }
}

function ensureNoteAudioMetadataColumn() {
  const columns = db.prepare("PRAGMA table_info(notes)").all().map((column) => column.name);
  if (!columns.includes("audio_meta")) {
    db.exec("ALTER TABLE notes ADD COLUMN audio_meta TEXT NOT NULL DEFAULT ''");
  }
}

function ensureNoteCustomFieldsColumns() {
  const columns = db.prepare("PRAGMA table_info(notes)").all().map((column) => column.name);
  if (!columns.includes("note_type")) {
    db.exec("ALTER TABLE notes ADD COLUMN note_type TEXT NOT NULL DEFAULT 'english_context'");
  }
  if (!columns.includes("fields_json")) {
    db.exec("ALTER TABLE notes ADD COLUMN fields_json TEXT NOT NULL DEFAULT '{}'");
  }
}

function ensureDeckHierarchyRows() {
  const names = db.prepare("SELECT name FROM decks ORDER BY name").all().map((deck) => deck.name);
  if (!names.some((name) => name.includes("::"))) return;
  inTransaction(() => {
    for (const name of names) ensureDeckPath(name.split("::").map((part) => part.trim()));
  });
}

function ensureDeckPath(parts) {
  const find = db.prepare("SELECT id, name, daily_new_limit FROM decks WHERE name = ? COLLATE NOCASE");
  const insert = db.prepare("INSERT INTO decks (name, created_at) VALUES (?, ?)");
  let current;
  for (let depth = 1; depth <= parts.length; depth += 1) {
    const path = parts.slice(0, depth).join("::");
    current = find.get(path);
    if (!current) {
      const result = insert.run(path, new Date().toISOString());
      current = getDeck(Number(result.lastInsertRowid));
    }
  }
  return current;
}

function deckScopeIds(deckId) {
  const deck = getDeck(deckId);
  if (!deck) return [];
  return db.prepare("SELECT id, name FROM decks ORDER BY name").all()
    .filter((candidate) => isDeckInBranch(deck.name, candidate.name))
    .map((candidate) => candidate.id);
}

function isDeckInBranch(parentName, candidateName) {
  const parent = parentName.toLocaleLowerCase();
  const candidate = candidateName.toLocaleLowerCase();
  return candidate === parent || candidate.startsWith(`${parent}::`);
}

function parentDeckName(name) {
  const separator = name.lastIndexOf("::");
  return separator < 0 ? "" : name.slice(0, separator);
}

function deckDisplayName(name) {
  return name.split("::").at(-1);
}

function deckDepth(name) {
  return name.split("::").length - 1;
}

function withRequiredImages(template) {
  let front = String(template.front ?? "");
  let back = String(template.back ?? "");
  if (Number(template.ord) === 1 && !front.includes("{{Image}}")) {
    front = `${front.trimEnd()}\n${IMAGE_TEMPLATE_BLOCK}`;
  }
  if (!back.includes("{{Image}}")) {
    back = `${back.trimEnd()}\n${IMAGE_TEMPLATE_BLOCK}`;
  }
  return { ...template, front, back };
}

function withAudioInfo(template) {
  const add = (value) => {
    const original = String(value ?? "");
    if (original.includes("{{AudioInfo}}") || !original.includes("{{Audio}}")) return original;
    return original.replace(/{{\/Audio}}/, `{{/Audio}}\n${AUDIO_INFO_TEMPLATE_BLOCK}`);
  };
  return { ...template, front: add(template.front), back: add(template.back) };
}

function withDictionaryStyles(css) {
  const original = String(css ?? "");
  if (original.includes(DICTIONARY_STYLE_MARKER)) return original;
  return `${original.trimEnd()}\n\n${DICTIONARY_CARD_CSS}`;
}

function withPronunciationAudioStyles(css) {
  const original = String(css ?? "");
  if (original.includes(PRONUNCIATION_AUDIO_STYLE_MARKER)) return original;
  return `${original.trimEnd()}\n\n${PRONUNCIATION_AUDIO_CSS}`;
}

function withUsagePatternStyles(css) {
  const original = String(css ?? "");
  if (original.includes(USAGE_PATTERN_STYLE_MARKER)) return original;
  return `${original.trimEnd()}\n\n${USAGE_PATTERN_CSS}`;
}

function withVocabularySourceStyles(css) {
  const original = String(css ?? "");
  if (original.includes(VOCABULARY_SOURCE_STYLE_MARKER)) return original;
  return `${original.trimEnd()}\n\n${VOCABULARY_SOURCE_CSS}`;
}

function normalizedJapaneseFields(fields) {
  const source = fields && typeof fields === "object" ? fields : {};
  const normalized = Object.fromEntries(JAPANESE_FIELD_NAMES.map((name) => {
    const value = String(source[name] ?? "").trim();
    if (value.length > 100_000) throw new RangeError(`Японское поле ${name} слишком длинное.`);
    return [name, value];
  }));
  if (!normalized.Expression.replace(/<[^>]*>/g, "").trim()) {
    throw new RangeError("В японской заметке отсутствует Expression.");
  }
  return normalized;
}

function normalizedEnglishVocabularyFields(fields) {
  const source = fields && typeof fields === "object" ? fields : {};
  const names = [
    "word", "transcription", "meaning_en", "meaning_ru", "sentence", "audio",
    "audio_meta", "image", "source", "extra", "synonyms", "fields_json",
  ];
  const normalized = Object.fromEntries(names.map((name) => {
    const value = String(source[name] ?? "").trim();
    if (value.length > 250_000) throw new RangeError(`English Vocabulary поле ${name} слишком длинное.`);
    return [name, value];
  }));
  if (!normalized.word || !normalized.meaning_en || !normalized.meaning_ru || !normalized.sentence) {
    throw new RangeError("English Vocabulary требует word, оба значения и sentence.");
  }
  try {
    const parsed = JSON.parse(normalized.fields_json || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not object");
    normalized.fields_json = JSON.stringify(parsed);
  } catch {
    throw new RangeError("English Vocabulary fields_json должен быть JSON-объектом.");
  }
  return normalized;
}

function synchronizeJapaneseFields(storedJson, values, changedFields) {
  let parsed;
  try {
    parsed = JSON.parse(String(storedJson || "{}"));
  } catch {
    parsed = {};
  }
  const fields = normalizedJapaneseFields(parsed);
  if (Object.hasOwn(changedFields, "word")) {
    fields.Expression = values.word;
    fields.ExpressionFurigana = values.word;
  }
  if (Object.hasOwn(changedFields, "transcription")) fields.ExpressionReading = values.transcription;
  if (Object.hasOwn(changedFields, "meaning_en")) fields.MainDefinition = values.meaning_en;
  if (Object.hasOwn(changedFields, "sentence")) {
    fields.Sentence = values.sentence;
    fields.SentenceFurigana = values.sentence;
  }
  if (Object.hasOwn(changedFields, "extra")) fields.Notes = values.extra;
  return JSON.stringify(fields);
}

function inTransaction(callback) {
  const nested = transactionDepth > 0;
  const savepoint = `memory_loop_${transactionDepth}`;
  db.exec(nested ? `SAVEPOINT ${savepoint}` : "BEGIN IMMEDIATE");
  transactionDepth++;
  try {
    const result = callback();
    db.exec(nested ? `RELEASE ${savepoint}` : "COMMIT");
    return result;
  } catch (error) {
    if (nested) db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
    else db.exec("ROLLBACK");
    throw error;
  } finally { transactionDepth--; }
}

// Общая транзакция нужна для атомарной записи заметки и результата задания.
export {inTransaction as withDatabaseTransaction};
