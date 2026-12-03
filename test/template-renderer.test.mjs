import test from "node:test";
import assert from "node:assert/strict";
import { cardDocument, renderTemplate } from "../public/template-renderer.js";

test("рендерер подставляет транскрипцию и удаляет пустой условный блок", () => {
  const template = "{{Word}}{{#Transcription}} · {{Transcription}}{{/Transcription}}{{#Extra}}X{{/Extra}}";
  assert.equal(
    renderTemplate(template, { Word: "quell", Transcription: "/kwɛl/", Extra: "" }),
    "quell · /kwɛl/",
  );
});

test("рендерер преобразует Anki audio и относительное изображение в media URL", () => {
  const rendered = renderTemplate("{{Audio}}{{#Image}}<div>{{Image}}</div>{{/Image}}", {
    Audio: "[sound:word sound.mp3]",
    Image: '<img src="кадр фильма.png">',
  });
  assert.match(rendered, /\/media\/word%20sound\.mp3/);
  assert.match(rendered, /\/media\/%D0%BA%D0%B0%D0%B4%D1%80%20%D1%84%D0%B8%D0%BB%D1%8C%D0%BC%D0%B0\.png/);
});

test("условный Image-блок остаётся видимым, когда поле содержит только img", () => {
  const rendered = renderTemplate("{{#Image}}<div>{{Image}}</div>{{/Image}}", {
    Image: '<img src="frame.png">',
  });
  assert.match(rendered, /<img src="\/media\/frame\.png">/);
  assert.equal(renderTemplate("{{#Image}}X{{/Image}}", { Image: "" }), "");
});

test("полный документ изолирует CSS шаблона внутри iframe", () => {
  const document = cardDocument("{{Word}}", ".word { color: blue; }", { Word: "quell" }, "http://local.test");
  assert.match(document, /<base href="http:\/\/local\.test\/">/);
  assert.match(document, /<body class="card">quell<\/body>/);
});

test("рендерер превращает Anki furigana в ruby и сохраняет выделение слова", () => {
  const rendered = renderTemplate("{{furigana:SentenceFurigana}}", {
    SentenceFurigana: "私[わたし]は<b>日本[にほん] 語[ご]</b>を勉強[べんきょう]する。",
  });
  assert.match(rendered, /<ruby>私<rt>わたし<\/rt><\/ruby>/);
  assert.match(rendered, /<b><ruby>日本<rt>にほん<\/rt><\/ruby> <ruby>語<rt>ご<\/rt><\/ruby><\/b>/);
  assert.match(rendered, /<ruby>勉強<rt>べんきょう<\/rt><\/ruby>/);
});

test('duplicate badge escapes deck labels and never exposes the hidden learning word',()=>{
  const html=cardDocument('Describe this word.','',{Word:'secret-answer',DuplicateNotice:'Есть дубль в English → <img src=x onerror=alert(1)>'});
  assert.match(html,/<aside class="memory-loop-duplicate"/);assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img|secret-answer/);
  assert.doesNotMatch(cardDocument('Front','',{}),/<aside/);
});
