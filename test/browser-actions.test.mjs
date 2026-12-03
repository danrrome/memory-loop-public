import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const styles = readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const scheduler = readFileSync(new URL("../src/scheduler.mjs", import.meta.url), "utf8");

test("редактор содержит выбор колоды и подтверждённое удаление всей заметки", () => {
  assert.match(html, /id="noteEditDeck"[^>]+name="deckId"/);
  assert.match(html, /id="deleteNoteButton"[^>]+type="button"/);
  assert.match(app, /globalThis\.confirm/);
  assert.match(app, /method: "DELETE"/);
  assert.match(app, /JSON\.stringify\(\{ confirm: true \}\)/);
});

test("сервер разрешает DELETE только с отдельным confirm true", () => {
  assert.match(server, /request\.method === "DELETE"/);
  assert.match(server, /body\.confirm !== true/);
  assert.match(server, /GET, POST, PUT, DELETE, OPTIONS/);
});

test("server CORS отражает только проверенный origin и не использует wildcard", () => {
  assert.match(server, /originIsTrusted/);
  assert.match(server, /Источник запроса не разрешён/);
  assert.doesNotMatch(server, /Access-Control-Allow-Origin", "\*"/);
  assert.match(server, /X-Memory-Loop-Extension/);
});

test("web-логотип использует заранее уменьшенные 1x/2x/3x PNG", () => {
  assert.match(html, /memory-loop-42\.png 1x/);
  assert.match(html, /memory-loop-84\.png 2x/);
  assert.match(html, /memory-loop-126\.png 3x/);
  assert.match(server, /"\.png": "image\/png"/);
});

test("экран завершения использует зелёную палитру словарных примеров", () => {
  assert.match(styles, /--success-surface:\s*#173b31/);
  assert.match(styles, /--success-ink:\s*#8be0a5/);
  assert.match(styles, /\.complete-mark\s*\{[\s\S]*background:\s*var\(--success-surface\);[\s\S]*color:\s*var\(--success-ink\);/);
});

test("дневной лимит и подписи используют Anki-единицу карточек", () => {
  assert.match(html, /Новых карточек за календарный день/);
  assert.match(html, /CLOZE, Recognition и Reverse расходуют его отдельно/);
  assert.match(app, /новых карточек сегодня/);
  assert.match(app, /новых карточек за календарный день/);
});

test("мобильная карточка показывает три действия в один ряд и использует доступную высоту", () => {
  assert.match(app, /const VISIBLE_RATINGS = \[/);
  assert.match(app, /rating: 1, label: "Забыл"/);
  assert.match(app, /rating: 3, label: "Знаю"/);
  assert.match(app, /rating: 4, label: "Помню"/);
  assert.doesNotMatch(app, /\.\.\.\[1, 2, 3, 4\]\.map/);
  assert.match(styles, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(styles, /#studyView/);
  assert.match(styles, /calc\(100dvh - 86px\)/);
  assert.match(styles, /\.review-panel\.answer-shown \.card-frame/);
  assert.match(styles, /min-height: 0/);
  assert.match(app, /reviewPanel\.classList\.remove\("answer-shown"\)/);
  assert.match(app, /reviewPanel\.classList\.add\("answer-shown"\)/);
  assert.match(app, /\["1", "3", "4"\]\.includes\(event\.key\)/);
});

test("экран обучения фиксирует внешний viewport, но оставляет iframe отдельной областью", () => {
  assert.match(app, /navigator\.userAgent\.includes\("MemoryLoopAndroid\/"\)/);
  assert.match(app, /"android-shell"/);
  assert.match(app, /document\.body\.classList\.toggle\("study-active", studyActive\)/);
  assert.match(app, /if \(studyActive\) globalThis\.scrollTo\(0, 0\)/);
  assert.match(styles, /body\.study-active\s*\{[\s\S]*height:\s*100dvh;[\s\S]*overflow:\s*hidden;[\s\S]*overscroll-behavior:\s*none;/);
  assert.match(styles, /body\.study-active \.app-shell\s*\{[\s\S]*height:\s*calc\(100dvh - 58px\);[\s\S]*overflow:\s*hidden;/);
  assert.match(styles, /body\.study-active #studyView\s*\{[\s\S]*height:\s*100%;/);
  assert.match(styles, /body\.android-shell\.study-active \.app-shell\s*\{[\s\S]*padding-bottom:\s*10px;/);
  assert.doesNotMatch(styles, /body\.study-active[\s\S]{0,200}touch-action:\s*none/);
});

test("rating 2 скрыт только в UI, но сервер по-прежнему принимает все FSRS-оценки 1–4", () => {
  assert.match(server, /previewRatings/);
  assert.match(scheduler, /Rating\.Again, Rating\.Hard, Rating\.Good, Rating\.Easy/);
  assert.match(scheduler, /RATINGS\.includes\(rating\)/);
});

test("Browser различает английскую заметку и одну японскую Kiku-карточку", () => {
  assert.match(html, /id="editNoteHint"/);
  assert.match(app, /card\.noteType === "japanese_kiku"/);
  assert.match(app, /Японская карточка обновлена; FSRS сохранён/);
  assert.match(app, /Будет удалена японская карточка и её история повторений/);
});
