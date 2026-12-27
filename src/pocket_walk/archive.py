"""Collect source only. No GLBs, private test images or generated payload."""
from pathlib import Path
import zipfile

ROOT=Path(__file__).resolve().parent
NAMES=('README.md','build.py','book.py','frame.html','case.css','lens.js','data.js','stage.js','walk.js',
       'guard.py','verify.cjs','probe.py','edge_test.cjs','archive.py','entry.py')


def files():
    return [ROOT/name for name in NAMES]


if __name__=='__main__':
    dst=ROOT/'GDD_Walk_Source.zip'
    with zipfile.ZipFile(dst.with_suffix('.pending'),'w',compression=zipfile.ZIP_DEFLATED,compresslevel=7)as z:
        for p in files():z.write(p,'pocket_walk/'+p.name)
    with zipfile.ZipFile(dst.with_suffix('.pending'))as z:
        assert z.testzip()is None and len(z.filelist)==len(NAMES)
    dst.with_suffix('.pending').replace(dst)
    print(dst.name,dst.stat().st_size)
