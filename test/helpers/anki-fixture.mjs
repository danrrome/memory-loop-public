import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
export async function syntheticApkg(directory, mode = "legacy") {
  const path = join(directory, mode + ".apkg");
  execFileSync(
    "python3",
    [fileURLToPath(new URL("./anki-fixture.py", import.meta.url)), mode, path],
    { stdio: "pipe" },
  );
  return readFile(path);
}
