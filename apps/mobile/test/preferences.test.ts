import test from "node:test";
import assert from "node:assert/strict";
import {
  validPreferences,
  validTimeZone,
  toggleLanguage,
} from "../src/product/preferences";
test("study settings require supported unique languages and an IANA time zone", () => {
  assert.equal(validPreferences(["en", "ja"], "Asia/Tokyo"), true);
  assert.equal(validPreferences([], "UTC"), false);
  assert.equal(validPreferences(["en", "en"], "UTC"), false);
  assert.equal(validTimeZone(""), false);
  assert.equal(validTimeZone("Europe/Unknown"), false);
  assert.deepEqual(toggleLanguage(["en"], "ja"), ["en", "ja"]);
  assert.deepEqual(toggleLanguage(["en"], "en"), []);
});

test('review frequency accepts the five presets and supports older profiles without the new field', async()=>{
 const {reviewRetentionOptions,validReviewRetention}=await import('../src/product/preferences');
 const {isProfile}=await import('../src/auth/session-api');
 assert.deepEqual([...reviewRetentionOptions],[0.85,0.875,0.9,0.925,0.95]);
 const profile={id:'owner',version:1,onboarding_completed:true,display_name:'Owner',interface_language:'ru',translation_language:'ru',study_languages:['en'],study_time_zone:'Europe/London'};
 assert.ok(isProfile(profile));
 for(const value of reviewRetentionOptions){assert.ok(validReviewRetention(value));assert.ok(isProfile({...profile,request_retention:value}));}
 for(const value of [null,90,'0.9',0.86]){assert.equal(validReviewRetention(value),false);assert.equal(isProfile({...profile,request_retention:value}),false);}
});
