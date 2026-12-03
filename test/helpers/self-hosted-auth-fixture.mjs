import {createServer as httpServer} from 'node:http';
import {createServer as netServer} from 'node:net';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,mkdtemp,open,mkdir,chmod,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {SignJWT,importJWK} from 'jose';
import {createProductPool,assertRehearsalDatabase} from '../../src/product/database.mjs';
import {authRoleSetupSql,authProviderRelease,createSelfHostedAuthKeys,selfHostedAuthEnvironment} from '../../src/product/operations/self-hosted-auth.mjs';
const exec=promisify(execFile);
const listen=s=>new Promise((ok,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',()=>ok(s.address().port));});
const pause=ms=>new Promise(r=>setTimeout(r,ms));

/** An actual pinned Auth binary, separate restricted role/DB, loopback gateway,
 * and in-memory SMTP sink. No mail can leave this fixture. */
export async function selfHostedAuthFixture(admin){
  await assertRehearsalDatabase(admin);
  const binary=resolve(process.env.PRODUCT_AUTH_REHEARSAL_BINARY||'');
  const root=resolve(process.env.PRODUCT_AUTH_REHEARSAL_ROOT||'');
  const projectTmp=resolve(new URL('../../tmp/',import.meta.url).pathname);
  if(!root.startsWith(projectTmp+'/')||!binary.startsWith(root+'/'))throw Error('PROJECT_LOCAL_AUTH_REHEARSAL_REQUIRED');
  if(createHash('sha256').update(await readFile(binary)).digest('hex')!==authProviderRelease.binarySha256)throw Error('PINNED_AUTH_BINARY_REQUIRED');
  await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'provider-'));await chmod(dir,0o700);
  const authPassword=randomBytes(32).toString('hex');
  const suffix=randomUUID().replaceAll('-','').slice(0,10),role='ml_auth_'+suffix,db='memory_loop_auth_'+suffix+'_test',restored=db.replace('_test','_restored_test');
  const dbUrl=new URL(process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL);dbUrl.username=role;dbUrl.password=authPassword;dbUrl.pathname='/'+db;
  const keys=await createSelfHostedAuthKeys(),messages=[],sockets=new Set();let child=null,log=null,databaseCreated=false,roleCreated=false,restoredCreated=false;
  const smtp=netServer(socket=>{
    sockets.add(socket);socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));socket.write('220 localhost test SMTP\r\n');let buffer='',inData=false,lines=[];
    socket.on('data',chunk=>{buffer+=chunk.toString();let i;while((i=buffer.indexOf('\r\n'))!==-1){const line=buffer.slice(0,i);buffer=buffer.slice(i+2);
      if(inData){if(line==='.') {messages.push(lines.join('\r\n'));lines=[];inData=false;socket.write('250 accepted locally\r\n');}else lines.push(line);continue;}
      if(/^EHLO|^HELO/.test(line))socket.write('250-localhost\r\n250 8BITMIME\r\n');
      else if(/^DATA/.test(line)){inData=true;socket.write('354 End with dot\r\n');}
      else if(/^RCPT TO:/i.test(line)&&!/@example\.test>?$/i.test(line.trim()))socket.write('550 Rehearsal recipients only\r\n');
      else if(/^QUIT/.test(line)){socket.end('221 bye\r\n');}
      else socket.write('250 OK\r\n');
    }});
  });
  const probe=httpServer();const providerPort=await listen(probe);await new Promise(r=>probe.close(r));
  // This mirrors handle_path /auth/v1/*, including denial of admin endpoints.
  const proxy=httpServer(async(req,res)=>{
    try{
      if(!['/health','/settings','/signup','/token','/logout','/verify','/recover','/resend','/user','/reauthenticate','/.well-known/jwks.json'].some(p=>req.url.split('?')[0]==='/auth/v1'+p)){res.writeHead(404);res.end();return;}
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);
      const headers={...req.headers};delete headers.host;delete headers.connection;
      const upstream=await fetch('http://127.0.0.1:'+providerPort+req.url.slice('/auth/v1'.length),{method:req.method,headers,redirect:'manual',...(body.length?{body}:{}),signal:AbortSignal.timeout(15000)});
      res.writeHead(upstream.status,Object.fromEntries([...upstream.headers].filter(([k])=>!['connection','transfer-encoding','content-encoding','content-length'].includes(k))));res.end(Buffer.from(await upstream.arrayBuffer()));
    }catch{res.writeHead(503);res.end('{}');}
  });
  const smtpPort=await listen(smtp),proxyPort=await listen(proxy),origin='http://127.0.0.1:'+proxyPort;
  let environment=selfHostedAuthEnvironment({origin,databaseUrl:dbUrl.toString(),port:providerPort,keys,smtp:{host:'127.0.0.1',port:smtpPort,from:'noreply@example.test'},rehearsal:true,signup:false,redirects:[origin+'/done','memoryloop://auth/callback']});
  async function stop(){
    if(!child||child.exitCode!==null||child.signalCode!==null)return;
    const args=(await readFile('/proc/'+child.pid+'/cmdline')).toString().split('\0');if(args[0]!==binary)throw Error('FOREIGN_AUTH_PROCESS_REFUSED');
    child.kill('SIGTERM');await new Promise(r=>child.once('exit',r));
  }
  async function start(){
    log=await open(join(dir,'provider.log'),'a',0o600);
    child=spawn(binary,[],{cwd:dir,env:{PATH:process.env.PATH,TMPDIR:dir,TMP:dir,TEMP:dir,...environment},stdio:['ignore',log.fd,log.fd]});
    let failure;child.once('error',e=>{failure=e;});
    for(let i=0;i<300;i++){
      if(failure||child.exitCode!==null||child.signalCode!==null)throw Error('PINNED_AUTH_START_FAILED');
      try{const r=await fetch(origin+'/auth/v1/health',{signal:AbortSignal.timeout(1000)});if(r.ok)return;}catch{}
      await pause(100);
    }throw Error('PINNED_AUTH_HEALTH_TIMEOUT');
  }
  async function adminRequest(path,body){
    const key=await importJWK(keys.signingKey,'ES256');const token=await new SignJWT({role:'service_role',aud:'authenticated'}).setProtectedHeader({alg:'ES256',kid:keys.signingKey.kid}).setIssuedAt().setExpirationTime('5m').sign(key);
    const response=await fetch('http://127.0.0.1:'+providerPort+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();if(!response.ok)throw Error('SYNTHETIC_AUTH_ADMIN_FAILED:'+response.status);return result;
  }
  async function close(){
    await stop();await log?.close();for(const socket of sockets)socket.destroy();proxy.closeAllConnections();await Promise.all([new Promise(r=>proxy.close(r)),new Promise(r=>smtp.close(r))]);
    // DROP DATABASE can wait for a checkpoint on a real fsync-enabled CI
    // cluster. This longer timeout is cleanup-only, never an API deadline.
    const maintenance=await admin.connect();
    try{
      await assertRehearsalDatabase(maintenance);
      await maintenance.query("SET statement_timeout='120s'");
      if(restoredCreated)await maintenance.query({text:`DROP DATABASE "${restored}" WITH(FORCE)`,query_timeout:125000});
      if(databaseCreated)await maintenance.query({text:`DROP DATABASE "${db}" WITH(FORCE)`,query_timeout:125000});
      if(roleCreated)await maintenance.query(`DROP ROLE "${role}"`);
    }finally{await maintenance.query("SET statement_timeout='30s'");maintenance.release();}
  }
  try{
    await admin.query(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION PASSWORD '${authPassword}'`);roleCreated=true;
    await admin.query(`CREATE DATABASE "${db}" OWNER "${role}"`);databaseCreated=true;
    const initial=createProductPool({PRODUCT_DATABASE_URL:dbUrl.toString()});
    try{await initial.query(authRoleSetupSql({role,database:db}));}finally{await initial.end();}
    await start();
    return {origin,keys,messages,role,database:db,databaseUrl:dbUrl.toString(),adminRequest,close,
      async followEmailLink(email,after=0){
        for(let i=0;i<100;i++){
          const message=messages.slice(after).findLast(m=>m.includes(email));if(message){
            const decoded=message.replace(/=\r?\n/g,'').replace(/=([0-9A-F]{2})/gi,(_,h)=>String.fromCharCode(parseInt(h,16))).replaceAll('&amp;','&');
            const url=decoded.match(/https?:\/\/[^\s"<>]+\/verify\?[^\s"<>]+/)?.[0];if(!url)throw Error('REHEARSAL_RECOVERY_LINK_MISSING');
            const link=new URL(url);if(link.origin!==origin)throw Error('EXTERNAL_RECOVERY_REFUSED');
            const response=await fetch(link,{redirect:'manual'});if(![302,303].includes(response.status))throw Error('RECOVERY_LINK_FAILED');
            return response.headers.get('location');
          }await pause(50);
        }throw Error('LOCAL_RECOVERY_MAIL_MISSING');
      },
      async verifyEmail(email){
        const response=await fetch(origin+'/auth/v1/resend',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,type:'signup'})});if(!response.ok)throw Error('REHEARSAL_CONFIRMATION_SEND_FAILED:'+response.status);
        for(let i=0;i<100;i++){
          const message=messages.findLast(m=>m.includes(email));if(message){
            const decoded=message.replace(/=\r?\n/g,'').replace(/=([0-9A-F]{2})/gi,(_,h)=>String.fromCharCode(parseInt(h,16))).replaceAll('&amp;','&');
            const url=decoded.match(/https?:\/\/[^\s"<>]+\/verify\?[^\s"<>]+/)?.[0];if(!url)throw Error('REHEARSAL_CONFIRMATION_LINK_MISSING');
            const link=new URL(url);if(link.origin!==origin)throw Error('EXTERNAL_CONFIRMATION_REFUSED');
            const verified=await fetch(link,{redirect:'manual'});if(verified.status!==302&&verified.status!==303)throw Error('CONFIRMATION_FAILED:'+verified.status);return;
          }await pause(50);
        }throw Error('LOCAL_SMTP_MESSAGE_MISSING');
      },
      async restoreBackup(){
        const pgBin=process.env.PRODUCT_TEST_PG_BIN;if(!pgBin)throw Error('PG_TOOLS_REQUIRED');
        const dump=join(dir,'auth.dump'),keyBackup=join(dir,'auth-keys.json');
        await writeFile(keyBackup,JSON.stringify(keys),{mode:0o600});
        const dumpConnection=new URL(dbUrl);dumpConnection.password='';
        await exec(join(pgBin,'pg_dump'),['--dbname='+dumpConnection.toString(),'--format=custom','--no-owner','--no-acl','--file='+dump],{env:{...process.env,PGPASSWORD:authPassword,TMPDIR:dir,TMP:dir,TEMP:dir}});await chmod(dump,0o600);
        await admin.query(`CREATE DATABASE "${restored}" OWNER "${role}"`);restoredCreated=true;
        const next=new URL(dbUrl);next.pathname='/'+restored;const restoreConnection=new URL(next);restoreConnection.password='';
        await exec(join(pgBin,'pg_restore'),['--dbname='+restoreConnection.toString(),'--no-owner','--no-acl',dump],{env:{...process.env,PGPASSWORD:authPassword,TMPDIR:dir,TMP:dir,TEMP:dir}});
        const restoredPool=createProductPool({PRODUCT_DATABASE_URL:next.toString()});try{await restoredPool.query(authRoleSetupSql({role,database:restored}));}finally{await restoredPool.end();}
        const restoredKeys=JSON.parse(await readFile(keyBackup,'utf8'));if(restoredKeys.signingKey.kid!==keys.signingKey.kid)throw Error('AUTH_KEY_BACKUP_MISMATCH');
        await stop();await log.close();environment={...environment,DATABASE_URL:next.toString(),GOTRUE_JWT_KEYS:JSON.stringify([restoredKeys.signingKey]),GOTRUE_JWT_SECRET:restoredKeys.jwtSecret};await start();
        return {restored:true,dumpSha256:createHash('sha256').update(await readFile(dump)).digest('hex'),keysRestored:true};
      }
    };
  }catch(e){await close();throw e;}
}
