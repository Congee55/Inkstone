# SPDX-License-Identifier: GPL-3.0-only
"""Rebuild both generated product pages, in the precise tested order."""
from pathlib import Path
import subprocess,sys,hashlib
r=Path(__file__).resolve().parent.parent
steps=[
 ('editor29/render-clean.py',),
 ('editor30/realtime30.py',),
 ('editor30/duplicates30.py','--root','.'),
 ('editor30/backup_reconcile30.py','.'),
 ('editor30/backup30.py','--root','.','--renderer-only'),
 ('editor30-mobile-backup/render.py','.'),
 ('editor30-mobile-backup/tail-fixes.py','.'),
 ('editor30-mobile-backup/detached-restore.py','.'),
 ('editor30-mobile-backup/delta2-readonly.py','.'),
 ('editor30/ui30.py','--root','.'),
 ('editor30/ui30_cold.py','--root','.'),
 ('editor30/polish30.py','--root','.'),
 ('editor30/mobilepolish30.py','--root','.'),
 ('editor30/final-polish31.py','--root','.'),
 ('editor30/folder-root30.py','.'),
 ('editor30/backup_force30.py','--root','.'),
 ('editor30/backup_cold_draft30.py','--root','.'),
 ('editor30/backup_transient_stop30.py','--root','.'),
]
for step in steps:
 assert (r/step[0]).is_file(),step[0];subprocess.run([sys.executable,*step],cwd=r,check=True)
for n in ['windows/dist/index.html','android/android-shell/app/src/main/assets/index.html']:print(n, hashlib.sha256((r/n).read_bytes()).hexdigest())
