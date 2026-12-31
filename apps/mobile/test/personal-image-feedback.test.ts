import assert from "node:assert/strict";
import test from "node:test";
import { generatePersonalIllustration, imageErrorMessage, imageRequirement } from "../src/personal/image-generation";
import { createPersonalOpenAIClient } from "../src/personal/openai-transport";
import { resources } from "../src/locales/messages";

test("an unavailable image model preserves the saved note and never triggers a fallback purchase", async () => {
  for (const [status, error] of [
    [400, { code: "invalid_value", param: "model" }],
    [404, { code: "model_not_found" }],
  ] as const) {
    let calls = 0;
    const api = createPersonalOpenAIClient({
      apiKey: "synthetic",
      fetch: async () => {
        calls++;
        return Response.json({ error: { ...error, message: "private provider details" } }, { status });
      },
    });
    await assert.rejects(api.images.generate({}), (reason: Error) => {
      assert.equal(imageErrorMessage(reason), "personal_image_model_unavailable");
      assert.doesNotMatch(reason.message, /private provider details/);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test("illustration errors do not report that the saved card was never created", () => {
  for (const [code, name] of [
    ["insufficient_quota","personal_image_credits"],
    ["PERSONAL_PROVIDER_TIMEOUT","personal_image_timeout"],
    ["PERSONAL_PROVIDER_UNAVAILABLE","personal_image_failed"],
    ["PERSONAL_KEY_REQUIRED","personal_ai_key_required"],
    ["PERSONAL_KEY_REJECTED","personal_ai_key_rejected"],
    ["PERSONAL_IMAGE_REVIEW_FAILED","personal_image_review_failed"],
    ["PERSONAL_IMAGE_PLAN_FAILED","personal_image_plan_failed"],
    ["PERSONAL_IMAGE_MODEL_UNAVAILABLE","personal_image_model_unavailable"],
  ]) {
    const key = imageErrorMessage(new Error(code));
    assert.equal(key, name);
    for (const locale of [resources.en, resources.ru]) {
      assert.ok(locale[key]);
      assert.doesNotMatch(locale[key], /no card was created|карточка не создана/i);
    }
  }
  assert.equal(imageErrorMessage(null), "personal_image_failed");
});

test("the illustration panel explains which field a manual note still needs", () => {
  assert.equal(imageRequirement(undefined, "anime"), "personal_image_definition_missing");
  assert.equal(imageRequirement("   ", "anime"), "personal_image_definition_missing");
  assert.equal(imageRequirement("A waterfall", "  "), "personal_image_style_missing");
  assert.equal(imageRequirement("A waterfall", "watercolour"), null);
});

test("a public scene without evidence calls search on repair and never buys an image", async () => {
  let attempts = 0;
  const fetchPlan: typeof fetch = async (url, options) => {
    assert.match(String(url), /responses$/);
    const body = JSON.parse(String(options?.body));
    if (++attempts === 2) assert.equal(body.tool_choice, "required");
    return Response.json({ status:"completed", output:[{ type:"message", content:[{
      type:"output_text", text:JSON.stringify({reference_kind:"public_world", source_urls:[]}),
    }] }] });
  };
  await assert.rejects(generatePersonalIllustration(
    {word:"waterfall",meaning_en:"Water falling over a ledge."}, "Naruto",
    {apiKey:"synthetic",fetch:fetchPlan},
  ), /PERSONAL_IMAGE_PLAN_FAILED/);
  assert.equal(attempts, 2);
});
