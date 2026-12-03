import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { synthesizePronunciationAudio } from "../src/ai-speech.mjs";
import { enrichVocabularyNote } from "../src/ai.mjs";

const aiPipeline = readFileSync(new URL("../src/ai-core.mjs", import.meta.url), "utf8");
const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const creation = readFileSync(new URL("../src/note-creation.mjs", import.meta.url), "utf8");

test("AI TTS создаёт стабильный MP3 с явной synthetic-меткой и переиспользует файл", async () => {
  const mediaDirectory = mkdtempSync(resolve(tmpdir(), "memory-loop-ai-speech-"));
  let calls = 0;
  const client = {
    audio: {
      speech: {
        create: async (request) => {
          calls += 1;
          assert.equal(request.model, "gpt-4o-mini-tts");
          assert.equal(request.response_format, "mp3");
          assert.match(request.instructions, /British/);
          return { arrayBuffer: async () => Uint8Array.from([0x49, 0x44, 0x33, 0x04]).buffer };
        },
      },
    },
  };
  try {
    const first = await synthesizePronunciationAudio({
      text: "sit tight and assess",
      mediaDirectory,
      client,
    });
    const second = await synthesizePronunciationAudio({
      text: "sit tight and assess",
      mediaDirectory,
      client,
    });
    assert.equal(calls, 1);
    assert.equal(first.audio, second.audio);
    assert.equal(first.metadata.synthetic, true);
    assert.equal(first.metadata.provider, "OpenAI");
    assert.match(first.audio, /^\[sound:ai-pronunciations\/.+\.mp3]$/);
    const filename = first.audio.slice("[sound:".length, -1);
    assert.equal(readFileSync(resolve(mediaDirectory, filename)).subarray(0, 3).toString("ascii"), "ID3");
  } finally {
    rmSync(mediaDirectory, { recursive: true, force: true });
  }
});

test("новая карточка требует транскрипцию и аудио, вместо сохранения пустых полей", () => {
  assert.match(aiPipeline, /requestAiTranscription/);
  assert.match(aiPipeline, /не удалось получить словарную или AI-транскрипцию/);
  assert.match(aiPipeline, /открытые словари не дали транскрипцию/);
  assert.match(creation, /if \(!pronunciation\.audio\) throw new Error/);
  assert.match(server, /prepareNoteCreation\('manual'/);
  assert.match(server, /prepareNoteCreation\('capture'/);
  assert.doesNotMatch(server, /enrichment = \{[\s\S]*transcription: ""/);
});

test("IPA fallback резервирует токены для рассуждения и отклоняет incomplete-ответ", () => {
  const fallback = aiPipeline.slice(aiPipeline.indexOf("async function requestAiTranscription("), aiPipeline.indexOf("function addAiMadeTranscription("));
  assert.match(fallback, /max_output_tokens: 1200/);
  assert.match(fallback, /response.status === "incomplete"/);
  assert.match(fallback, /incomplete_details\?\.reason/);
});

test("IPA без словарной записи действительно попадает в HTML с меткой AI made", async () => {
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.OPENAI_API_KEY;
  let incomplete = false;
  let ipaCalls = 0;
  process.env.OPENAI_API_KEY = "test-only-not-a-real-key";
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("https://en.wiktionary.org/")) {
      return Response.json({query: {pages: [{missing: true}]}});
    }
    assert.equal(new URL(String(url)).hostname, "api.openai.com");
    const request = JSON.parse(options.body);
    const schema = request.text.format.name;
    let value;
    if (schema === "memory_loop_ai_transcription_fallback") {
      ipaCalls += 1;
      assert.equal(request.max_output_tokens, 1200);
      value = {transcription: "/test/"};
      if (incomplete) return Response.json({id:"test", status:"incomplete", incomplete_details:{reason:"max_output_tokens"}, output:[]});
    } else if (schema === "memory_loop_dictionary_selection") {
      value = {context_sense_id:"", sense_order:[], translations:[], generated_senses:[], generated_transcription:"", sentence:"", source_title:"", usage_note_ru:""};
    } else {
      value = {usage_patterns:[]};
    }
    return Response.json({id:"test", object:"response", status:"completed", output_text:JSON.stringify(value), output:[{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify(value),annotations:[]}]}]});
  };
  try {
    const result = await enrichVocabularyNote({word: "unlisted regression phrase"});
    assert.equal(result.transcription, "/test/");
    assert.match(result.extra, /dictionary-pronunciation/);
    assert.match(result.extra, /AI made/);
    assert.equal(result.warning, null);
    incomplete = true;
    await assert.rejects(enrichVocabularyNote({word:"unlisted regression phrase"}), /max_output_tokens/);
    assert.equal(ipaCalls, 2);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = oldKey;
  }
});


test("кредитная ошибка TTS вызывает ровно один запрос SDK", async () => {
  const mediaDirectory=mkdtempSync(resolve(tmpdir(),"memory-loop-speech-quota-"));
  const previousFetch=globalThis.fetch, previousKey=process.env.OPENAI_API_KEY;
  let calls=0;
  process.env.OPENAI_API_KEY="test-only-quota-fixture";
  globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({error:{message:"Insufficient quota",type:"insufficient_quota",code:"insufficient_quota"}}),{status:429,headers:{"Content-Type":"application/json"}});};
  try {
    await assert.rejects(synthesizePronunciationAudio({text:"quota test",mediaDirectory}),error=>error.code==="insufficient_quota");
    assert.equal(calls,1);
  } finally {
    globalThis.fetch=previousFetch;
    if(previousKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previousKey;
    rmSync(mediaDirectory,{recursive:true,force:true});
  }
});
