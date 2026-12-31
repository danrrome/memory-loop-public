import test from "node:test";
import assert from "node:assert/strict";
import { checkWebP, fitImage, requireSmallImage } from "../src/personal/image-limit";
import { decodeIllustration } from "../src/personal/image-generation";

const picture=decodeIllustration("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAoBCJaQAA3AA/vnQQAA=","image/webp");
test("100000 bytes pass unchanged and 100001 bytes invoke only local compression",async()=>{
  let calls=0;
  const local=async()=>{calls++;return picture;};
  const small=new Uint8Array(100000);
  const unchanged=await fitImage(small,"image/jpeg",local);
  assert.equal(unchanged.bytes,small);
  assert.equal(unchanged.mime,"image/jpeg");
  assert.equal(calls,0);
  const fitted=await fitImage(new Uint8Array(100001),"image/png",local);
  assert.equal(fitted.mime,"image/webp");
  assert.equal(fitted.bytes,picture);
  assert.equal(calls,1);
});
test("an oversized result or broken WebP is rejected before publication",async()=>{
  const large=new Uint8Array(100001);
  assert.throws(()=>requireSmallImage(large));
  assert.throws(()=>checkWebP(picture.slice(0,-1)));
  await assert.rejects(fitImage(large,"image/jpeg",async()=>large),/LIMIT/);
  await assert.rejects(fitImage(large,"image/jpeg",async()=>new Uint8Array(100)),/INVALID/);
});
