export const samplePack = () => ({
  format_version: 1,
  id: "test-pack",
  version: "1.0.0",
  title: { ru: "Пример", en: "Example" },
  description: { ru: "Пример", en: "Example" },
  study_language: "en",
  rights: { status: "approved", notice: "Original test content" },
  items: [
    {
      id: "puddle",
      fields: {
        word: "puddle",
        transcription: "/ˈpʌd.əl/",
        meaning_en: "A small pool of water.",
        meaning_ru: "лужа",
        sentence: "A puddle formed by the gate.",
        HintEN: "Water left on the ground after rain.",
      },
    },
  ],
});
