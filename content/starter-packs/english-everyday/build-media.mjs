// Offline authoring utility, not used by the app or server at runtime.
// ESPEAK_NG_BIN and MAGICK_BIN may point to installed executables.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
const root = fileURLToPath(new URL("./", import.meta.url));
const pack = JSON.parse(readFileSync(root + "1.0.0.json", "utf8"));
pack.version = "1.1.0";
pack.description.ru +=
  " Схематичные рисунки и синтетическое произношение (UK).";
pack.description.en +=
  " Simple illustrations and synthetic pronunciation (UK).";
for (const item of pack.items) {
  item.media = [];
  const file = item.id + ".wav";
  execFileSync(process.env.ESPEAK_NG_BIN || "espeak-ng", [
    "-v",
    "en-gb",
    "-s",
    "145",
    "-w",
    root + "media/" + file,
    item.fields.word,
  ]);
  const add = (kind, file, mime, origin) =>
    item.media.push({
      kind,
      file,
      mime,
      sha256: createHash("sha256")
        .update(readFileSync(root + "media/" + file))
        .digest("hex"),
      rights: {
        status: "approved",
        origin,
        notice:
          kind === "audio"
            ? "Locally synthesized with eSpeak NG 1.52.0.1, built-in en-gb formant voice; no MBROLA or copied recordings."
            : "Original Memory Loop SVG illustration, rasterized to PNG; no third-party artwork.",
      },
    });
  add("audio", file, "audio/wav", "local-synthesis");
  if (["puddle", "umbrella", "drawer"].includes(item.id)) {
    execFileSync(process.env.MAGICK_BIN || "magick", [
      root + "media/" + item.id + ".svg",
      "-strip",
      "PNG32:" + root + "media/" + item.id + ".png",
    ]);
    add("image", item.id + ".png", "image/png", "original-vector");
  }
  item.fields.extra +=
    " / Audio: synthetic UK voice (eSpeak NG), not a human recording. / Аудио: синтетический британский голос, не запись диктора.";
}
writeFileSync(root + "1.1.0.json", JSON.stringify(pack, null, 2) + "\n");
