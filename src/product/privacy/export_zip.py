"""Package only files prepared by the owner-scoped exporter; no user archive paths."""
import pathlib, sys, zipfile
root = pathlib.Path(sys.argv[1]).resolve()
with zipfile.ZipFile(sys.argv[2], 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=3, allowZip64=True) as out:
    for path in sorted(root.rglob('*')):
        if path.is_symlink():
            raise ValueError('Unexpected symlink')
        if path.is_file():
            out.write(path, path.relative_to(root).as_posix())
