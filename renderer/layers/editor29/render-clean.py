# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import gzip,hashlib,subprocess,sys
base=Path(__file__).resolve().parent;r=base.parent
for line in (base/'baseline28.sha256').read_text('utf8').splitlines():
 sha,file,output=line.split('  ');assert hashlib.sha256((r/output).read_bytes()).hexdigest()==sha
for cmd in [[sys.executable,'editor29/renderer29.py'],[sys.executable,'editor29/sync-ui29.py','--root','.']]:
 subprocess.run(cmd,cwd=r,check=True)
