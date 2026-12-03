import { createServer } from 'node:http';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { open, readFile, lstat } from 'node:fs/promises';
import { resolve, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicRoot = fileURLToPath(new URL('../../../public/product/', import.meta.url));
const fail = (code, status=400) => Object.assign(Error(code), {code,status});
const digest = value => createHash('sha256').update(value).digest();
const emailOf = value => typeof value==='string' ? value.trim().toLowerCase() : '';
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// This process cannot read the collection or the private Auth signing keys.
// Its state directory accepts a single SMTP submission; root installs it later.
export function recoveryConfig(env, {allowLocalHttp=false}={}) {
  const origin = new URL(env.RECOVERY_PUBLIC_ORIGIN);
  if (origin.origin!==env.RECOVERY_PUBLIC_ORIGIN ||
      (origin.protocol!=='https:' && !(allowLocalHttp && origin.protocol==='http:' && origin.hostname==='127.0.0.1')) ||
      !uuid.test(env.RECOVERY_OWNER_SUBJECT||'') || !emailPattern.test(env.RECOVERY_OWNER_EMAIL||'') ||
      !emailPattern.test(env.RECOVERY_SMTP_FROM||'') || !emailPattern.test(env.RECOVERY_SMTP_USER||'') ||
      !isAbsolute(env.RECOVERY_STATE_ROOT||'') ||
      !/^[a-f0-9]{64}$/.test(env.RECOVERY_SETUP_HASH||'') ||
      !/^[a-f0-9]{64}$/.test(env.RECOVERY_OPERATOR_HASH||'')) throw Error('RECOVERY_CONFIG_REQUIRED');
  return Object.freeze({origin:origin.origin,subject:env.RECOVERY_OWNER_SUBJECT,
    email:emailOf(env.RECOVERY_OWNER_EMAIL),stateRoot:env.RECOVERY_STATE_ROOT,
    smtpUser:env.RECOVERY_SMTP_USER,smtpFrom:env.RECOVERY_SMTP_FROM,
    setupHash:env.RECOVERY_SETUP_HASH,operatorHash:env.RECOVERY_OPERATOR_HASH});
}
const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
const assets = new Map([
  ['/auth/mail-setup',['recovery.html','text/html; charset=utf-8']],
  ['/auth/recover',['recovery.html','text/html; charset=utf-8']],
  ['/auth/recovered',['recovery.html','text/html; charset=utf-8']],
  ['/auth/recovery.js',['recovery.js','text/javascript; charset=utf-8']],
  ['/auth/recovery.css',['privacy.css','text/css; charset=utf-8']],
]);
async function bodyOf(request) {
  const chunks=[];let length=0;
  for await (const chunk of request) {
    length+=chunk.length;
    if(length>20000)throw fail('BODY_TOO_LARGE',413);
    chunks.push(chunk);
  }
  try {const v=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(v && typeof v==='object' && !Array.isArray(v))return v;
  } catch {}
  throw fail('INVALID_REQUEST');
}
function authorized(request, hash) {
  const h=request.headers.authorization;
  return typeof h==='string' && h.startsWith('Bearer ') && h.length<1024 &&
    timingSafeEqual(digest(h.slice(7)),Buffer.from(hash,'hex'));
}
function only(body, keys) {
  if(Object.keys(body).length!==keys.length || keys.some(k=>typeof body[k]!=='string'))throw fail('INVALID_REQUEST');
}
export function createRecoveryHandler({config,fetcher=fetch,clock=()=>Date.now(),assetsRoot=publicRoot,providerOrigin='http://127.0.0.1:9999'}) {
  // Do not accept a browser-supplied upstream URL. The only network destination
  // is the operator's private Auth listener, injected solely for isolated tests.
  const upstream=new URL(providerOrigin);
  if(upstream.protocol!=='http:'||upstream.hostname!=='127.0.0.1'||upstream.pathname!=='/'||upstream.search||upstream.hash||upstream.username||upstream.password)throw Error('PRIVATE_AUTH_REQUIRED');
  const rates=new Map();let proof=null,mailBusy=false;
  function limit(request,path) {
    const now=clock();for(const [k,v]of rates)if(v.until<=now)rates.delete(k);
    const ip=String(request.headers['x-forwarded-for']||request.socket.remoteAddress).split(',')[0].trim();
    const key=path+':'+digest(ip).toString('hex');
    const v=rates.get(key)||{count:0,until:now+15*60000};
    if(v.count>=8||(!rates.has(key)&&rates.size>=1024))throw fail('RATE_LIMITED',429);
    v.count++;rates.set(key,v);
  }
  async function provider(path,{method='GET',body,token}={}) {
    let response;
    try {
      response=await fetcher(upstream.origin+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{})});
      if(!response.ok){await response.body?.cancel();throw fail('PROVIDER_REJECTED',502);}
      const raw=await response.text();if(raw.length>65536)throw fail('PROVIDER_REJECTED',502);
      return raw?JSON.parse(raw):{};
    } catch(error){throw error.status?error:fail('PROVIDER_UNAVAILABLE',503);}
  }
  return async(request,response)=>{
    const send=(status,value)=>{response.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});response.end(JSON.stringify(value));};
    try {
      const url=new URL(request.url,config.origin);
      if(request.headers.host!==new URL(config.origin).host)throw fail('INVALID_HOST',421);
      if(request.method==='GET'&&url.pathname==='/internal/owner-proof') {
        if(!authorized(request,config.operatorHash))throw fail('FORBIDDEN',403);
        if(!proof||proof.until<=clock()){proof=null;return send(409,{error:'OWNER_CONFIRMATION_REQUIRED'});}
        // Root consumes this over loopback and independently verifies the real
        // signed token plus /user before changing the product's identity issuer.
        return send(200,{accessToken:proof.token,subject:config.subject});
      }
      if(request.method==='GET'&&url.pathname==='/auth/api/recovery-health')return send(200,{ok:true});
      if(['GET','HEAD'].includes(request.method)&&assets.has(url.pathname)){
        const [name,type]=assets.get(url.pathname);const data=await readFile(join(assetsRoot,name));
        response.writeHead(200,{...headers,'Content-Type':type});return response.end(request.method==='HEAD'?undefined:data);
      }
      if(request.method!=='POST'||!['/auth/api/mail-setup','/auth/api/recover','/auth/api/reset'].includes(url.pathname))return send(404,{error:'NOT_FOUND'});
      if(request.headers.origin!==config.origin || request.headers['content-type']?.split(';')[0].trim()!=='application/json')throw fail('INVALID_ORIGIN',403);
      limit(request,url.pathname);
      if(url.pathname==='/auth/api/mail-setup'&&!authorized(request,config.setupHash))throw fail('FORBIDDEN',403);
      const body=await bodyOf(request);
      if(url.pathname==='/auth/api/mail-setup'){
        only(body,['password']);
        if(body.password.length<15||body.password.length>256||/\s/.test(body.password))throw fail('INVALID_SMTP_KEY');
        if(mailBusy)throw fail('ALREADY_SUBMITTED',409);
        mailBusy=true;
        try {
          const stat=await lstat(config.stateRoot);
          if(!stat.isDirectory()||stat.isSymbolicLink())throw fail('STATE_UNAVAILABLE',503);
          // Exclusive open prevents overwriting a prior key, including symlinks.
          const file=await open(join(config.stateRoot,'smtp-pending.json'),'wx',0o600);
          try {await file.writeFile(JSON.stringify({host:'smtp-relay.brevo.com',port:587,user:config.smtpUser,
            from:config.smtpFrom,password:body.password,receipt:randomUUID()})+'\n');await file.sync();}
          finally{await file.close();body.password='';}
        } catch(error){if(error.code!=='EEXIST')mailBusy=false;throw error.code==='EEXIST'?fail('ALREADY_SUBMITTED',409):error;}
        return send(201,{saved:true});
      }
      if(url.pathname==='/auth/api/recover'){
        only(body,['email']);if(!emailPattern.test(body.email)||body.email.length>254)throw fail('INVALID_REQUEST');
        // A different address receives the same acknowledgement, never email.
        if(emailOf(body.email)===config.email)await provider('/recover?redirect_to='+encodeURIComponent(config.origin+'/auth/recovered'),{method:'POST',body:{email:config.email}});
        return send(202,{accepted:true});
      }
      only(body,['accessToken','password']);
      if(body.password.length<8||body.password.length>128||body.accessToken.length<20||body.accessToken.length>16384)throw fail('INVALID_REQUEST');
      const user=await provider('/user',{token:body.accessToken});
      if(user.id!==config.subject||emailOf(user.email)!==config.email||user.is_anonymous===true||
        !Number.isFinite(Date.parse(user.email_confirmed_at||'')))throw fail('OWNER_CONFIRMATION_REQUIRED',403);
      await provider('/user',{method:'PUT',token:body.accessToken,body:{password:body.password}});
      body.password='';
      proof={token:body.accessToken,until:clock()+10*60000};body.accessToken='';
      return send(200,{passwordUpdated:true});
    }catch(error){return send(error.status||503,{error:error.status?error.code:'RECOVERY_UNAVAILABLE'});}
  };
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const config=recoveryConfig(process.env);const port=Number(process.env.RECOVERY_PORT||8879);
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('INVALID_RECOVERY_PORT');
  const server=createServer(createRecoveryHandler({config}));
  server.requestTimeout=30000;server.headersTimeout=10000;server.maxHeadersCount=40;
  server.listen(port,'127.0.0.1',()=>console.log('Memory Loop recovery ready'));
}
