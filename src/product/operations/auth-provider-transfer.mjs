import { createHash } from 'node:crypto';
import { withProductTransaction, assertRehearsalDatabase } from '../database.mjs';
import { assertMaintenanceDatabase } from './maintenance-target.mjs';
import { createSupabaseTokenVerifier, fetchConfirmedSupabaseUser } from '../auth/jwt.mjs';
import { selfHostedAuthOrigin } from './self-hosted-auth.mjs';

const proofs=new WeakSet();
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const tables=['notes','cards','review_log','statistics_events','media_assets','note_media','user_settings','profiles','decks','templates'];
const fail=code=>{throw Error(code);};
function validatePlan(plan){
  if(plan?.format!=='memory-loop-auth-provider-transfer'||!uuid.test(plan.userId)||!uuid.test(plan.subject))fail('PINNED_OWNER_TRANSFER_REQUIRED');
  const old=new URL(plan.oldIssuer),next=new URL(plan.newIssuer);
  for(const u of [old,next])if(u.pathname!=='/auth/v1'||u.username||u.password||u.search||u.hash)fail('EXACT_AUTH_ISSUER_REQUIRED');
  selfHostedAuthOrigin(old.origin,{rehearsal:plan.rehearsal===true});
  selfHostedAuthOrigin(next.origin,{rehearsal:plan.rehearsal===true});
  if(plan.oldIssuer===plan.newIssuer)fail('DISTINCT_AUTH_ISSUERS_REQUIRED');
}

/** Only an actually verified access token + provider /user response creates a
 * proof. A client-supplied email/confirmation marker cannot create one. */
export async function confirmTransferOwner(plan,{accessToken,config,expectedEmail,fetcher=fetch}) {
  validatePlan(plan);
  if(config.issuer!==plan.newIssuer||typeof expectedEmail!=='string'||!expectedEmail.includes('@'))fail('EXPECTED_OWNER_REQUIRED');
  const identity=await createSupabaseTokenVerifier(config,{fetcher})(accessToken);
  if(identity.subject!==plan.subject)fail('PINNED_OWNER_MISMATCH');
  const user=await fetchConfirmedSupabaseUser(accessToken,identity,config,{fetcher});
  if(user.email.trim().toLowerCase()!==expectedEmail.trim().toLowerCase())fail('OWNER_EMAIL_MISMATCH');
  const proof=Object.freeze({userId:plan.userId,subject:identity.subject,oldIssuer:plan.oldIssuer,issuer:identity.issuer,expiresAt:identity.expiresAt});
  proofs.add(proof);return proof;
}

// Only hashes/counts leave the DB. No note text, media bytes or credentials.
async function fingerprint(c,userId){
  const out={};
  for(const table of tables)out[table]=(await c.query(`SELECT count(*)::int AS rows,md5(COALESCE(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),'')) AS hash FROM product.${table} t WHERE user_id=$1`,[userId])).rows[0];
  return createHash('sha256').update(JSON.stringify(out)).digest('hex');
}
async function ownerScope(c,plan,issuer){
  await c.query("SELECT set_config('memory_loop.user_id',$1,true),set_config('memory_loop.auth_issuer',$2,true),set_config('memory_loop.auth_subject',$3,true)",[plan.userId,issuer,plan.subject]);
}
async function targetCheck(c,target,plan){if(target&&plan.rehearsal)fail('REHEARSAL_PLAN_CANNOT_TARGET_PRODUCTION');if(target)await assertMaintenanceDatabase(c,target);else await assertRehearsalDatabase(c);}

export async function previewAuthProviderTransfer(pool,plan,{target=null}={}) {
  validatePlan(plan);
  return withProductTransaction(pool,async c=>{
    await targetCheck(c,target,plan);await ownerScope(c,plan,plan.oldIssuer);
    const {rows:[user]}=await c.query('SELECT id,auth_issuer,auth_subject,status FROM product.users WHERE id=$1',[plan.userId]);
    if(!user||user.status!=='active'||user.auth_subject!==plan.subject||![plan.oldIssuer,plan.newIssuer].includes(user.auth_issuer))fail('ORIGINAL_OWNER_MISMATCH');
    const pending=Number((await c.query("SELECT count(*) n FROM product.jobs WHERE user_id=$1 AND status IN('queued','running')",[plan.userId])).rows[0].n);
    return {userId:plan.userId,alreadyTransferred:user.auth_issuer===plan.newIssuer,pendingJobs:pending,dataFingerprint:await fingerprint(c,plan.userId)};
  },{readOnly:true});
}

/** No public route calls this. Production additionally requires the existing
 * maintenance target/role guard and an externally backed-up cutover window. */
export async function transferAuthProvider(pool,plan,{proof,expectedFingerprint,target=null}={}) {
  validatePlan(plan);
  if(!proofs.has(proof)||proof.userId!==plan.userId||proof.subject!==plan.subject||proof.oldIssuer!==plan.oldIssuer||proof.issuer!==plan.newIssuer||Date.parse(proof.expiresAt)<=Date.now())fail('LIVE_CONFIRMED_OWNER_PROOF_REQUIRED');
  if(!/^[a-f0-9]{64}$/.test(expectedFingerprint||''))fail('REVIEWED_DATA_FINGERPRINT_REQUIRED');
  return withProductTransaction(pool,async c=>{
    await targetCheck(c,target,plan);await ownerScope(c,plan,plan.oldIssuer);
    const {rows:[user]}=await c.query('SELECT * FROM product.users WHERE id=$1 FOR UPDATE',[plan.userId]);
    if(!user||user.status!=='active'||user.auth_subject!==plan.subject||![plan.oldIssuer,plan.newIssuer].includes(user.auth_issuer))fail('ORIGINAL_OWNER_MISMATCH');
    const before=await fingerprint(c,plan.userId);if(before!==expectedFingerprint)fail('COLLECTION_CHANGED_SINCE_PREVIEW');
    if(user.auth_issuer===plan.newIssuer)return {transferred:false,alreadyTransferred:true,userId:plan.userId,dataUnchanged:true};
    if(Number((await c.query("SELECT count(*) n FROM product.jobs WHERE user_id=$1 AND status IN('queued','running')",[plan.userId])).rows[0].n))fail('PENDING_JOBS_BLOCK_AUTH_TRANSFER');
    // Revoke only OLD provider sessions. Never undo study progress or revoke
    // new sessions on an idempotent repeat of the operation.
    await c.query('UPDATE product.client_sessions SET revoked_at=COALESCE(revoked_at,now()),vault=NULL WHERE user_id=$1 AND auth_issuer=$2',[plan.userId,plan.oldIssuer]);
    await c.query('UPDATE product.sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1 AND auth_issuer=$2',[plan.userId,plan.oldIssuer]);
    await ownerScope(c,plan,plan.newIssuer);
    await c.query('UPDATE product.users SET auth_issuer=$3 WHERE id=$1 AND auth_subject=$2',[plan.userId,plan.subject,plan.newIssuer]);
    if(await fingerprint(c,plan.userId)!==before)fail('COLLECTION_CHANGED_DURING_AUTH_TRANSFER');
    return {transferred:true,userId:plan.userId,dataUnchanged:true};
  },{accountLock:{userId:plan.userId,exclusive:true}});
}
