import test from "node:test";
import assert from "node:assert/strict";
import { extractWiktionaryPronunciation } from "../src/wiktionary.mjs";

test("Wiktionary parser отдаёт британскую IPA раньше общей и американской", () => {
  const result = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{IPA|en|/ˈn(j)uːtrəl/}}
* {{IPA|en|/ˈbrɪt.ɪʃ/|a=Received Pronunciation}}
* {{IPA|en|/ˈjuː.es/|a=General American}}
===Adjective===
# test
`, "example");
  assert.equal(result.ipa, "/ˈbrɪt.ɪʃ/");
  assert.equal(result.variety, "British English");
});

test("Wiktionary parser использует общую IPA и не подменяет её US-вариантом", () => {
  const result = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{IPA|en|/ˈɡɹaʊt͡ʃi/}}
* {{IPA|en|/fake-us/|a=US}}
===Adjective===
# Irritable.
`, "grouchy");
  assert.equal(result.ipa, "/ˈɡɹaʊt͡ʃi/");
  assert.equal(result.variety, "General English");
  assert.match(result.sourceUrl, /en\.wiktionary\.org\/wiki\/grouchy/);
});

test("при отсутствии Wiktionary IPA parser оставляет поле пустым", () => {
  const result = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{audio|en|strike-down.ogg|a=US}}
===Verb===
# To [[kill]] (someone or something); to cause to [[die]] suddenly.
#: {{uxi|en|May the Lord '''strike down''' those sinners!}}
# {{lb|en|law}} To [[invalidate]] (a [[law]], [[statute]] etc.)
====Synonyms====
* {{l|en|quash}}, {{l|en|invalidate}}
`, "strike down");
  assert.equal(result.ipa, "");
  assert.equal(result.audioCandidates[0].accent, "US · General American");
  assert.equal(result.audioCandidates[0].isUk, false);
  assert.equal(result.pageFound, true);
  assert.equal(result.senses.length, 2);
  assert.equal(result.senses[0].definitions[0], "To kill (someone or something); to cause to die suddenly.");
  assert.equal(result.senses[0].examples[0], "May the Lord strike down those sinners!");
  assert.ok(result.senses[0].synonyms.includes("quash"));
  assert.match(result.senses[1].definitions[0], /^\(law\) To invalidate/);
});

test("Wiktionary parser ставит живую UK-запись раньше аудио других стран", () => {
  const result = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{audio|en|En-us-example.ogg|a=US}}
* {{audio|en|LL-Q1860 (eng)-Example-example.wav|a=Southern England}}
* {{audio|en|En-au-example.ogg|a=Australia}}
===Noun===
# test
`, "example");
  assert.equal(result.audioCandidates.length, 3);
  assert.equal(result.audioCandidates[0].filename, "LL-Q1860 (eng)-Example-example.wav");
  assert.equal(result.audioCandidates[0].accent, "UK");
  assert.equal(result.audioCandidates[0].countryCode, "GB");
  assert.equal(result.audioCandidates[1].countryCode, "US");
  assert.equal(result.audioCandidates[2].countryCode, "AU");
});

test("Wiktionary parser сохраняет usage notes и реальные примеры конструкций", () => {
  const result = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{IPA|en|/əˈfɹeɪd/}}
===Adjective===
# Impressed with fear or apprehension; in fear.
#: {{ux|en|He is '''afraid of''' death.}}
#: {{ux|en|He is '''afraid to''' ask her out.}}
# Regretful, sorry. [with that (+ clause) or clause]
#: {{ux|en|I am afraid I cannot help you in this matter.}}
====Usage notes====
* {{m|en|afraid}} is often followed by the preposition {{m|en|of}} and the object of fear, by an infinitive, or by a dependent clause.
====Derived terms====
* {{l|en|I'm afraid}}
`, "afraid");

  assert.deepEqual(result.usageNotes, [
    "afraid is often followed by the preposition of and the object of fear, by an infinitive, or by a dependent clause.",
  ]);
  assert.deepEqual(result.senses[0].examples, [
    "He is afraid of death.",
    "He is afraid to ask her out.",
  ]);
  assert.equal(result.senses[1].examples[0], "I am afraid I cannot help you in this matter.");
});

test("Wiktionary parser находит базовую форму изменённого слова", () => {
  const result = extractWiktionaryPronunciation(`
==English==
===Pronunciation===
* {{IPA|en|/ˈskɜːtɪŋ/}}
===Verb===
# {{present participle of|en|skirt||lang=en}}
===Noun===
# Material used as a decorative border.
`, "skirting");
  assert.deepEqual(result.lemmas, ["skirt"]);
});
