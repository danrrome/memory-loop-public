import { randomUUID, createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  writeFile,
  open,
  lstat,
  rm,
  rename,
} from "node:fs/promises";
import { createReadStream, constants } from "node:fs";
import { join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { objectOnly, uuidId } from "../http.mjs";
import { ProductApiError } from "../errors.mjs";
import { privateAssetBytes } from "../media.mjs";
import { jobDto } from "../jobs.mjs";
export const EXPORT_TTL_MS = 24 * 3600 * 1000;
const tables = [
  "note_batches", "note_batch_items", "note_batch_images",
  "starter_installations",
  "starter_items",
  "profiles",
  "user_settings",
  "decks",
  "templates",
  "notes",
  "cards",
  "review_log",
  "statistics_events",
  "note_media",
  "legacy_auxiliary",
];
export async function exportDirectory(root, owner) {
  if (!isAbsolute(root || ""))
    throw new ProductApiError("MEDIA_NOT_CONFIGURED");
  uuidId(owner);
  let path = root;
  for (const part of [null, "exports", owner]) {
    if (part) {
      path = join(path, part);
      await mkdir(path, { recursive: true, mode: 0o700 });
    }
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new ProductApiError("MEDIA_NOT_CONFIGURED");
  }
  return path;
}
export async function createExport(c, u, { body, key, mediaRoot }) {
  objectOnly(body, [], []);
  if (!isAbsolute(mediaRoot || ""))
    throw new ProductApiError("MEDIA_NOT_CONFIGURED");
  await c.query(
    "SELECT pg_advisory_xact_lock(hashtext('account-export-request'),hashtext($1))",
    [u.userId],
  );
  const active = await c.query(
    "SELECT 1 FROM product.account_exports WHERE user_id=$1 AND expires_at>now()",
    [u.userId],
  );
  if (active.rowCount) throw new ProductApiError("RATE_LIMITED");
  const recent = await c.query(
    "SELECT 1 FROM product.jobs WHERE user_id=$1 AND kind='export' AND (status IN ('queued','running') OR created_at>now()-interval '1 hour')",
    [u.userId],
  );
  if (recent.rowCount) throw new ProductApiError("RATE_LIMITED");
  return jobDto(
    (
      await c.query(
        "INSERT INTO product.jobs(id,user_id,kind,idempotency_key,payload,max_attempts) VALUES($1,$2,'export',$3,'{}',1) RETURNING *",
        [randomUUID(), u.userId, uuidId(key)],
      )
    ).rows[0],
  );
}
export async function listExports(c, u) {
  return {
    items: (
      await c.query(
        "SELECT id,byte_size::text,sha256,created_at,expires_at FROM product.account_exports WHERE user_id=$1 AND expires_at>now() ORDER BY created_at DESC",
        [u.userId],
      )
    ).rows.map((row) => ({
      ...row,
      created_at: new Date(row.created_at).toISOString(),
      expires_at: new Date(row.expires_at).toISOString(),
    })),
  };
}
export async function getExport(c, u, { params, now, mediaRoot, effects }) {
  uuidId(params[0]);
  const e = (
    await c.query(
      "SELECT * FROM product.account_exports WHERE user_id=$1 AND id=$2 AND expires_at>$3",
      [u.userId, params[0], now],
    )
  ).rows[0];
  if (!e) throw new ProductApiError("NOT_FOUND");
  const directory = await exportDirectory(mediaRoot, u.userId),
    file = await open(
      join(directory, e.id + ".zip"),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
  try {
    const s = await file.stat();
    if (!s.isFile() || s.size !== Number(e.byte_size))
      throw new ProductApiError("NOT_FOUND");
    const stream = file.createReadStream({ autoClose: true });
    const close = async () => {
      stream.destroy();
    };
    close.readOnly = true;
    effects?.push(close);
    return {
      stream,
      mime: "application/zip",
      size: s.size,
      filename: "memory-loop-export.zip",
    };
  } catch (e) {
    await file.close();
    throw e;
  }
}
function zip(directory, path, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "python3",
      [
        fileURLToPath(new URL("./export_zip.py", import.meta.url)),
        directory,
        path,
      ],
      { stdio: "ignore" },
    );
    const stop = () => child.kill("SIGTERM");
    const timer = setTimeout(stop, 10 * 60 * 1000);
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      code === 0 && !signal?.aborted
        ? resolve()
        : reject(
            Object.assign(Error("Export failed"), { code: "EXPORT_FAILED" }),
          );
    });
  });
}
export function exportHandler({ mediaRoot }) {
  return {
    async prepare(ctx) {
      const directory = await exportDirectory(mediaRoot, ctx.job.user_id),
        work = await mkdtemp(join(directory, ".work-"));
      ctx.cleanup(() => rm(work, { recursive: true, force: true }));
      const payload = join(work, "payload");
      await mkdir(payload, { mode: 0o700 });
      await mkdir(join(payload, "data"));
      await mkdir(join(payload, "media"));
      const manifest = {
        format: "memory-loop-export",
        version: 1,
        created_at: new Date().toISOString(),
        tables: {},
        media: [],
        excluded: [
          "passwords",
          "tokens",
          "server configuration",
          "temporary import archives",
          "current job payloads",
        ],
        restore:
          "Portable JSON Lines and original media; not an Anki package or an automatic restore command.",
      };
      await ctx.read(async (c, u) => {
        let total = 0;
        for (const table of tables) {
          const f = await open(
            join(payload, "data", table + ".ndjson"),
            "wx",
            0o600,
          );
          let count = 0;
          try {
            await c.query(
              `DECLARE export_rows NO SCROLL CURSOR FOR SELECT to_jsonb(t)-'user_id' AS row FROM product.${table} t WHERE user_id=$1`,
              [u.userId],
            );
            for (;;) {
              if (ctx.signal.aborted) throw Error("Cancelled");
              const { rows } = await c.query(
                "FETCH FORWARD 500 FROM export_rows",
              );
              if (!rows.length) break;
              for (const { row } of rows) {
                const line = JSON.stringify(row) + "\n";
                total += Buffer.byteLength(line);
                if (total > 256 * 1024 * 1024)
                  throw Object.assign(Error("Export too large"), {
                    code: "EXPORT_LIMIT",
                  });
                await f.write(line);
                count++;
              }
            }
            await c.query("CLOSE export_rows");
          } finally {
            await f.close();
          }
          manifest.tables[table] = {
            file: "data/" + table + ".ndjson",
            records: count,
          };
        }
        // Only linked study media, not temporary uploaded APKGs or other-account files.
        const { rows } = await c.query(
          "SELECT DISTINCT a.* FROM product.media_assets a JOIN product.note_media m ON m.user_id=a.user_id AND m.asset_id=a.id WHERE a.user_id=$1 ORDER BY a.id",
          [u.userId],
        );
        for (const asset of rows) {
          if (ctx.signal.aborted) throw Error("Cancelled");
          const bytes = await privateAssetBytes(mediaRoot, u, asset);
          await writeFile(join(payload, "media", asset.id), bytes, {
            flag: "wx",
            mode: 0o600,
          });
          manifest.media.push({
            id: asset.id,
            file: "media/" + asset.id,
            mime_type: asset.mime_type,
            sha256: asset.sha256,
            byte_size: bytes.length,
          });
        }
      });
      await writeFile(
        join(payload, "manifest.json"),
        JSON.stringify(manifest, null, 2),
        { flag: "wx", mode: 0o600 },
      );
      const archive = join(work, "export.zip");
      await zip(payload, archive, ctx.signal);
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(archive)) hash.update(chunk);
      return {
        archive,
        directory,
        id: randomUUID(),
        sha256: hash.digest("hex"),
        byte_size: (await lstat(archive)).size,
      };
    },
    async apply(c, u, p, { job, effects }) {
      const target = join(p.directory, p.id + ".zip");
      await rename(p.archive, target);
      effects.push(() => rm(target, { force: true }));
      const expires = new Date(Date.now() + EXPORT_TTL_MS).toISOString();
      await c.query(
        "INSERT INTO product.account_exports(id,user_id,job_id,byte_size,sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
        [p.id, u.userId, job.id, p.byte_size, p.sha256, expires],
      );
      return { export_id: p.id, expires_at: expires, byte_size: p.byte_size };
    },
  };
}
