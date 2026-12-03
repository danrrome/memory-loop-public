import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {recoveryConfig,createRecoveryHandler} from '../src/product/auth/recovery-server.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const subject='11111111-1111-4111-8111-111111111111';
async function fixture(t,fetcher,options={}){
 const base=process.env.TMPDIR||process.cwd()+'/tmp/auth-recovery-tests';
 await mkdir(base,{recursive:true});
 const root=await mkdtemp(join(base,'recovery-'));
 const env={RECOVERY_PUBLIC_ORIGIN:'http://127.0.0.1',RECOVERY_OWNER_SUBJECT:subject,RECOVERY_OWNER_EMAIL:'owner@example.test',
 RECOVERY_SMTP_USER:'smtp@example.test',RECOVERY_SMTP_FROM:'from@example.test',RECOVERY_STATE_ROOT:root,
 RECOVERY_SETUP_HASH:hash('setup-test-capability'),RECOVERY_OPERATOR_HASH:hash('operator-test-capability')};
 const config={...recoveryConfig(env,{allowLocalHttp:true})};
 const server=createServer((req,res)=>handler(req,res));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));config.origin='http://127.0.0.1:'+server.address().port;
 const handler=createRecoveryHandler({config,fetcher,...options});
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});});
 const call=(path,body,token,origin=config.origin)=>fetch(config.origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
 return {root,config,call};
}
test('SMTP intake requires capability and origin, stores once privately without echoing the key',async t=>{
 const f=await fixture(t,()=>{throw Error('unexpected network');});const password='test-smtp-password-with-no-real-value';
 assert.equal((await f.call('/auth/api/mail-setup',{password})).status,403);
 assert.equal((await f.call('/auth/api/mail-setup',{password},'setup-test-capability','https://foreign.example')).status,403);
 let r=await f.call('/auth/api/mail-setup',{password},'setup-test-capability');assert.equal(r.status,201);assert.deepEqual(await r.json(),{saved:true});
 const path=join(f.root,'smtp-pending.json');assert.equal((await stat(path)).mode&0o777,0o600);assert.equal(JSON.parse(await readFile(path,'utf8')).password,password);
 assert.equal((await f.call('/auth/api/mail-setup',{password:'different-test-password'},'setup-test-capability')).status,409);
 assert.equal(JSON.parse(await readFile(path,'utf8')).password,password);
});
test('recovery mail only targets the configured owner, and reset needs the confirmed exact subject',async t=>{
 const calls=[];let correct=false;
 const f=await fixture(t,async(url,opts)=>{calls.push({url,opts});return new Response(JSON.stringify(url.endsWith('/user')&&opts.method==='GET'?{id:correct?subject:'22222222-2222-4222-8222-222222222222',email:'owner@example.test',email_confirmed_at:'2026-11-22T00:00:00Z'}:{}));});
 assert.equal((await f.call('/auth/api/recover',{email:'other@example.test'})).status,202);assert.equal(calls.length,0);
 assert.equal((await f.call('/auth/api/recover',{email:'owner@example.test'})).status,202);assert.equal(calls.length,1);assert.ok(calls[0].url.startsWith('http://127.0.0.1:9999/recover?'));
 const token='synthetic-test-token-not-real';
 assert.equal((await f.call('/auth/api/reset',{accessToken:token,password:'test-password'})).status,403);
 correct=true;assert.equal((await f.call('/auth/api/reset',{accessToken:token,password:'test-password'})).status,200);
 assert.equal(calls.at(-1).opts.method,'PUT');
 let r=await fetch(f.config.origin+'/internal/owner-proof',{headers:{Authorization:'Bearer setup-test-capability'}});assert.equal(r.status,403);
 r=await fetch(f.config.origin+'/internal/owner-proof',{headers:{Authorization:'Bearer operator-test-capability'}});assert.equal(r.status,200);assert.equal((await r.json()).accessToken,token);
});
test('configuration rejects unsafe origin and missing security settings',()=>{
 assert.throws(()=>recoveryConfig({}),/Invalid URL|RECOVERY_CONFIG_REQUIRED/);
 assert.throws(()=>createRecoveryHandler({config:{},providerOrigin:'https://foreign.example'}),/PRIVATE_AUTH_REQUIRED/);
});
test('unconfirmed mail never grants reset, and upstream failures do not expose provider details',async t=>{
 let available=true;
 const f=await fixture(t,async()=>available?new Response(JSON.stringify({id:subject,email:'owner@example.test',email_confirmed_at:null})):new Response('private provider error and token',{status:500}));
 const r=await f.call('/auth/api/reset',{accessToken:'synthetic-token-at-least-twenty',password:'test-password'});assert.equal(r.status,403);
 available=false;const bad=await f.call('/auth/api/recover',{email:'owner@example.test'});assert.equal(bad.status,502);assert.deepEqual(await bad.json(),{error:'PROVIDER_REJECTED'});
 assert.equal((await fetch(f.config.origin+'/auth/recover')).status,200);
 assert.equal((await fetch(f.config.origin+'/auth/recover')).headers.get('referrer-policy'),'no-referrer');
});
test('verified owner handoff expires after ten minutes',async t=>{
 let now=Date.now();
 const f=await fixture(t,async()=>new Response(JSON.stringify({id:subject,email:'owner@example.test',email_confirmed_at:'2026-11-22T00:00:00Z'})),{clock:()=>now});
 assert.equal((await f.call('/auth/api/reset',{accessToken:'synthetic-signed-in-owner-token',password:'test-password'})).status,200);
 now+=5*60000;
 const request=()=>fetch(f.config.origin+'/internal/owner-proof',{headers:{Authorization:'Bearer operator-test-capability'}});
 assert.equal((await request()).status,200);
 now+=6*60000;
 assert.equal((await request()).status,409);
});
