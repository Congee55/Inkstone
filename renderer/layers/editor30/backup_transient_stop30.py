# SPDX-License-Identifier: GPL-3.0-only
"""Allow only the actual current registered STOP button to cancel a transient plan."""
import argparse,base64,hashlib,re
from pathlib import Path
def one(s,a,b):
 if s.count(a)!=1:raise RuntimeError(('transient-stop anchor',a,s.count(a)))
 return s.replace(a,b)
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def controller(s):
 if 'function transientStop30(' in s:return s
 a=' function fixedPlanAction(node,kind){'
 b=""" function transientStop30(node){
  if(!isAction(node,'stop'))return false;
  const s=fixedButtons30.get(node).session(),st=s&&sessions.get(s),p=s?.series;
  // Recognition only: cancellation still checks native plan state and scope.
  return !!(st&&p&&p===st.plan&&p.sealed30!==true&&demand(st))
 }
"""+a
 s=one(s,a,b)
 return one(s,'initialConsent30,dropInitialConsent30}','initialConsent30,dropInitialConsent30,transientStop30}')
def wires(s):
 a='const fixed=InkBackup30.fixedPlanAction(b30);'
 b='const fixed=InkBackup30.fixedPlanAction(b30)||InkBackup30.transientStop30(b30);'
 if b not in s:s=one(s,a,b)
 return s
def apply(root):
 p=root/'editor30/backup30.js';o=p.read_text('utf8');p.write_bytes(controller(o).encode())
 for rel in ['windows/dist/index.html','android/android-shell/app/src/main/assets/index.html']:
  p=root/rel;d=p.read_text('utf8');m=next(x for x in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'const InkBackup30=' in x[1]);o=m[1];s=wires(controller(o))
  if s==o:continue
  if d.count(digest(o))!=1:raise RuntimeError('CSP')
  p.write_bytes((d[:m.start(1)]+s+d[m.end(1):]).replace(digest(o),digest(s)).encode())
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);apply(p.parse_args().root)
