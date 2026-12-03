import type { MessageKey } from "../locales/messages";
const names: Record<string, MessageKey> = {
  word: "word_or_phrase_bec542",
  transcription: "transcription_1f5eb2",
  meaning_en: "english_definition_af3e9d",
  meaning_ru: "translation_e41fa9",
  sentence: "sentence_20aae8",
  HintEN: "cloze_hint_cc2153",
  extra: "usage_and_notes_b1d5d5",
  synonyms: "synonyms_bae665",
  source: "source_857973",
  Expression: "expression_3b5f6a",
  ExpressionReading: "reading_4650e7",
  ExpressionFurigana: "furigana_b5a2f6",
  MainDefinition: "definition_b8c97f",
  Sentence: "sentence_20aae8",
  SentenceFurigana: "sentence_furigana_c2678d",
  SentenceTranslation: "sentence_translation_f9b702",
  Notes: "notes_fd1a6d",
  PitchAccent: "pitch_accent_727a2f",
  PitchAccentNotes: "pitch_notes_67e3de",
  Frequency: "frequency_895490",
  KanjiDetails: "kanji_5df2de",
  RelatedWords: "related_words_d7e15f",
  ScriptTitle: "script_f7cb07",
  Category: "category_27ae76",
  Question: "question_bbd04f",
  AudioLabel: "audio_841acf",
  VoiceLabel: "voice_94b291",
};
export function fieldLabel(key: string, t: (key: MessageKey) => string) {
  return names[key] ? t(names[key]) : key;
}
