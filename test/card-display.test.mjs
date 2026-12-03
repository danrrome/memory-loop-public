import test from "node:test";
import assert from "node:assert/strict";
import {
  audioInfoForDisplay,
  cardSourceForDisplay,
  prepareCardExtraForDisplay,
  textContainsTarget,
} from "../src/card-display.mjs";

test("карточка grade удаляет примеры с синонимами и оставляет формы изучаемого слова", () => {
  const extra = [
    '<ul class="dictionary-examples">',
    "<li>how would you rank these students?</li>",
    "<li>The papers were graded yesterday.</li>",
    "<li>lumber of the highest grade</li>",
    "</ul>",
  ].join("");
  const visible = prepareCardExtraForDisplay(extra, "grade", "I got good <b>grades</b>.");
  assert.doesNotMatch(visible, /rank these students/);
  assert.match(visible, /papers were graded/);
  assert.match(visible, /highest grade/);
});

test("нерегулярная форма считается формой изучаемого слова", () => {
  assert.equal(textContainsTarget("She taught us English.", "teach"), true);
  assert.equal(textContainsTarget("The instructor helped us.", "teach"), false);
});

test("технические подписи скрываются только в карточке, AI made и название фильма остаются", () => {
  const extra = [
    '<div class="dictionary-pronunciation"><span>/ɡreɪd/</span><small>OEWN</small></div>',
    '<small>Основание: Open English WordNet 2025</small>',
    '<small>Исходные данные: <a href="#">4000 Essential English Words</a></small>',
    '<div class="dictionary-attribution">Источники: словари</div>',
    '<small class="dictionary-ai-made">AI made</small>',
  ].join("");
  const visible = prepareCardExtraForDisplay(extra, "grade");
  assert.doesNotMatch(visible, /OEWN|Основание|Исходные данные|Источники/);
  assert.match(visible, /AI made/);
  assert.equal(cardSourceForDisplay("4000 Essential English Words"), "");
  assert.equal(cardSourceForDisplay("IELTS vocabulary"), "");
  assert.equal(cardSourceForDisplay("Don't Look Up 2021"), "Don't Look Up 2021");
  assert.equal(audioInfoForDisplay('<span>Живая запись · UK</span><small>Источник: Commons</small>'), '<span>Живая запись · UK</span>');
});
