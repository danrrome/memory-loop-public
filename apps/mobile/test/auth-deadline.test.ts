import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { authRequestSignal } from '../src/auth/deadline';
const require=createRequire(import.meta.url);
const legacy=require('abort-controller');
test('Auth timeout works with the actual React Native controller shim without static timeout or any',async()=>{
 const original=globalThis.AbortController;
 try {
  globalThis.AbortController=legacy.AbortController;
  assert.equal(legacy.AbortSignal.timeout,undefined);
  assert.equal(legacy.AbortSignal.any,undefined);
  const source=new AbortController();
  const signal=authRequestSignal(5,source.signal);
  assert.equal(signal.aborted,false);
  await new Promise<void>(r=>signal.addEventListener('abort',()=>r(),{once:true}));
  assert.equal(signal.aborted,true);
  const linked=authRequestSignal(5000,source.signal);source.abort();assert.equal(linked.aborted,true);
  assert.equal(authRequestSignal(5000,source.signal).aborted,true);
 } finally { globalThis.AbortController=original; }
});
