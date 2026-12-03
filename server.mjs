import {createNoteBatches} from './src/note-batches.mjs';
import {listInactiveNotes} from './src/inactive-notes.mjs';
import {createNoteQueue} from './src/note-queue.mjs';
import {normalizeNoteJob, prepareNoteCreation, commitNoteCreation} from './src/note-creation.mjs';
import {withDatabaseTransaction} from './src/database.mjs';
import { getAppSettings, updateAppSettings } from './src/app-settings.mjs';
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import {
  MEDIA_DIR,
  createDeck,
  createNote,
  deleteNote,
  db,
  getCard,
  getCardDetails,
  getDeck,
  getOlderDuplicateNotes,
  listDecks,
  listCards,
  nextDueCard,
  saveReview,
  submitTypingAnswer,
  templateCount,
  updateDeckSettings,
  updateNote,
} from "./src/database.mjs";
import { aiIsConfigured, configuredModel, enrichVocabularyNote } from "./src/ai.mjs";
import { reviewedNoteFields } from "./src/english-import-quality.mjs";
import { acquirePronunciationWithAiFallback } from "./src/ai-speech.mjs";
import {
  captureSourcePrompt,
  chooseCaptureSourceTitle,
} from "./src/capture-source.mjs";
import { mergeDictionaryDetails } from "./src/dictionary-details.mjs";
import {
  audioInfoForDisplay,
  cardSourceForDisplay,
  prepareCardExtraForDisplay,
} from "./src/card-display.mjs";
import { normalizeManualNoteFields } from "./src/manual-note.mjs";
import { ENGLISH_CARD_ORDS, TYPING_TEMPLATE_ORD, buildTypingCard, typingVersion, plainTypingText, typingPreviewCells } from "./src/typing-card.mjs";
import {
  audioMetadataJson,
  renderPronunciationAudioInfo,
} from "./src/pronunciation-audio.mjs";
import { configuredStudyTimeZone } from "./src/day-boundary.mjs";
import {
  EXTENSION_CLIENT_MARKER,
  corsOrigin,
  originIsTrusted,
} from "./src/origin-policy.mjs";
import { applyRating, fsrsCardToRow, previewRatings } from "./src/scheduler.mjs";
import { initializeJapaneseStudy, japaneseStudyFields } from "./src/japanese-study.mjs";
import { getStatistics, parseStatisticsQuery } from "./src/statistics.mjs";
import { createProductRuntimePool } from './src/product/runtime-role.mjs';
import { productAuthConfig } from "./src/product/auth/config.mjs";
import { createProductAuthService } from "./src/product/auth/service.mjs";
import { isNativeProductRequest } from "./src/product/auth/api.mjs";
import { handleProductApi } from './src/product/api.mjs';

await initializeJapaneseStudy();

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(ROOT, "public");
const HOST = process.env.SRS_HOST || "127.0.0.1";
const PORT = Number(process.env.SRS_PORT || 8765);
const MAX_BODY_BYTES = 20 * 1024 * 1024;
let productAuthPool = null;
let productAuthService = null;

function getProductAuthService() {
  if (productAuthService) return productAuthService;
  if (!process.env.PRODUCT_RUNTIME_DATABASE_URL || !process.env.SUPABASE_URL || !process.env.SUPABASE_PUBLISHABLE_KEY) return null;
  try {
    const config = productAuthConfig();
    productAuthPool = createProductRuntimePool();
    productAuthService = createProductAuthService({ pool: productAuthPool, config });
    return productAuthService;
  } catch {
    void productAuthPool?.end().catch(() => {});
    productAuthPool = null;
    return null;
  }
}

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".flac": "audio/flac",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
  ".ttf": "font/ttf",
};

mkdirSync(resolve(MEDIA_DIR, "captures"), { recursive: true });

let noteBatches;
const noteQueue=createNoteQueue({db,transaction:withDatabaseTransaction,prepare:(kind,payload)=>kind==='batch'?noteBatches.process(payload):prepareNoteCreation(kind,payload),
  commit:prepared=>{if(prepared.batchComplete)return prepared;const result=commitNoteCreation(prepared);return {noteId:result.note.id,word:result.note.word,cardsCreated:result.cardsCreated,warning:result.warning,inactive:result.inactive||false,draftId:result.draftId,reason:result.reason};},
  available:aiIsConfigured});
noteBatches=createNoteBatches({queue:noteQueue,shouldStop:()=>noteQueue.stopping()});
noteQueue.start();

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || `${HOST}:${PORT}`}`);
    const origin = String(request.headers.origin || "").trim();
    const isPreflight = request.method === "OPTIONS";
    const trustedOrigin = isNativeProductRequest(request, url) || originIsTrusted(origin, {
      extensionMarker: String(request.headers["x-memory-loop-extension"] || ""),
      isPreflight,
    });
    if (!trustedOrigin) throw httpError(403, "Источник запроса не разрешён.");
    setCorsHeaders(request, response);
    if (isPreflight) {
      response.writeHead(204);
      response.end();
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
      return;
    }
    if (url.pathname.startsWith("/media/")) {
      serveFile(response, MEDIA_DIR, decodeURIComponent(url.pathname.slice("/media/".length)));
      return;
    }
    const relativePath = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    serveFile(response, PUBLIC_DIR, relativePath, true);
  } catch (error) {
    const status = error.statusCode || (error instanceof RangeError ? 400 : 500);
    sendJson(response, status, { error: error.message || "Внутренняя ошибка." });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Memory Loop: http://${HOST}:${PORT}`);
  console.log(`AI: ${aiIsConfigured() ? `включён (${configuredModel()})` : "не настроен"}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(async () => {
      await noteQueue.stop();
      db.close();
      await productAuthPool?.end().catch(() => {});
      process.exit(0);
    });
  });
}

async function handleApi(request, response, url) {
  if (url.pathname.startsWith("/api/v1/")) {
    const service=url.pathname==='/api/v1/health'?null:getProductAuthService();
    const handled = await handleProductApi(request,response,url,{authService:service,pool:productAuthPool,mediaRoot:process.env.PRODUCT_MEDIA_ROOT,publicApiUrl:process.env.PRODUCT_PUBLIC_API_URL,noteSuggestions:{aiEnabled:process.env.PRODUCT_NOTE_AI_ENABLED==='true'&&aiIsConfigured(),enrich:enrichVocabularyNote}});
    if (!handled) throw httpError(404, "Маршрут не найден.");
    return;
  }
  if(request.method==='GET'&&url.pathname==='/api/inactive-notes'){
    const deckId=url.searchParams.has('deckId')?requiredInteger(url.searchParams.get('deckId'),'deckId'):null;
    sendJson(response,200,{notes:listInactiveNotes({deckId,query:String(url.searchParams.get('q')||'').slice(0,200)})});return;
  }
  if(url.pathname==='/api/note-batches'){
    if(request.method==='GET'){sendJson(response,200,{batches:noteBatches.list()});return;}
    if(request.method==='POST'){sendJson(response,201,{batch:noteBatches.create(await readJson(request))});return;}
  }
  const batchRoute=url.pathname.match(/^\/api\/note-batches\/([a-f0-9-]{36})(\/(?:images|start))?$/);
  if(batchRoute){
    const id=batchRoute[1],action=batchRoute[2];
    if(request.method==='GET'&&!action){sendJson(response,200,{batch:noteBatches.view(id)});return;}
    if(request.method==='POST'&&action==='/images'){sendJson(response,201,noteBatches.upload(id,await readJson(request)));return;}
    if(request.method==='POST'&&action==='/start'){sendJson(response,202,noteBatches.start(id,await readJson(request)));return;}
  }
  if (request.method === "GET" && url.pathname === "/api/note-jobs") {
    sendJson(response,200,{...noteQueue.list(),available:aiIsConfigured()});return;
  }
  if (request.method === "POST" && url.pathname === "/api/note-jobs") {
    const body=await readJson(request);
    const payload=normalizeNoteJob(body.kind,body.payload||{});
    const job=noteQueue.enqueue(body.requestId,body.kind,payload);
    sendJson(response,202,{job});return;
  }
  if (request.method === "POST" && url.pathname === "/api/note-jobs/resume") {
    sendJson(response,200,noteQueue.resume());return;
  }
  const jobMatch=url.pathname.match(/^\/api\/note-jobs\/([a-f0-9-]{36})(\/retry)?$/);
  if (jobMatch && request.method === "POST" && jobMatch[2]) {
    sendJson(response,200,{job:noteQueue.retry(jobMatch[1])});return;
  }
  if (jobMatch && request.method === "DELETE" && !jobMatch[2]) {
    const body=await readJson(request);if(body.confirm!==true)throw new RangeError('Требуется подтверждение.');
    sendJson(response,200,noteQueue.discard(jobMatch[1]));return;
  }
  if (jobMatch && request.method === "GET" && !jobMatch[2]) {
    const job=noteQueue.get(jobMatch[1]);if(!job)throw httpError(404,'Задание не найдено.');
    sendJson(response,200,{job});return;
  }
  if (request.method === "GET" && url.pathname === "/api/settings") {
    sendJson(response, 200, {settings:getAppSettings(db)});
    return;
  }
  if (request.method === "PUT" && url.pathname === "/api/settings") {
    const body = await readJson(request);
    sendJson(response, 200, {settings:updateAppSettings(db, body)});
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/stats") {
    const options = parseStatisticsQuery(url.searchParams);
    if (options.deckId !== null && !getDeck(options.deckId)) throw httpError(404, "Колода не найдена.");
    sendJson(response, 200, { statistics: getStatistics(db, options) });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, {
      ok: true,
      aiConfigured: aiIsConfigured(),
      aiModel: aiIsConfigured() ? configuredModel() : null,
      studyTimeZone: configuredStudyTimeZone(),
      templatesReady: templateCount() === 3,
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/decks") {
    sendJson(response, 200, { decks: listDecks() });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/decks") {
    const body = await readJson(request);
    const parentId = body.parentId === null || body.parentId === undefined || body.parentId === ""
      ? null
      : requiredInteger(body.parentId, "parentId");
    sendJson(response, 201, { deck: createDeck(body.name, { parentId }) });
    return;
  }

  const deckSettingsMatch = url.pathname.match(/^\/api\/decks\/(\d+)$/);
  if (request.method === "PUT" && deckSettingsMatch) {
    const body = await readJson(request);
    const deck = updateDeckSettings(Number(deckSettingsMatch[1]), {
      dailyNewLimit: body.dailyNewLimit,
    });
    if (!deck) throw httpError(404, "Колода не найдена.");
    sendJson(response, 200, { deck });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/cards") {
    const deckValue = url.searchParams.get("deckId");
    const deckId = deckValue ? requiredInteger(deckValue, "deckId") : null;
    if (deckId !== null && !getDeck(deckId)) throw httpError(404, "Колода не найдена.");
    const query = String(url.searchParams.get("q") ?? "").trim();
    if (query.length > 200) throw new RangeError("Поисковый запрос слишком длинный.");
    sendJson(response, 200, { cards: listCards({ deckId, query }) });
    return;
  }

  const cardDetailsMatch = url.pathname.match(/^\/api\/cards\/(\d+)$/);
  if (request.method === "GET" && cardDetailsMatch) {
    const card = getCardDetails(Number(cardDetailsMatch[1]));
    if (!card) throw httpError(404, "Карточка не найдена.");
    sendJson(response, 200, { card: publicCard(card), deck: getDeck(card.deck_id) });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/study/next") {
    const deckId = requiredInteger(url.searchParams.get("deckId"), "deckId");
    const deck = getDeck(deckId);
    if (!deck) throw httpError(404, "Колода не найдена.");
    const reviewedAt = new Date();
    const card = nextDueCard(deckId, reviewedAt, { includeTyping: url.searchParams.get("typing") === "1" });
    if (!card) {
      sendJson(response, 200, { deck, card: null });
      return;
    }
    sendJson(response, 200, {
      deck,
      card: publicCard(card),
      reviewedAt: reviewedAt.toISOString(),
      ratings: previewRatings(card, reviewedAt, getAppSettings(db)),
    });
    return;
  }

  const typingMatch = url.pathname.match(/^\/api\/cards\/(\d+)\/type-answer$/);
  if (request.method === "POST" && typingMatch) {
    const body = await readJson(request);
    sendJson(response, 200, submitTypingAnswer(Number(typingMatch[1]), body));
    return;
  }
  const reviewMatch = url.pathname.match(/^\/api\/cards\/(\d+)\/review$/);
  if (request.method === "POST" && reviewMatch) {
    const body = await readJson(request);
    const card = getCard(Number(reviewMatch[1]));
    if (!card) throw httpError(404, "Карточка не найдена.");
    if (card.template_ord === TYPING_TEMPLATE_ORD) throw httpError(409, "Для этой карточки введи ответ или нажми «Не знаю».");
    const rating = requiredInteger(body.rating, "rating");
    const answeredAt = new Date();
    const shownAt = body.reviewedAt ? new Date(body.reviewedAt) : answeredAt;
    if (Number.isNaN(shownAt.getTime())) throw new RangeError("Некорректное время ответа.");
    // Пауза после «Забыл» начинается при оценке, даже если вопрос был открыт давно.
    const reviewedAt = rating === 1 ? answeredAt : shownAt;
    const result = applyRating(card, rating, reviewedAt, getAppSettings(db));
    const cardAfter = fsrsCardToRow(result.card);
    saveReview(card, cardAfter, {
      rating,
      reviewed_at: reviewedAt.toISOString(),
      statistics_answered_at: new Date().toISOString(),
    });
    sendJson(response, 200, { ok: true, card: cardAfter });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/notes") {
    const body = await readJson(request);
    const deckId = requiredInteger(body.deckId, "deckId");
    if (!getDeck(deckId)) throw httpError(404, "Колода не найдена.");
    const result=commitNoteCreation(await prepareNoteCreation('manual',{...body,deckId}));
    sendJson(response,201,result);
    return;
  }

  const updateNoteMatch = url.pathname.match(/^\/api\/notes\/(\d+)$/);
  if (request.method === "PUT" && updateNoteMatch) {
    const body = await readJson(request);
    const deckId = Object.hasOwn(body, "deckId")
      ? requiredInteger(body.deckId, "deckId")
      : null;
    const note = updateNote(Number(updateNoteMatch[1]), body.fields || {}, { deckId });
    if (!note) throw httpError(404, "Заметка не найдена.");
    sendJson(response, 200, { note, cardsUpdated: note.note_type === "english_context" ? ENGLISH_CARD_ORDS.length : 1 });
    return;
  }

  if (request.method === "DELETE" && updateNoteMatch) {
    const body = await readJson(request);
    if (body.confirm !== true) {
      throw new RangeError("Удаление требует явного подтверждения.");
    }
    const result = deleteNote(Number(updateNoteMatch[1]));
    if (!result) throw httpError(404, "Заметка не найдена.");
    sendJson(response, 200, result);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/capture") {
    const body = await readJson(request);
    const deckId = requiredInteger(body.deckId, "deckId");
    if (!getDeck(deckId)) throw httpError(404, "Колода не найдена.");
    const payload=normalizeNoteJob('capture',{...body,deckId});
    const result=commitNoteCreation(await prepareNoteCreation('capture',payload));
    sendJson(response,201,result);
    return;
  }

  throw httpError(404, "Маршрут не найден.");
}

function publicCard(card) {
  const customFields = parseCustomFields(card.fields_json);
  const typing = card.template_ord === TYPING_TEMPLATE_ORD ? buildTypingCard(card) : null;
  const olderDuplicates = getOlderDuplicateNotes(card.note_id);
  const studyFields = card.note_type === "japanese_kiku"
    ? japaneseStudyFields(customFields,(word,reading)=>{
      const row=db.prepare("SELECT fields_json FROM notes WHERE note_type='japanese_kiku' AND word=? AND transcription=? LIMIT 1").get(word,reading);
      return row?parseCustomFields(row.fields_json):null;
    })
    : {};
  return {
    id: card.id,
    noteId: card.note_id,
    deckId: card.deck_id,
    noteType: card.note_type || "english_context",
    templateOrd: card.template_ord,
    templateName: card.template_name,
    frontTemplate: card.front_template,
    backTemplate: card.back_template,
    css: card.template_css,
    typing: typing ? { groups: typing.groups, cellCount: typing.cellCount, version: typingVersion(card) } : null,
    fields: {
      Word: card.word,
      Transcription: card.transcription,
      MeaningEN: card.meaning_en,
      MeaningRU: card.meaning_ru,
      Sentence: card.sentence,
      Audio: card.audio,
      AudioInfo: audioInfoForDisplay(renderPronunciationAudioInfo(card.audio_meta, card.audio)),
      Image: card.image,
      Source: cardSourceForDisplay(card.source, card.extra),
      Extra: prepareCardExtraForDisplay(card.extra, card.word, card.sentence),
      RawSource: card.source,
      RawExtra: card.extra,
      Synonyms: card.synonyms,
      ...customFields,
      ...studyFields,
      ...(typing ? {
        TypingSentence: typing.promptHtml,
        TypingPreviewCells: typingPreviewCells(typing.groups),
        TypingHint: typing.hintHtml,
        TypingAnswer: escapeHtml(typing.answer),
        TypingBaseWord: plainTypingText(card.word).toLowerCase() === typing.answer.toLowerCase() ? "" : escapeHtml(plainTypingText(card.word)),
      } : {}),
      DuplicateNotice: olderDuplicates.length
        ? `Есть дубль в ${[...new Set(olderDuplicates.map((note) => note.deckName.replaceAll("::", " → ")))].join(", ")}`
        : "",
    },
    scheduling: {
      state: card.state,
      due: card.due,
      reps: card.reps,
      lapses: card.lapses,
    },
    createdAt: card.created_at,
  };
}

function parseCustomFields(value) {
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveCapture(dataUrl) {
  const match = String(dataUrl ?? "").match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new RangeError("Расширение не передало корректный скриншот.");
  const extension = match[1] === "jpeg" ? "jpg" : match[1];
  const content = Buffer.from(match[2], "base64");
  if (!content.length || content.length > 15 * 1024 * 1024) {
    throw new RangeError("Размер скриншота должен быть от 1 байта до 15 МБ.");
  }
  const filename = `${randomUUID()}.${extension}`;
  const relativePath = `captures/${filename}`;
  writeFileSync(resolve(MEDIA_DIR, relativePath), content, { flag: "wx" });
  return { relativePath };
}

function sanitizeSentence(value) {
  const input = String(value ?? "");
  const tokens = [];
  const protectedInput = input.replace(/<\/?b>|<br\s*\/?>/gi, (tag) => {
    const token = `___ALLOWED_TAG_${tokens.length}___`;
    tokens.push(/^<br/i.test(tag) ? "<br>" : /^<\/b/i.test(tag) ? "</b>" : "<b>");
    return token;
  });
  let safe = escapeHtml(protectedInput);
  tokens.forEach((tag, index) => {
    safe = safe.replace(`___ALLOWED_TAG_${index}___`, tag);
  });
  return safe;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function requiredInteger(value, name) {
  const integer = Number(value);
  if (!Number.isInteger(integer) || integer < 1) throw new RangeError(`Некорректный ${name}.`);
  return integer;
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw httpError(413, "Запрос слишком большой.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new RangeError("Некорректный JSON.");
  }
}

function serveFile(response, baseDirectory, relativePath, fallbackToIndex = false) {
  const normalized = relativePath.replaceAll("\\", "/");
  let filePath = resolve(baseDirectory, normalized);
  const safePrefix = resolve(baseDirectory) + sep;
  if (filePath !== resolve(baseDirectory) && !filePath.startsWith(safePrefix)) {
    throw httpError(403, "Доступ запрещён.");
  }
  if (!existsSync(filePath) && fallbackToIndex) filePath = resolve(baseDirectory, "index.html");
  if (!existsSync(filePath)) throw httpError(404, "Файл не найден.");
  response.writeHead(200, {
    "Content-Type": CONTENT_TYPES[extname(filePath).toLowerCase()] || "application/octet-stream",
    "Cache-Control": filePath.startsWith(MEDIA_DIR) ? "public, max-age=31536000, immutable" : "no-cache",
  });
  createReadStream(filePath).pipe(response);
}

function sendJson(response, status, body) {
  if (response.headersSent) return;
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function setCorsHeaders(request, response) {
  const origin = corsOrigin(request.headers.origin);
  if (!origin) return;
  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Vary", "Origin");
  response.setHeader(
    "Access-Control-Allow-Headers",
    `Authorization, Content-Type, X-Memory-Loop-Extension`,
  );
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  response.setHeader("Access-Control-Max-Age", "600");
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function combinedWarning(existing, pronunciation) {
  const warnings = [String(existing || "").trim()];
  if (pronunciation?.metadata?.status === "error") {
    warnings.push("Озвучка временно не получена; её можно добавить повторным backfill.");
  }
  return warnings.filter(Boolean).join(" ") || null;
}
