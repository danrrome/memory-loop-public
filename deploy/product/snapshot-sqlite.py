#!/usr/bin/env python3
"""Read a consistent SQLite snapshot and copy media into a new private directory.
Online mode is rehearsal only. --freeze requires the legacy service stopped and
holds BEGIN IMMEDIATE on the source until the copy has completed; it changes no rows.
"""
import argparse,datetime,hashlib,json,os,pathlib,shlex,shutil,sqlite3,subprocess,urllib.parse
from zoneinfo import ZoneInfo

def sha(path):
 h=hashlib.sha256()
 with path.open('rb')as f:
  while chunk:=f.read(1024*1024):h.update(chunk)
 return h.hexdigest()
def snapshot(source,media,destination,freeze=False,time_zone='Europe/London'):
 source=pathlib.Path(source);media=pathlib.Path(media);destination=pathlib.Path(destination);ZoneInfo(time_zone)
 if source.is_symlink() or media.is_symlink() or not source.is_file() or not media.is_dir():raise ValueError('Invalid source')
 if destination.exists() or destination.is_symlink():raise ValueError('Snapshot target must be new')
 if destination.resolve().is_relative_to(media.resolve()):raise ValueError('Snapshot cannot be inside source media')
 os.umask(0o077);destination.mkdir(parents=True,mode=0o700);locker=None
 try:
  if freeze:
   locker=sqlite3.connect(str(source),timeout=5);locker.execute('BEGIN IMMEDIATE')
  original=sqlite3.connect('file:'+urllib.parse.quote(str(source.resolve()),safe='/')+'?mode=ro',uri=True)
  copied=sqlite3.connect(str(destination/'collection.sqlite'))
  try:original.backup(copied)
  finally:copied.close();original.close()
  check=sqlite3.connect('file:'+str(destination/'collection.sqlite')+'?mode=ro',uri=True)
  try:
   if check.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or check.execute('PRAGMA foreign_key_check').fetchall():raise ValueError('Invalid SQLite snapshot')
   counts={name:check.execute('SELECT count(*) FROM '+name).fetchone()[0]for name in ['decks','templates','notes','cards','review_log','statistics_events']}
  finally:check.close()
  inventory=[];(destination/'media').mkdir(mode=0o700)
  for folder,dirs,files in os.walk(media,followlinks=False):
   if any((pathlib.Path(folder)/name).is_symlink()for name in dirs+files):raise ValueError('Source symlink refused')
   for name in sorted(files):
    origin=pathlib.Path(folder)/name;relative=origin.relative_to(media);target=destination/'media'/relative;target.parent.mkdir(parents=True,exist_ok=True)
    before=origin.stat();shutil.copyfile(origin,target);after=origin.stat()
    if (before.st_ino,before.st_size,before.st_mtime_ns)!=(after.st_ino,after.st_size,after.st_mtime_ns):raise ValueError('Media changed during copy')
    inventory.append({'path':relative.as_posix(),'bytes':target.stat().st_size,'sha256':sha(target)})
  inventory.sort(key=lambda row:row['path']);(destination/'inventory.json').write_text(json.dumps(inventory,ensure_ascii=False))
  manifest={'format':'memory-loop-legacy-snapshot','version':1,'captured_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'frozen':freeze,'study_time_zone':time_zone,'counts':counts,'database_sha256':sha(destination/'collection.sqlite'),'media_inventory_sha256':sha(destination/'inventory.json'),'media_files':len(inventory),'media_bytes':sum(i['bytes']for i in inventory)}
  (destination/'manifest.json').write_text(json.dumps(manifest,indent=2));return manifest
 except Exception:
  shutil.rmtree(destination);raise
 finally:
  if locker:locker.rollback();locker.close()
def main():
 p=argparse.ArgumentParser();p.add_argument('--source',required=True);p.add_argument('--media',required=True);p.add_argument('--destination',required=True);p.add_argument('--freeze',action='store_true');p.add_argument('--settings-env');a=p.parse_args()
 if a.freeze:
  state=subprocess.run(['systemctl','is-active','english-srs.service'],capture_output=True,text=True).stdout.strip()
  if state!='inactive':raise SystemExit('Stop legacy writes only after cutover readiness, then retry; this command never stops the service')
 zone='Europe/London'
 if a.settings_env:
  for line in pathlib.Path(a.settings_env).read_text().splitlines():
   key,sep,value=line.partition('=')
   if sep and key=='SRS_TIME_ZONE':zone=shlex.split(value)[0]
 result=snapshot(a.source,a.media,a.destination,a.freeze,zone);print(json.dumps({'ok':True,'destination':a.destination,**result}))
if __name__=='__main__':
 try:main()
 except (ValueError,sqlite3.Error,OSError):raise SystemExit('Snapshot failed; source unchanged, no collection text printed')
