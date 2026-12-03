import { spawn } from "node:child_process";
import {
  mkdtemp,
  writeFile,
  readFile,
  stat,
  rm,
  mkdir,
  lstat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { validateMediaBytes } from "./media-limits.mjs";
const allowedErrors = new Set([
  "INVALID_ANKI_PACKAGE",
  "UNSAFE_ARCHIVE_PATH",
  "DUPLICATE_ARCHIVE_ENTRY",
  "ARCHIVE_LIMIT",
  "IMPORT_DEPENDENCY_UNAVAILABLE",
  "UNSUPPORTED_ANKI_SCHEMA",
  "DUPLICATE_NOTE_GUID",
  "NOTE_FIELD_LIMIT",
  "UNSUPPORTED_NOTE_TYPE",
  "EMPTY_ANKI_PACKAGE",
  "INVALID_NOTE",
]);
function failure(code) {
  return Object.assign(new Error("Anki import could not be prepared."), {
    code,
    retryable: false,
  });
}
function extract(archive, directory, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "python3",
      [
        fileURLToPath(new URL("./anki_extract.py", import.meta.url)),
        archive,
        directory,
      ],
      {
        stdio: ["ignore", "ignore", "pipe"],
        detached: process.platform !== "win32",
      },
    );
    let stderr = "",
      aborted = false,
      timedOut = false;
    const stop = () => {
      if (!child.pid) return;
      try {
        process.platform === "win32"
          ? child.kill()
          : process.kill(-child.pid, "SIGTERM");
      } catch {}
    };
    const abort = () => {
      aborted = true;
      stop();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, 60000);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 65536) stop();
    });
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    child.on("error", () => {
      cleanup();
      reject(failure("IMPORT_DEPENDENCY_UNAVAILABLE"));
    });
    child.on("close", (code) => {
      cleanup();
      if (aborted) return reject(failure("CANCELLED"));
      if (timedOut) return reject(failure("ARCHIVE_LIMIT"));
      if (code === 0) return resolve();
      let error;
      try {
        error = JSON.parse(stderr.trim()).error;
      } catch {}
      reject(
        failure(allowedErrors.has(error) ? error : "INVALID_ANKI_PACKAGE"),
      );
    });
  });
}
export async function inspectAnki(bytes, { signal, workRoot, jobId } = {}) {
  validateMediaBytes(bytes, "application/zip");
  if (signal?.aborted) throw failure("CANCELLED");
  const root = workRoot || tmpdir();
  if (!isAbsolute(root)) throw failure("IMPORT_DEPENDENCY_UNAVAILABLE");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink())
    throw failure("IMPORT_DEPENDENCY_UNAVAILABLE");
  const directory = await mkdtemp(join(root, "memory-loop-apkg-")),
    cleanup = () => rm(directory, { recursive: true, force: true });
  try {
    const archive = join(directory, "input.apkg");
    if (jobId)
      await writeFile(join(directory, ".job.json"), JSON.stringify({ jobId }), {
        flag: "wx",
        mode: 0o600,
      });
    await writeFile(archive, bytes, { flag: "wx", mode: 0o600 });
    await extract(archive, directory, signal);
    const path = join(directory, "payload.json");
    if ((await stat(path)).size > 96 * 1024 * 1024)
      throw failure("ARCHIVE_LIMIT");
    const payload = JSON.parse(await readFile(path, "utf8"));
    return { directory, payload, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
