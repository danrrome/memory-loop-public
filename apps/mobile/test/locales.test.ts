import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import {
  resources,
  messages,
  formatNumber,
  formatDateTime,
  setLanguage,
  languageSnapshot,
  text,
  type MessageKey,
} from "../src/locales/messages";
import { isCatalog, isInstallResult } from "../src/starter/catalog";
test("both locale resources cover the same keys and interpolation never executes user text", () => {
  assert.deepEqual(
    Object.keys(resources.ru).sort(),
    Object.keys(resources.en).sort(),
  );
  assert.ok(Object.keys(resources.ru).length > 480);
  const params = (s: string) =>
    [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const key of Object.keys(resources.ru) as MessageKey[]) {
    assert.ok(resources.ru[key].trim());
    assert.ok(resources.en[key].trim());
    assert.deepEqual(params(resources.ru[key]), params(resources.en[key]), key);
  }
  const key = (Object.keys(resources.ru) as MessageKey[]).find(
    (k) => resources.ru[k] === "Почта подтверждена. Здравствуйте, {v0}.",
  )!;
  assert.equal(
    messages("en")(key, { v0: "<script>{v0}</script>" }),
    "Email confirmed. Welcome, <script>{v0}</script>.",
  );
  assert.throws(() => messages("en")(key), /MISSING_TRANSLATION_VALUE/);
  setLanguage("en");
  assert.equal(text("interface_language_public"), "Interface language");
  assert.equal(languageSnapshot(), "en");
  setLanguage("ru");
});
test("dates and numbers follow the selected locale and explicit study zone", () => {
  assert.equal(formatNumber(1234.5, "en"), "1,234.5");
  assert.match(formatNumber(1234.5, "ru"), /^1[\u00a0\u202f]234,5$/);
  const instant = "2026-10-20T23:45:00Z";
  assert.match(formatDateTime(instant, "ru", "Europe/Kyiv"), /21 окт/);
  assert.match(formatDateTime(instant, "en", "UTC"), /Oct 20/);
  assert.notEqual(
    formatDateTime(instant, "ru", "UTC"),
    formatDateTime(instant, "en", "UTC"),
  );
});
test("screen copy uses message resources rather than inline bilingual pairs", () => {
  const bad: string[] = [];
  function walk(path: string) {
    for (const item of readdirSync(path, { withFileTypes: true })) {
      const file = path + "/" + item.name;
      if (item.isDirectory()) {
        if (item.name !== "locales") walk(file);
        continue;
      }
      if (!/\.tsx?$/.test(file)) continue;
      const sf = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      function visit(n: ts.Node) {
        if (
          ts.isCallExpression(n) &&
          n.expression.getText(sf) === "t" &&
          n.arguments.length === 2 &&
          ts.isStringLiteral(n.arguments[1])
        )
          bad.push(file);
        if (
          (ts.isStringLiteral(n) ||
            ts.isNoSubstitutionTemplateLiteral(n) ||
            ts.isJsxText(n)) &&
          /[А-Яа-яЁё]/.test(n.text) &&
          n.text.trim() !== "Русский"
        )
          bad.push(file + ": " + n.text.slice(0, 60));
        ts.forEachChild(n, visit);
      }
      visit(sf);
    }
  }
  walk("app");
  walk("src");
  assert.deepEqual(bad, []);
});
test("starter catalog guards owner receipts and selected release metadata", () => {
  const p = {
    id: "english-everyday",
    version: "1.1.0",
    title: { ru: "Набор", en: "Pack" },
    description: { ru: "Описание", en: "Description" },
    study_language: "en",
    note_count: 8,
    card_count: 24,
    sha256: "a".repeat(64),
    rights: { status: "approved", notice: "Original" },
  };
  assert.ok(isCatalog({ format_version: 1, items: [p], installed: [] }));
  assert.ok(
    !isCatalog({
      format_version: 1,
      items: [{ ...p, card_count: 9 }],
      installed: [],
    }),
  );
  assert.ok(
    !isCatalog({
      format_version: 1,
      items: [p],
      installed: [{ pack_id: p.id, pack_version: p.version, deck_id: 42 }],
    }),
  );
  assert.ok(
    isInstallResult({
      pack_id: p.id,
      version: p.version,
      deck_id: "10",
      added: 8,
      preserved: 0,
      already_installed: false,
    }),
  );
  assert.ok(!isInstallResult({ added: -1 }));
});
