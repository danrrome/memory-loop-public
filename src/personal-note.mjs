// One adapter is used by Android and by the server's transfer verification.
// Original custom fields remain exact until the user edits the note; device
// paths and credentials are never part of this presentation data.
export function personalPresentationNote(fields, noteType, version, deckPath, study = {}) {
  const f = fields;
  return {
    ...f, word: f.word || f.Expression || f.Word || f.Question || "", sentence: f.sentence || f.Sentence || "",
    transcription: f.transcription || f.ExpressionReading || f.Transcription || "",
    meaning_en: f.meaning_en || f.MainDefinition || "", meaning_ru: f.meaning_ru || f.MeaningRU || "",
    audio: f.audio || f.Audio || "", image: f.image || f.Picture || "", extra: f.extra || f.Extra || "",
    source: f.source || "", synonyms: f.synonyms || "", audio_meta: f.audio_meta || "",
    version, note_type: noteType, fields_json: study._source_fields_json || JSON.stringify(f),
    presentation_deck_path: deckPath, personal_study: study,
  };
}
