#!/usr/bin/env python3
"""Accept credentials through stdin only; default validates without writing.
Run as root on the server. Input must never be passed as command-line arguments.
"""
import argparse,datetime,json,os,pathlib,re,shlex,shutil,tempfile,urllib.request,subprocess

def validate(payload,api_only=False):
 if not isinstance(payload,dict) or set(payload)-{'url','publishable_key','secret_key','privacy_contact','operator','extension_origins','release_audience','owner_subject'}:raise ValueError('Unexpected fields')
 if not re.fullmatch(r'https://[a-z0-9]{10,40}\.supabase\.co',payload.get('url','')):raise ValueError('Use the Supabase project URL without trailing slash')
 if not re.fullmatch(r'sb_publishable_[A-Za-z0-9_-]{8,512}',payload.get('publishable_key','')):raise ValueError('Publishable key required')
 if not api_only and not re.fullmatch(r'sb_secret_[A-Za-z0-9_-]{8,512}',payload.get('secret_key','')):raise ValueError('Server secret key required')
 contact=payload.get('privacy_contact','')
 audience=payload.get('release_audience','public')
 if audience not in ['public','owner_test']:raise ValueError('Invalid release audience')
 if audience=='owner_test' and not re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',payload.get('owner_subject','')):raise ValueError('Owner provider subject required')
 if api_only and audience!='owner_test':raise ValueError('API-only setup requires a pinned closed owner')
 if not isinstance(contact,str) or (contact or audience=='public') and (len(contact)>300 or not re.fullmatch(r'(mailto:[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+|https://[^\s<>]+)',contact) or re.search(r'example\.|\.test(?:/|$)|\.invalid',contact)):raise ValueError('A real public privacy contact is required')
 operator=payload.get('operator','Memory Loop')
 if not isinstance(operator,str)or not operator.strip()or len(operator)>100 or any(ord(c)<32 for c in operator):raise ValueError('Invalid public operator name')
 origins=payload.get('extension_origins',[])
 if not isinstance(origins,list)or len(origins)>20 or any(not re.fullmatch(r'(chrome-extension://[a-p]{32}|moz-extension://[a-f0-9-]{36})',v)for v in origins):raise ValueError('Invalid extension origins')
 return payload

def read_env(path):
 values={}
 for line in path.read_text().splitlines():
  if not line.strip()or line.lstrip().startswith('#'):continue
  key,sep,value=line.partition('=')
  if not sep or not re.fullmatch(r'[A-Z0-9_]+',key):raise ValueError('Invalid environment file')
  parts=shlex.split(value);values[key]=parts[0]if parts else ''
 return values

def save(path,values):
 fd,name=tempfile.mkstemp(prefix='.auth-',dir=path.parent)
 try:
  with os.fdopen(fd,'w')as f:
   for k,v in values.items():f.write(k+'='+json.dumps(v,ensure_ascii=False)+'\n')
   f.flush();os.fsync(f.fileno())
  os.chmod(name,0o600);os.replace(name,path)
 finally:
  if os.path.exists(name):os.unlink(name)

def verify_owner_receipt(data,receipt):
 if receipt.get('format')!='memory-loop-confirmed-owner' or receipt.get('version')!=1 or receipt.get('subject')!=data['owner_subject'] or receipt.get('issuer')!=data['url']+'/auth/v1':raise ValueError('Verified owner receipt required')
 confirmed=datetime.datetime.fromisoformat(receipt.get('email_confirmed_at','').replace('Z','+00:00'))
 if confirmed.tzinfo is None:raise ValueError('Confirmed timestamp required')

def main():
 p=argparse.ArgumentParser();p.add_argument('--environment',choices=['staging','production'],required=True);p.add_argument('--apply',action='store_true');p.add_argument('--api-only',action='store_true');a=p.parse_args()
 import sys
 raw=sys.stdin.read(16385)
 if len(raw)>16384:raise ValueError('Input too large')
 data=validate(json.loads(raw),a.api_only);root=pathlib.Path('/etc')/('memory-loop-'+a.environment);api=read_env(root/'api.env');worker=read_env(root/'worker.env')
 if a.api_only:
  if a.environment!='production' or worker.get('PRODUCT_WRITE_MODE','bootstrap')!='bootstrap':raise ValueError('Owner bootstrap required')
  active=subprocess.run(['systemctl','show','memory-loop-production-worker.service','--property=ActiveState','--value'],capture_output=True,text=True,check=True).stdout.strip()
  if active!='inactive':raise ValueError('Worker must be inactive')
  receipt_path=pathlib.Path('/var/lib/private/memory-loop-registration/confirmed-owner.json')
  if receipt_path.is_symlink()or not receipt_path.is_file()or receipt_path.stat().st_size>4096:raise ValueError('Private owner receipt required')
  verify_owner_receipt(data,json.loads(receipt_path.read_text()))
 other=pathlib.Path('/etc')/('memory-loop-'+('staging'if a.environment=='production'else'production'))/'api.env'
 if other.exists() and read_env(other).get('SUPABASE_URL')==data['url']:raise ValueError('Use different Supabase projects for staging and production')
 # Check both keys against their own project. Do not read or print user records.
 class NoRedirect(urllib.request.HTTPRedirectHandler):
  def redirect_request(self,*args,**kwargs):raise ValueError('Provider redirect refused')
 opener=urllib.request.build_opener(NoRedirect())
 checks=[('/auth/v1/settings',data['publishable_key'])]
 if not a.api_only:checks.append(('/auth/v1/admin/users?page=1&per_page=1',data['secret_key']))
 for path,key in checks:
  request=urllib.request.Request(data['url']+path,headers={'apikey':key})
  with opener.open(request,timeout=15)as response:
   if response.status!=200:raise ValueError('Provider key check failed')
 if not a.apply:print(json.dumps({'ok':True,'mode':'check','environment':a.environment,'provider_keys_verified':True}));return
 if os.geteuid()!=0:raise ValueError('root required')
 backup=pathlib.Path('/var/backups/memory-loop-host')/('auth-'+a.environment+'-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'));backup.mkdir(parents=True,mode=0o700)
 names=['api.env']if a.api_only else['api.env','worker.env']
 for name in names:shutil.copy2(root/name,backup/name);(backup/name).chmod(0o600)
 (backup/'MANIFEST.json').write_text(json.dumps({'format':'memory-loop-auth-settings-backup','environment':a.environment,'sensitive':True,'rollback':'Restore api.env and worker.env only on the server; do not publish or paste their contents. Services were not automatically started.'},indent=2))
 mode='normal'if a.environment=='staging'else'bootstrap'
 for values in ([api]if a.api_only else[api,worker]):values.update(SUPABASE_URL=data['url'],PRODUCT_PRIVACY_CONTACT=data.get('privacy_contact',''),PRODUCT_PRIVACY_OPERATOR=data.get('operator','Memory Loop'),PRODUCT_WRITE_MODE=mode,PRODUCT_RELEASE_AUDIENCE=data.get('release_audience','public'),PRODUCT_OWNER_AUTH_SUBJECT=data.get('owner_subject','') if data.get('release_audience')=='owner_test' else '')
 api['SUPABASE_PUBLISHABLE_KEY']=data['publishable_key'];api['PRODUCT_EXTENSION_ORIGINS']=','.join(data.get('extension_origins',[]))
 if not a.api_only:worker['SUPABASE_SECRET_KEY']=data['secret_key']
 try:
  save(root/'api.env',api)
  if not a.api_only:save(root/'worker.env',worker)
 except Exception:
  for name in names:shutil.copy2(backup/name,root/name)
  raise
 print(json.dumps({'ok':True,'environment':a.environment,'backup':str(backup),'sensitive_backup_server_only':True,'write_mode':mode,'services_started':False}))
if __name__=='__main__':
 try:main()
 except Exception:raise SystemExit('Auth setup failed. Check project/key/contact fields; no credential values are printed.')
