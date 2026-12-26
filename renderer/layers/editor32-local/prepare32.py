# SPDX-License-Identifier: GPL-3.0-only
# Rebuild base offline pages, then apply C32 layers. Replay order preserved for independent field build.
from pathlib import Path
import subprocess,sys
r=Path(__file__).resolve().parents[1]
def run(name,*args):subprocess.run([sys.executable,'-X','utf8',name,*args],cwd=r,check=True)
run('editor31/render-clean31.py');run('editor32-local/render.py','.')

run('editor32-network/render.py','.')
run('editor32-conflict/apply.py','.')
run('editor32-pair/apply.py','.')
run('editor32-history/apply.py','.')
run('editor32-sync-ui/apply.py','.')
run('editor32-sync-ui/cloud.py','.')
run('editor32-local/batch32.py','.')
run('editor32-pair/bridge32.py','.')
run('editor32-local/restore32.py','.')
