import assert from "node:assert/strict";
import test from "node:test";
import { audioAppearance, audioButtonSize } from "../src/cards/audio-appearance";
import { illustrationFrame, illustrationRatio } from "../src/cards/illustration-layout";

test("the audio control doubles its original width and keeps its tap height", () => {
  assert.deepEqual(audioButtonSize, { width: 2 * 52, height: 48 });
});

test("playback changes the headphones and surface together and restores both on stop", () => {
  const before = { ...audioAppearance(false) };
  const playing = audioAppearance(true);
  assert.notEqual(playing.backgroundColor, before.backgroundColor);
  assert.notEqual(playing.ink, before.ink);
  assert.notEqual(playing.ink, playing.backgroundColor);
  assert.deepEqual(audioAppearance(false), before);
});

test("a square inside the card grows by one fifth without filling the entire row", () => {
  for (const width of [220, 280, 320, 480, 720]) {
    const oldSide = Math.min(width / 1.5, 320);
    const ratio = illustrationRatio({ nativeEvent: { source: { width: 512, height: 512 } } });
    const side = Math.min(width / ratio, illustrationFrame.maxHeight);
    assert.ok(Math.abs(side / oldSide - 1.2) < 0.001);
    assert.ok(side < width);
  }
});

test("wide images take exactly their own height on Android and the web", () => {
  for (const [width, height] of [[1898, 788], [1864, 784], [1600, 900], [800, 600]]) {
    const native = illustrationRatio({ nativeEvent: { source: { width, height } } });
    const browser = illustrationRatio({ nativeEvent: { target: { naturalWidth: width, naturalHeight: height } } });
    assert.equal(native, width / height);
    assert.equal(browser, native);
    assert.ok(Math.abs(300 / native - 300 * height / width) < 0.001);
  }
});

test("portraits and missing dimensions keep a bounded fallback frame", () => {
  for (const [width, height] of [[240, 480], [0, 0], [500, 0], [NaN, 1], [Infinity, 40]]) {
    assert.equal(illustrationRatio({ nativeEvent: { source: { width, height } } }), 1.25);
  }
  assert.equal(illustrationRatio({ nativeEvent: {} }), 1.25);
});
