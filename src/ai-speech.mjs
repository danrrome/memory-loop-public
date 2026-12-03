import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import OpenAI from "openai";
import { acquirePronunciationAudio } from "./pronunciation-audio.mjs";
import {isCreditExhausted} from './vocabulary-quality.mjs';

const DEFAULT_MODEL = "gpt-4o-mini-tts";
const DEFAULT_VOICE = "cedar";

export async function acquirePronunciationWithAiFallback(options = {}) {
  const live = await acquirePronunciationAudio(options);
  if (live?.metadata?.status === "found") return live;
  if (!process.env.OPENAI_API_KEY) return live;
  try {
    return await synthesizePronunciationAudio({
      text: plainText(options.word),
      language: options.language || "en",
      mediaDirectory: options.mediaDirectory,
    });
  } catch (error) {
    // Потеря кредитов останавливает всю очередь, а не только озвучку слова.
    if (isCreditExhausted(error)) throw error;
    return {
      ...live,
      metadata: {
        ...(live?.metadata || {}),
        status: "error",
        aiFallbackAttempted: true,
        aiFallbackError: String(error?.message || error).slice(0, 500),
      },
      warning: `AI-озвучка не создана: ${error.message}`,
    };
  }
}

export async function synthesizePronunciationAudio({
  text,
  language = "en",
  mediaDirectory,
  model = process.env.OPENAI_TTS_MODEL || DEFAULT_MODEL,
  voice = process.env.OPENAI_TTS_VOICE || DEFAULT_VOICE,
  client = null,
} = {}) {
  const input = plainText(text);
  if (!input) throw new RangeError("Для AI-озвучки отсутствует текст.");
  if (!mediaDirectory) throw new TypeError("Для AI-озвучки не указана папка media.");
  const outputDirectory = resolve(mediaDirectory, "ai-pronunciations");
  mkdirSync(outputDirectory, { recursive: true });
  const digest = createHash("sha256")
    .update(JSON.stringify({ input, language, model, voice }))
    .digest("hex")
    .slice(0, 20);
  const filename = `${safeFilename(input)}-${digest}.mp3`;
  const path = resolve(outputDirectory, filename);
  const metadata = {
    version: 1,
    status: "found",
    provider: "OpenAI",
    model,
    voice,
    synthetic: true,
    accent: language === "ja" ? "Japanese" : "British-style English",
    isUk: false,
    input,
    generatedAt: new Date().toISOString(),
  };
  if (!existsSync(path)) {
    const openai = client || new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0 });
    const response = await openai.audio.speech.create({
      model,
      voice,
      input,
      instructions: language === "ja"
        ? "Pronounce the Japanese expression once, naturally and clearly, at a calm learning pace. Say nothing else."
        : "Pronounce the English word or phrase once in a clear, natural modern Southern British style, at a calm learning pace. Say nothing else.",
      response_format: "mp3",
      speed: 0.9,
    });
    const content = Buffer.from(await response.arrayBuffer());
    if (!content.length) throw new Error("OpenAI TTS вернул пустой MP3.");
    writeFileSync(path, content, { flag: "wx" });
  }
  return {
    audio: `[sound:ai-pronunciations/${filename}]`,
    metadata,
    warning: "Живая запись не найдена; создана и явно отмечена AI-озвучка.",
  };
}

function safeFilename(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .toLowerCase() || "pronunciation";
}

function plainText(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}
