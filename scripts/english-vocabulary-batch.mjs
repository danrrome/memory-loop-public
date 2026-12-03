import { createHash } from "node:crypto";
import {
  constants as fsConstants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import OpenAI, { toFile } from "openai";
import {
  finalizeVocabularyNote,
  prepareVocabularyNote,
  responseOutputText,
  vocabularyBatchLine,
} from "../src/english-vocabulary.mjs";

import { prepareEnglishImportPayload } from "../src/english-import-quality.mjs";

const projectRoot = resolve(import.meta.dirname, "..");
const dataRoot = resolve(process.env.SRS_DATA_DIR || resolve(projectRoot, "data"));
const workRoot = resolve(dataRoot, "import-work", "english-vocabulary");
const statePath = resolve(workRoot, "state.json");
const sourcePayloadPath = resolve(workRoot, "source.json");
const stagedMediaPath = resolve(workRoot, "media");
const requestsPath = resolve(workRoot, "requests.jsonl");
const outputPath = resolve(workRoot, "output.jsonl");
const errorsPath = resolve(workRoot, "errors.jsonl");
const enrichedPath = resolve(workRoot, "enriched.json");
const repairsPath = resolve(workRoot, "translation-repairs.json");
const packagePath = resolve(projectRoot, "resources/imports/4000-Essential-English-Words-front-back.apkg");
const selectedPath = resolve(projectRoot, "english_words_selected.txt");
const chunkSize = 500;
const command = process.argv[2] || "state";
const model = process.env.OPENAI_MODEL || "gpt-5.4-mini";

if (command === "prepare") prepare();
else if (command === "split") splitPreparedBatch();
else if (command === "submit") await submit();
else if (command === "status") await status();
else if (command === "finalize") finalize();
else if (command === "import") await importPrepared();
else if (command === "repair") await repairTranslations();
else if (command === "auto") await automaticRun();
else if (command === "state") console.log(JSON.stringify(readState(), null, 2));
else throw new RangeError("Команда: prepare, split, submit, status, finalize, import, repair, auto или state.");

function prepare() {
  if (!existsSync(packagePath) || !existsSync(selectedPath)) {
    throw new Error("Отсутствует исходный APKG или english_words_selected.txt.");
  }
  if (existsSync(statePath)) {
    throw new Error("Import work уже существует. Используйте state/status или удалите его вручную после проверки.");
  }
  mkdirSync(workRoot, { recursive: true });
  const extraction = spawnSync("python3", [
    resolve(projectRoot, "scripts/extract-english-vocabulary-apkg.py"),
    packagePath,
    selectedPath,
    sourcePayloadPath,
    stagedMediaPath,
  ], { cwd: projectRoot, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
  if (extraction.status !== 0) {
    throw new Error(extraction.stderr.trim() || extraction.stdout.trim() || "Ошибка извлечения APKG.");
  }
  const source = JSON.parse(readFileSync(sourcePayloadPath, "utf8"));
  const lines = source.notes.map((note, index) =>
    JSON.stringify(vocabularyBatchLine(note, index, model))
  );
  writeFileSync(requestsPath, `${lines.join("\n")}\n`, "utf8");
  const requestBytes = statSync(requestsPath).size;
  if (requestBytes > 200 * 1024 * 1024) throw new Error("Batch JSONL превышает лимит 200 MB.");
  const batches = writeRequestChunks(lines);
  writeState({
    format: 1,
    phase: "prepared",
    model,
    preparedAt: new Date().toISOString(),
    source: source.source,
    requestCount: source.notes.length,
    requestBytes,
    batches,
  });
  console.log(JSON.stringify(readState(), null, 2));
}

function splitPreparedBatch() {
  const state = readState();
  if (!existsSync(requestsPath)) throw new Error("Полный requests.jsonl не найден.");
  const lines = readFileSync(requestsPath, "utf8").split(/\r?\n/).filter(Boolean);
  const batches = writeRequestChunks(lines);
  writeState({
    ...state,
    phase: "prepared",
    previousFailedBatchId: state.batchStatus === "failed" ? state.batchId : state.previousFailedBatchId,
    batchId: null,
    batchStatus: null,
    inputFileId: null,
    batches,
  });
  console.log(JSON.stringify(readState(), null, 2));
}

async function submit() {
  requireApiKey();
  const state = readState();
  if (!Array.isArray(state.batches)) throw new Error("Сначала выполните prepare или split.");
  const activeCount = state.batches.filter((item) =>
    item.batchId && !["completed", "failed", "expired", "cancelled"].includes(item.status)
  ).length;
  if (activeCount >= 2) {
    throw new Error("Уже обрабатываются два chunks; сначала выполните status.");
  }
  const chunk = state.batches.find((item) => item.status === "prepared");
  if (!chunk) throw new Error("Нет подготовленного chunk для отправки.");
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const inputFile = await client.files.create({
    file: await toFile(readFileSync(resolve(workRoot, chunk.requestFile)), `memory-loop-english-vocabulary-${chunk.index}.jsonl`),
    purpose: "batch",
  });
  const batch = await client.batches.create({
    input_file_id: inputFile.id,
    endpoint: "/v1/responses",
    completion_window: "24h",
    metadata: {
      project: "memory-loop",
      task: `english-vocabulary-${chunk.index}`,
      selected_sha256: state.source.selectedSha256.slice(0, 32),
    },
  });
  const batches = state.batches.map((item) => item.index === chunk.index ? {
    ...item,
    inputFileId: inputFile.id,
    batchId: batch.id,
    status: batch.status,
    submittedAt: new Date().toISOString(),
  } : item);
  writeState({
    ...state,
    phase: "processing",
    batches,
  });
  printBatch(batch, chunk.index);
}

async function status() {
  requireApiKey();
  const state = readState();
  const chunk = state.batches?.find((item) => item.batchId && !["completed", "failed", "expired", "cancelled"].includes(item.status));
  if (!chunk) throw new Error("Нет активного chunk; выполните submit или finalize.");
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const batch = await client.batches.retrieve(chunk.batchId);
  const updatedChunk = {
    ...chunk,
    status: batch.status,
    requestCounts: batch.request_counts || null,
    usage: batch.usage || null,
    outputFileId: batch.output_file_id || null,
    errorFileId: batch.error_file_id || null,
    checkedAt: new Date().toISOString(),
  };
  const chunkOutputPath = resolve(workRoot, chunk.outputFile);
  const chunkErrorPath = resolve(workRoot, chunk.errorFile);
  if (batch.output_file_id && !existsSync(chunkOutputPath)) {
    writeFileSync(chunkOutputPath, await fileContent(client, batch.output_file_id));
  }
  if (batch.error_file_id && !existsSync(chunkErrorPath)) {
    writeFileSync(chunkErrorPath, await fileContent(client, batch.error_file_id));
  }
  const batches = state.batches.map((item) => item.index === chunk.index ? updatedChunk : item);
  const allCompleted = batches.every((item) => item.status === "completed");
  const next = {
    ...state,
    phase: allCompleted ? "completed" : "processing",
    batches,
  };
  writeState(next);
  printBatch(batch, chunk.index);
  console.log(JSON.stringify(batchSummary(batches), null, 2));
}

function finalize() {
  const state = readState();
  if (state.phase !== "completed" || !state.batches?.every((item) => item.status === "completed")) {
    throw new Error("Не все Batch chunks завершены.");
  }
  const source = JSON.parse(readFileSync(sourcePayloadPath, "utf8"));
  const responses = loadBatchResponses(state);
  const repairs = existsSync(repairsPath) ? JSON.parse(readFileSync(repairsPath, "utf8")) : {};
  const notes = [];
  const failures = [];
  for (const [index, note] of source.notes.entries()) {
    try {
      const customId = `vocabulary-${index}`;
      const response = responses.get(customId);
      if (!response) throw new Error("Нет успешного Batch-ответа.");
      notes.push(finalizeVocabularyNote(note, {
        ...response,
        translations: mergeTranslations(response.translations, repairs[customId]?.translations),
      }));
    } catch (error) {
      failures.push({ index, word: plainText(note.fields.Word), error: error.message });
    }
  }
  if (failures.length) {
    writeFileSync(resolve(workRoot, "finalize-failures.json"), JSON.stringify(failures, null, 2));
    throw new Error(`Не прошли финализацию ${failures.length} заметок; база не изменена.`);
  }
  const payload = {
    format: 1,
    noteType: "english_context",
    deckPath: "English::Vocabulary",
    source: { ...source.source, batchIds: state.batches.map((item) => item.batchId), model: state.model },
    notes,
  };
  writeFileSync(enrichedPath, JSON.stringify(payload), "utf8");
  writeState({
    ...state,
    phase: "finalized",
    finalizedAt: new Date().toISOString(),
    finalizedNotes: notes.length,
    enrichedSha256: fileSha256(enrichedPath),
  });
  console.log(JSON.stringify(readState(), null, 2));
}

async function repairTranslations() {
  requireApiKey();
  const state = readState();
  if (state.phase !== "completed") throw new Error("Repair доступен только после completed Batch.");
  const source = JSON.parse(readFileSync(sourcePayloadPath, "utf8"));
  const responses = loadBatchResponses(state);
  const repairs = existsSync(repairsPath) ? JSON.parse(readFileSync(repairsPath, "utf8")) : {};
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  let repaired = 0;

  for (const [index, note] of source.notes.entries()) {
    const customId = `vocabulary-${index}`;
    const response = responses.get(customId);
    if (!response) continue;
    const prepared = prepareVocabularyNote(note);
    const existing = mergeTranslations(response.translations, repairs[customId]?.translations);
    const present = new Set(existing.map((item) => item.sense_id));
    const missing = prepared.senses
      .filter((sense) => !present.has(sense.id))
      .map((sense) => ({ sense_id: sense.id, definition_en: sense.definitions[0] }));
    if (!missing.length) continue;

    const result = await client.responses.create({
      model: state.model,
      store: false,
      instructions: "Translate every supplied English definition naturally into Russian. Return every exact sense_id once. Do not omit IDs and do not add facts.",
      input: [{ role: "user", content: [{ type: "input_text", text: JSON.stringify(missing) }] }],
      text: {
        format: {
          type: "json_schema",
          name: "memory_loop_translation_repair",
          strict: true,
          schema: {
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
            },
            required: ["translations"],
            additionalProperties: false,
          },
        },
      },
      max_output_tokens: 1200,
    });
    const parsed = JSON.parse(result.output_text || "{}");
    const missingIds = new Set(missing.map((item) => item.sense_id));
    const translations = (parsed.translations || []).filter((item) =>
      missingIds.has(item?.sense_id) && String(item?.text_ru || "").trim()
    );
    if (new Set(translations.map((item) => item.sense_id)).size !== missing.length) {
      throw new Error(`${prepared.word}: repair не вернул все ${missing.length} переводов.`);
    }
    repairs[customId] = { translations };
    writeFileSync(repairsPath, JSON.stringify(repairs, null, 2), "utf8");
    repaired += 1;
    console.log(JSON.stringify({ event: "repair", index, word: prepared.word, translations: translations.length }));
  }
  console.log(JSON.stringify({ event: "complete", repaired, repairEntries: Object.keys(repairs).length }));
}

async function importPrepared() {
  const state = readState();
  if (state.phase !== "finalized" || !existsSync(enrichedPath)) {
    throw new Error("Сначала нужен успешный finalize.");
  }
  const database = await import("../src/database.mjs");
  const before = protectedState(database.db);
  const raw = JSON.parse(readFileSync(enrichedPath, "utf8"));
  const progressPath = resolve(workRoot, "quality-reviewed.json");
  const reviewed = existsSync(progressPath) ? JSON.parse(readFileSync(progressPath, "utf8")) : {};
  const payload = await prepareEnglishImportPayload(raw, {
    mediaDirectory: stagedMediaPath,
    preparedByGuid: new Map(Object.entries(reviewed)),
    alreadyImported: item => Boolean(database.findNoteBySourceGuid(`4000eew:${item.sourceGuid}`)),
    onPrepared: item => { reviewed[item.sourceGuid] = item; writeFileSync(progressPath, JSON.stringify(reviewed)); },
  });
  const copied = copyMediaTree(stagedMediaPath, database.MEDIA_DIR);
  const result = database.importEnglishVocabularyPayload(payload);
  const after = protectedState(database.db, before.maxNoteId, before.maxCardId);
  for (const key of ["cardsFingerprint", "notesFingerprint", "reviewCount", "reviewsFingerprint"]) {
    if (before[key] !== after[key]) throw new Error(`Существующие данные изменились: ${key}`);
  }
  writeState({
    ...state,
    phase: "imported",
    importedAt: new Date().toISOString(),
    importResult: result,
    media: copied,
    protectedExistingStateUnchanged: true,
  });
  console.log(JSON.stringify(readState(), null, 2));
}

async function automaticRun() {
  requireApiKey();
  for (;;) {
    const state = readState();
    if (state.phase === "imported") return;
    if (state.batches?.some((item) => ["failed", "expired", "cancelled"].includes(item.status))) {
      throw new Error("Один из Batch chunks завершился ошибкой; автоматический импорт остановлен.");
    }
    if (state.batches?.every((item) => item.status === "completed")) {
      finalize();
      await importPrepared();
      return;
    }
    const activeCount = state.batches?.filter((item) =>
      item.batchId && !["completed", "failed", "expired", "cancelled"].includes(item.status)
    ).length || 0;
    const hasPrepared = state.batches?.some((item) => item.status === "prepared");
    if (hasPrepared && activeCount < 2) {
      await submit();
      continue;
    }
    if (activeCount) {
      await status();
      const refreshed = readState();
      const stillActive = refreshed.batches?.some((item) =>
        item.batchId && !["completed", "failed", "expired", "cancelled"].includes(item.status)
      );
      if (stillActive) await delay(60_000);
    } else throw new Error("Нет активного или подготовленного Batch chunk.");
  }
}

function protectedState(db, maxNoteId = null, maxCardId = null) {
  const noteBoundary = maxNoteId ?? Number(db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM notes").get().id);
  const cardBoundary = maxCardId ?? Number(db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM cards").get().id);
  return {
    maxNoteId: noteBoundary,
    maxCardId: cardBoundary,
    reviewCount: Number(db.prepare("SELECT COUNT(*) AS count FROM review_log").get().count),
    cardsFingerprint: fingerprint(db, `
      SELECT id, note_id, template_ord, due, stability, difficulty, elapsed_days,
             scheduled_days, learning_steps, reps, lapses, state, last_review
      FROM cards WHERE id <= ? ORDER BY id
    `, cardBoundary),
    notesFingerprint: fingerprint(db, `
      SELECT id, deck_id, source_guid, word, transcription, meaning_en, meaning_ru,
             sentence, audio, audio_meta, image, source, extra, synonyms, created_at,
             note_type, fields_json
      FROM notes WHERE id <= ? ORDER BY id
    `, noteBoundary),
    reviewsFingerprint: fingerprint(db, "SELECT * FROM review_log ORDER BY id"),
  };
}

function copyMediaTree(sourceRoot, destinationRoot) {
  let copied = 0;
  let reused = 0;
  for (const source of walkFiles(sourceRoot)) {
    const relativePath = relative(sourceRoot, source);
    const destination = resolve(destinationRoot, relativePath);
    if (!relativePath || relativePath.startsWith("..") || !destination.startsWith(resolve(destinationRoot) + sep)) {
      throw new Error(`Небезопасный media path: ${relativePath}`);
    }
    mkdirSync(dirname(destination), { recursive: true });
    if (existsSync(destination)) {
      if (fileSha256(source) !== fileSha256(destination)) throw new Error(`Media collision: ${relativePath}`);
      reused += 1;
    } else {
      copyFileSync(source, destination, fsConstants.COPYFILE_EXCL);
      copied += 1;
    }
  }
  return { copied, reused };
}

function walkFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? walkFiles(path) : entry.isFile() ? [path] : [];
  });
}

async function fileContent(client, fileId) {
  const response = await client.files.content(fileId);
  return Buffer.from(await response.arrayBuffer());
}

function requireApiKey() {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY не настроен.");
}

function readState() {
  if (!existsSync(statePath)) return { phase: "not-prepared", workRoot };
  return JSON.parse(readFileSync(statePath, "utf8"));
}

function writeState(value) {
  mkdirSync(workRoot, { recursive: true });
  writeFileSync(statePath, JSON.stringify(value, null, 2), "utf8");
}

function printBatch(batch, chunkIndex = null) {
  console.log(JSON.stringify({
    chunk: chunkIndex,
    id: batch.id,
    status: batch.status,
    requestCounts: batch.request_counts || null,
    usage: batch.usage || null,
    outputReady: Boolean(batch.output_file_id),
    errorsReady: Boolean(batch.error_file_id),
  }, null, 2));
}

function writeRequestChunks(lines) {
  const batches = [];
  for (let start = 0, index = 0; start < lines.length; start += chunkSize, index += 1) {
    const selected = lines.slice(start, start + chunkSize);
    const requestFile = `requests-${String(index).padStart(3, "0")}.jsonl`;
    const outputFile = `output-${String(index).padStart(3, "0")}.jsonl`;
    const errorFile = `errors-${String(index).padStart(3, "0")}.jsonl`;
    writeFileSync(resolve(workRoot, requestFile), `${selected.join("\n")}\n`, "utf8");
    batches.push({ index, start, count: selected.length, requestFile, outputFile, errorFile, status: "prepared" });
  }
  return batches;
}

function batchSummary(batches) {
  return {
    chunks: batches.length,
    completedChunks: batches.filter((item) => item.status === "completed").length,
    preparedChunks: batches.filter((item) => item.status === "prepared").length,
    failedChunks: batches.filter((item) => item.status === "failed").length,
    completedRequests: batches.reduce((sum, item) => sum + Number(item.requestCounts?.completed || 0), 0),
    failedRequests: batches.reduce((sum, item) => sum + Number(item.requestCounts?.failed || 0), 0),
    totalRequests: batches.reduce((sum, item) => sum + item.count, 0),
  };
}

function loadBatchResponses(state) {
  const responses = new Map();
  for (const chunk of state.batches || []) {
    const chunkOutput = resolve(workRoot, chunk.outputFile);
    if (!existsSync(chunkOutput)) throw new Error(`Нет output для chunk ${chunk.index}.`);
    for (const line of readFileSync(chunkOutput, "utf8").split(/\r?\n/).filter(Boolean)) {
      const item = JSON.parse(line);
      if (item?.response?.status_code !== 200) continue;
      const outputText = responseOutputText(item.response.body);
      if (outputText) responses.set(item.custom_id, JSON.parse(outputText));
    }
  }
  return responses;
}

function mergeTranslations(primary, repair) {
  const byId = new Map();
  for (const item of [...(primary || []), ...(repair || [])]) {
    if (item?.sense_id && String(item?.text_ru || "").trim()) byId.set(item.sense_id, item);
  }
  return [...byId.values()];
}

function fingerprint(db, sql, ...parameters) {
  return createHash("sha256")
    .update(JSON.stringify(db.prepare(sql).all(...parameters)))
    .digest("hex");
}

function fileSha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function plainText(value) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function delay(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}
