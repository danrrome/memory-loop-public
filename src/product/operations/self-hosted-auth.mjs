import { randomBytes, randomUUID } from 'node:crypto';
import { generateKeyPair, exportJWK } from 'jose';

/** A small, pinned Auth service, not the full Supabase platform. */
export const authProviderRelease = Object.freeze({
  version: 'v2.198.0',
  sourceCommit: '387e91f37e00b64b9060352988066bbb685f6e45',
  linuxAmd64Url: 'https://github.com/supabase/auth/releases/download/v2.198.0/auth-v2.198.0-amd64.tar.xz',
  archiveSha256: '4abe9134d7615faa9149cab514acada8e7133cd69d2ccd96fdcef0d795c05171',
  binarySha256: '77d5009ee8501fb380fe4ad0c42cfdeb3da8ac0e5660e59bf8d736ccb457a6c6',
});

// These are NEW keys for a NEW isolated Auth instance. Never read/copy an
// existing provider key, and never put the returned private material in logs.
export async function createSelfHostedAuthKeys() {
  const {privateKey} = await generateKeyPair('ES256', {extractable:true});
  const signingKey = {...await exportJWK(privateKey), alg:'ES256', use:'sig',
    key_ops:['sign'], kid:randomUUID()};
  return {signingKey, jwtSecret:randomBytes(48).toString('base64url'),
    publishableKey:'sb_publishable_'+randomBytes(32).toString('base64url')};
}

export function selfHostedAuthOrigin(value, {rehearsal=false}={}) {
  const u = new URL(value);
  const local = ['127.0.0.1','localhost','[::1]'].includes(u.hostname);
  if(u.username || u.password || u.search || u.hash || u.pathname!=='/' ||
    !(u.protocol==='https:' || (rehearsal && local && u.protocol==='http:')))
    throw Error('SELF_HOSTED_AUTH_ORIGIN_REQUIRED');
  return u.origin;
}

/** Returns SECRET environment values: write through the guarded deployment,
 * not to stdout, a client bundle, or Git. Local HTTP is rehearsal-only. */
export function selfHostedAuthEnvironment({origin,databaseUrl,port=9999,keys,
  smtp,redirects=['memoryloop://auth/callback'],rehearsal=false,signup=false}) {
  const publicOrigin=selfHostedAuthOrigin(origin,{rehearsal});
  const db=new URL(databaseUrl),name=db.pathname.slice(1);
  if(!['postgres:','postgresql:'].includes(db.protocol) ||
    !/^memory_loop_auth_[a-z0-9_]+$/.test(name) || (!/^ml_auth_[a-z0-9_]+$/.test(db.username)||db.username.length>63||name.length>63) ||
    !['127.0.0.1','localhost','[::1]'].includes(db.hostname) || db.hash || db.search ||
    (!rehearsal && decodeURIComponent(db.password).length<32)) throw Error('SEPARATE_AUTH_DATABASE_REQUIRED');
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('AUTH_PORT_REQUIRED');
  if(keys?.signingKey?.alg!=='ES256'||!keys.signingKey.d||!keys.signingKey.kid||
    typeof keys.jwtSecret!=='string'||keys.jwtSecret.length<48||
    !/^sb_publishable_[A-Za-z0-9_-]{32,}$/.test(keys.publishableKey||''))throw Error('PRIVATE_AUTH_KEYS_REQUIRED');
  if(!smtp?.host||!Number.isInteger(smtp.port)||smtp.port<1||smtp.port>65535||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(smtp.from||'') ||
    (!rehearsal && (!smtp.user||!smtp.password||['localhost','127.0.0.1'].includes(smtp.host))))
    throw Error('AUTH_SMTP_REQUIRED');
  if(!Array.isArray(redirects)||redirects.length>8||redirects.some(v=>
    typeof v!=='string'||!(v.startsWith(publicOrigin+'/')||/^memoryloop(?:-preview|-dev)?:\/\/auth\/callback$/.test(v))||v.includes('*')||v.includes(',')))
    throw Error('EXACT_AUTH_REDIRECTS_REQUIRED');
  return {
    API_EXTERNAL_URL:publicOrigin, GOTRUE_SITE_URL:publicOrigin,
    GOTRUE_API_HOST:'127.0.0.1',PORT:String(port),
    GOTRUE_DB_DRIVER:'postgres', DATABASE_URL:db.toString(),DB_NAMESPACE:'auth',
    GOTRUE_DB_MAX_POOL_SIZE:'5',GOTRUE_DB_MAX_IDLE_POOL_SIZE:'2',
    GOTRUE_JWT_SECRET:keys.jwtSecret,GOTRUE_JWT_KEYS:JSON.stringify([keys.signingKey]),
    GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_ISSUER:publicOrigin+'/auth/v1',
    GOTRUE_JWT_EXP:'3600',GOTRUE_JWT_ADMIN_ROLES:'service_role',
    GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',
    GOTRUE_DISABLE_SIGNUP:signup?'false':'true',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',
    GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED:'false',GOTRUE_EXTERNAL_PHONE_ENABLED:'false',
    GOTRUE_MAILER_AUTOCONFIRM:'false',GOTRUE_URI_ALLOW_LIST:redirects.join(','),
    GOTRUE_MAILER_URLPATHS_CONFIRMATION:'/auth/v1/verify',GOTRUE_MAILER_URLPATHS_INVITE:'/auth/v1/verify',
    GOTRUE_MAILER_URLPATHS_RECOVERY:'/auth/v1/verify',GOTRUE_MAILER_URLPATHS_EMAIL_CHANGE:'/auth/v1/verify',
    GOTRUE_PASSWORD_MIN_LENGTH:'8',
    GOTRUE_SMTP_HOST:smtp.host,GOTRUE_SMTP_PORT:String(smtp.port),
    GOTRUE_SMTP_USER:smtp.user||'',GOTRUE_SMTP_PASS:smtp.password||'',
    GOTRUE_SMTP_ADMIN_EMAIL:smtp.from,GOTRUE_SMTP_SENDER_NAME:'Memory Loop',
    GOTRUE_SMTP_MAX_FREQUENCY:rehearsal?'0s':'60s',
    GOTRUE_RATE_LIMIT_EMAIL_SENT:rehearsal?'1000':'30',
    GOTRUE_LOG_LEVEL:'warn',GOTRUE_TRACING_ENABLED:'false',GOTRUE_METRICS_ENABLED:'false',
  };
}

/** Route only public Auth APIs. Never expose administrative provisioning. */
export function selfHostedAuthProxy(port=9999) {
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('AUTH_PORT_REQUIRED');
  return `# Inside the EXISTING HTTPS virtual host; disabled until cutover.\n`+
    `handle_path /auth/v1/* {\n`+
    `  @public path /health /settings /signup /token /logout /verify /recover /resend /user /reauthenticate /.well-known/jwks.json\n`+
    `  route {\n    request_body {\n      max_size 64KB\n    }\n`+
    `    reverse_proxy @public 127.0.0.1:${port}\n    respond 404\n  }\n}\n`;
}

/** Run as the NEW restricted Auth DB owner before starting GoTrue. A schema
 * alone is insufficient: Auth queries require the role's search_path too. */
export function authRoleSetupSql({role,database}) {
  if(!/^ml_auth_[a-z0-9_]+$/.test(role)||!/^memory_loop_auth_[a-z0-9_]+$/.test(database)||role.length>63||database.length>63)throw Error('SEPARATE_AUTH_DATABASE_REQUIRED');
  return `DO $$ BEGIN\n`+
    `IF current_database()<>'${database}' OR current_user<>'${role}' THEN RAISE EXCEPTION 'WRONG_AUTH_DATABASE_OR_ROLE'; END IF;\n`+
    `IF EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='product') THEN RAISE EXCEPTION 'PRODUCT_DATABASE_REFUSED'; END IF;\n`+
    `IF EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='auth' AND pg_get_userbyid(nspowner)<>current_user) THEN RAISE EXCEPTION 'AUTH_SCHEMA_OWNER_MISMATCH'; END IF;\n`+
    `END $$;\nCREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION "${role}";\n`+
    `ALTER ROLE "${role}" IN DATABASE "${database}" SET search_path=auth;\n`;
}

/** Verify actual privileges, not just the spelling of a connection string. */
export async function inspectSelfHostedAuthDatabase(pool,{role,database}) {
  authRoleSetupSql({role,database});
  const {rows:[r]}=await pool.query(`SELECT current_database() AS database,current_user AS role,
    rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication,rolinherit,
    (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='auth') AS namespace_owner,
    EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='product') AS product_schema,
    current_schemas(false) AS search_path FROM pg_roles WHERE rolname=current_user`);
  if(!r||r.database!==database||r.role!==role||r.namespace_owner!==role||r.product_schema||
    !r.search_path.includes('auth')||['rolsuper','rolbypassrls','rolcreatedb','rolcreaterole','rolreplication','rolinherit'].some(k=>r[k]))
    throw Error('AUTH_DATABASE_PRIVILEGES_UNSAFE');
  return {database,role,namespace:'auth',isolationVerified:true};
}

/** A reviewable, SECRET-FREE plan. This never edits env files or switches a
 * provider. Fresh verification and a backed-up cutover are separate actions. */
export function selfHostedAuthCutoverPlan({environment,publicApiUrl,oldIssuer,userId,subject}) {
  if(!['staging','production'].includes(environment))throw Error('AUTH_ENVIRONMENT_REQUIRED');
  const api=new URL(publicApiUrl);const origin=selfHostedAuthOrigin(api.origin);
  if(api.pathname!=='/api/v1'||api.search||api.hash||api.username||api.password)throw Error('PRODUCT_API_ORIGIN_REQUIRED');
  const old=new URL(oldIssuer);selfHostedAuthOrigin(old.origin);
  const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if(old.pathname!=='/auth/v1'||old.username||old.password||old.search||old.hash||!uuid.test(userId)||!uuid.test(subject)||oldIssuer===origin+'/auth/v1')throw Error('ORIGINAL_OWNER_TRANSFER_REQUIRED');
  return {
    format:'memory-loop-self-hosted-auth-preparation',version:1,environment,readyToActivate:false,
    provider:authProviderRelease,authOrigin:origin,
    database:'memory_loop_auth_'+environment,role:'ml_auth_'+environment,privatePort:9999,
    transfer:{format:'memory-loop-auth-provider-transfer',userId,subject,oldIssuer,newIssuer:origin+'/auth/v1',rehearsal:false},
    configurationChanges:{api:{SUPABASE_URL:origin,SUPABASE_PUBLISHABLE_KEY:'${AUTH_PUBLISHABLE_KEY}'},
      worker:{SUPABASE_URL:origin},
      mobile:{EXPO_PUBLIC_SUPABASE_URL:origin,EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'${AUTH_PUBLISHABLE_KEY}'},
      extension:'Keep the existing product API address; sign in again'},
    preserved:['product database and all collection IDs','owner subject','write mode and closed release audience','OpenAI key source','media and study schedules'],
    requiredBeforeActivation:['fresh product backup and fingerprint','separate Auth database and key backup/restore',
      'real SMTP delivery and owner email confirmation','exact public routes and HTTPS verification',
      'no pending provider jobs','new native configuration','explicit cutover approval'],
  };
}
