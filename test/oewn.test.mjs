import test from "node:test";
import assert from "node:assert/strict";
import {
  bestOewnPronunciation,
  lookupOpenEnglishWordNet,
  normalizeDictionaryHeadword,
  oewnIsAvailable,
} from "../src/oewn.mjs";

test("локальная OEWN 2025 база содержит проверенные значения, примеры и синонимы", { skip: !oewnIsAvailable() }, () => {
  assert.equal(oewnIsAvailable(), true);
  const senses = lookupOpenEnglishWordNet("quell");
  assert.equal(senses[0].id, "quell%2:30:00::");
  assert.equal(senses[0].definitions[0], "suppress or crush completely");
  assert.ok(senses[0].examples.includes("quench a rebellion"));
  assert.ok(senses[0].synonyms.includes("squelch"));
});

test("OEWN умеет искать выражение и отдаёт IPA только из исходных данных", { skip: !oewnIsAvailable() }, () => {
  assert.equal(normalizeDictionaryHeadword("<b>To&nbsp;Deflect</b>"), "deflect");
  const senses = lookupOpenEnglishWordNet("grouchy");
  assert.equal(bestOewnPronunciation(senses), "/ˈɡɹaʊtʃi/");
});
