import { parseAudioMetadata, renderPronunciationAudioInfo, safeHttpsUrl, escapeHtml } from "./pronunciation-audio-display.mjs";
export { parseAudioMetadata, renderPronunciationAudioInfo };
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { normalizeDictionaryHeadword } from "./oewn.mjs";
import { lookupWiktionaryPronunciation } from "./wiktionary.mjs";

const COMMONS_API_URL = "https://commons.wikimedia.org/w/api.php";
const COMMONS_FILE_PAGE = "https://commons.wikimedia.org/wiki/File:";
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const USER_AGENT = process.env.SRS_HTTP_USER_AGENT || "MemoryLoop/0.1 (vocabulary study application)";
const AUDIO_EXTENSIONS = new Set([".flac", ".mp3", ".oga", ".ogg", ".opus", ".wav"]);

export async function acquirePronunciationAudio({
  word,
  preferredQuery = "",
  initialWiktionary = null,
  mediaDirectory,
  fetchImpl = fetch,
  timeoutMs = 10_000,
  download = true,
} = {}) {
  if (!mediaDirectory) throw new TypeError("Для озвучки не указана папка media.");
  const queries = unique([
    normalizeDictionaryHeadword(preferredQuery),
    normalizeDictionaryHeadword(word),
  ]);
  if (!queries.length) return missingResult("");

  let lastError = null;
  for (const query of queries) {
    let wiktionary;
    try {
      wiktionary = initialWiktionary?.headword === query
        ? initialWiktionary
        : await lookupWiktionaryPronunciation(query, { fetchImpl, timeoutMs });
    } catch (error) {
      lastError = error;
      continue;
    }

    for (const candidate of wiktionary.audioCandidates || []) {
      try {
        const resolved = await resolveCommonsAudio(candidate, {
          fetchImpl,
          timeoutMs,
          mediaDirectory,
          query,
          download,
        });
        if (resolved) return resolved;
      } catch (error) {
        lastError = error;
      }
    }
  }

  if (lastError) return errorResult(queries[0], lastError);
  return missingResult(queries[0]);
}

export function audioMetadataJson(value) {
  return JSON.stringify(value?.metadata || value || {});
}





async function resolveCommonsAudio(candidate, {
  fetchImpl,
  timeoutMs,
  mediaDirectory,
  query,
  download,
}) {
  const metadataUrl = new URL(COMMONS_API_URL);
  metadataUrl.search = new URLSearchParams({
    action: "query",
    prop: "imageinfo",
    iiprop: "url|mime|size|extmetadata",
    redirects: "1",
    format: "json",
    formatversion: "2",
    titles: `File:${candidate.filename}`,
  }).toString();
  const response = await fetchWithRetry(metadataUrl, { fetchImpl, timeoutMs, accept: "application/json" });
  const payload = await response.json();
  const page = payload?.query?.pages?.[0];
  const info = page?.imageinfo?.[0];
  if (page?.missing || !info?.url) return null;

  const extension = extname(new URL(info.url).pathname).toLowerCase();
  if (!AUDIO_EXTENSIONS.has(extension)) return null;
  if (Number(info.size) > MAX_AUDIO_BYTES) return null;
  const metadata = commonsMetadata(info.extmetadata || {});
  if (!metadata.license || !licenseIsReusable(metadata.license)) return null;
  if (looksSynthetic(metadata)) return null;

  const relativePath = localAudioPath(query, info.url, extension);
  const absolutePath = resolve(mediaDirectory, relativePath);
  if (download && !existsSync(absolutePath)) {
    const audioResponse = await fetchWithRetry(info.url, {
      fetchImpl,
      timeoutMs,
      accept: "audio/*,application/ogg,application/octet-stream",
    });
    const declaredLength = Number(audioResponse.headers?.get?.("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_BYTES) {
      throw new Error("Аудиофайл Wikimedia Commons слишком большой.");
    }
    const content = Buffer.from(await audioResponse.arrayBuffer());
    if (!content.length || content.length > MAX_AUDIO_BYTES) {
      throw new Error("Wikimedia Commons вернул некорректный аудиофайл.");
    }
    mkdirSync(resolve(mediaDirectory, "pronunciations"), { recursive: true });
    try {
      writeFileSync(absolutePath, content, { flag: "wx" });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }

  return {
    audio: `[sound:${relativePath}]`,
    metadata: {
      version: 1,
      status: "found",
      provider: "Wikimedia Commons",
      lookupTerm: query,
      originalFilename: candidate.filename,
      localPath: relativePath,
      accent: candidate.accent,
      country: candidate.country,
      countryCode: candidate.countryCode,
      isUk: Boolean(candidate.isUk),
      author: metadata.author,
      license: metadata.license,
      licenseUrl: metadata.licenseUrl,
      sourceUrl: `${COMMONS_FILE_PAGE}${encodeURIComponent(candidate.filename.replaceAll(" ", "_"))}`,
      fetchedAt: new Date().toISOString(),
    },
  };
}

async function fetchWithRetry(url, { fetchImpl, timeoutMs, accept }) {
  let response;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    response = await fetchImpl(url, {
      headers: { Accept: accept, "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) return response;
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 2) break;
    await delay(retryDelayMs(response.headers?.get?.("retry-after"), attempt));
  }
  throw new Error(`Wikimedia HTTP ${response?.status || "unknown"}`);
}

function retryDelayMs(retryAfter, attempt) {
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(60_000, Math.max(2000, seconds * 1000));
  }
  const date = Date.parse(String(retryAfter || ""));
  if (Number.isFinite(date)) {
    return Math.min(60_000, Math.max(2000, date - Date.now()));
  }
  return 3000 * (attempt + 1);
}

function commonsMetadata(extmetadata) {
  return {
    author: plainText(extmetadata.Artist?.value || extmetadata.Credit?.value || ""),
    license: plainText(extmetadata.LicenseShortName?.value || extmetadata.UsageTerms?.value || ""),
    licenseUrl: safeHttpsUrl(extmetadata.LicenseUrl?.value) || "",
    description: plainText(extmetadata.ImageDescription?.value || ""),
    categories: plainText(extmetadata.Categories?.value || ""),
  };
}

function looksSynthetic(metadata) {
  return /\b(text[- ]to[- ]speech|synthetic|computer[- ]generated|machine[- ]generated|AI[- ]generated|TTS|eSpeak|MaryTTS|Festival)\b/i
    .test([metadata.author, metadata.description, metadata.categories].join(" "));
}

function licenseIsReusable(value) {
  return /^(?:CC0|CC BY(?:-SA)?|Creative Commons|Public domain|PD|GFDL)/i.test(String(value).trim());
}

function localAudioPath(query, sourceUrl, extension) {
  const slug = String(query || "pronunciation")
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "pronunciation";
  const digest = createHash("sha256").update(sourceUrl).digest("hex").slice(0, 20);
  return `pronunciations/${slug}-${digest}${extension}`;
}

function missingResult(query) {
  return {
    audio: "",
    metadata: {
      version: 1,
      status: "missing",
      provider: "Wiktionary / Wikimedia Commons",
      lookupTerm: query,
      fetchedAt: new Date().toISOString(),
    },
  };
}

function errorResult(query, error) {
  return {
    audio: "",
    metadata: {
      version: 1,
      status: "error",
      provider: "Wiktionary / Wikimedia Commons",
      lookupTerm: query,
      error: String(error?.message || error).slice(0, 300),
      fetchedAt: new Date().toISOString(),
    },
  };
}



function plainText(value) {
  return String(value || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}



function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function delay(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}
