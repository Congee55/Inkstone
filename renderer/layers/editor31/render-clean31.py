# SPDX-License-Identifier: GPL-3.0-only
"""Rebuild both complete offline client renderers in their audited injection order."""
from pathlib import Path
import subprocess,sys,hashlib,os
r=Path(__file__).resolve().parent.parent
def run(script,*args):
 subprocess.run([sys.executable,"-X","utf8",script,*args],cwd=r,check=True)
run('editor30/render-clean30.py')
doc=['windows/dist/index.html','android/android-shell/app/src/main/assets/index.html']
for p,h in zip(doc,['114dca9633e19aeaf209d0bf62dc0ead1a6d645e070a8909c41eff1e24fabbb1','c740f41a768eb9400b35a4bc0b791862b3e89a57704c93f21582654b8dd7704d']):assert hashlib.sha256((r/p).read_bytes()).hexdigest()==h
run('editor31/render31.py')
run('editor31-ui/apply.py','.')
run('editor31-backup-ui/render.py','.')
run('editor31-mobile-archive/render.py','.')
run('editor31-import-export/render.py','.')
run('editor31-md-saf/render.py','.')
run('editor31-conflict/apply.py','.')
run('editor31-async/render.py','.')


run('editor31-mobile-archive/status31.py','.')
