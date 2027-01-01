import test from "node:test";
import assert from "node:assert/strict";
import { localPresentation } from "../src/personal/presentation";
import { typingClue } from "../src/personal/typing-clues";

test("imported sound labels and empty lists disappear without hiding dictionary examples", () => {
  const extra = '<ul><li>[sound:file.mp3]</li><li>A real example.</li></ul>' +
    '<div class="old vocabulary-source-audio">Definition[sound:old/path/file.mp3]</div>' +
    '<p>&#91;sound:another.mp3&#93;</p><p>Useful usage.</p>';
  for (const ord of [1, 3]) {
    const view = localPresentation({ id:"7", version:1, ord }, {
      id:"5", deck_id:"1", note_type:"english_context", version:1, media:[],
      fields:{word:"oracle", meaning_ru:"оракул", sentence:"The king visits an oracle.", extra}
    }, "English", [], {}, { units:[] });
    const back = JSON.stringify(view.back);
    assert.doesNotMatch(back, /sound:|mp3|Definition/);
    assert.match(back, /A real example/);
    assert.match(back, /Useful usage/);
    assert.equal(back.match(/"tag":"li"/g)?.length, 1);
    if (ord === 3) assert.doesNotMatch(JSON.stringify(view.front), /оракул/i);
  }
});

test("typing uses descriptive Russian clues only for the matching sense", () => {
  for (const term of ["твинсет", "Твин-сет", "Твинсет: комплект из двух предметов"]) {
    assert.match(typingClue("Twinset", term), /кардигана/);
  }
  assert.equal(typingClue("theater","театр военных действий"), "район военных действий");
  assert.equal(typingClue("theater","театр, где играют спектакли"), "здание для показа спектаклей");
  assert.equal(typingClue("orbit","орбита"), "путь небесного тела или спутника вокруг другого тела");
  assert.equal(typingClue("orbit","вращаться вокруг"), "вращаться вокруг");
  assert.equal(typingClue("twinset","мой вариант перевода"), "мой вариант перевода");
  assert.equal(typingClue("oracle","спросить оракула"), "спросить оракула");
});
