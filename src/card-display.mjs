import { normalizeDictionaryHeadword } from "./dictionary-headword.mjs";

const TECHNICAL_CARD_SOURCES = new Set([
  "4000 essential english words",
  "open english wordnet 2025",
  "english wiktionary",
  "ielts vocabulary",
]);

const IRREGULAR_FORMS = {
  arise: ["arose", "arisen"],
  bind: ["bound"],
  be: ["am", "is", "are", "was", "were", "been", "being"],
  become: ["became", "become"],
  begin: ["began", "begun"],
  break: ["broke", "broken"],
  bring: ["brought"],
  build: ["built"],
  buy: ["bought"],
  catch: ["caught"],
  choose: ["chose", "chosen"],
  come: ["came", "come"],
  creep: ["crept"],
  do: ["does", "did", "done", "doing"],
  drink: ["drank", "drunk"],
  drive: ["drove", "driven"],
  eat: ["ate", "eaten"],
  fall: ["fell", "fallen"],
  feel: ["felt"],
  find: ["found"],
  forget: ["forgot", "forgotten"],
  forgive: ["forgave", "forgiven"],
  get: ["got", "gotten"],
  give: ["gave", "given"],
  go: ["went", "gone"],
  good: ["better", "best"],
  grow: ["grew", "grown"],
  have: ["has", "had", "having"],
  hang: ["hung", "hanged"],
  hear: ["heard"],
  hold: ["held"],
  keep: ["kept"],
  kneel: ["knelt", "kneeled"],
  know: ["knew", "known"],
  lead: ["led"],
  leave: ["left"],
  leaf: ["leaves"],
  lie: ["lay", "lain", "lying"],
  lose: ["lost"],
  make: ["made"],
  man: ["men"],
  mean: ["meant"],
  meet: ["met"],
  mimic: ["mimicked", "mimicking"],
  overcome: ["overcame"],
  ox: ["oxen"],
  panic: ["panicked", "panicking"],
  pay: ["paid"],
  read: ["read"],
  repay: ["repaid"],
  run: ["ran", "run"],
  say: ["said"],
  see: ["saw", "seen"],
  seek: ["sought"],
  send: ["sent"],
  shake: ["shook", "shaken"],
  sit: ["sat"],
  sneak: ["snuck", "sneaked"],
  speak: ["spoke", "spoken"],
  stand: ["stood"],
  sting: ["stung"],
  strike: ["struck", "stricken"],
  take: ["took", "taken"],
  teach: ["taught"],
  tear: ["tore", "torn"],
  tell: ["told"],
  think: ["thought"],
  understand: ["understood"],
  wear: ["wore", "worn"],
  win: ["won"],
  withdraw: ["withdrew", "withdrawn"],
  withhold: ["withheld"],
  woman: ["women"],
  write: ["wrote", "written"],
};

export function prepareCardExtraForDisplay(extra, word, sentence = "") {
  return stripSourceLabels(filterDictionaryExamples(extra, word, sentence));
}

export function filterDictionaryExamples(extra, word, sentence = "") {
  return String(extra || "").replace(
    /<ul class="dictionary-examples">([\s\S]*?)<\/ul>/gi,
    (list, body) => {
      const items = [...body.matchAll(/<li(?:\s[^>]*)?>([\s\S]*?)<\/li>/gi)]
        .filter((match) => textContainsTarget(plainText(match[1]), word, sentence))
        .map((match) => match[0]);
      return items.length ? `<ul class="dictionary-examples">${items.join("")}</ul>` : "";
    },
  );
}

export function textContainsTarget(text, word, sentence = "") {
  const normalizedText = plainText(text);
  return targetForms(word, sentence).some((form) => {
    const phrase = escapeRegex(form).replace(/\\ /g, "\\s+");
    return new RegExp(`(^|[^A-Za-z])${phrase}(?=$|[^A-Za-z])`, "i").test(normalizedText);
  });
}

export function cardSourceForDisplay(source, extra = "") {
  const value = String(source || "").trim();
  const title = TECHNICAL_CARD_SOURCES.has(value.toLocaleLowerCase("en-US")) ? "" : value;
  const origin = String(extra).match(/data-example-origin="(generated_example|corrected_context)"/)?.[1];
  if (!origin) return title;
  const label = origin === "generated_example" ? "Учебный пример · ИИ" : "Учебный пример";
  return [title, label].filter(Boolean).join("<br>");
}

export function audioInfoForDisplay(audioInfo) {
  return String(audioInfo || "").replace(/<small>[\s\S]*?<\/small>/gi, "").trim();
}

function stripSourceLabels(extra) {
  return String(extra || "")
    .replace(/<small[^>]*>\s*(?:OEWN|Wiktionary|Open English WordNet 2025|English Wiktionary)\s*<\/small>/gi, "")
    .replace(/<small[^>]*>\s*Основание:[\s\S]*?<\/small>/gi, "")
    .replace(/<small[^>]*>\s*Исходные данные:[\s\S]*?<\/small>/gi, "")
    .replace(/<div class="dictionary-attribution">[\s\S]*?<\/div>/gi, "");
}

function targetForms(value, sentence) {
  const word = normalizeDictionaryHeadword(value);
  if (!word) return [];
  const forms = new Set([word]);
  for (const match of String(sentence || "").matchAll(/<b>([\s\S]*?)<\/b>/gi)) {
    const highlighted = normalizeDictionaryHeadword(plainText(match[1]));
    if (highlighted) forms.add(highlighted);
  }
  if (word.includes(" ")) return [...forms].sort(longestFirst);

  forms.add(`${word}s`);
  forms.add(`${word}es`);
  forms.add(`${word}ed`);
  forms.add(`${word}ing`);
  forms.add(`${word}er`);
  forms.add(`${word}est`);
  if (word.endsWith("e")) {
    forms.add(`${word}d`);
    forms.add(`${word.slice(0, -1)}ing`);
  }
  if (/[^aeiou]y$/i.test(word)) {
    forms.add(`${word.slice(0, -1)}ies`);
    forms.add(`${word.slice(0, -1)}ied`);
  }
  if (/[bcdfgklmnprst]$/i.test(word)) {
    const last = word.at(-1);
    forms.add(`${word}${last}ed`);
    forms.add(`${word}${last}ing`);
  }
  for (const form of IRREGULAR_FORMS[word] || []) forms.add(form);
  return [...forms].sort(longestFirst);
}

function longestFirst(left, right) {
  return right.length - left.length;
}

function plainText(value) {
  return String(value ?? "")
    .replace(/<br\s*\/?\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
