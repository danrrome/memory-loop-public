#!/usr/bin/env python3
"""Only used as auto-backup RemoteEditScript. Its __file__ is inside that backup."""
import json,os,pathlib,re,subprocess
root=pathlib.Path.cwd();environment=root.name.removeprefix('memory-loop-')
if environment not in ('staging','production') or root!=pathlib.Path('/opt')/('memory-loop-'+environment):raise SystemExit('Invalid runtime')
backup=pathlib.Path(__file__).resolve().parent/'MANIFEST.md'
if not str(backup).startswith(str(root/'backups')+'/'):raise SystemExit('auto-backup required')
release=json.loads((root/'release.json').read_text());revision=release.get('revision','')
if not re.fullmatch('[a-f0-9]{40}',revision):raise SystemExit('Invalid release')
env={**os.environ,'PRODUCT_ACTIVATION_BACKUP_MANIFEST':str(backup)}
plan=root/'cutover-plan.json'
if plan.exists():env['PRODUCT_CUTOVER_PLAN']=str(plan)
subprocess.run(['/usr/local/bin/node',str(root/'releases'/revision/'src/product/operations/activation.mjs'),environment,revision,'--apply'],env=env,check=True)
