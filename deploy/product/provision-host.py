#!/usr/bin/env python3
"""Ubuntu 24.04/PG18 host prerequisite installer. Default: read-only plan.
System configuration is backed up before each overwrite, including absent targets.
No application runtime, personal SQLite or running application service is modified.
"""
import argparse, datetime, json, os, pathlib, shutil, subprocess, urllib.request
KEY_URL = 'https://www.postgresql.org/media/keys/ACCC4CF8.asc'
KEY_FINGERPRINT = 'B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8'
KEY = pathlib.Path('/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc')
SOURCE = pathlib.Path('/etc/apt/sources.list.d/memory-loop-pgdg.sources')
CONF = pathlib.Path('/etc/postgresql/18/main/conf.d/memory-loop.conf')

def run(args, **kwargs):
    return subprocess.run(args, check=True, text=True, **kwargs)

def main():
    p = argparse.ArgumentParser(); group=p.add_mutually_exclusive_group(); group.add_argument('--apply', action='store_true'); group.add_argument('--prepare', action='store_true'); p.add_argument('--backup-dir'); p.add_argument('--backup-root', default='/var/backups/memory-loop-host')
    a = p.parse_args()
    os_release = dict(line.split('=', 1) for line in pathlib.Path('/etc/os-release').read_text().splitlines() if '=' in line)
    if os_release.get('ID', '').strip('"') != 'ubuntu' or os_release.get('VERSION_ID', '').strip('"') != '24.04': raise SystemExit('Ubuntu 24.04 required')
    node = subprocess.check_output(['/usr/local/bin/node', '--version'], text=True).strip()
    if tuple(map(int,node.lstrip('v').split('.'))) < (22,13,0): raise SystemExit('Node >=22.13 required')
    if not (a.apply or a.prepare):
        print(json.dumps({'mode':'plan','node':node,'postgres18_present':pathlib.Path('/usr/lib/postgresql/18/bin/postgres').exists(),'config_targets':[str(KEY),str(SOURCE),str(CONF)],'application_services_changed':False})); return
    if os.geteuid()!=0: raise SystemExit('root required')
    backup_root=pathlib.Path(a.backup_root)
    if not backup_root.is_absolute() or str(backup_root) in ('/','/etc','/opt'): raise SystemExit('Dedicated backup root required')
    if a.apply:
        if not a.backup_dir: raise SystemExit('Run --prepare, download its backup, then supply --backup-dir')
        backup=pathlib.Path(a.backup_dir)
        if backup.parent!=backup_root or backup.is_symlink(): raise SystemExit('Invalid backup directory')
        manifest=json.loads((backup/'MANIFEST.json').read_text())
        if manifest.get('format')!='memory-loop-host-backup': raise SystemExit('Invalid backup manifest')
        # Reject intervening changes rather than replacing configuration silently.
        for record in manifest['files']:
            target=pathlib.Path(record['path'])
            if target not in (KEY,SOURCE,CONF) or target.is_symlink(): raise SystemExit('Invalid backup target')
            if target.exists()!=record['existed']: raise SystemExit('Config changed after backup')
            if target.exists() and target.read_bytes()!=(backup/str(target).lstrip('/')).read_bytes(): raise SystemExit('Config changed after backup')
    else:
        backup=backup_root/('host-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
        backup.mkdir(parents=True,mode=0o700)
        records=[]
        for target in (KEY,SOURCE,CONF):
            if target.is_symlink(): raise SystemExit('Config symlink refused')
            existed=target.exists(); records.append({'path':str(target),'existed':existed})
            if existed:
                dest=backup/str(target).lstrip('/'); dest.parent.mkdir(parents=True,exist_ok=True); shutil.copy2(target,dest)
        (backup/'MANIFEST.json').write_text(json.dumps({'format':'memory-loop-host-backup','reason':'Memory Loop PostgreSQL18 host preparation','files':records,'rollback':'Restore existing config files; remove newly created config only after verifying no consumers. Package install is not automatically undone. Existing English SRS service is never stopped.'},indent=2))
        print(json.dumps({'backup':str(backup)}),flush=True)
        return
    env={**os.environ,'DEBIAN_FRONTEND':'noninteractive','NEEDRESTART_MODE':'l'}
    # Signed official PGDG repository; no downloaded shell script is executed.
    key=urllib.request.urlopen(KEY_URL,timeout=30).read(65536)
    key_file=backup/'repository-key.asc'; key_file.write_bytes(key)
    result=run(['gpg','--batch','--with-colons','--show-keys',str(key_file)],capture_output=True)
    fingerprints=[line.split(':')[9] for line in result.stdout.splitlines() if line.startswith('fpr:')]
    if KEY_FINGERPRINT not in fingerprints: raise SystemExit('Repository key fingerprint mismatch')
    KEY.parent.mkdir(parents=True,exist_ok=True); KEY.write_bytes(key); KEY.chmod(0o644)
    arch=subprocess.check_output(['dpkg','--print-architecture'],text=True).strip()
    if arch not in ('amd64','arm64'): raise SystemExit('Unsupported architecture')
    SOURCE.write_text(f'Types: deb\nURIs: https://apt.postgresql.org/pub/repos/apt\nSuites: noble-pgdg\nArchitectures: {arch}\nComponents: main\nSigned-By: {KEY}\n')
    run(['apt-get','update'],env=env); run(['apt-get','install','-y','postgresql-18','postgresql-client-18'],env=env)
    CONF.parent.mkdir(parents=True,exist_ok=True)
    CONF.write_text("# Memory Loop: local connections only; no public database listener.\nlisten_addresses = '127.0.0.1'\nmax_connections = 60\nshared_buffers = '256MB'\npassword_encryption = 'scram-sha-256'\nlog_statement = 'none'\nlog_min_error_statement = 'panic'\nlog_parameter_max_length = 0\nlog_parameter_max_length_on_error = 0\n")
    run(['systemctl','restart','postgresql@18-main.service'])
    run(['pg_isready','-h','127.0.0.1','-p','5432'])
    print(json.dumps({'ok':True,'backup':str(backup),'postgres_version':subprocess.check_output(['/usr/lib/postgresql/18/bin/postgres','--version'],text=True).strip()}))
if __name__=='__main__': main()
