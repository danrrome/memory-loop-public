import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseDocument, DomUtils } from "htmlparser2";
import { inspectAnki } from "./anki-package.mjs";
import { ownAsset, privateAssetBytes, storePrivateAsset } from "./media.mjs";
import { ownDeck } from "./decks.mjs";
import {
  canonicalFields,
  textFields,
  ensureTemplates,
  modelOrds,
} from "./models.mjs";
import { JobFailure } from "./worker-queue.mjs";

// Replace only actual media references, never an arbitrary occurrence in vocabulary text.
export function mapAnkiMedia(text, resolve, mediaField = false) {
  let value = text.replace(
    /\[sound:([^\]\r\n]+)\]/g,
    (_, name) => "[sound:" + resolve(name, "audio") + "]",
  );
  if (/<(?:img|audio|source)\b/i.test(value)) {
    const tree = parseDocument(value);
    const walk = (node) => {
      if (["img", "audio", "source"].includes(node.name) && node.attribs?.src)
        node.attribs.src = resolve(
          node.attribs.src,
          node.name === "img" ? "image" : "audio",
        );
      for (const child of node.children || []) walk(child);
    };
    walk(tree);
    value = DomUtils.getOuterHTML(tree);
  } else if (mediaField && value.trim() && !value.includes("[sound:"))
    value = resolve(value.trim(), mediaField);
  return value;
}
const mediaFields = {
  audio: "audio",
  image: "image",
  ExpressionAudio: "audio",
  SentenceAudio: "audio",
  Picture: "image",
};
export function ankiImportHandler({ mediaRoot }) {
  return {
    async prepare(ctx) {
      const asset = await ctx.read((c, o) =>
        ownAsset(c, o, ctx.job.payload.asset_id),
      );
      const bytes = await privateAssetBytes(
        mediaRoot,
        { userId: ctx.job.user_id },
        asset,
      );
      const prepared = await inspectAnki(bytes, {
        signal: ctx.signal,
        workRoot: join(mediaRoot, ".work"),
        jobId: ctx.job.id,
      });
      ctx.cleanup(prepared.cleanup);
      await ctx.progress(40);
      return { ...prepared, sha256: asset.sha256 };
    },
    async apply(c, owner, prepared, { job, effects, signal }) {
      // Serialise imports for this owner: two different archives may contain the same GUID.
      await c.query(
        "SELECT pg_advisory_xact_lock(hashtext('anki-import'),hashtext($1))",
        [owner.userId],
      );
      const prior = await c.query(
        "SELECT result FROM product.anki_import_receipts WHERE user_id=$1 AND sha256=$2",
        [owner.userId, prepared.sha256],
      );
      if (prior.rowCount)
        return { ...prior.rows[0].result, reused: true, imported: 0 };
      if (!job.deck_id) throw new JobFailure("DECK_UNAVAILABLE");
      await ownDeck(c, owner, String(job.deck_id));
      const all = prepared.payload.notes;
      const existing = new Set(
        (
          await c.query(
            "SELECT source_guid FROM product.notes WHERE user_id=$1 AND source_guid=ANY($2::text[])",
            [owner.userId, all.map((n) => n.source_guid)],
          )
        ).rows.map((n) => n.source_guid),
      );
      const notes = all.filter((n) => !existing.has(n.source_guid)),
        assets = new Map(prepared.payload.media.map((m) => [m.name, m])),
        needed = new Map();
      // Preflight all references before any database/file write. Remote URLs are never fetched.
      for (const n of notes)
        for (const [field, value] of Object.entries(n.fields))
          mapAnkiMedia(
            value,
            (name, kind) => {
              const m = assets.get(name);
              if (!m || !m.mime_type.startsWith(kind + "/"))
                throw new JobFailure("MISSING_OR_UNSUPPORTED_MEDIA");
              needed.set(name, m);
              return name;
            },
            mediaFields[field],
          );
      const stored = new Map();
      for (const [name, m] of needed) {
        if (signal?.aborted) throw new JobFailure("CANCELLED");
        const bytes = await readFile(join(prepared.directory, m.file));
        const asset = await storePrivateAsset(c, owner, {
          bytes,
          mime: m.mime_type,
          mediaRoot,
          effects,
          provenance: {
            source: "anki_import",
            rights: "user_provided_private",
            archive_sha256: prepared.sha256,
            original_name: name,
          },
        });
        stored.set(name, asset);
      }
      const relations = [];
      const rows = notes.map((n) => {
        const fields = Object.fromEntries(
          Object.entries(n.fields).map(([key, value]) => [
            key,
            mapAnkiMedia(
              value,
              (name, kind) => {
                const a = stored.get(name);
                relations.push({
                  guid: n.source_guid,
                  asset_id: a.id,
                  role: kind,
                });
                return a.id;
              },
              mediaFields[key],
            ),
          ]),
        );
        return {
          ...canonicalFields(n.note_type, fields),
          source_guid: n.source_guid,
          note_type: n.note_type,
          fields_json: JSON.stringify(
            n.note_type === "english_context"
              ? { HintEN: fields.HintEN || "" }
              : fields,
          ),
          legacy_payload: {
            source: "anki_import",
            archive_sha256: prepared.sha256,
            original_fields: n.original_fields,
            original_id: n.original_id,
          },
        };
      });
      for (const type of new Set(notes.map((n) => n.note_type)))
        await ensureTemplates(c, owner, type);
      if (rows.length) {
        const columns = [
          "source_guid",
          "note_type",
          ...textFields,
          "fields_json",
          "legacy_payload",
        ];
        await c.query(
          `INSERT INTO product.notes(user_id,deck_id,${columns.join(",")}) SELECT $1,$2,${columns.join(",")} FROM jsonb_to_recordset($3::jsonb) AS x(${columns.map((k) => k + " " + (k === "legacy_payload" ? "jsonb" : "text")).join(",")})`,
          [owner.userId, job.deck_id, JSON.stringify(rows)],
        );
        const cardRows = notes.flatMap((n) =>
          modelOrds[n.note_type].map((ord) => ({ guid: n.source_guid, ord })),
        );
        await c.query(
          `INSERT INTO product.cards(user_id,note_id,template_ord,due) SELECT $1,n.id,x.ord,now() FROM jsonb_to_recordset($2::jsonb) AS x(guid text,ord int) JOIN product.notes n ON n.user_id=$1 AND n.source_guid=x.guid`,
          [owner.userId, JSON.stringify(cardRows)],
        );
        await c.query(
          `INSERT INTO product.note_media(user_id,note_id,asset_id,role) SELECT DISTINCT $1,n.id,x.asset_id,x.role FROM jsonb_to_recordset($2::jsonb) AS x(guid text,asset_id uuid,role text) JOIN product.notes n ON n.user_id=$1 AND n.source_guid=x.guid`,
          [owner.userId, JSON.stringify(relations)],
        );
      }
      const result = {
        imported: notes.length,
        skipped: all.length - notes.length,
        media: stored.size,
        skipped_media: prepared.payload.skipped_media,
        scheduling: "fresh",
        deck_id: String(job.deck_id),
        reused: false,
      };
      await c.query(
        "INSERT INTO product.anki_import_receipts(user_id,sha256,result) VALUES($1,$2,$3)",
        [owner.userId, prepared.sha256, result],
      );
      return result;
    },
  };
}
