#!/usr/bin/env python3
"""Add an isolated HTTPS site without replacing the existing personal site.
Prepare and mirror backups first. Validate before reload, restore on failure.
"""
import argparse,datetime,hashlib,json,os,pathlib,re,shlex,shutil,subprocess,tempfile
ROOT=pathlib.Path('/etc/caddy/Caddyfile')
def site(host,port,registration_port=None):
 if registration_port not in [None,8878]:raise ValueError('Invalid registration port')
 registration=''
 if registration_port:
  registration='''    @registration path /auth/register /auth/confirmed /auth/register.js /auth/style.css /auth/api/*
    reverse_proxy @registration 127.0.0.1:8878 {
        header_up X-Forwarded-For {remote_host}
    }
'''
 return f'''{host} {{
    encode gzip
    log {{
        output discard
    }}
    request_body {{
        max_size 70MB
    }}
    header {{
        Strict-Transport-Security "max-age=31536000"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "no-referrer"
    }}
{registration}    reverse_proxy 127.0.0.1:{port} {{
        header_up X-Forwarded-For {{remote_host}}
        transport http {{
            dial_timeout 5s
            read_timeout 125s
        }}
    }}
    handle_errors {{
        respond "Memory Loop is temporarily unavailable." 503
    }}
}}
'''
def main():
 p=argparse.ArgumentParser();p.add_argument('--environment',choices=['staging','production'],required=True);p.add_argument('--hostname',required=True);p.add_argument('--registration-port',type=int,choices=[8878]);g=p.add_mutually_exclusive_group();g.add_argument('--prepare',action='store_true');g.add_argument('--apply',action='store_true');p.add_argument('--backup-dir');a=p.parse_args()
 if a.registration_port and a.environment!='production':raise SystemExit('Closed registration belongs to production only')
 if not re.fullmatch(r'([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}',a.hostname):raise SystemExit('Invalid host')
 target=pathlib.Path('/etc/caddy/memory-loop')/(a.environment+'.caddy');files=[ROOT,target];backup_root=pathlib.Path('/var/backups/memory-loop-host')
 if not (a.prepare or a.apply):print(json.dumps({'targets':list(map(str,files)),'hostname':a.hostname,'upstream_port':8876 if a.environment=='staging' else 8877}));return
 if os.geteuid()!=0:raise SystemExit('root required')
 if any(p.is_symlink()for p in files):raise SystemExit('Config symlink refused')
 if re.search(r'^\s*debug\s*$',ROOT.read_text(),re.M):raise SystemExit('Disable debug logging before product activation')
 if a.prepare:
  backup=backup_root/('proxy-'+a.environment+'-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'));backup.mkdir(parents=True,mode=0o700);records=[]
  for path in files:
   records.append({'path':str(path),'existed':path.exists()})
   if path.exists():dest=backup/str(path).lstrip('/');dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(path,dest)
  (backup/'MANIFEST.json').write_text(json.dumps({'format':'memory-loop-proxy-backup','environment':a.environment,'hostname':a.hostname,'registration_port':a.registration_port,'files':records,'rollback':'Restore saved Caddyfile/site or remove a previously absent site; validate with the existing Caddy environment, then reload Caddy.'},indent=2));print(json.dumps({'backup':str(backup)}));return
 backup=pathlib.Path(a.backup_dir or '.')
 if backup.parent!=backup_root or backup.is_symlink():raise SystemExit('Prepared backup required')
 manifest=json.loads((backup/'MANIFEST.json').read_text())
 if manifest.get('format')!='memory-loop-proxy-backup' or manifest.get('environment')!=a.environment or manifest.get('hostname')!=a.hostname or manifest.get('registration_port')!=a.registration_port:raise SystemExit('Backup mismatch')
 for record in manifest['files']:
  path=pathlib.Path(record['path'])
  if path not in files or path.exists()!=record['existed'] or (path.exists() and path.read_bytes()!=(backup/str(path).lstrip('/')).read_bytes()):raise SystemExit('Configuration changed after backup')
 original=ROOT.read_text();include='import /etc/caddy/memory-loop/*.caddy';candidate=original if include in original else original.rstrip()+'\n\n'+include+'\n'
 env=dict(os.environ);legacy=pathlib.Path('/etc/english-srs.env')
 if legacy.exists():
  for line in legacy.read_text().splitlines():
   key,sep,value=line.partition('=')
   if sep and key in ('SRS_DOMAIN','SRS_HTTP_USER','SRS_HTTP_PASSWORD_HASH'):
    parts=shlex.split(value);env[key]=parts[0]if parts else ''
 temporary=None
 try:
  target.parent.mkdir(parents=True,exist_ok=True);target.write_text(site(a.hostname,8876 if a.environment=='staging' else 8877,a.registration_port));target.chmod(0o644)
  fd,name=tempfile.mkstemp(prefix='.memory-loop-',dir=ROOT.parent);temporary=pathlib.Path(name)
  with os.fdopen(fd,'w')as f:f.write(candidate)
  result=subprocess.run(['caddy','validate','--adapter','caddyfile','--config',str(temporary)],env=env,capture_output=True,text=True)
  if result.returncode:raise ValueError('Caddy validation failed; config content withheld')
  temporary.chmod(ROOT.stat().st_mode&0o777);os.replace(temporary,ROOT);temporary=None
  subprocess.run(['systemctl','reload','caddy'],check=True,capture_output=True)
 except Exception:
  for record in manifest['files']:
   path=pathlib.Path(record['path'])
   if record['existed']:shutil.copy2(backup/str(path).lstrip('/'),path)
   elif path.exists():path.unlink()
  subprocess.run(['systemctl','reload','caddy'],capture_output=True)
  raise SystemExit('Proxy update refused and config restored; inspect sanitized service status')
 finally:
  if temporary and temporary.exists():temporary.unlink()
 print(json.dumps({'ok':True,'hostname':a.hostname,'backup':str(backup),'application_activated':False}))
if __name__=='__main__':main()
