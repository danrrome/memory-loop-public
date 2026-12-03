import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
test("source bundle excludes private/runtime material and hostile archive members are rejected", () => {
  const result = execFileSync(
    "python3",
    [
      "-c",
      `
import importlib.util,tempfile,pathlib,tarfile,io,hashlib,json
spec=importlib.util.spec_from_file_location('builder','deploy/product/build-release.py');b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
for p in ['.env','data/a.sqlite','src/private.env','src/../../.env','backups/a.tar','node_modules/pg/index.js','apps/mobile/.env']:
 assert not b.allowed(p),p
for p in ['src/product/server.mjs','src/personal-format-schema.json','public/styles.css','content/starter-packs/english-everyday/1.1.0.json']:
 assert b.allowed(p),p
spec=importlib.util.spec_from_file_location('installer','deploy/product/install-release.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
with tempfile.TemporaryDirectory()as d:
 p=pathlib.Path(d)/'bad.tar'
 with tarfile.open(p,'w')as t:
  x=tarfile.TarInfo('../outside');x.size=1;t.addfile(x,io.BytesIO(b'x'))
 try:m.inspect(p,hashlib.sha256(p.read_bytes()).hexdigest());raise AssertionError('unsafe extraction accepted')
 except ValueError:pass
print('ok')
`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.trim(), "ok");
});
