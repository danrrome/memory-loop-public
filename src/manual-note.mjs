const FIELD_LIMITS = {
  word: 200,
  transcription: 200,
  meaning_en: 2000,
  meaning_ru: 2000,
  sentence: 5000,
  source: 1000,
  extra: 5000,
  synonyms: 1000,
};

export function normalizeManualNoteFields(fields = {}, { allowContextResolution = false } = {}) {
  const values = Object.fromEntries(
    Object.entries(FIELD_LIMITS).map(([name, limit]) => [
      name,
      normalizedField(fields[name], name, limit),
    ]),
  );

  if (!values.word) throw new RangeError("Введите слово или выражение.");
  if (!values.sentence && !allowContextResolution) throw new RangeError("Введите предложение из книги.");

  const targetIndex = findTargetIndex(values.sentence, values.word);
  if (targetIndex < 0 && !allowContextResolution) {
    throw new RangeError("Предложение должно содержать указанное слово или выражение целиком.");
  }
  const targetEnd = targetIndex + values.word.length;

  return {
    word: escapeHtml(values.word),
    transcription: escapeHtml(values.transcription),
    meaning_en: escapeHtml(values.meaning_en),
    meaning_ru: escapeHtml(values.meaning_ru),
    sentence: targetIndex < 0 ? escapeHtml(values.sentence)
      : `${escapeHtml(values.sentence.slice(0, targetIndex))}<b>${escapeHtml(values.sentence.slice(targetIndex, targetEnd))}</b>${escapeHtml(values.sentence.slice(targetEnd))}`,
    audio: "",
    image: "",
    source: escapeHtml(values.source),
    extra: escapeHtml(values.extra),
    synonyms: escapeHtml(values.synonyms),
  };
}

function normalizedField(value, name, limit) {
  const normalized = String(value ?? "").trim();
  if (normalized.length > limit) {
    throw new RangeError(`Поле ${name} длиннее допустимых ${limit} символов.`);
  }
  return normalized;
}

function findTargetIndex(sentence, target) {
  const normalizedSentence = sentence.toLocaleLowerCase("en-US");
  const normalizedTarget = target.toLocaleLowerCase("en-US");
  let start = 0;
  while (start <= normalizedSentence.length - normalizedTarget.length) {
    const index = normalizedSentence.indexOf(normalizedTarget, start);
    if (index < 0) return -1;
    const before = sentence[index - 1] ?? "";
    const after = sentence[index + target.length] ?? "";
    const targetStartsWithWord = isWordCharacter(target[0] ?? "");
    const targetEndsWithWord = isWordCharacter(target[target.length - 1] ?? "");
    if (
      (!targetStartsWithWord || !isWordCharacter(before))
      && (!targetEndsWithWord || !isWordCharacter(after))
    ) {
      return index;
    }
    start = index + 1;
  }
  return -1;
}

function isWordCharacter(value) {
  return /[\p{L}\p{N}_]/u.test(value);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
