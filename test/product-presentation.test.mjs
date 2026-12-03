import test from "node:test";
import assert from "node:assert/strict";
import { buildPresentation } from "../src/product/presentation.mjs";
import {
  isolationConfigured,
  isolationFixture,
  seedCollection,
} from "./helpers/product-isolation-fixture.mjs";
import { apiRequest } from "./helpers/product-api-request.mjs";
test("presentation is versioned content without schedule or arbitrary template execution", () => {
  const p = buildPresentation(
    { id: 1, version: 2, template_ord: 0, due: "secret" },
    { version: 3, note_type: "english_context" },
  );
  assert.equal(p.format_version, 1);
  assert.equal(p.template_key, "english_cloze");
  assert.equal(p.card_version, 2);
  assert.equal(p.note_version, 3);
  assert.equal("due" in p, false);
  assert.equal("grade_options" in p, false);
  assert.throws(
    () =>
      buildPresentation(
        { template_ord: 999 },
        { note_type: "english_context" },
      ),
    { code: "INVALID_REQUEST" },
  );
});
test(
  "presentation endpoint is owned and does not change schedule",
  { skip: !isolationConfigured },
  async () => {
    const f = await isolationFixture();
    try {
      const a = await seedCollection(f, f.a);
      const before = (
        await f.admin.query("SELECT * FROM product.cards WHERE id=$1", [
          a.cards[0].id,
        ])
      ).rows;
      const r = await apiRequest(
        f,
        "GET",
        `/api/v1/cards/${a.cards[0].id}/presentation`,
      );
      assert.equal(r.status, 200);
      assert.equal(r.json().card_id, String(a.cards[0].id));
      assert.equal(
        (
          await apiRequest(
            f,
            "GET",
            `/api/v1/cards/${a.cards[0].id}/presentation`,
            { token: "b" },
          )
        ).status,
        404,
      );
      assert.deepEqual(
        (
          await f.admin.query("SELECT * FROM product.cards WHERE id=$1", [
            a.cards[0].id,
          ])
        ).rows,
        before,
      );
    } finally {
      await f.close();
    }
  },
);

test("rich parser decodes entities, keeps semantic formatting and drops code", async () => {
  const { richContent, richText } =
    await import("../src/product/rich-content.mjs");
  const nodes = richContent(
    "<p>A &amp; <b>word</b></p><script>secret()</script><style>p{display:none}</style>",
  );
  assert.equal(nodes[0].tag, "p");
  assert.equal(nodes[0].children[1].tag, "strong");
  assert.equal(richText(nodes).trim(), "A & word");
  assert.equal(JSON.stringify(nodes).includes("script"), false);
});

test("sanitizer forbids execution, CSS, remote media and unsafe links, with depth and size bounds", async () => {
  const { richContent, safeHref } =
    await import("../src/product/rich-content.mjs");
  const nodes = richContent(
    '<div onclick="secret()" style="background:url(https://tracker.test)"><a href="jav&#97;script:alert(1)">bad</a><a href="https://example.test/help" target="_blank">help</a><img src="https://tracker.test/pixel"><svg><script>alert(1)</script></svg></div>',
  );
  const raw = JSON.stringify(nodes);
  assert.equal(raw.includes("onclick"), false);
  assert.equal(raw.includes("tracker"), false);
  assert.equal(raw.includes("javascript"), false);
  assert.equal(nodes[0].children[1].href, "https://example.test/help");
  for (const href of [
    "http://example.test",
    "https://user:password@example.test",
    "file:///tmp/a",
    "data:text/html,x",
    "intent://x",
  ])
    assert.equal(safeHref(href), null);
  assert.throws(
    () => richContent("<div>".repeat(30) + "x" + "</div>".repeat(30)),
    { code: "INVALID_REQUEST" },
  );
  assert.throws(() => richContent("x".repeat(131073)), {
    code: "INVALID_REQUEST",
  });
});

test("CLOZE masks highlighted inflections, repeated answers, entities and split markup", async () => {
  const { clozeFront } =
    await import("../src/product/english-presentation.mjs");
  for (const sentence of [
    "They <b>frustrated</b> me. Frustrate is the word.",
    "They frus<span>trate</span> me.",
    "They &#102;rustrate me.",
    "They <b>spoke</b> yesterday.",
  ]) {
    const note = {
      word: sentence.includes("spoke") ? "speak" : "frustrate",
      sentence,
    };
    const raw = JSON.stringify(clozeFront(note));
    assert.match(raw, /\[…\]/);
    assert.equal(/frustrat|spoke|speak/i.test(raw), false);
  }
  assert.equal(
    clozeFront({ word: "missing", sentence: "No matching target." }).blocks[0]
      .nodes[0].text,
    "[…]",
  );
});

test("RECOGNITION front contains the word without definition or hidden answer fields", async () => {
  const { englishFront } =
    await import("../src/product/english-presentation.mjs");
  const front = englishFront("english_recognition", {
    word: "<b>frustrate</b>",
    meaning_en: "secret-definition",
    meaning_ru: "secret-translation",
    sentence: "secret-sentence",
    transcription: "/frʌˈstreɪt/",
    extra: "secret-extra",
  });
  assert.equal(front.blocks[0].nodes[0].text, "frustrate");
  assert.equal(JSON.stringify(front).includes("secret-"), false);
  assert.ok(front.blocks.some(b=>b.role==='transcription'));
});

test("REVERSE asks for English from translation and removes embedded English answer", async () => {
  const { englishFront } =
    await import("../src/product/english-presentation.mjs");
  const front = englishFront("english_reverse", {
    word: "dull",
    meaning_ru: "тусклый (dull)",
    transcription: "/dʌl/",
    sentence: "A dull day",
    meaning_en: "uninteresting",
  });
  const raw = JSON.stringify(front);
  assert.match(raw, /тусклый/);
  assert.equal(raw.includes("dull"), false);
  assert.equal(raw.includes("dʌl"), false);
  assert.equal(raw.includes("uninteresting"), false);
});

test("English back restores the word, definitions and safe highlighted context", async () => {
  const { englishBack } =
    await import("../src/product/english-presentation.mjs");
  const back = englishBack({
    word: "frustrate",
    meaning_en: "To prevent success.",
    meaning_ru: "расстраивать",
    sentence: "It <b>frustrates</b> me.<script>spy()</script>",
  });
  assert.deepEqual(
    back.blocks.map((b) => b.role),
    ["word", "meaning", "translation", "context"],
  );
  assert.match(JSON.stringify(back), /frustrate/);
  assert.equal(JSON.stringify(back).includes("spy"), false);
  assert.equal(back.blocks[3].nodes[1].tag, "strong");
});

test("cloze hints exclude the target and answer preserves IPA, usage and synonyms", async () => {
  const { englishFront, englishBack } =
    await import("../src/product/english-presentation.mjs");
  const note = {
    word: "frustrate",
    sentence: "It <b>frustrates</b> me.",
    meaning_en: "To frustrate or frustrate somebody.",
    meaning_ru: "расстраивать",
    transcription: "/frʌˈstreɪt/",
    extra:
      "<section><h4>Usage</h4><ol><li>frustrate somebody</li></ol></section>",
    synonyms: "thwart",
    source: "Loki",
    presentation_deck_path: "English::Movies",
    fields_json: JSON.stringify({
      HintEN: "To prevent somebody from succeeding.",
    }),
  };
  assert.equal(
    englishFront("english_cloze", note).blocks[1].nodes[0].text,
    "To prevent somebody from succeeding.",
  );
  assert.equal(
    englishFront("english_cloze", { ...note, fields_json: "{}" }).blocks.length,
    2,
  );
  const raw = JSON.stringify(englishBack(note));
  for (const value of ["frʌˈstreɪt", "frustrate somebody", "thwart", "Loki"])
    assert.equal(raw.includes(value), true);
  const { prepareCardExtraForDisplay } =
    await import("../src/card-display.mjs");
  assert.equal(raw.includes("onclick"), false);
  assert.equal(
    englishBack({ ...note, source: "Open English WordNet 2025" }).blocks.some(
      (b) => b.role === "source",
    ),
    false,
  );
});

test("images resolve only to note-associated assets, rejecting trackers and traversal", async () => {
  const { buildPresentation } = await import("../src/product/presentation.mjs");
  const id = "122d685c-7e2a-4536-8a15-523ef311239a",
    assets = [
      { id, kind: "image", mime_type: "image/png", path: "日本/context.png" },
    ];
  const note = {
    version: 1,
    note_type: "english_context",
    word: "frustrate",
    sentence: "It <b>frustrates</b> me.",
    image:
      '<div><img src="/media/%E6%97%A5%E6%9C%AC/context.png" alt="frustrate"></div>',
  };
  const p = buildPresentation(
    { id: 1, version: 1, template_ord: 0 },
    note,
    assets,
  );
  assert.equal(
    p.back.blocks.find((b) => b.role === "image").nodes[0].asset_id,
    id,
  );
  assert.equal(JSON.stringify(p.front).includes("context.png"), false);
  assert.equal(JSON.stringify(p.front).includes("frustrate"), false);
  for (const source of [
    "https://tracker.test/pixel",
    "../日本/context.png",
    "/etc/private.png",
  ])
    assert.equal(
      buildPresentation(
        { id: 1, version: 1, template_ord: 0 },
        { ...note, image: `<img src="${source}">` },
        assets,
      ).front.blocks.some((b) => b.role === "image"),
      false,
    );
});

test("Anki sound markers resolve to owned audio and never leak cloze/reverse reading", async () => {
  const id = "122d685c-7e2a-4536-8a15-523ef311239a",
    assets = [
      { id, kind: "audio", mime_type: "audio/wav", path: "word audio.wav" },
    ],
    note = {
      version: 1,
      note_type: "english_context",
      word: "frustrate",
      sentence: "It <b>frustrates</b> me.",
      audio: "[sound:word audio.wav]",
    };
  for (const ord of [0, 2]) {
    const p = buildPresentation(
      { id: 1, version: 1, template_ord: ord },
      note,
      assets,
    );
    assert.equal(JSON.stringify(p.front).includes("audio"), false);
    assert.equal(p.back.blocks.find(b=>b.role==='pronunciation').nodes[0].asset_id, id);
  }
  const p = buildPresentation(
    { id: 1, version: 1, template_ord: 1 },
    note,
    assets,
  );
  assert.equal(p.front.blocks.at(-1).nodes[0].type, "audio");
});

test("Japanese mining keeps readings, translation, furigana and private notes exclusively on back", () => {
  const note = {
    version: 1,
    note_type: "japanese_kiku",
    word: "猫",
    fields_json: JSON.stringify({
      Expression: "<ruby>猫<rt>ねこ</rt></ruby>",
      ExpressionReading: "ねこ",
      ExpressionFurigana: "猫[ねこ]",
      MainDefinition: "кот",
      Sentence: "猫がいる。",
      SentenceFurigana: "猫[ねこ]がいる。",
      SentenceTranslation: "Здесь есть кот.",
      Notes: "private-note",
      KanjiDetails: "kanji-help",
      RelatedWords: "related-help",
    }),
  };
  const p = buildPresentation({ id: 1, version: 1, template_ord: 100 }, note);
  const front = JSON.stringify(p.front),
    back = JSON.stringify(p.back);
  assert.equal(front.includes("ねこ"), false);
  assert.equal(front.includes("кот"), false);
  assert.equal(front.includes("private-note"), false);
  for (const value of [
    "ねこ",
    "кот",
    "private-note",
    "kanji-help",
    "related-help",
    "ruby",
  ])
    assert.equal(back.includes(value), true);
});
test("legacy kana 101 and current 200 ask for glyph; reading remains on back", () => {
  const note = {
    version: 1,
    note_type: "japanese_kana",
    word: "きゃ",
    transcription: "kya",
    meaning_ru: "кя",
    fields_json: JSON.stringify({
      ScriptTitle: "Хирагана",
      Category: "Сочетания",
      Question: "Read this glyph: kya.",
    }),
  };
  for (const ord of [101, 200]) {
    const p = buildPresentation({ id: 1, version: 1, template_ord: ord }, note);
    assert.equal(p.template_key, "kana_reading");
    assert.equal(JSON.stringify(p.front).includes("kya"), false);
    assert.equal(JSON.stringify(p.back).includes("kya"), true);
  }
});

test("original CLOZE includes its screenshot while REVERSE keeps it on the answer", () => {
  const assets = [
      {
        id: "122d685c-7e2a-4536-8a15-523ef311239a",
        kind: "image",
        mime_type: "image/png",
        path: "subtitle.png",
      },
    ],
    note = {
      version: 1,
      note_type: "english_context",
      word: "frustrate",
      sentence: "It <b>frustrates</b> me.",
      image: '<img src="subtitle.png">',
    };
  for (const ord of [0, 2]) {
    const p = buildPresentation(
      { id: 1, version: 1, template_ord: ord },
      note,
      assets,
    );
    assert.equal(
      p.front.blocks.some((b) => b.role === "image"),
      ord === 0,
    );
    assert.equal(
      p.back.blocks.some((b) => b.role === "image"),
      true,
    );
  }
});

test("imported image remains on CLOZE and RECOGNITION fronts, with REVERSE unchanged", () => {
  const id = "122d685c-7e2a-4536-8a15-523ef311239a";
  const note = { id:1,version:1,note_type:"english_context",word:"glimpse",sentence:"I catch a <b>glimpse</b>.",meaning_ru:"Короткий взгляд.",image:'<img src="frame.jpg">',fields_json:JSON.stringify({HintEN:"A very brief look."}) };
  const assets=[{id,kind:"image",path:"frame.jpg",mime_type:"image/jpeg"}];
  const imageCount=side=>side.blocks.filter(b=>b.role==="image").flatMap(b=>b.nodes).filter(n=>n.type==="image"&&n.asset_id===id).length;
  for (const ord of [0,1,2,3]) {
    const p=buildPresentation({id:ord+1,version:1,template_ord:ord},note,assets);
    assert.equal(imageCount(p.front),ord===2?0:1);
    assert.equal(imageCount(p.back),1);
  }
});

test("English recognition restores IPA and audio provenance, and cloze preserves its source",()=>{
 const note={id:1,version:1,note_type:'english_context',word:'glimpse',sentence:'I catch a <b>glimpse</b>.',transcription:'/ɡlɪmps/',source:'Loki',presentation_deck_path:'English::Movies',audio:'[sound:word.mp3]',audio_meta:JSON.stringify({status:'found',accent:'US · General American',isUk:false}),image:'<img src="frame.jpg">',meaning_ru:'Короткий взгляд.'};
 const assets=[{id:'122d685c-7e2a-4536-8a15-523ef311239a',kind:'audio',path:'word.mp3',mime_type:'audio/mpeg'},{id:'222d685c-7e2a-4536-8a15-523ef311239a',kind:'image',path:'frame.jpg',mime_type:'image/jpeg'}];
 const recognition=buildPresentation({id:2,version:1,template_ord:1},note,assets),cloze=buildPresentation({id:1,version:1,template_ord:0},note,assets);
 assert.match(JSON.stringify(recognition.front),/ɡlɪmps/);assert.match(JSON.stringify(recognition.front),/General American/);assert.match(JSON.stringify(recognition.back),/General American/);assert.ok(cloze.front.blocks.some(b=>b.role==='source'));
 assert.ok(recognition.back.blocks.findIndex(b=>b.role==='image')<recognition.back.blocks.findIndex(b=>b.role==='source'));
});

test("Japanese display retains the original Russian study notes, rank and kana voice labels",()=>{
 const p=buildPresentation({id:1,version:1,template_ord:100},{version:1,note_type:'japanese_kiku',word:'私',fields_json:JSON.stringify({Expression:'私',ExpressionReading:'わたし',MainDefinition:'I (polite, general)',SentenceTranslation:'I am Ann.',Notes:'Also わたくし',Frequency:'12'})});
 assert.ok(p.front.blocks.some(b=>b.role==='frequency'));assert.match(JSON.stringify(p.back),/нейтрально-вежлив/);assert.match(JSON.stringify(p.back),/Я — Анн/);assert.match(JSON.stringify(p.back),/На этой карточке/);assert.match(JSON.stringify(p.back),/Also/);
 const id='122d685c-7e2a-4536-8a15-523ef311239a';const kana=buildPresentation({id:2,version:1,template_ord:101},{version:1,note_type:'japanese_kana',word:'あ',audio:'[sound:kana.mp3]',fields_json:JSON.stringify({AudioLabel:'Произношение',VoiceLabel:'Проверенный голос'})},[{id,kind:'audio',path:'kana.mp3',mime_type:'audio/mpeg'}]);assert.match(JSON.stringify(kana.back),/Проверенный голос/);
});

test('Japanese answer includes particle-aware romaji without revealing reading on the question',()=>{
 const p=buildPresentation({id:1,version:1,template_ord:100},{id:1,version:1,note_type:'japanese_kiku',word:'私',fields_json:JSON.stringify({Expression:'私',ExpressionReading:'わたし',ExpressionFurigana:'私[わたし]',Sentence:'私は学校へ行く。',SentenceFurigana:'私[わたし]は学校[がっこう]へ行[い]く。'})});
 const front=JSON.stringify(p.front),back=JSON.stringify(p.back);
 assert.ok(!front.includes('watashi'));assert.ok(!front.includes('gakkou'));
 assert.ok(back.includes('watashi'));assert.ok(back.includes('"text":"wa"'));assert.ok(back.includes('"text":"e"'));
});

test('question source appears only in Movies; answer source stays available in every deck',()=>{
 const base={id:1,version:1,note_type:'english_context',word:'glimpse',sentence:'I catch a <b>glimpse</b>.',meaning_en:'A brief look.',meaning_ru:'Короткий взгляд.',source:'Loki',extra:'<p data-example-origin="generated_example">Usage</p>'};
 for(const path of ['English::IELTS','English::Vocabulary','English','MoviesArchive','English::MoviesArchive',undefined]){
  const note={...base,presentation_deck_path:path};
  for(const ord of [0,1,2,3]){
   const p=buildPresentation({id:ord+1,version:1,template_ord:ord},note);
   assert.equal(p.front.blocks.some(b=>b.role==='source'),false,`${path} ${ord}`);
   assert.equal(p.back.blocks.some(b=>b.role==='source'),true,`${path} ${ord} answer`);
  }
 }
 for(const path of ['Movies','English::Movies','English::Movies::Loki']){
  const note={...base,presentation_deck_path:path};
  for(const ord of [0,1,2,3]){
   const p=buildPresentation({id:ord+1,version:1,template_ord:ord},note);
   const source=p.back.blocks.find(b=>b.role==='source');assert.ok(source);assert.equal(JSON.stringify(source).includes('Loki'),true);
   assert.equal(p.front.blocks.some(b=>b.role==='source'),ord===0);
  }
 }
 const blank=buildPresentation({id:1,version:1,template_ord:0},{...base,source:'',extra:'',presentation_deck_path:'English::Movies'});
 assert.equal(blank.front.blocks.some(b=>b.role==='source'),false);assert.equal(blank.back.blocks.some(b=>b.role==='source'),false);
});

test('owned presentation follows the real deck path when a note moves, without changing its source or schedule',{skip:!isolationConfigured},async()=>{
 const f=await isolationFixture();
 try{
  const a=await seedCollection(f,f.a,'glimpse');
  await f.admin.query("UPDATE product.notes SET source='Loki',sentence='I catch a <b>glimpse</b>.' WHERE id=$1",[a.note.id]);
  const before=(await f.admin.query('SELECT * FROM product.cards WHERE id=$1',[a.cards[0].id])).rows;
  const read=async()=>{const response=await apiRequest(f,'GET',`/api/v1/cards/${a.cards[0].id}/presentation`);assert.equal(response.status,200);return response.json();};
  await f.admin.query("UPDATE product.decks SET path='English::IELTS' WHERE id=$1",[a.deck.id]);
  assert.equal((await read()).front.blocks.some(b=>b.role==='source'),false);
  await f.admin.query("UPDATE product.decks SET path='English::Movies::Loki' WHERE id=$1",[a.deck.id]);
  assert.equal((await read()).front.blocks.some(b=>b.role==='source'),true);
  assert.deepEqual((await f.admin.query('SELECT * FROM product.cards WHERE id=$1',[a.cards[0].id])).rows,before);
  assert.equal((await f.admin.query('SELECT source FROM product.notes WHERE id=$1',[a.note.id])).rows[0].source,'Loki');
 }finally{await f.close();}
});
