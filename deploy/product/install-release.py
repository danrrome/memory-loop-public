#!/usr/bin/env python3
"""Verify/extract a source release into a new immutable version directory.
Invoked via auto-backup. Does not migrate, activate, restart or change current.
"""
import argparse,hashlib,json,os,pathlib,re,subprocess,tarfile

def inspect(archive,sha):
    if not re.fullmatch('[a-f0-9]{64}',sha) or hashlib.sha256(archive.read_bytes()).hexdigest()!=sha:raise ValueError('Archive hash mismatch')
    with tarfile.open(archive,'r:')as tar:
        entries=tar.getmembers();names=[m.name for m in entries]
        if len(names)!=len(set(names))or len(names)>5000:raise ValueError('Duplicate or excessive archive entries')
        for member in entries:
            parts=pathlib.PurePosixPath(member.name).parts
            if not member.isfile()or member.size>64*1024*1024 or member.name.startswith('/')or any(p in ('..','.')or p.startswith('.')for p in parts):raise ValueError('Unsafe archive member')
        manifest=json.load(tar.extractfile('RELEASE_MANIFEST.json'))
        if manifest.get('format')!='memory-loop-product-release' or manifest.get('version')!=1 or not re.fullmatch('[a-f0-9]{40}',manifest.get('revision','')):raise ValueError('Invalid release manifest')
        if set(names)!=set(manifest['files'])|{'RELEASE_MANIFEST.json'}:raise ValueError('Archive/manifest mismatch')
        for name,entry in manifest['files'].items():
            data=tar.extractfile(name).read()
            if len(data)!=entry['bytes'] or hashlib.sha256(data).hexdigest()!=entry['sha256']:raise ValueError('File hash mismatch')
    return manifest

def main():
    p=argparse.ArgumentParser();p.add_argument('--environment',choices=['staging','production'],required=True);p.add_argument('--archive',required=True);p.add_argument('--sha256',required=True);p.add_argument('--apply',action='store_true');a=p.parse_args()
    archive=pathlib.Path(a.archive);manifest=inspect(archive,a.sha256);root=pathlib.Path('/opt/memory-loop-'+a.environment);release=root/'releases'/manifest['revision']
    if not a.apply:print(json.dumps({'mode':'plan','release':str(release),'files':len(manifest['files'])}));return
    if os.geteuid()!=0 or not root.is_dir() or root.is_symlink():raise ValueError('Existing auto-backup runtime root required')
    if release.exists():raise ValueError('Release already exists; verify it rather than overwrite')
    release.mkdir(parents=True,mode=0o750)
    with tarfile.open(archive,'r:')as tar:
        for member in tar.getmembers():
            path=release/member.name;path.parent.mkdir(parents=True,exist_ok=True)
            with path.open('xb')as out:out.write(tar.extractfile(member).read())
            path.chmod(0o640)
    subprocess.run(['/usr/local/bin/npm','ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund'],cwd=release,check=True)
    subprocess.run(['chown','-R','root:memory-loop-'+a.environment,str(release)],check=True)
    subprocess.run(['chmod','-R','g+rX,o-rwx',str(release)],check=True)
    (release/'INSTALLED.json').write_text(json.dumps({'revision':manifest['revision'],'archive_sha256':a.sha256}))
    print(json.dumps({'installed':True,'release':str(release),'activated':False}))
if __name__=='__main__':
    try:main()
    except (ValueError,KeyError,tarfile.TarError,subprocess.CalledProcessError)as e:raise SystemExit(str(e)if isinstance(e,ValueError)else 'Release installation failed; inspect the new inactive directory')
