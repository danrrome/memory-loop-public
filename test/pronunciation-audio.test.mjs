import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  acquirePronunciationAudio,
  audioMetadataJson,
  renderPronunciationAudioInfo,
} from "../src/pronunciation-audio.mjs";
import { extractWiktionaryPronunciation } from "../src/wiktionary.mjs";

test("озвучка выбирает UK, скачивает файл один раз и сохраняет авторство", async () => {
  const mediaDirectory = mkdtempSync(resolve(tmpdir(), "memory-loop-audio-"));
  const wiktionary = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{audio|en|En-us-example.ogg|a=US}}
* {{audio|en|En-uk-example.ogg|a=RP}}
===Noun===
# test
`, "example");
  const requests = [];
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    requests.push(url.toString());
    if (url.hostname === "commons.wikimedia.org") {
      assert.match(url.searchParams.get("titles"), /En-uk-example\.ogg/);
      return Response.json({
        query: {
          pages: [{
            title: "File:En-uk-example.ogg",
            imageinfo: [{
              url: "https://upload.wikimedia.org/test/En-uk-example.ogg",
              mime: "audio/ogg",
              size: 4,
              extmetadata: {
                Artist: { value: "British speaker" },
                LicenseShortName: { value: "CC BY-SA 4.0" },
                LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
                ImageDescription: { value: "English pronunciation recorded by a human contributor" },
              },
            }],
          }],
        },
      });
    }
    if (url.hostname === "upload.wikimedia.org") {
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "content-type": "audio/ogg", "content-length": "4" },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const result = await acquirePronunciationAudio({
      word: "example",
      preferredQuery: "example",
      initialWiktionary: wiktionary,
      mediaDirectory,
      fetchImpl,
    });
    assert.equal(result.metadata.status, "found");
    assert.equal(result.metadata.isUk, true);
    assert.equal(result.metadata.author, "British speaker");
    assert.equal(result.metadata.license, "CC BY-SA 4.0");
    assert.match(result.audio, /^\[sound:pronunciations\/example-[a-f0-9]{20}\.ogg]$/);
    assert.equal(existsSync(resolve(mediaDirectory, result.metadata.localPath)), true);
    assert.equal(requests.filter((url) => url.includes("En-us-example")).length, 0);

    const html = renderPronunciationAudioInfo(audioMetadataJson(result), result.audio);
    assert.match(html, /Живая запись · UK · Received Pronunciation/);
    assert.match(html, /British speaker/);
    assert.match(html, /Wikimedia Commons/);
  } finally {
    rmSync(mediaDirectory, { recursive: true, force: true });
  }
});

test("если UK нет, сохраняется другой акцент с пометкой не UK", async () => {
  const mediaDirectory = mkdtempSync(resolve(tmpdir(), "memory-loop-audio-other-"));
  const wiktionary = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{audio|en|En-au-example.ogg|a=Australia}}
===Noun===
# test
`, "example");
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "commons.wikimedia.org") {
      return Response.json({ query: { pages: [{ imageinfo: [{
        url: "https://upload.wikimedia.org/test/En-au-example.ogg",
        mime: "audio/ogg",
        size: 2,
        extmetadata: {
          Artist: { value: "Australian speaker" },
          LicenseShortName: { value: "CC0" },
        },
      }] }] } });
    }
    return new Response(new Uint8Array([1, 2]), { status: 200 });
  };

  try {
    const result = await acquirePronunciationAudio({
      word: "example",
      initialWiktionary: wiktionary,
      mediaDirectory,
      fetchImpl,
    });
    assert.equal(result.metadata.countryCode, "AU");
    assert.equal(result.metadata.isUk, false);
    assert.match(renderPronunciationAudioInfo(result.metadata, result.audio), /Australia · не UK/);
  } finally {
    rmSync(mediaDirectory, { recursive: true, force: true });
  }
});

test("при полном отсутствии записи карточка получает явный статус", async () => {
  const mediaDirectory = mkdtempSync(resolve(tmpdir(), "memory-loop-audio-missing-"));
  const wiktionary = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{IPA|en|/test/|a=UK}}
===Noun===
# test
`, "example");
  try {
    const result = await acquirePronunciationAudio({
      word: "example",
      initialWiktionary: wiktionary,
      mediaDirectory,
      fetchImpl: async () => {
        throw new Error("fetch must not be called");
      },
    });
    assert.equal(result.audio, "");
    assert.equal(result.metadata.status, "missing");
    assert.match(renderPronunciationAudioInfo(result.metadata), /Озвучка не найдена/);
  } finally {
    rmSync(mediaDirectory, { recursive: true, force: true });
  }
});

test("синтетическая запись подписывается как AI-озвучка, а не живая", () => {
  const html = renderPronunciationAudioInfo({
    status: "found",
    provider: "OpenAI",
    model: "gpt-4o-mini-tts",
    synthetic: true,
    accent: "British-style English",
  }, "[sound:ai-pronunciations/test.mp3]");
  assert.match(html, /AI-озвучка/);
  assert.match(html, /British-style English/);
  assert.doesNotMatch(html, /Живая запись/);
});
