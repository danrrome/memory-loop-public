import { mkdtempSync, readFileSync, rmSync, mkdirSync, readdirSync, existsSync, copyFileSync, constants } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { DATA_DIR, MEDIA_DIR, importPayload, findNoteBySourceGuid } from "../src/database.mjs";

import { prepareEnglishImportPayload } from "../src/english-import-quality.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.argv[2]) throw new Error("Укажите путь к колоде: npm run import:anki -- /path/to/deck.apkg");
const archive = resolve(process.argv[2]);
const temporaryDirectory = mkdtempSync(resolve(tmpdir(), "english-srs-import-"));
const stagedMedia = resolve(temporaryDirectory, "media");
mkdirSync(stagedMedia);
const payloadPath = resolve(temporaryDirectory, "payload.json");

try {
  const extraction = spawnSync(
    "python3",
    [resolve(projectRoot, "scripts/extract-apkg.py"), archive, payloadPath, stagedMedia],
    { cwd: projectRoot, encoding: "utf8" },
  );
  if (extraction.status !== 0) {
    throw new Error(extraction.stderr.trim() || extraction.stdout.trim() || "Ошибка извлечения .apkg");
  }
  const payload = await prepareEnglishImportPayload(JSON.parse(readFileSync(payloadPath, "utf8")), { mediaDirectory: stagedMedia, alreadyImported: item => Boolean(item.sourceGuid && findNoteBySourceGuid(item.sourceGuid)) });
  // Preflight every collision before copying anything into the live media tree.
  const files=[];const walk=directory=>{for(const entry of readdirSync(directory,{withFileTypes:true})){const p=resolve(directory,entry.name);if(entry.isDirectory())walk(p);else if(entry.isFile())files.push(p);else throw new Error("Неподдерживаемый файл медиа.");}};walk(stagedMedia);
  const hash=p=>createHash("sha256").update(readFileSync(p)).digest("hex");
  for(const source of files){const rel=relative(stagedMedia,source),target=resolve(MEDIA_DIR,rel);if(!target.startsWith(resolve(MEDIA_DIR)+sep))throw new Error("Некорректный путь медиа.");if(existsSync(target)&&hash(source)!==hash(target))throw new Error("Media collision: "+rel);}
  const copied=[];let result;
  try{
    for(const source of files){const target=resolve(MEDIA_DIR,relative(stagedMedia,source));if(!existsSync(target)){mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target,constants.COPYFILE_EXCL);copied.push(target);}}
    result = importPayload(payload);
  }catch(error){for(const file of copied)rmSync(file);throw error;}
  console.log(
    JSON.stringify(
      {
        database: resolve(DATA_DIR, "english-srs.sqlite"),
        deck: result.deck.name,
        importedNotes: result.imported,
        skippedNotes: result.skipped,
        cardsCreated: result.cardsCreated,
        mediaFiles: payload.source.mediaCount,
        reviewsInSource: payload.source.reviewCount,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
