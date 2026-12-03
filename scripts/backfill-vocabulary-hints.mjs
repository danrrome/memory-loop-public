import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import OpenAI, { toFile } from "openai";
import { responseOutputText } from "../src/english-vocabulary.mjs";
import { validateVocabularyHint, vocabularyHintBatchLine } from "../src/vocabulary-hint.mjs";

const projectRoot = resolve(import.meta.dirname, "..");
const dataRoot = resolve(process.env.SRS_DATA_DIR || resolve(projectRoot, "data"));
const workRoot = resolve(dataRoot, "import-work", "english-vocabulary-hints");
const statePath = resolve(workRoot, "state.json");
const sourcePath = resolve(workRoot, "source.json");
const requestsPath = resolve(workRoot, "requests.jsonl");
const outputPath = resolve(workRoot, "output.jsonl");
const errorsPath = resolve(workRoot, "errors.jsonl");
const repairsPath = resolve(workRoot, "repairs.json");
const hintsPath = resolve(workRoot, "hints.json");
const failuresPath = resolve(workRoot, "failures.json");
const model = process.env.OPENAI_MODEL || "gpt-5.4-mini";
const command = process.argv[2] || "state";

if (command === "prepare") await prepare();
else if (command === "submit") await submit();
else if (command === "status") await status();
else if (command === "finalize") finalize();
else if (command === "repair") await repair();
else if (command === "apply") await applyHints();
else if (command === "auto") await automaticRun();
else if (command === "state") console.log(JSON.stringify(readState(), null, 2));
else throw new RangeError("Команда: prepare, submit, status, finalize, repair, apply, auto или state.");

async function prepare() {
  if (existsSync(statePath)) throw new Error("Vocabulary hint work уже существует; используйте state/status.");
  const { db } = await import("../src/database.mjs");
  const rows = db.prepare(`
    SELECT n.id, n.word, n.meaning_en, n.fields_json
    FROM notes n
    JOIN decks d ON d.id = n.deck_id
    WHERE d.name = 'English::Vocabulary'
    ORDER BY n.id
  `).all();
  if (!rows.length) throw new Error("Колода English::Vocabulary пуста.");
  const notes = rows.map((row) => {
    const custom = parseObject(row.fields_json);
    return {
      id: Number(row.id),
      word: String(row.word),
      meaningEn: String(row.meaning_en),
      partOfSpeech: String(custom.PartOfSpeech || ""),
    };
  });
  const lines = notes.map((note, index) => JSON.stringify(vocabularyHintBatchLine(note, index, model)));
  mkdirSync(workRoot, { recursive: true });
  writeFileSync(sourcePath, JSON.stringify({ format: 1, deck: "English::Vocabulary", notes }), "utf8");
  writeFileSync(requestsPath, `${lines.join("\n")}\n`, "utf8");
  const requestBytes = statSync(requestsPath).size;
  if (lines.length > 50_000 || requestBytes > 200 * 1024 * 1024) {
    throw new Error("Batch превышает официальный лимит 50000 запросов или 200 MB.");
  }
  writeState({
    format: 1,
    phase: "prepared",
    model,
    preparedAt: new Date().toISOString(),
    noteCount: notes.length,
    sourceSha256: sha256(sourcePath),
    requestCount: lines.length,
    requestBytes,
  });
  console.log(JSON.stringify(readState(), null, 2));
}

async function submit() {
  requireApiKey();
  const state = readState();
  if (state.phase !== "prepared") throw new Error("Сначала выполните prepare.");
  const client = clientForApi();
  const inputFile = await client.files.create({
    file: await toFile(readFileSync(requestsPath), "memory-loop-vocabulary-hints.jsonl"),
    purpose: "batch",
  });
  const batch = await client.batches.create({
    input_file_id: inputFile.id,
    endpoint: "/v1/responses",
    completion_window: "24h",
    metadata: { project: "memory-loop", task: "english-vocabulary-hints" },
  });
  writeState({
    ...state,
    phase: "processing",
    inputFileId: inputFile.id,
    batchId: batch.id,
    batchStatus: batch.status,
    submittedAt: new Date().toISOString(),
  });
  printBatch(batch);
}

async function status() {
  requireApiKey();
  const state = readState();
  if (!state.batchId) throw new Error("Batch ещё не отправлен.");
  const client = clientForApi();
  const batch = await client.batches.retrieve(state.batchId);
  if (["failed", "expired", "cancelled"].includes(batch.status)) {
    writeState({
      ...state,
      phase: "failed",
      batchStatus: batch.status,
      requestCounts: batch.request_counts || null,
      checkedAt: new Date().toISOString(),
    });
    throw new Error(`Vocabulary hint Batch завершился со статусом ${batch.status}; база не изменена.`);
  }
  if (batch.output_file_id && !existsSync(outputPath)) {
    writeFileSync(outputPath, await fileContent(client, batch.output_file_id));
  }
  if (batch.error_file_id && !existsSync(errorsPath)) {
    writeFileSync(errorsPath, await fileContent(client, batch.error_file_id));
  }
  writeState({
    ...state,
    phase: batch.status === "completed" ? "completed" : "processing",
    batchStatus: batch.status,
    requestCounts: batch.request_counts || null,
    usage: batch.usage || null,
    outputFileId: batch.output_file_id || null,
    errorFileId: batch.error_file_id || null,
    checkedAt: new Date().toISOString(),
  });
  printBatch(batch);
}

function finalize() {
  const state = readState();
  if (state.phase !== "completed" || !existsSync(outputPath)) throw new Error("Batch ещё не завершён.");
  const source = readSource();
  const outputs = readOutputs();
  const repairs = existsSync(repairsPath) ? parseObject(readFileSync(repairsPath, "utf8")) : {};
  const hints = [];
  const failures = [];
  for (const [index, note] of source.notes.entries()) {
    const customId = `vocabulary-hint-${index}`;
    try {
      const candidate = repairs[customId]?.hint_en || outputs.get(customId)?.hint_en;
      hints.push({ id: note.id, word: note.word, meaningEn: note.meaningEn, hintEn: validateVocabularyHint(note, candidate) });
    } catch (error) {
      failures.push({ index, customId, id: note.id, word: note.word, error: error.message });
    }
  }
  writeFileSync(failuresPath, JSON.stringify(failures, null, 2), "utf8");
  if (failures.length) throw new Error(`Не прошли проверку ${failures.length} подсказок; база не изменена.`);
  writeFileSync(hintsPath, JSON.stringify({ format: 1, notes: hints }), "utf8");
  writeState({ ...state, phase: "finalized", finalizedAt: new Date().toISOString(), finalizedHints: hints.length, hintsSha256: sha256(hintsPath) });
  console.log(JSON.stringify(readState(), null, 2));
}

async function repair() {
  requireApiKey();
  const state = readState();
  if (!existsSync(failuresPath)) throw new Error("Сначала выполните finalize, чтобы получить failures.json.");
  const source = readSource();
  const failures = JSON.parse(readFileSync(failuresPath, "utf8"));
  const repairs = existsSync(repairsPath) ? parseObject(readFileSync(repairsPath, "utf8")) : {};
  const client = clientForApi();
  for (const failure of failures) {
    const note = source.notes[failure.index];
    let lastError = failure.error;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const line = vocabularyHintBatchLine(note, failure.index, state.model);
      line.body.input[0].content[0].text += `\nPrevious result was rejected: ${lastError}. Write a different valid clue.`;
      const response = await client.responses.create(line.body);
      try {
        const parsed = JSON.parse(response.output_text || "{}");
        const hint = validateVocabularyHint(note, parsed.hint_en);
        repairs[failure.customId] = { hint_en: hint };
        writeFileSync(repairsPath, JSON.stringify(repairs, null, 2), "utf8");
        console.log(JSON.stringify({ event: "repair", word: note.word, attempt, hint }));
        lastError = "";
        break;
      } catch (error) {
        lastError = error.message;
      }
    }
    if (lastError) throw new Error(`${note.word}: repair не прошёл — ${lastError}`);
  }
  console.log(JSON.stringify({ event: "complete", repaired: failures.length }));
}

async function applyHints() {
  const state = readState();
  if (state.phase !== "finalized" || !existsSync(hintsPath)) throw new Error("Сначала нужен успешный finalize.");
  const payload = JSON.parse(readFileSync(hintsPath, "utf8"));
  if (payload.notes.length !== state.noteCount) throw new Error("Набор подсказок неполный.");
  const { db } = await import("../src/database.mjs");
  const before = protectedState(db);
  const select = db.prepare("SELECT word, meaning_en, fields_json FROM notes WHERE id = ? AND deck_id = (SELECT id FROM decks WHERE name = 'English::Vocabulary')");
  const update = db.prepare("UPDATE notes SET fields_json = ? WHERE id = ?");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const item of payload.notes) {
      const current = select.get(item.id);
      if (!current || current.word !== item.word || current.meaning_en !== item.meaningEn) {
        throw new Error(`${item.word}: заметка изменилась после prepare; применение остановлено.`);
      }
      const custom = parseObject(current.fields_json);
      custom.HintEN = validateVocabularyHint({ word: item.word }, item.hintEn);
      update.run(JSON.stringify(custom), item.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const after = protectedState(db);
  for (const key of ["coreNotes", "cards", "reviews", "reviewCount"]) {
    if (before[key] !== after[key]) throw new Error(`Защищённые данные изменились: ${key}`);
  }
  const count = Number(db.prepare(`
    SELECT COUNT(*) AS count FROM notes n JOIN decks d ON d.id = n.deck_id
    WHERE d.name = 'English::Vocabulary' AND json_extract(n.fields_json, '$.HintEN') <> ''
  `).get().count);
  if (count !== state.noteCount) throw new Error(`В базе только ${count}/${state.noteCount} подсказок.`);
  writeState({ ...state, phase: "applied", appliedAt: new Date().toISOString(), appliedHints: count, protectedStateUnchanged: true });
  console.log(JSON.stringify(readState(), null, 2));
}

async function automaticRun() {
  requireApiKey();
  for (;;) {
    const state = readState();
    if (state.phase === "prepared") await submit();
    else if (state.phase === "processing") {
      await status();
      if (readState().phase === "processing") await delay(60_000);
    } else if (state.phase === "completed") {
      finalize();
    } else if (state.phase === "finalized") {
      await applyHints();
      return;
    } else if (state.phase === "applied") return;
    else throw new Error(`Неожиданная фаза ${state.phase}.`);
  }
}

function readOutputs() {
  const values = new Map();
  for (const line of readFileSync(outputPath, "utf8").split(/\r?\n/).filter(Boolean)) {
    const item = JSON.parse(line);
    if (item?.response?.status_code !== 200) continue;
    const text = responseOutputText(item.response.body);
    if (text) values.set(item.custom_id, JSON.parse(text));
  }
  return values;
}

function protectedState(db) {
  return {
    coreNotes: fingerprint(db, `SELECT id, deck_id, source_guid, word, transcription, meaning_en, meaning_ru, sentence, audio, audio_meta, image, source, extra, synonyms, created_at, note_type FROM notes ORDER BY id`),
    cards: fingerprint(db, "SELECT * FROM cards ORDER BY id"),
    reviews: fingerprint(db, "SELECT * FROM review_log ORDER BY id"),
    reviewCount: Number(db.prepare("SELECT COUNT(*) AS count FROM review_log").get().count),
  };
}

function fingerprint(db, sql) {
  return createHash("sha256").update(JSON.stringify(db.prepare(sql).all())).digest("hex");
}

function readSource() {
  const source = JSON.parse(readFileSync(sourcePath, "utf8"));
  if (sha256(sourcePath) !== readState().sourceSha256) throw new Error("source.json изменён после prepare.");
  return source;
}

function readState() {
  return existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { phase: "not-prepared", workRoot };
}

function writeState(value) {
  mkdirSync(workRoot, { recursive: true });
  writeFileSync(statePath, JSON.stringify(value, null, 2), "utf8");
}

function parseObject(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function clientForApi() {
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

function requireApiKey() {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY не настроен.");
}

async function fileContent(client, fileId) {
  const response = await client.files.content(fileId);
  return Buffer.from(await response.arrayBuffer());
}

function printBatch(batch) {
  console.log(JSON.stringify({
    id: batch.id,
    status: batch.status,
    requestCounts: batch.request_counts || null,
    usage: batch.usage || null,
    outputReady: Boolean(batch.output_file_id),
    errorsReady: Boolean(batch.error_file_id),
  }, null, 2));
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function delay(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}
