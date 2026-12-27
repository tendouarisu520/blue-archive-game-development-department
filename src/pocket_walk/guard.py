"""Adapted from this project's pocket_review/limit.py for native workers. Set a one-core private memory cap on this child tree."""
from __future__ import annotations
import ctypes as c
import os
from pathlib import Path
import subprocess
import sys
import time

root=Path(__file__).resolve().parent
os.chdir(root)
tmp=root/"tmp"
tmp.mkdir(exist_ok=True)
for k,sub in [("LOCALAPPDATA","local"),("APPDATA","app"),("XDG_CACHE_HOME","xdg")]:
    (tmp/sub).mkdir(exist_ok=True)
    os.environ[k]=str(tmp/sub)
for key in ("TMP","TEMP","TMPDIR"):
    os.environ[key]=str(tmp)
os.environ.update(PYTHONUTF8="1",PYTHONDONTWRITEBYTECODE="1",OPENBLAS_NUM_THREADS="1",
                  OMP_NUM_THREADS="1",MKL_NUM_THREADS="1",TBB_NUM_THREADS="1")
if len(sys.argv)<3:
    raise SystemExit("python -B guard.py 92 build.py ...")
cap=int(sys.argv[1])
if not 32<=cap<=8192:raise ValueError("Invalid memory cap")
k=c.WinDLL("kernel32",use_last_error=True)
H,D,U,Z,P=c.c_void_p,c.c_uint32,c.c_uint64,c.c_size_t,c.POINTER
class Basic(c.Structure):
    _fields_=[("procTime",U),("jobTime",U),("flags",D),("low",Z),("high",Z),
              ("procs",D),("affinity",Z),("prio",D),("schedule",D)]
class Limit(c.Structure):
    _fields_=[("basic",Basic),("io",U*6),("proc",Z),("job",Z),("peakProc",Z),("peakJob",Z)]
def win(name,types,*args):
    fn=getattr(k,name)
    fn.restype=types[0]
    fn.argtypes=types[1:]
    value=fn(*args)
    if not value:raise c.WinError(c.get_last_error())
    return value
me=H(-1)
a,b=Z(),Z()
win("GetProcessAffinityMask",[D,H,P(Z),P(Z)],me,c.byref(a),c.byref(b))
one=a.value & -a.value
win("SetProcessAffinityMask",[D,H,Z],me,one)
job=win("CreateJobObjectW",[H,H,H],None,None)
cfg=Limit()
cfg.basic.flags=0x200
cfg.job=cap<<20
win("SetInformationJobObject",[D,H,D,P(Limit),D],job,9,c.byref(cfg),c.sizeof(cfg))
win("AssignProcessToJobObject",[D,H,H],job,me)
command=sys.argv[2]
if command.endswith('.py')and Path(command).name==command:
    cmd=[sys.executable,'-B',command,*sys.argv[3:]]
elif command=='nodejs':
    import shutil
    node=shutil.which('node')
    if node is None:raise OSError('Node not on PATH')
    cmd=[node,('--max-old-space-size=112'if cap>400 else'--max-old-space-size=31'),'--v8-pool-size=1',*sys.argv[3:]]
else: raise ValueError('unsupported check')
print(command,"tree limit",cap,"MiB, affinity",hex(one),flush=True)
start=time.monotonic()
code=subprocess.call(cmd)
win("QueryInformationJobObject",[D,H,D,P(Limit),D,H],job,9,c.byref(cfg),c.sizeof(cfg),None)
print(command,"exit",code,"after",round(time.monotonic()-start,2),"s; peak tree commit",round(cfg.peakJob/1048576,1),"MiB")
sys.exit(code)
