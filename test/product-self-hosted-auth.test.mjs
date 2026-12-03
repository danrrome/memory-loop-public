import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID,createHash,randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {SignJWT,importJWK,decodeProtectedHeader} from 'jose';
import {selfHostedAuthCutoverPlan,inspectSelfHostedAuthDatabase,createSelfHostedAuthKeys,selfHostedAuthEnvironment,selfHostedAuthProxy,authProviderRelease} from '../src/product/operations/self-hosted-auth.mjs';
import {confirmTransferOwner,previewAuthProviderTransfer,transferAuthProvider} from '../src/product/operations/auth-provider-transfer.mjs';
import {productAuthConfig} from '../src/product/auth/config.mjs';
import {createSupabaseTokenVerifier} from '../src/product/auth/jwt.mjs';
import {createProductAuthService} from '../src/product/auth/service.mjs';
import {createClientSessionService} from '../src/product/auth/client-sessions.mjs';
import {withUserTransaction} from '../src/product/user-transaction.mjs';
import {ownNote} from '../src/product/notes.mjs';
import {createProductPool} from '../src/product/database.mjs';
import {isolationConfigured,isolationFixture,seedCollection} from './helpers/product-isolation-fixture.mjs';
import {selfHostedAuthFixture} from './helpers/self-hosted-auth-fixture.mjs';

const enabled=isolationConfigured&&!!process.env.PRODUCT_AUTH_REHEARSAL_BINARY;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('self-hosted environment is private, requires separate DB/SMTP and denies unsafe redirects',async()=>{
 const keys=await createSelfHostedAuthKeys();
 const input={origin:'https://memory.example.test',databaseUrl:'postgresql://ml_auth_production:'+('a'.repeat(40))+'@127.0.0.1/memory_loop_auth_production',keys,smtp:{host:'smtp.example.test',port:587,user:'smtp-user',password:'smtp-secret',from:'noreply@example.test'}};
 const e=selfHostedAuthEnvironment(input);assert.equal(e.GOTRUE_API_HOST,'127.0.0.1');assert.equal(e.GOTRUE_MAILER_AUTOCONFIRM,'false');assert.equal(e.GOTRUE_DISABLE_SIGNUP,'true');assert.equal(e.GOTRUE_PASSWORD_MIN_LENGTH,'8');assert.equal(e.GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED,'false');
 for(const origin of ['http://public.example.test','https://x.example.test/auth/v1','https://u:p@example.test','https://example.test/?key=secret'])assert.throws(()=>selfHostedAuthEnvironment({...input,origin}));
 assert.throws(()=>selfHostedAuthEnvironment({...input,databaseUrl:input.databaseUrl.replace('memory_loop_auth_production','memory_loop_production')}),/SEPARATE_AUTH_DATABASE_REQUIRED/);
 assert.throws(()=>selfHostedAuthEnvironment({...input,databaseUrl:input.databaseUrl.replace('ml_auth_production','postgres')}),/SEPARATE_AUTH_DATABASE_REQUIRED/);
 assert.throws(()=>selfHostedAuthEnvironment({...input,databaseUrl:input.databaseUrl+'?user=postgres&dbname=memory_loop_production'}),/SEPARATE_AUTH_DATABASE_REQUIRED/);
 assert.throws(()=>selfHostedAuthEnvironment({...input,redirects:['https://evil.example.test/*']}),/EXACT_AUTH_REDIRECTS_REQUIRED/);
 assert.throws(()=>selfHostedAuthEnvironment({...input,smtp:null}),/AUTH_SMTP_REQUIRED/);
 const plan=selfHostedAuthCutoverPlan({environment:'production',publicApiUrl:'https://memory.example.test/api/v1',oldIssuer:'https://previous.example.test/auth/v1',userId:randomUUID(),subject:randomUUID()});assert.equal(plan.readyToActivate,false);assert.equal(plan.configurationChanges.api.SUPABASE_URL,'https://memory.example.test');assert.equal(plan.transfer.newIssuer,'https://memory.example.test/auth/v1');assert.equal(plan.configurationChanges.api.PRODUCT_WRITE_MODE,undefined);assert.doesNotMatch(JSON.stringify(plan),/smtp-secret|smtp-user/);
 assert.throws(()=>selfHostedAuthCutoverPlan({environment:'production',publicApiUrl:'https://memory.example.test/api/v1',oldIssuer:'https://u:secret@previous.example.test/auth/v1',userId:randomUUID(),subject:randomUUID()}),/ORIGINAL_OWNER_TRANSFER_REQUIRED/);
 const proxy=selfHostedAuthProxy();assert.match(proxy,/respond 404/);assert.match(proxy,/@public path/);assert.match(proxy,/127\.0\.0\.1:9999/);
 const release=JSON.parse(await readFile(new URL('../deploy/product/self-hosted-auth.release.json',import.meta.url)));for(const key of ['version','sourceCommit','archiveSha256','binarySha256'])assert.equal(release[key],authProviderRelease[key]);
});

test('real pinned Auth confirms email, rebinds the same owner without data loss and restores its own DB/keys', {skip:!enabled,timeout:180000},async()=>{
 const f=await isolationFixture();let provider=null,authDb=null,transferDb=null,transferRole=null;
 try{
  const a=await seedCollection(f,f.a,'original-note'),b=await seedCollection(f,f.b,'other-owner-note');
  const transferPassword=randomBytes(32).toString('hex');
  transferRole='ml_auth_transfer_'+randomUUID().replaceAll('-','').slice(0,10);
  await f.admin.query(`CREATE ROLE "${transferRole}" LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${transferPassword}'`);
  await f.admin.query(`GRANT USAGE ON SCHEMA product TO "${transferRole}"; GRANT SELECT ON product.users,product.sessions,product.client_sessions,product.jobs,product.notes,product.cards,product.review_log,product.statistics_events,product.media_assets,product.note_media,product.user_settings,product.profiles,product.decks,product.templates TO "${transferRole}"; GRANT UPDATE(auth_issuer) ON product.users TO "${transferRole}"; GRANT UPDATE(revoked_at,vault) ON product.client_sessions TO "${transferRole}"; GRANT UPDATE(revoked_at) ON product.sessions TO "${transferRole}"; GRANT EXECUTE ON FUNCTION product.request_user_id(),product.request_issuer(),product.request_subject(),product.request_session_id() TO "${transferRole}"`);
  const transferUrl=new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);transferUrl.username=transferRole;transferUrl.password=transferPassword;transferDb=createProductPool({PRODUCT_DATABASE_URL:transferUrl.toString()});

  await f.admin.query("INSERT INTO product.review_log(user_id,card_id,rating,reviewed_at,due_before,due_after,state_before,state_after,scheduled_days,stability,difficulty)VALUES($1,$2,3,now(),now(),now()+interval '1 day',0,2,1,1,5)",[f.a.context.userId,a.cards[0].id]);
  const oldToken='mlc_'+'a'.repeat(43),oldClient=randomUUID();
  await f.admin.query("INSERT INTO product.client_sessions(id,user_id,auth_issuer,auth_subject,provider_session_id,kind,token_hash,vault,provider_expires_at,expires_at)VALUES($1,$2,$3,$4,$5,'extension',$6,'synthetic-vault',now()+interval '1 hour',now()+interval '1 day')",[oldClient,f.a.context.userId,f.issuer,f.a.identity.subject,f.a.identity.sessionId,createHash('sha256').update(oldToken).digest('hex')]);
  provider=await selfHostedAuthFixture(f.admin);
  authDb=createProductPool({PRODUCT_DATABASE_URL:provider.databaseUrl});
  assert.equal((await inspectSelfHostedAuthDatabase(authDb,{role:provider.role,database:provider.database})).isolationVerified,true);
  const attrs=(await f.admin.query('SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=$1',[provider.role])).rows[0];assert.deepEqual(attrs,{rolsuper:false,rolbypassrls:false,rolcreatedb:false,rolcreaterole:false});
  const cross=new URL(provider.databaseUrl);cross.pathname=new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL).pathname;const otherDb=createProductPool({PRODUCT_DATABASE_URL:cross.toString()});try{await assert.rejects(otherDb.query('SELECT * FROM product.notes'),e=>e.code==='42501');}finally{await otherDb.end();}
  const require=createRequire(new URL('../apps/mobile/package.json',import.meta.url));const {createClient}=require('@supabase/supabase-js');
  const memory=new Map();
  const client=createClient(provider.origin,provider.keys.publishableKey,{auth:{flowType:'pkce',storage:{getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},persistSession:true,autoRefreshToken:false,detectSessionInUrl:false}});
  const password='Synthetic-only-password-2026';
  assert.ok((await client.auth.signUp({email:'blocked@example.test',password})).error);
  await provider.adminRequest('/admin/users',{id:f.a.identity.subject,email:'a@example.test',password,email_confirm:false});
  const beforeEmail=await client.auth.signInWithPassword({email:'a@example.test',password});assert.ok(beforeEmail.error);assert.equal(beforeEmail.error.code,'email_not_confirmed');
  assert.equal((await fetch(provider.origin+'/auth/v1/admin/users')).status,404);
  await provider.verifyEmail('a@example.test');
  const login=await client.auth.signInWithPassword({email:'a@example.test',password});assert.ifError(login.error);assert.equal(login.data.user.id,f.a.identity.subject);
  const token=login.data.session.access_token;assert.equal(decodeProtectedHeader(token).alg,'ES256');
  const config=productAuthConfig({SUPABASE_URL:provider.origin,SUPABASE_PUBLISHABLE_KEY:provider.keys.publishableKey},{allowLocalHttp:true});
  const jwks=await(await fetch(config.jwksUrl)).json();assert.ok(jwks.keys.length);assert.equal(jwks.keys[0].d,undefined);assert.equal(jwks.keys[0].k,undefined);
  const verifier=createSupabaseTokenVerifier(config);assert.equal((await verifier(token)).subject,f.a.identity.subject);await assert.rejects(verifier(token.slice(0,-10)+'tamperedxx'));
  const key=await importJWK(provider.keys.signingKey,'ES256');
  const expired=await new SignJWT({iss:config.issuer,sub:f.a.identity.subject,aud:'authenticated',role:'authenticated',session_id:randomUUID(),exp:1}).setProtectedHeader({alg:'ES256',kid:provider.keys.signingKey.kid}).sign(key);await assert.rejects(verifier(expired));
  const plan={format:'memory-loop-auth-provider-transfer',userId:f.a.context.userId,subject:f.a.identity.subject,oldIssuer:f.issuer,newIssuer:config.issuer,rehearsal:true};
  const preview=await previewAuthProviderTransfer(f.api,plan);assert.equal(preview.pendingJobs,0);
  await assert.rejects(transferAuthProvider(f.api,plan,{proof:{...plan},expectedFingerprint:preview.dataFingerprint}),/LIVE_CONFIRMED_OWNER_PROOF_REQUIRED/);
  await assert.rejects(confirmTransferOwner(plan,{accessToken:token,config,expectedEmail:'b@example.test'}),/OWNER_EMAIL_MISMATCH/);
  const proof=await confirmTransferOwner(plan,{accessToken:token,config,expectedEmail:'a@example.test'});
  const jobId=randomUUID();await f.admin.query("INSERT INTO product.jobs(id,user_id,kind,idempotency_key,deck_id,payload)VALUES($1,$2,'dictionary',$1,$3,'{}')",[jobId,f.a.context.userId,a.deck.id]);
  await assert.rejects(transferAuthProvider(f.api,plan,{proof,expectedFingerprint:preview.dataFingerprint}),/PENDING_JOBS_BLOCK_AUTH_TRANSFER/);await f.admin.query('DELETE FROM product.jobs WHERE id=$1',[jobId]);
  await f.admin.query("UPDATE product.notes SET word='newer-preserved-edit' WHERE user_id=$1 AND id=$2",[f.a.context.userId,a.note.id]);
  await assert.rejects(transferAuthProvider(f.api,plan,{proof,expectedFingerprint:preview.dataFingerprint}),/COLLECTION_CHANGED_SINCE_PREVIEW/);
  const fresh=await previewAuthProviderTransfer(f.api,plan);const cardsBefore=(await f.admin.query('SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id',[f.a.context.userId])).rows;
  await assert.rejects(transferAuthProvider(f.api,plan,{proof,expectedFingerprint:fresh.dataFingerprint}),e=>e.code==='42501');
  const transferred=await transferAuthProvider(transferDb,plan,{proof,expectedFingerprint:fresh.dataFingerprint});assert.equal(transferred.dataUnchanged,true);assert.equal(transferred.userId,f.a.context.userId);
  const auth=createProductAuthService({pool:f.api,config,env:{PRODUCT_RELEASE_AUDIENCE:'owner_test',PRODUCT_OWNER_AUTH_SUBJECT:f.a.identity.subject}});
  const profile=await auth.establishSession(token);assert.equal(profile.id,f.a.context.userId);
  const identity=await auth.resolveUser(token);const mine=await withUserTransaction(f.api,identity,c=>ownNote(c,identity,String(a.note.id)),{readOnly:true});assert.equal(mine.word,'newer-preserved-edit');
  await assert.rejects(withUserTransaction(f.api,f.b.context,c=>ownNote(c,f.b.context,String(a.note.id)),{readOnly:true}),e=>e.code==='NOT_FOUND');
  assert.deepEqual((await f.admin.query('SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id',[f.a.context.userId])).rows,cardsBefore);
  assert.equal(Number((await f.admin.query('SELECT count(*) n FROM product.review_log WHERE user_id=$1',[f.a.context.userId])).rows[0].n),1);
  assert.equal(Number((await f.admin.query('SELECT count(*) n FROM product.users WHERE auth_subject=$1',[plan.subject])).rows[0].n),1);
  const old=(await f.admin.query('SELECT revoked_at,vault FROM product.client_sessions WHERE id=$1',[oldClient])).rows[0];assert.ok(old.revoked_at);assert.equal(old.vault,null);
  const clients=createClientSessionService({pool:f.api,authService:auth,config,env:{PRODUCT_CLIENT_SESSION_SECRET:'aa'.repeat(32),PRODUCT_PUBLIC_API_URL:provider.origin+'/api/v1'}});
  await assert.rejects(clients.resolve(oldToken,'extension',{headers:{}}));
  const newSession=(await f.admin.query('SELECT provider_session_id FROM product.sessions WHERE user_id=$1 AND auth_issuer=$2 AND revoked_at IS NULL',[plan.userId,plan.newIssuer])).rows[0];assert.ok(newSession);
  const repeat=await transferAuthProvider(transferDb,plan,{proof,expectedFingerprint:fresh.dataFingerprint});assert.equal(repeat.alreadyTransferred,true);
  assert.equal((await f.admin.query('SELECT revoked_at FROM product.sessions WHERE auth_issuer=$1 AND provider_session_id=$2',[plan.newIssuer,newSession.provider_session_id])).rows[0].revoked_at,null);
  const refreshed=await client.auth.refreshSession();assert.ifError(refreshed.error);assert.equal(refreshed.data.user.id,plan.subject);
  const mailCount=provider.messages.length;
  const reset=await client.auth.resetPasswordForEmail('a@example.test',{redirectTo:provider.origin+'/done'});assert.ifError(reset.error);
  const recoveryUrl=new URL(await provider.followEmailLink('a@example.test',mailCount));const recoveryCode=recoveryUrl.searchParams.get('code');assert.ok(recoveryCode);
  const recovery=await client.auth.exchangeCodeForSession(recoveryCode);assert.ifError(recovery.error);assert.equal(recovery.data.user.id,plan.subject);
  const newPassword='Changed-synthetic-password-2026';assert.ifError((await client.auth.updateUser({password:newPassword})).error);
  assert.ok((await client.auth.signInWithPassword({email:'a@example.test',password})).error);
  const changed=await client.auth.signInWithPassword({email:'a@example.test',password:newPassword});assert.ifError(changed.error);
  const restore=await provider.restoreBackup();assert.ok(restore.restored&&restore.keysRestored);
  const restoredLogin=await client.auth.signInWithPassword({email:'a@example.test',password:newPassword});assert.ifError(restoredLogin.error);assert.equal(restoredLogin.data.user.id,plan.subject);
  assert.equal((await previewAuthProviderTransfer(f.api,plan)).dataFingerprint,fresh.dataFingerprint);
  const out={ok:true,providerVersion:authProviderRelease.version,emailConfirmed:true,asymmetricTokens:true,restrictedAuthDatabase:true,ownerIdPreserved:true,dataFingerprintUnchanged:true,stalePreviewBlocked:true,pendingJobsBlocked:true,forgedProofBlocked:true,oldSessionsRevoked:true,idempotentRepeat:true,refreshWorks:true,pkcePasswordRecovery:true,passwordChanged:true,backupRestore:restore,externalEmailsSent:0};
  if(process.env.PRODUCT_AUTH_REHEARSAL_REPORT){const report=resolve(process.env.PRODUCT_AUTH_REHEARSAL_REPORT);if(!report.startsWith(resolve(process.env.PRODUCT_AUTH_REHEARSAL_ROOT)+'/'))throw Error('REHEARSAL_REPORT_OUTSIDE_ROOT');await writeFile(report,JSON.stringify(out,null,2),{mode:0o600});}
 }finally{
  await authDb?.end();await provider?.close();await transferDb?.end();
  if(transferRole){await f.admin.query(`DROP OWNED BY "${transferRole}"`);await f.admin.query(`DROP ROLE "${transferRole}"`);}
  await f.admin.query('DELETE FROM product.users WHERE id=$1',[f.a.context.userId]);await f.close();
 }
});
