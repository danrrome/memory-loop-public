#!/usr/bin/env python3
"""Build a deterministic source-only archive from a clean Git checkout."""
import argparse, hashlib, io, json, pathlib, re, subprocess, tarfile

def allowed(path):
    if any(part.startswith('.') or part in ('node_modules','__pycache__') for part in pathlib.PurePosixPath(path).parts): return False
    # The transfer exporter reads this reviewed schema contract at runtime.
    # Allow this exact JSON file, without admitting arbitrary local data files.
    return path in ('package.json','package-lock.json','src/personal-format-schema.json','deploy/product/snapshot-sqlite.py','deploy/product/configure-auth.py') or bool(re.fullmatch(r'src/[A-Za-z0-9_./-]+\.(mjs|js|py|sql)',path)) or bool(re.fullmatch(r'public/[A-Za-z0-9_./-]+\.(html|css|js|png|svg|ttf)',path)) or bool(re.fullmatch(r'content/starter-packs/[A-Za-z0-9_./-]+\.(json|png|wav|svg|md)',path))
def build(root,output):
    root=root.resolve();output=output.resolve()
    if subprocess.check_output(['git','status','--porcelain'],cwd=root,text=True).strip(): raise ValueError('Clean checkout required')
    revision=subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()
    names=subprocess.check_output(['git','ls-files','-z'],cwd=root).decode().split('\0')
    files={}
    for name in sorted(n for n in names if allowed(n)):
        path=root/name
        if path.is_symlink() or not path.is_file() or path.stat().st_size>64*1024*1024:raise ValueError('Unsafe source file')
        files[name]=path.read_bytes()
    required=['src/product/server.mjs','src/product/worker.mjs','package-lock.json','public/index.html']
    if any(n not in files for n in required):raise ValueError('Incomplete release')
    manifest={'format':'memory-loop-product-release','version':1,'revision':revision,'api_major':1,'schema_version':31,'files':{n:{'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}for n,b in files.items()}}
    output.parent.mkdir(parents=True,exist_ok=True)
    # Uncompressed tar is deterministic and can be independently hashed before upload.
    with tarfile.open(output,'w')as tar:
        for name,data in {**files,'RELEASE_MANIFEST.json':(json.dumps(manifest,sort_keys=True,indent=2)+'\n').encode()}.items():
            info=tarfile.TarInfo(name);info.size=len(data);info.mode=0o644;info.mtime=0;tar.addfile(info,io.BytesIO(data))
    return {'revision':revision,'files':len(files),'bytes':output.stat().st_size,'sha256':hashlib.sha256(output.read_bytes()).hexdigest(),'archive':str(output)}
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output');p.add_argument('--root',default='.');a=p.parse_args()
    try:print(json.dumps(build(pathlib.Path(a.root),pathlib.Path(a.output))))
    except (ValueError,subprocess.CalledProcessError)as e:raise SystemExit(str(e)if isinstance(e,ValueError)else 'Git checkout check failed')
