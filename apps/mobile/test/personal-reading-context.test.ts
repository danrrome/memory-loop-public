import test from "node:test";
import assert from "node:assert/strict";
import { pronunciationIssue } from "../../../src/context-pronunciation.mjs";
import { personalQuality } from "../src/personal/ai-quality";

test("confines in the fixed expression has noun stress and the full diphthong", () => {
  const item = {word:"within the confines of", sentence:"We work <b>within the confines of</b> the law.",
    meaning_ru:"в пределах", grammar:{part_of_speech:"phrase"}};
  for(const transcription of ["/wɪˌðɪn ðə kənˈfaɪnz əv/","/wɪˌðɪn ðə ˈkɒnfɪnz əv/","/ˈkɒnfaɪnz/"]) {
    assert.match(pronunciationIssue({...item,transcription}),/ˈkɒnfaɪnz/);
  }
  assert.equal(pronunciationIssue({...item,transcription:"/wɪˌðɪn ðə ˈkɒn.faɪnz əv/"}),"");
  assert.equal(pronunciationIssue({word:"confines",part_of_speech:"verb",sentence:"The fence confines the flock.",transcription:"/kənˈfaɪnz/"}),"");
});

test("ambiguous spellings use the sense as well as the part of speech", () => {
  for(const [word,role,meaning,right,wrong] of [
    ["record","verb","записывать","/rɪˈkɔːd/","/ˈrekɔːd/"],
    ["record","noun","запись","/ˈrekɔːd/","/rɪˈkɔːd/"],
    ["lead","noun","свинец","/led/","/liːd/"],
    ["lead","noun","преимущество","/liːd/","/led/"],
    ["lead","verb","вести","/liːd/","/led/"],
    ["row","noun","ссора","/raʊ/","/rəʊ/"],
    ["row","noun","ряд","/rəʊ/","/raʊ/"],
    ["wind","verb","наматывать","/waɪnd/","/wɪnd/"],
    ["wind","noun","ветер","/wɪnd/","/waɪnd/"],
    ["live","adjective","живой","/laɪv/","/lɪv/"],
    ["live","verb","жить","/lɪv/","/laɪv/"]
  ]) {
    const note={word,grammar:{part_of_speech:role},meaning_ru:meaning};
    assert.equal(pronunciationIssue({...note,transcription:right}),"",word);
    assert.ok(pronunciationIssue({...note,transcription:wrong}),word);
  }
});

test("the independent review cannot omit its pronunciation verdict", () => {
  const {REVIEW_CHECKS:checks,validateReviewResult:validate}=personalQuality;
  assert.ok(checks.includes("pronunciation"));
  const value={status:"approved",issues:[],checks:checks.map((check:string)=>({check,ok:true})),
    sense_evidence:{ambiguous:false,alternatives_ru:[],decisive_evidence_ru:"fixture"}};
  assert.equal(validate(value).status,"approved");
  assert.throws(()=>validate({...value,checks:value.checks.filter((c:{check:string})=>c.check!=="pronunciation")}));
});
