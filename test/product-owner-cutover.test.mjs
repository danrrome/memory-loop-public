import test from 'node:test';
import assert from 'node:assert/strict';
import {environmentLayout} from '../src/product/operations/environments.mjs';
import {activationConfiguration,verifyProviderKeys} from '../src/product/operations/activation.mjs';
import {createCutoverPlan,cutoverBlockers,ownerReadinessKeys,advanceCutover} from '../src/product/operations/cutover-plan.mjs';
import {assertOwnerAccount,validOwnerProviderProof} from '../src/product/operations/owner-release.mjs';
import {productReleaseConfig} from '../src/product/auth/config.mjs';
import {assertCompletedProductUpdate,assertOriginalImportReceipt} from '../src/product/operations/product-update-proof.mjs';

function config(){
  const e=environmentLayout('production','app.example.test');
  const api={PRODUCT_WRITE_MODE:'owner',PRODUCT_RELEASE_AUDIENCE:'owner_test',PRODUCT_OWNER_AUTH_SUBJECT:'11111111-1111-4111-8111-111111111111',PRODUCT_ACCOUNT_DELETION_ENABLED:'false',PRODUCT_ENVIRONMENT:'production',PRODUCT_PUBLIC_API_URL:e.publicApiUrl,PRODUCT_MEDIA_ROOT:e.mediaRoot,PRODUCT_DELETION_LEDGER_ROOT:e.ledgerRoot,PRODUCT_BACKUP_ROOT:e.backupRoot,PRODUCT_HOST:'127.0.0.1',PRODUCT_PORT:String(e.port),PRODUCT_RUNTIME_DATABASE_URL:`postgresql://${e.apiRole}:synthetic@127.0.0.1/${e.database}`,SUPABASE_URL:'https://auth.example.test',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic',PRODUCT_CURSOR_SECRET:'a'.repeat(64),PRODUCT_MEDIA_TOKEN_SECRET:'b'.repeat(64),PRODUCT_CLIENT_SESSION_SECRET:'c'.repeat(64)};
  return {api,worker:{...api,PRODUCT_WORKER_DATABASE_URL:`postgresql://${e.workerRole}:synthetic@127.0.0.1/${e.database}`}};
}
test('verified product updates use the original import receipt and current activation, without reopening retired SQLite',()=>{
  const {api}=config(),old=new Date(Date.now()-20*86400000).toISOString();
  const plan={...createCutoverPlan({scope:'owner_native',owner:api.PRODUCT_OWNER_AUTH_SUBJECT,revision:'a'.repeat(40),sourceDigest:'b'.repeat(64)}),
    phase:'verified',readiness:Object.fromEntries(ownerReadinessKeys.map(k=>[k,true])),import_digest:'c'.repeat(64),
    snapshot:{database_sha256:'d'.repeat(64),captured_at:old,frozen:true},events:[{from:'activated',to:'verified',at:old}]};
  const current='releases/'+'e'.repeat(40),state={environment:'production',write_mode:'owner',next:current,at:old};
  assert.equal(assertCompletedProductUpdate(plan,state,current,'owner'),true);
  assert.equal(assertOriginalImportReceipt(plan,{source_digest:plan.import_digest,source_sha256:plan.snapshot.database_sha256}),true);
  for(const change of [{phase:'import_verified'},{phase:'rolled_back'},{events:[]},{readiness:{...plan.readiness,native_flow_verified:false}},{import_digest:'invalid'}])
    assert.throws(()=>assertCompletedProductUpdate({...plan,...change},state,current,'owner'),/NOT_VERIFIED/);
  for(const change of [{next:'releases/'+'f'.repeat(40)},{environment:'staging'},{write_mode:'normal'},{at:'invalid'}])
    assert.throws(()=>assertCompletedProductUpdate(plan,{...state,...change},current,'owner'),/NOT_VERIFIED/);
  assert.throws(()=>assertOriginalImportReceipt(plan,{source_digest:'0'.repeat(64),source_sha256:plan.snapshot.database_sha256}),/RECEIPT_MISMATCH/);
  assert.throws(()=>assertOriginalImportReceipt(plan,{source_digest:plan.import_digest,source_sha256:'0'.repeat(64)}),/RECEIPT_MISMATCH/);
});
test('owner scope permits only a pinned private account; public normal keeps admin and separate-project requirements',async()=>{
  const {api,worker}=config();assert.deepEqual(activationConfiguration(api,worker).blockers,[]);
  assert.throws(()=>productReleaseConfig({...api,PRODUCT_RELEASE_AUDIENCE:'public'}),{code:'INVALID_RELEASE_CONFIG'});
  assert.throws(()=>productReleaseConfig({...api,PRODUCT_ACCOUNT_DELETION_ENABLED:'true'}),{code:'INVALID_RELEASE_CONFIG'});
  assert.throws(()=>productReleaseConfig({...api,PRODUCT_OWNER_AUTH_SUBJECT:''}),{code:'INVALID_RELEASE_CONFIG'});
  assert.ok(activationConfiguration(api,worker,{SUPABASE_URL:api.SUPABASE_URL}).blockers.includes('SEPARATE_AUTH_PROJECTS_REQUIRED'));
  assert.ok(activationConfiguration(api,{...worker,PRODUCT_OWNER_AUTH_SUBJECT:'22222222-2222-4222-8222-222222222222'}).blockers.includes('OWNER_WORKER_SCOPE_MISMATCH'));
  const normal={...api,PRODUCT_WRITE_MODE:'normal',PRODUCT_ACCOUNT_DELETION_ENABLED:'true'};
  const blocked=activationConfiguration(normal,{...worker,PRODUCT_WRITE_MODE:'normal',PRODUCT_ACCOUNT_DELETION_ENABLED:'true'});
  assert.ok(blocked.blockers.includes('worker:SUPABASE_SECRET_KEY'));assert.ok(blocked.blockers.includes('SEPARATE_AUTH_PROJECTS_REQUIRED'));
  const calls=[];await verifyProviderKeys(api,worker,async u=>{calls.push(u);return Response.json({})},{apiOnly:true});assert.equal(calls.length,1);
});
test('owner plans still require all native evidence, a fresh frozen snapshot and the real signed-in owner',async()=>{
  const {api}=config(),now=new Date();
  let p=createCutoverPlan({scope:'owner_native',owner:api.PRODUCT_OWNER_AUTH_SUBJECT,revision:'a'.repeat(40),sourceDigest:'b'.repeat(64),now});
  assert.equal(p.version,2);assert.equal(cutoverBlockers(p).length,ownerReadinessKeys.length);
  assert.throws(()=>advanceCutover(p,'ready'),/CUTOVER_NOT_READY/);
  p.readiness=Object.fromEntries(ownerReadinessKeys.map(k=>[k,true]));p=advanceCutover(p,'ready');p=advanceCutover(p,'source_frozen');
  assert.throws(()=>advanceCutover(p,'snapshot_verified',{snapshot:{format:'memory-loop-legacy-snapshot',version:1,captured_at:now.toISOString(),database_sha256:'c'.repeat(64),frozen:false}}),/FRESH_FROZEN/);
  const receipt={format:'memory-loop-confirmed-owner',version:1,issuer:api.SUPABASE_URL+'/auth/v1',subject:api.PRODUCT_OWNER_AUTH_SUBJECT,email_confirmed_at:now.toISOString()};
  const row={status:'active',auth_issuer:receipt.issuer,auth_subject:receipt.subject,signed_in:true};
  await assertOwnerAccount({query:async()=>({rows:[row]})},p.owner,api,receipt);
  for(const change of [{signed_in:false},{auth_subject:'foreign'},{status:'deleted'}])await assert.rejects(assertOwnerAccount({query:async()=>({rows:[{...row,...change}]})},p.owner,api,receipt),/VERIFIED_OWNER/);
  await assert.rejects(assertOwnerAccount({query:async()=>({rows:[row]})},p.owner,api,{...receipt,subject:'foreign'}),/VERIFIED_OWNER/);
  const proof={format:'memory-loop-owner-provider-check',version:1,source:'authenticated_supabase_dashboard',provider_url:api.SUPABASE_URL,project_ref:'auth',auth_id:receipt.subject,exists:true,email_confirmed:true,deleted_or_banned:false,checked_at:now.toISOString()};
  assert.equal(validOwnerProviderProof(proof,api,receipt.subject),true);
  await assertOwnerAccount({query:async()=>({rows:[{...row,signed_in:false}]})},p.owner,api,receipt,proof);
  for(const change of [{auth_id:'foreign'},{provider_url:'https://other.test'},{deleted_or_banned:true},{email_confirmed:false},{checked_at:new Date(now-7200000).toISOString()},{source:'client_request'}]) {
    assert.equal(validOwnerProviderProof({...proof,...change},api,receipt.subject),false);
    await assert.rejects(assertOwnerAccount({query:async()=>({rows:[{...row,signed_in:false}]})},p.owner,api,receipt,{...proof,...change}),/VERIFIED_OWNER/);
  }
  assert.deepEqual(cutoverBlockers({...p,version:1}),['INVALID_CUTOVER_PLAN']);
});
