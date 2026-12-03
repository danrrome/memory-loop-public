import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const activity = readFileSync(
  new URL("../android/app/src/main/java/io/memoryloop/app/MainActivity.java", import.meta.url),
  "utf8",
);
const gradle = readFileSync(new URL("../android/app/build.gradle", import.meta.url), "utf8");
const manifest = readFileSync(
  new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url),
  "utf8",
);

test("Android shell учитывает верхний и нижний системные inset", () => {
  assert.match(activity, /getSystemWindowInsetTop\(\)/);
  assert.match(activity, /getSystemWindowInsetBottom\(\)/);
  assert.match(activity, /setPadding\(0, topInset, 0, bottomInset\)/);
});

test("возврат из системной галереи не перезагружает страницу с выбранными файлами", () => {
  const start=activity.indexOf('protected void onResume()');
  const resume=start<0?'':activity.slice(start,activity.indexOf('\n    @Override',start+1));
  assert.doesNotMatch(resume,/webView\.reload\(/);
  assert.match(activity,/callback\.onReceiveValue\(images\.isEmpty\(\)/);
});

test("Android имеет актуальную версию, динамический User-Agent и density PNG launcher", () => {
  assert.match(gradle, /versionCode 8/);
  assert.match(gradle, /versionName "1\.1\.0"/);
  assert.match(activity, /MemoryLoopAndroid\/" \+ BuildConfig\.VERSION_NAME/);
  assert.match(manifest, /android:icon="@mipmap\/ic_launcher"/);
  assert.match(manifest, /android:roundIcon="@mipmap\/ic_launcher"/);
  const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [density, size] of Object.entries(sizes)) {
    const path = new URL(`../android/app/src/main/res/mipmap-${density}/ic_launcher.png`, import.meta.url);
    assert.equal(existsSync(path), true, density);
    const png = readFileSync(path);
    assert.equal(png.readUInt32BE(16), size, `${density} width`);
    assert.equal(png.readUInt32BE(20), size, `${density} height`);
    assert.equal(png[25], 2, `${density} must be opaque RGB`);
  }
});
