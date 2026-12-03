#!/usr/bin/env python3
"""Initial root-only backup role/timer setup. Requires an initialized schema.
--prepare records absent targets; mirror that manifest before --apply.
"""
import argparse,datetime,json,os,pathlib,re,secrets,subprocess

def query(db,sql):return subprocess.run(['runuser','-u','postgres','--','psql','-X','-v','ON_ERROR_STOP=1','-At','-d',db],input=sql,check=True,text=True,capture_output=True).stdout.strip()
def main():
 p=argparse.ArgumentParser();p.add_argument('--environment',choices=['staging','production'],required=True);p.add_argument('--hostname',required=True);g=p.add_mutually_exclusive_group();g.add_argument('--prepare',action='store_true');g.add_argument('--apply',action='store_true');p.add_argument('--backup-dir');a=p.parse_args()
 if not re.fullmatch(r'[a-z0-9.-]+',a.hostname):raise SystemExit('Invalid host')
 service='memory-loop-'+a.environment;role='ml_'+a.environment+'_backup';database='memory_loop_'+a.environment;config=pathlib.Path('/etc')/service/'backup.env';unit=pathlib.Path('/etc/systemd/system')/(service+'-backup.service');timer=unit.with_suffix('.timer');paths=[config,unit,timer]
 if not(a.prepare or a.apply):print(json.dumps({'targets':list(map(str,paths)),'database':database,'role':role}));return
 if os.geteuid()!=0:raise SystemExit('root required')
 if any(path.exists() or path.is_symlink() for path in paths):raise SystemExit('Existing backup configuration refused')
 root=pathlib.Path('/var/backups/memory-loop-host')
 if a.prepare:
  backup=root/('backup-'+a.environment+'-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'));backup.mkdir(parents=True,mode=0o700);(backup/'MANIFEST.json').write_text(json.dumps({'format':'memory-loop-backup-setup','environment':a.environment,'files':[{'path':str(p),'existed':False}for p in paths],'rollback':'Disable the new timer before removing config; do not delete retained data backups or revoke a role still used by restores.'},indent=2));print(json.dumps({'backup':str(backup)}));return
 backup=pathlib.Path(a.backup_dir or '.')
 if backup.parent!=root or backup.is_symlink():raise SystemExit('Prepared backup required')
 m=json.loads((backup/'MANIFEST.json').read_text())
 if m.get('format')!='memory-loop-backup-setup' or m.get('environment')!=a.environment:raise SystemExit('Backup mismatch')
 if query(database,"SELECT 1 FROM pg_roles WHERE rolname='"+role+"'"):raise SystemExit('Role already exists')
 password=secrets.token_hex(32);query(database,f"CREATE ROLE {role} LOGIN PASSWORD '{password}' BYPASSRLS CREATEDB NOSUPERUSER NOCREATEROLE NOREPLICATION; GRANT CONNECT ON DATABASE {database} TO {role}; GRANT USAGE ON SCHEMA product TO {role}; GRANT SELECT ON ALL TABLES IN SCHEMA product TO {role}; GRANT SELECT ON ALL SEQUENCES IN SCHEMA product TO {role}; ALTER DEFAULT PRIVILEGES FOR ROLE ml_{a.environment}_migrator IN SCHEMA product GRANT SELECT ON TABLES TO {role}; ALTER DEFAULT PRIVILEGES FOR ROLE ml_{a.environment}_migrator IN SCHEMA product GRANT SELECT ON SEQUENCES TO {role};")
 fd=os.open(config,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'w')as f:f.write(f'PRODUCT_ENVIRONMENT={a.environment}\nPRODUCT_DEPLOY_HOSTNAME={a.hostname}\nPRODUCT_DATABASE_URL=postgresql://{role}:{password}@127.0.0.1:5432/{database}\n')
 unit.write_text(f'''[Unit]
Description=Memory Loop {a.environment} consistent backup
After=postgresql@18-main.service
ConditionPathExists=/opt/{service}/current/src/product/operations/backup-cli.mjs
[Service]
Type=oneshot
User=root
WorkingDirectory=/opt/{service}/current
EnvironmentFile={config}
ExecStart=/usr/local/bin/node src/product/operations/backup-cli.mjs create{' --without-media' if a.environment == 'production' else ''}
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/backups/{service}
TimeoutStartSec=30min
''')
 timer.write_text(f'''[Unit]
Description=Daily Memory Loop {a.environment} backup
[Timer]
OnCalendar=*-*-* 03:00:00 UTC
RandomizedDelaySec=10m
Persistent=true
[Install]
WantedBy=timers.target
''')
 subprocess.run(['systemd-analyze','verify',str(unit),str(timer)],check=True);subprocess.run(['systemctl','daemon-reload'],check=True);subprocess.run(['systemctl','enable','--now',timer.name],check=True)
 print(json.dumps({'ok':True,'timer':timer.name,'backup':str(backup),'credentials_printed':False}))
if __name__=='__main__':
 try:main()
 except subprocess.CalledProcessError:raise SystemExit('Backup setup command failed; inspect without dumping credentials')
