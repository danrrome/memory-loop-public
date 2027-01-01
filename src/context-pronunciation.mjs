import { plainTypingText } from "./typing-card-core.mjs";

// The reviewer evaluates every headword. These extra cross-checks cover
// common British readings for which a plausible transcription can still
// belong to the wrong word class or meaning. Never infer a reading from
// the presence of an article alone.
export const readingInstruction =
  "Resolve the British pronunciation of the entire headword in this sense. " +
  "Identify the grammatical role of each ambiguous component inside a phrase, " +
  "using the example, construction, English definition and Russian meaning together. " +
  "Check the stressed syllable, vowel quality, diphthongs and voiced endings. " +
  "Transcribe the dictionary form, not an inflected form from the example. " +
  "Do not assume the first dictionary or speech-engine reading is correct. " +
  "For example, in 'within the confines of' the plural noun is /ˈkɒnfaɪnz/, " +
  "whereas the verb 'confines' is /kənˈfaɪnz/. Keep the whole fixed expression.";

const text = value => plainTypingText(value || "").toLowerCase().trim().replace(/\s+/g, " ");
const byRole = {
  record: {noun: "ˈrekɔːd", verb: "rɪˈkɔːd"},
  permit: {noun: "ˈpɜːmɪt", verb: "pəˈmɪt"},
  object: {noun: "ˈɒbdʒɪkt", verb: "əbˈdʒekt"},
  present: {noun: "ˈprezənt", adjective: "ˈprezənt", verb: "prɪˈzent"},
  export: {noun: "ˈekspɔːt", verb: "ɪkˈspɔːt"},
  import: {noun: "ˈɪmpɔːt", verb: "ɪmˈpɔːt"},
  conduct: {noun: "ˈkɒndʌkt", verb: "kənˈdʌkt"},
  increase: {noun: "ˈɪŋkriːs", verb: "ɪnˈkriːs"},
  conflict: {noun: "ˈkɒnflɪkt", verb: "kənˈflɪkt"},
};

// Only unambiguous evidence is strong enough for a local rule. For
// instance, a noun "lead" can mean either a metal or an advantage.
export function expectedReading(note) {
  const word = text(note.word);
  const example = text(note.sentence);
  const role = text(note.grammar?.part_of_speech || note.part_of_speech);
  const sense = text(note.meaning_en) + " " + text(note.meaning_ru);
  if (/\bthe confines of\b/.test(word) ||
      (word === "confines" && (role === "noun" || /\bthe confines of\b/.test(example))))
    return { sound: "ˈkɒnfaɪnz", part: true };
  if (word === "confines" && role === "verb") return { sound: "kənˈfaɪnz" };
  if (Object.hasOwn(byRole, word) && Object.hasOwn(byRole[word], role))
    return {sound: byRole[word][role], stressOnly: true};
  if (word === "lead") {
    if (role === "verb") return {sound:"liːd"};
    const metal = /свинец|свинц|\b(?:heavy metal|metallic element|chemical element)\b/.test(sense);
    const other = /преимуществ|лидерств|поводок|\b(?:advantage|leash|winning position)\b/.test(sense);
    if (metal !== other) return {sound:metal ? "led" : "liːd"};
  }
  if (word === "live" && role === "verb") return {sound:"lɪv"};
  if (word === "live" && ["adjective","adverb"].includes(role)) return {sound:"laɪv"};
  if (word === "row") {
    const fight = /ссор|скандал|\b(?:quarrel|argument)\b/.test(sense);
    const line = /греб|весл|вёсла|(?:^|\s)ряд(?:\s|,|$)|\b(?:oars|line of|seats)\b/.test(sense);
    if (fight !== line) return {sound:fight ? "raʊ" : "rəʊ"};
  }
  if (word === "wind") {
    if (role === "verb" && /наматыв|заводить|извива|\b(?:coil|twist|clock|wrap)\b/.test(sense)) return {sound:"waɪnd"};
    if (role === "noun" && /ветер|ветра|\b(?:air|breeze)\b/.test(sense)) return {sound:"wɪnd"};
  }
  return null;
}

// Keep phonemic contrasts. Dots, spacing and /r/ vs /ɹ/ are notation.
function compact(value) {
  return text(value).normalize("NFC").replace(/[\/\[\].\s]/gu, "").replace(/ɹ/g,"r").replace(/ɛ/g,"e");
}
export function pronunciationIssue(note) {
  const expected = expectedReading(note);
  if (!expected) return "";
  const actual = compact(note.transcription);
  const sound = compact(expected.sound);
  const phrase = text(note.word) === "within the confines of";
  // In a learner transcription the stress mark precedes the syllable,
  // including its initial consonant. Speech engines use a different order.
  const ok = phrase ? /^wɪ[ˈˌ]?[ðθ]ɪnð[əɪi]ˈkɒnfaɪnz[əɒ]v$/u.test(actual) :
    expected.part ? actual.includes(sound) :
    expected.stressOnly ? actual.split("ˈ").length === 2 && actual.startsWith("ˈ") === sound.startsWith("ˈ") :
    actual.replace(/[ˈˌ]/g,"") === sound.replace(/[ˈˌ]/g,"");
  return ok ? "" : "Перепроверьте британское чтение и ударение по значению и примеру. Ожидаемое чтение " +
    (expected.part ? "слова confines внутри выражения" : "заголовка") + " /" + expected.sound + "/. Сохраните все слова выражения.";
}
