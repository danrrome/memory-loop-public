const HINT_INSTRUCTIONS = [
  "Rewrite the supplied English dictionary definition as one natural learner-friendly clue.",
  "Preserve exactly the same meaning; do not add a new sense, example, fact, synonym list, translation, or usage claim.",
  "Never use the answer itself, any inflected or derived form of it, or a phrase that contains the answer.",
  "Do not use blanks, ellipses, underscores, brackets, labels, quotation marks, HTML, or meta commentary.",
  "The clue must be a complete natural English phrase or sentence, normally 6 to 24 words.",
  "Return only the required structured field hint_en.",
].join(" ");

const HINT_SCHEMA = {
  type: "json_schema",
  name: "memory_loop_vocabulary_hint",
  strict: true,
  schema: {
    type: "object",
    properties: {
      hint_en: { type: "string" },
    },
    required: ["hint_en"],
    additionalProperties: false,
  },
};

const PLACEHOLDERS = new Set(["sb", "sth", "somebody", "someone", "something"]);
const PHRASE_STOPWORDS = new Set(["a", "an", "and", "around", "at", "by", "for", "from", "in", "of", "on", "the", "to", "with"]);

export function vocabularyHintBatchLine(note, index, model) {
  return {
    custom_id: `vocabulary-hint-${index}`,
    method: "POST",
    url: "/v1/responses",
    body: {
      model,
      store: false,
      instructions: HINT_INSTRUCTIONS,
      input: [{
        role: "user",
        content: [{
          type: "input_text",
          text: JSON.stringify({
            answer: plainText(note.word),
            part_of_speech: plainText(note.partOfSpeech),
            definition_to_rewrite: plainText(note.meaningEn),
          }),
        }],
      }],
      text: { format: HINT_SCHEMA },
      max_output_tokens: 180,
    },
  };
}

export function validateVocabularyHint(note, value) {
  const hint = plainText(value);
  if (!hint) throw new Error("подсказка пустая");
  if (hint.length < 12) throw new Error("подсказка слишком короткая");
  if (hint.length > 360) throw new Error("подсказка длиннее 360 символов");
  if (/<[^>]*>/.test(String(value))) throw new Error("подсказка содержит HTML");
  if (/\[…]|\[\.\.\.]|_{2,}|\bthe answer\b/i.test(hint)) {
    throw new Error("подсказка содержит пропуск или мета-комментарий");
  }
  const leaks = answerLeaks(note.word, hint);
  if (leaks.length) throw new Error(`подсказка раскрывает ответ: ${leaks.join(", ")}`);
  return hint;
}

export function answerLeaks(answer, hint) {
  const normalizedAnswer = plainText(answer).toLocaleLowerCase("en-US")
    .replace(/[()]/g, " ")
    .replace(/\//g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const normalizedHint = plainText(hint).toLocaleLowerCase("en-US");
  if (!normalizedAnswer || !normalizedHint) return [];

  const leaks = new Set();
  if (normalizedAnswer.includes(" ") && containsPhrase(normalizedHint, normalizedAnswer)) {
    leaks.add(normalizedAnswer);
  }
  const answerTokens = normalizedAnswer.match(/[a-z]+(?:['’-][a-z]+)*/g) || [];
  const lexicalTokens = answerTokens.filter((token) =>
    !PLACEHOLDERS.has(token)
    && (answerTokens.length === 1 || !PHRASE_STOPWORDS.has(token))
  );
  const hintTokens = new Set(normalizedHint.match(/[a-z]+(?:['’-][a-z]+)*/g) || []);
  for (const token of lexicalTokens) {
    for (const form of wordForms(token)) {
      if (hintTokens.has(form)) leaks.add(form);
    }
  }
  return [...leaks];
}

// REVERSE показывает русский перевод до ответа. Проверяем только известные
// прозрачные заимствования, а не приблизительное сходство любых двух слов:
// обычный русский перевод («судно» для vessel) остаётся допустимой подсказкой.
const RUSSIAN_ANSWER_STEMS = new Map([
  ['paradox', 'парадокс'], ['paradoxical', 'парадоксальн'],
  ['pessimist', 'пессимист'], ['pessimistic', 'пессимист'],
  ['optimist', 'оптимист'], ['optimistic', 'оптимист'],
  ['irony', 'ирони'], ['ironic', 'ирони'],
  ['sarcasm', 'сарказм'], ['sarcastic', 'саркаст'],
  ['metaphor', 'метафор'], ['metaphorical', 'метафор'],
  ['synonym', 'синоним'], ['antonym', 'антоним'],
  ['pesticide', 'пестицид'], ['physiology', 'физиолог'],
  ['premium', 'преми'], ['amnesty', 'амнист'],
  ['paraphrase', 'перефраз'], ['hyacinth', 'гиацинт'],
]);

export function reverseClueLeaks(answer, clue) {
  const leaks = new Set(answerLeaks(answer, clue));
  const headword = plainText(answer).toLowerCase().trim();
  const stems = (headword.match(/[a-z]+(?:['’-][a-z]+)*/g) || []).map(word => RUSSIAN_ANSWER_STEMS.get(word)).filter(Boolean);
  const tokens = plainText(clue).toLowerCase().match(/[а-яё]+/gu) || [];
  // Целое русское слово с допустимым началом ловит падежи и производные,
  // но не ищет произвольный фрагмент внутри соседних слов.
  for (const stem of stems) for (const token of tokens) if (token.startsWith(stem)) leaks.add(token);
  return [...leaks];
}

function containsPhrase(text, phrase) {
  const escaped = phrase.split(/\s+/).map(escapeRegex).join("\\s+");
  return new RegExp(`(^|[^a-z])${escaped}(?=$|[^a-z])`, "i").test(text);
}

function wordForms(word) {
  const forms = new Set([word, `${word}s`, `${word}es`, `${word}ed`, `${word}ing`, `${word}er`, `${word}est`]);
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
  const irregular = {
    be: ["am", "are", "is", "was", "were", "been", "being"],
    begin: ["began", "begun"],
    come: ["came"],
    do: ["did", "done"],
    eat: ["ate", "eaten"],
    fall: ["fell", "fallen"],
    feel: ["felt"],
    find: ["found"],
    get: ["got", "gotten"],
    give: ["gave", "given"],
    go: ["went", "gone"],
    grow: ["grew", "grown"],
    hang: ["hung"],
    have: ["had"],
    hear: ["heard"],
    hold: ["held"],
    keep: ["kept"],
    kneel: ["knelt", "kneeled"],
    know: ["knew", "known"],
    lead: ["led"],
    leave: ["left"],
    lose: ["lost"],
    make: ["made"],
    mean: ["meant"],
    meet: ["met"],
    pay: ["paid"],
    run: ["ran"],
    say: ["said"],
    see: ["saw", "seen"],
    seek: ["sought"],
    send: ["sent"],
    sit: ["sat"],
    speak: ["spoke", "spoken"],
    stand: ["stood"],
    take: ["took", "taken"],
    teach: ["taught"],
    tell: ["told"],
    think: ["thought"],
    understand: ["understood"],
    withdraw: ["withdrew", "withdrawn"],
    write: ["wrote", "written"],
  };
  for (const form of irregular[word] || []) forms.add(form);
  // Если сам ответ дан во множественном числе/3-м лице (chuckles), ищем
  // также формы его основы (chuckle, chuckling), а не только chucklesing.
  if (word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) {
    const roots = [word.slice(0, -1)];
    if (/(?:sses|shes|ches|xes|zes)$/.test(word)) roots.push(word.slice(0, -2));
    for (const root of roots) if (root.length >= 3) for (const form of wordForms(root)) forms.add(form);
  }
  return forms;
}

function plainText(value) {
  return String(value ?? "")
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
