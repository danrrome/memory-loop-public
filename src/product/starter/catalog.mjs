import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { ProductApiError } from "../errors.mjs";
import { validateFields, modelOrds } from "../models.mjs";
// Only reviewed, bundled releases enter this list. No filesystem discovery or personal imports.
const releases = ["1.0.0", "1.1.0"].map((version) =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../content/starter-packs/english-everyday/${version}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  ),
);
const latest = () => [...new Map(releases.map((p) => [p.id, p])).values()];

export function validatePack(pack) {
  const fail = () => {
    throw new Error("INVALID_STARTER_PACK");
  };
  if (
    !pack ||
    pack.format_version !== 1 ||
    !/^[a-z][a-z0-9-]{2,63}$/.test(pack.id) ||
    !/^[1-9]\d*\.\d+\.\d+$/.test(pack.version) ||
    pack.study_language !== "en" ||
    !["ru", "en"].every(
      (l) =>
        typeof pack.title?.[l] === "string" &&
        pack.title[l].trim() &&
        pack.title[l].length <= 80 &&
        !pack.title[l].includes("::") &&
        typeof pack.description?.[l] === "string",
    ) ||
    !Array.isArray(pack.items) ||
    !pack.items.length ||
    pack.items.length > 100 ||
    pack.rights?.status !== "approved" ||
    !pack.rights?.notice
  )
    fail();
  const ids = new Set();
  for (const item of pack.items) {
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(item.id) || ids.has(item.id)) fail();
    ids.add(item.id);
    validateFields("english_context", item.fields);
    if (
      ![
        "word",
        "transcription",
        "meaning_en",
        "meaning_ru",
        "sentence",
        "HintEN",
      ].every((k) => item.fields[k]?.trim())
    )
      fail();
    if (item.media !== undefined) {
      if (!Array.isArray(item.media) || item.media.length > 2) fail();
      const kinds = new Set();
      for (const a of item.media) {
        if (
          !["audio", "image"].includes(a.kind) ||
          kinds.has(a.kind) ||
          !/^[-a-z0-9]+\.(png|wav)$/.test(a.file) ||
          a.mime !== (a.kind === "audio" ? "audio/wav" : "image/png") ||
          !a.file.endsWith(a.kind === "audio" ? ".wav" : ".png") ||
          !/^[a-f0-9]{64}$/.test(a.sha256) ||
          a.rights?.status !== "approved" ||
          !a.rights.notice
        )
          fail();
        kinds.add(a.kind);
      }
    }
    if (item.fields.audio || item.fields.image) fail(); // Links are assigned to owned media during installation.
  }
  return pack;
}
export const packDigest = (pack) =>
  createHash("sha256").update(JSON.stringify(pack)).digest("hex");
for (const pack of releases) validatePack(pack);
export function allowedPack(id, version) {
  const pack = releases.find((p) => p.id === id && p.version === version);
  if (!pack) throw new ProductApiError("NOT_FOUND");
  return pack;
}
export function listStarterPacks() {
  return {
    format_version: 1,
    items: latest().map((p) => ({
      id: p.id,
      version: p.version,
      title: p.title,
      description: p.description,
      study_language: p.study_language,
      note_count: p.items.length,
      card_count: p.items.length * modelOrds.english_context.length,
      sha256: packDigest(p),
      rights: p.rights,
    })),
  };
}
