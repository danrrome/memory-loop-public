import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {isolationConfigured} from './helpers/product-isolation-fixture.mjs';
import {clientFixture} from './helpers/product-client-fixture.mjs';
import {productOriginPolicy} from '../src/product/origins.mjs';
test('product CORS requires exact origins and allowed preflight headers, not an extension-shaped wildcard',()=>{
 const chrome='chrome-extension://'+'a'.repeat(32),firefox='moz-extension://11111111-1111-4111-8111-111111111111',policy=productOriginPolicy('https://app.example.test/api/v1',[chrome,firefox]),url=new URL('https://app.example.test/api/v1/me');
 assert.throws(()=>productOriginPolicy(url.origin+'/api/v1',['https://attacker.test']));
 for(const origin of ['null','https://attacker.test','chrome-extension://'+'b'.repeat(32),'moz-extension://22222222-2222-4222-8222-222222222222'])assert.throws(()=>policy({method:'GET',headers:{origin}},url),{code:'FORBIDDEN'});
 for(const origin of [chrome,firefox]){assert.throws(()=>policy({method:'GET',headers:{origin}},url),{code:'FORBIDDEN'});assert.equal(policy({method:'GET',headers:{origin,'x-memory-loop-extension':'Memory-Loop-Capture/2'}},url).credentials,false);assert.equal(policy({method:'OPTIONS',headers:{origin,'access-control-request-method':'POST','access-control-request-headers':'Authorization,Content-Type,Idempotency-Key'}},url).origin,origin);}
 assert.throws(()=>policy({method:'OPTIONS',headers:{origin:chrome,'access-control-request-method':'POST','access-control-request-headers':'X-Unknown'}},url),{code:'FORBIDDEN'});
 assert.equal(policy({method:'GET',headers:{}},url).origin,undefined);
});
test('popup-only account and capture messages cannot be invoked from a page content script',async()=>{
 const source=await readFile(new URL('../extension-chrome/background.js',import.meta.url),'utf8');let listener,calls=0;
 const sandbox={MemoryLoopAccount:{create:()=>({login:async()=>{calls++;return{};}})},MemoryLoopCaptures:{create:()=>({})},chrome:{runtime:{id:'test-id',getURL:p=>'chrome-extension://test-id/'+p,onMessage:{addListener:fn=>listener=fn}}}};
 vm.runInNewContext(source,sandbox);let result;listener({type:'ACCOUNT_LOGIN',payload:{email:'fake',password:'fake'}},{id:'test-id',url:'https://page.test',tab:{id:7}},r=>result=r);assert.equal(result.ok,false);assert.equal(calls,0);
 listener({type:'START_CAPTURE',payload:{}},{id:'test-id',url:'https://page.test',tab:{id:7}},r=>result=r);assert.equal(result.ok,false);
 listener({type:'ACCOUNT_LOGIN',payload:{}},{id:'test-id',url:'chrome-extension://test-id/popup.html'},r=>result=r);await new Promise(r=>setImmediate(r));assert.equal(result.ok,true);assert.equal(calls,1);
});
test('a cookie changed by another tab cannot silently serve a different owner to an old page', {skip:!isolationConfigured},async()=>{
 const h=await clientFixture();try{const a=await h.login('web','a'),b=await h.login('web','b');
 assert.equal((await h.request('/me',{cookie:b.cookie,headers:{'X-Memory-Loop-Account':a.profile.id}})).status,401);
 assert.equal((await h.request('/me',{cookie:b.cookie,headers:{'X-Memory-Loop-Account':b.profile.id}})).status,200);
 assert.equal((await h.request('/auth/web/session',{cookie:a.cookie,bearer:'anything'})).status,401);
 const origin=h.extensionOrigins[0];assert.equal((await h.request('/me',{headers:{Origin:origin}})).status,403);
 const preflight=await h.request('/captures',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'Authorization,Content-Type,Idempotency-Key,X-Memory-Loop-Extension'}});assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-credentials'),null);
 }finally{await h.close();}
});
