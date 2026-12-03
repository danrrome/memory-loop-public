import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { preparePersonalSuggestion, imageDataUrl } from "../src/personal/ai-assistant";
import { createPersonalOpenAIClient } from "../src/personal/openai-transport";
import { personalQuality } from "../src/personal/ai-quality";
import { emptyDraft } from "../src/notes/draft";
import { assertReviewedVocabulary, qualityFingerprint } from "../../../src/vocabulary-quality.mjs";

import { syntheticPersonalProvider } from "./fixtures/personal-ai-provider";

test("Personal runs the shared independent review and produces the same server fingerprint", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ query: { pages: [{ missing: true }] } });
  try {
    const mock = syntheticPersonalProvider();
    const suggestion = await preparePersonalSuggestion({ id: randomUUID(), deck_id: "1",
      draft: { ...emptyDraft(), word: "glow", sentence: "The stars glow at night." } },
    { apiKey: "sk-synthetic-personal-test-only", fetch: mock.provider });
    assert.equal(suggestion.fields.word, "glow");
    assert.match(suggestion.canonical.sentence, /<b>glow<\/b>/);
    assertReviewedVocabulary(suggestion.canonical);
    assert.equal(personalQuality.qualityFingerprint(suggestion.canonical), qualityFingerprint(suggestion.canonical));
    assert.equal(mock.calls.filter(c => c.text.format.name === "memory_loop_independent_review").length, 1);
    assert.ok(mock.calls.some(c => c.text.format.name === "memory_loop_target_context"));
    assert.doesNotMatch(JSON.stringify(suggestion), /sk-synthetic|apiKey|Authorization/);
  } finally { globalThis.fetch = originalFetch; }
});

test("Personal rejects two failed semantic reviews without a third repair", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ query: { pages: [{ missing: true }] } });
  try {
    const mock = syntheticPersonalProvider("revise");
    await assert.rejects(preparePersonalSuggestion({ id: randomUUID(), deck_id: "1",
      draft: { ...emptyDraft(), word: "glow", sentence: "The stars glow at night." } },
    { apiKey: "sk-synthetic-personal-test-only", fetch: mock.provider }), { code: "VOCABULARY_QUALITY_REJECTED" });
    assert.equal(mock.calls.filter(c => c.text.format.name === "memory_loop_independent_review").length, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test("exhausted provider credit stops after the first paid request and never echoes provider text", async () => {
  let calls = 0;
  await assert.rejects(preparePersonalSuggestion({ id: randomUUID(), deck_id: "1", draft: { ...emptyDraft(), word: "glow" } },
    { apiKey: "sk-synthetic-personal-test-only", fetch: async () => {
      calls++; return Response.json({ error: { code: "insufficient_quota", message: "private provider detail" } }, { status: 429 });
    } }), (error: any) => error.code === "VOCABULARY_PROVIDER_CREDITS" && !error.message.includes("private provider"));
  assert.equal(calls, 1);
});

test("cancelled transport makes no request and returns only explicit safe errors", async () => {
  const abort = new AbortController(); abort.abort(); let calls = 0;
  const client = createPersonalOpenAIClient({ apiKey: "sk-synthetic-personal-test-only", signal: abort.signal,
    fetch: async () => { calls++; throw Error("secret provider text"); } });
  await assert.rejects(client.responses.create({}), { code: "CANCELLED" }); assert.equal(calls, 0);
  const invalid = createPersonalOpenAIClient({ apiKey: "sk-synthetic-personal-test-only",
    fetch: async () => Response.json({ error: { message: "secret provider text" } }, { status: 401 }) });
  await assert.rejects(invalid.responses.create({}), (e: any) => e.code === "PERSONAL_KEY_REJECTED" && !e.message.includes("secret"));
});

test("image context encoding is exact and rejects unsupported media", () => {
  for (const n of [1, 2, 3, 12_289]) {
    const bytes = Uint8Array.from({ length: n }, (_,i) => i % 256);
    assert.equal(imageDataUrl(bytes, "image/png"), "data:image/png;base64," + Buffer.from(bytes).toString("base64"));
  }
  assert.throws(() => imageDataUrl(new Uint8Array(1), "image/gif"));
});

test("a failed provider response cannot become a completed analysis", async () => {
  const client = createPersonalOpenAIClient({ apiKey: "sk-synthetic-personal-test-only",
    fetch: async () => Response.json({ status: "failed", output: [{ content: [{ type: "output_text", text: "untrusted partial output" }] }] }) });
  await assert.rejects(client.responses.create({}), { code: "PERSONAL_PROVIDER_RESPONSE_INVALID" });
});
