import { productReleaseConfig } from '../auth/config.mjs';
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';

// A private owner release is a separate deployment scope, never a public release.
// Account deletion through the provider needs an admin key and stays unavailable
// in this scope. Normal/public activation keeps all existing requirements.
export function isOwnerRelease(env) {
  return env.PRODUCT_WRITE_MODE === 'owner' && productReleaseConfig(env).audience === 'owner_test';
}
export function validOwnerProviderProof(proof,env,subject,at=Date.now()) {
  const age=at-Date.parse(proof?.checked_at);
  return proof?.format === 'memory-loop-owner-provider-check' && proof.version === 1 &&
    proof.source === 'authenticated_supabase_dashboard' && proof.provider_url === env.SUPABASE_URL &&
    proof.project_ref === new URL(env.SUPABASE_URL).hostname.split('.')[0] && proof.auth_id === subject &&
    proof.exists === true && proof.email_confirmed === true && proof.deleted_or_banned === false &&
    Number.isFinite(age) && age>=-300000 && age<=3600000;
}
export async function readOwnerProviderProof() {
  const path='/var/lib/private/memory-loop-registration/owner-provider-check.json';
  let handle;
  try {
    handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
    const stat=await handle.stat();
    if (!stat.isFile() || stat.uid!==0 || stat.mode&0o077 || stat.size>16384) throw Error('UNSAFE_OWNER_PROVIDER_PROOF');
    return JSON.parse(await handle.readFile('utf8'));
  } catch(e) {if(e.code==='ENOENT')return null;throw e;}
  finally {await handle?.close();}
}
export async function assertOwnerAccount(client, owner, env, receipt, providerProof=null) {
  if (!isOwnerRelease(env) || receipt?.format !== 'memory-loop-confirmed-owner' || receipt.version !== 1 ||
      receipt.issuer !== env.SUPABASE_URL+'/auth/v1' || receipt.subject !== productReleaseConfig(env).ownerSubject ||
      !Number.isFinite(Date.parse(receipt.email_confirmed_at))) throw Error('VERIFIED_OWNER_REQUIRED');
  const row = (await client.query(`SELECT u.status,u.auth_issuer,u.auth_subject,
    EXISTS(SELECT 1 FROM product.sessions s WHERE s.user_id=u.id AND s.auth_issuer=u.auth_issuer AND s.revoked_at IS NULL AND s.expires_at>now()) AS signed_in
    FROM product.users u WHERE u.id=$1`,[owner])).rows[0];
  // A verified deployment operator can alternatively attest a current read of
  // this exact account in the authenticated provider dashboard. This root-private,
  // expiring observation authorizes data linkage only; it is never a user token
  // and cannot authenticate an API request or enable a public release.
  if (!row || row.status !== 'active' || row.auth_issuer !== receipt.issuer || row.auth_subject !== receipt.subject ||
      (!row.signed_in && !validOwnerProviderProof(providerProof,env,receipt.subject)))
    throw Error('VERIFIED_OWNER_REQUIRED');
}
