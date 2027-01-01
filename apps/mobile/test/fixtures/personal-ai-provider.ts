import assert from "node:assert/strict";

const checks = ["sense", "part_of_speech", "expression", "translation", "example", "evidence", "clues", "register", "details", "pronunciation"];
const rawResponse = (value: unknown) => Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }] });
export function syntheticPersonalProvider(review: "approved" | "revise" = "approved") {
  const calls: Record<string, any>[] = [];
  const provider: typeof fetch = async (url, options) => {
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    assert.equal((options!.headers as Record<string,string>).Authorization, "Bearer sk-synthetic-personal-test-only");
    const body = JSON.parse(String(options!.body)); calls.push(body);
    assert.equal(body.store, false); assert.equal(body.stream, false);
    assert.equal(body.model, "gpt-5.4-mini");
    switch (body.text.format.name) {
      case "memory_loop_target_context": return rawResponse({ status: "ready", resolved_word: "glow", resolution_note_ru: "",
        sentence: "The stars <b>glow</b> at night.", sentence_origin: "provided", observed_subtitle: "", subtitle_target: "glow",
        definition_en: "To give a steady light.", translation_ru: "светиться", part_of_speech: "verb", input_kind: "word",
        lemma: "glow", surface_form: "glow", construction: "glow", transcription: "/ɡləʊ/",
        hint_en: "To give a steady light, as a small lamp does.", usage_note_ru: "Глагол описывает мягкое постоянное свечение.",
        context_note_ru: "Здесь речь о свечении звёзд.", phrase_parts: [], source_title: "", examples: [], synonyms: [] });
      case "memory_loop_dictionary_selection": return rawResponse({ resolved_word: "glow", resolution: "unchanged", resolution_note_ru: "",
        sentence_origin: "provided", observed_subtitle: "", context_sense_id: "", sense_order: [], translations: [],
        usage_note_ru: "Постоянное свечение.", sentence: "The stars <b>glow</b> at night.",
        generated_senses: [{ part_of_speech: "verb", definition_en: "To give a steady light.", translation_ru: "светиться", examples: [], synonyms: [] }],
        generated_transcription: "/ɡləʊ/", source_title: "", hint_en: "To give a steady light, as a small lamp does." });
      case "memory_loop_usage_patterns": return rawResponse({ usage_patterns: [] });
      case "memory_loop_independent_review": return rawResponse({ status: review,
        checks: Object.fromEntries(checks.map(name => [name, { ok: review === "approved", reason_ru: "Синтетическая проверка." }])),
        issues: review === "approved" ? [] : [{ field: "meaning_en", instruction_ru: "Уточните определение." }],
        sense_evidence: { ambiguous: false, alternatives_ru: [], decisive_evidence_ru: "Синтетическая реплика." }, clarification_ru: "" });
      default: throw Error("Unexpected pipeline stage: " + body.text.format.name);
    }
  };
  return { provider, calls };
}
