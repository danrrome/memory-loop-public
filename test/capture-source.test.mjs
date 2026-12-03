import test from "node:test";
import assert from "node:assert/strict";
import {
  captureSourcePrompt,
  chooseCaptureSourceTitle,
  cleanTitle,
} from "../src/capture-source.mjs";

test("capture source сохраняет оригинальное AI-название без URL", () => {
  const title = chooseCaptureSourceTitle({
    aiTitle: "Men in Black II (2002)",
    pageTitle: "Смотреть фильм Люди в черном 2 онлайн бесплатно в хорошем качестве",
  });
  assert.equal(title, "Men in Black II (2002)");
  assert.doesNotMatch(title, /https?:|онлайн/i);
});

test("детерминированный fallback удаляет рекламные слова, а URL используется только в AI prompt", () => {
  const pageTitle = "Смотреть фильм Люди в черном 2 онлайн бесплатно в хорошем качестве";
  assert.equal(cleanTitle(pageTitle), "Люди в черном 2");
  const prompt = captureSourcePrompt(pageTitle, "https://example.test/movie/5026");
  assert.match(prompt, /https:\/\/example\.test/);
  assert.equal(chooseCaptureSourceTitle({ pageTitle }), "");
  assert.equal(
    chooseCaptureSourceTitle({ originalTitle: "Men in Black II", pageTitle }),
    "Men in Black II",
  );
  assert.equal(
    chooseCaptureSourceTitle({ aiTitle: "Люди в чёрном 2", pageTitle }),
    "",
  );
});
