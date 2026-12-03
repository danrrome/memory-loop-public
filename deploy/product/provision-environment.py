#!/usr/bin/env python3
"""Create empty database credentials/state and systemd units; never start or cut over.
Default prints a plan. --prepare backs up exact system targets; mirror it before apply.
Private env files are created exclusively; existing secrets are never replaced.
"""
import argparse, datetime, json, os, pathlib, re, secrets, subprocess

def sql(statement):
    return subprocess.run(['runuser','-u','postgres','--','psql','-X','-v','ON_ERROR_STOP=1','-At','-d','postgres'],input=statement,text=True,check=True,capture_output=True).stdout.strip()
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--environment',choices=['staging','production'],required=True);parser.add_argument('--hostname',required=True)
    mode=parser.add_mutually_exclusive_group();mode.add_argument('--prepare',action='store_true');mode.add_argument('--apply',action='store_true');parser.add_argument('--backup-dir')
    a=parser.parse_args();name=a.environment
    if not re.fullmatch(r'([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}',a.hostname):raise SystemExit('Invalid hostname')
    service='memory-loop-'+name;config=pathlib.Path('/etc')/service;state=pathlib.Path('/var/lib')/service;ledger=pathlib.Path('/var/lib')/(service+'-deletions');backups=pathlib.Path('/var/backups')/service
    targets=[config/'api.env',config/'worker.env',config/'maintenance.env',pathlib.Path('/etc/systemd/system')/(service+'.service'),pathlib.Path('/etc/systemd/system')/(service+'-worker.service')]
    if not (a.prepare or a.apply):print(json.dumps({'environment':name,'targets':list(map(str,targets)),'database':'memory_loop_'+name,'start_services':False}));return
    if os.geteuid()!=0:raise SystemExit('root required')
    backup_root=pathlib.Path('/var/backups/memory-loop-host')
    if a.prepare:
        if any(p.exists() or p.is_symlink() for p in targets):raise SystemExit('Existing environment requires reviewed update; initial provisioning refused')
        backup=backup_root/('environment-'+name+'-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'));backup.mkdir(parents=True,mode=0o700)
        (backup/'MANIFEST.json').write_text(json.dumps({'format':'memory-loop-environment-backup','environment':name,'hostname':a.hostname,'files':[{'path':str(p),'existed':False}for p in targets],'rollback':'New units/config only. Stop newly created units before removing them. Never drop a populated database or delete private state automatically.'},indent=2));print(json.dumps({'backup':str(backup)}));return
    backup=pathlib.Path(a.backup_dir or '.')
    if backup.parent!=backup_root or backup.is_symlink():raise SystemExit('Prepared backup required')
    manifest=json.loads((backup/'MANIFEST.json').read_text())
    if manifest.get('format')!='memory-loop-environment-backup' or manifest.get('environment')!=name or manifest.get('hostname')!=a.hostname:raise SystemExit('Backup target mismatch')
    if any(p.exists() or p.is_symlink() for p in targets):raise SystemExit('Config appeared after backup')
    database='memory_loop_'+name;roles={k:'ml_'+name+'_'+k for k in ['api','worker','migrator']}
    if sql("SELECT 1 FROM pg_database WHERE datname='"+database+"'") or sql("SELECT 1 FROM pg_roles WHERE rolname IN ("+','.join("'"+v+"'" for v in roles.values())+")"):raise SystemExit('Existing database/roles refused')
    subprocess.run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',service],check=True)
    for path in [state,ledger,backups,state/'media']:
        subprocess.run(['install','-d','-m','0700','-o',service,'-g',service,str(path)],check=True)
    config.mkdir(mode=0o700);passwords={k:secrets.token_hex(32)for k in roles}
    statements=['BEGIN;']
    for kind,role in roles.items():statements.append(f"CREATE ROLE {role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '{passwords[kind]}';")
    statements.append('COMMIT;');sql('\n'.join(statements));sql(f'CREATE DATABASE {database} OWNER {roles["migrator"]};');sql(f'REVOKE ALL ON DATABASE {database} FROM PUBLIC; GRANT CONNECT ON DATABASE {database} TO '+','.join(roles.values())+';')
    url=lambda kind:f'postgresql://{roles[kind]}:{passwords[kind]}@127.0.0.1:5432/{database}'
    common={'NODE_ENV':'production','PRODUCT_WRITE_MODE':'bootstrap','PRODUCT_ENVIRONMENT':name,'PRODUCT_HOST':'127.0.0.1','PRODUCT_PORT':str(8876 if name=='staging' else 8877),'PRODUCT_MEDIA_ROOT':str(state/'media'),'PRODUCT_PUBLIC_API_URL':'https://'+a.hostname+'/api/v1','PRODUCT_DELETION_LEDGER_ROOT':str(ledger),'PRODUCT_BACKUP_ROOT':str(backups),'PRODUCT_ACCOUNT_DELETION_ENABLED':'true','PRODUCT_NOTE_AI_ENABLED':'false','PRODUCT_AUDIO_ENABLED':'false','PRODUCT_IMAGE_ENABLED':'false','SUPABASE_URL':'','PRODUCT_PRIVACY_OPERATOR':'Memory Loop','PRODUCT_PRIVACY_CONTACT':''}
    api={**common,'PRODUCT_RUNTIME_DATABASE_URL':url('api'),'SUPABASE_PUBLISHABLE_KEY':'','PRODUCT_CURSOR_SECRET':secrets.token_hex(32),'PRODUCT_MEDIA_TOKEN_SECRET':secrets.token_hex(32),'PRODUCT_CLIENT_SESSION_SECRET':secrets.token_hex(32),'PRODUCT_EXTENSION_ORIGINS':''}
    worker={**common,'PRODUCT_WORKER_DATABASE_URL':url('worker'),'SUPABASE_SECRET_KEY':''}
    maintenance={'PRODUCT_DATABASE_URL':url('migrator'),'PRODUCT_ENVIRONMENT':name,'PRODUCT_DEPLOY_HOSTNAME':a.hostname}
    for part,values in [('api',api),('worker',worker),('maintenance',maintenance)]:
        path=config/(part+'.env');fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w')as f:
            for key,value in values.items():f.write(key+'='+json.dumps(value)+'\n')
    for part,entry in [('api','server.mjs'),('worker','worker.mjs')]:
        suffix='' if part=='api' else '-worker';unit=pathlib.Path('/etc/systemd/system')/(service+suffix+'.service')
        unit.write_text(f'''[Unit]
Description=Memory Loop {name} {part}
After=network-online.target postgresql@18-main.service
Wants=network-online.target
Requires=postgresql@18-main.service
ConditionPathExists=/opt/{service}/current/src/product/{entry}
[Service]
Type=simple
User={service}
Group={service}
WorkingDirectory=/opt/{service}/current
EnvironmentFile={config}/{part}.env
ExecCondition=/usr/local/bin/node src/product/operations/preflight.mjs {part}
ExecStart=/usr/local/bin/node src/product/{entry}
Restart=on-failure
RestartSec=5
TimeoutStopSec=130
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
ReadWritePaths={state} {ledger} {backups}
MemoryMax=1G
TasksMax=128
LimitNOFILE=4096
[Install]
WantedBy=multi-user.target
''')
    subprocess.run(['systemd-analyze','verify',str(targets[-2]),str(targets[-1])],check=True)
    subprocess.run(['systemctl','daemon-reload'],check=True)
    # No start/enable: authentication, migrations and restore rehearsal are required first.
    print(json.dumps({'ok':True,'environment':name,'database':database,'config_files':list(map(str,targets[:3])),'services_started':False,'external_auth_configured':False,'backup':str(backup)}))
if __name__=='__main__':
    try:main()
    except subprocess.CalledProcessError:raise SystemExit('Provisioning command failed; inspect state before resuming. No credentials are printed.')
