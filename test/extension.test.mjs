import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const chromeRoot = "extension-chrome";
const firefoxRoot = "extension-firefox";
const chromeManifest = JSON.parse(readFileSync(`${chromeRoot}/manifest.json`, "utf8"));
const firefoxManifest = JSON.parse(readFileSync(`${firefoxRoot}/manifest.json`, "utf8"));

test("Chrome и Firefox имеют две самостоятельные browser-specific папки", () => {
  assert.equal(existsSync("extension"), false);
  for (const root of [chromeRoot, firefoxRoot]) {
    for (const file of ["manifest.json", "background.js", "popup.html", "popup.css", "popup.js", "README.md"]) {
      assert.equal(existsSync(`${root}/${file}`), true, `${root}/${file}`);
    }
  }
});

test("Chrome Manifest V3 содержит только service worker без личного ключа установки", () => {
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(chromeManifest.version, "0.5.0");
  assert.equal(chromeManifest.minimum_chrome_version, "121");
  assert.deepEqual(chromeManifest.background, { service_worker: "background.js" });
  assert.equal(Object.hasOwn(chromeManifest, "browser_specific_settings"), false);

  assert.equal(Object.hasOwn(chromeManifest, "key"), false);
});

test("Firefox Manifest V3 содержит только background scripts и Gecko-настройки", () => {
  assert.equal(firefoxManifest.manifest_version, 3);
  assert.equal(firefoxManifest.version, "0.5.0");
  assert.deepEqual(firefoxManifest.background, { scripts: ["account.js", "capture-store.js", "background.js"] });
  assert.equal(Object.hasOwn(firefoxManifest, "minimum_chrome_version"), false);
  assert.equal(Object.hasOwn(firefoxManifest, "key"), false);
  assert.equal(
    firefoxManifest.browser_specific_settings.gecko.id,
    "memory-loop-capture@example.org",
  );
  assert.equal(firefoxManifest.browser_specific_settings.gecko.strict_min_version, "142.0");
});

test("разрешения минимальны и одинаковы в обеих сборках", () => {
  for (const manifest of [chromeManifest, firefoxManifest]) {
    assert.deepEqual(manifest.optional_host_permissions, ["https://*/*"]);
    assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"]);
    assert.deepEqual(manifest.host_permissions, [
      "http://127.0.0.1/*",
      "http://localhost/*",
    ]);
  }
  assert.deepEqual(firefoxManifest.browser_specific_settings.gecko.data_collection_permissions.required, [
    "authenticationInfo",
    "browsingActivity",
    "websiteContent",
  ]);
});

test("общий runtime-код обеих сборок совпадает и синтаксически корректен", () => {
  for (const file of ["account.js", "capture-store.js", "background.js", "popup.html", "popup.css", "popup.js"]) {
    assert.equal(
      readFileSync(`${chromeRoot}/${file}`, "utf8"),
      readFileSync(`${firefoxRoot}/${file}`, "utf8"),
      file,
    );
  }
  for (const root of [chromeRoot, firefoxRoot]) {
    const background = readFileSync(`${root}/background.js`, "utf8");
    const popup = readFileSync(`${root}/popup.js`, "utf8");
    assert.doesNotThrow(() => new Function(background));
    assert.doesNotThrow(() => new Function(popup));
    assert.match(background, /originalTitle/);
    assert.match(background, /b-post__origtitle/);
    assert.match(background, /MemoryLoopCaptures/);
    assert.match(readFileSync(`${root}/account.js`, "utf8"), /X-Memory-Loop-Extension/);
  }
});
