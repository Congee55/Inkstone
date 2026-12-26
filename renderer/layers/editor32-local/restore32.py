# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import re,base64,hashlib,sys
r=Path(sys.argv[1] if len(sys.argv)>1 else '.')
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
for n,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:
 p=r/n;s=p.read_text('utf8');a=next(x for x in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if 'const InkLocal32=' in x[1]);old=a[1]
 if '/*verified-restore32*/' in old:continue
 v=old
 def rep(x,y):
  global v
  assert v.count(x)==1,(m,x[:100],v.count(x));v=v.replace(x,y)
 if m:rep("if(action==='restore')await receive(s,k,head,local);else ask('对端恢复了笔记", "if(action==='restore'||(local?.trash&&!s.cfg.ReadOnly&&head.parents?.includes(row.rev)))await receive(s,k,head,local);else ask('对端恢复了笔记")
 else:rep('!tt?.deleted)return rt==="restore"?await Ui(V,ge,tt,Se):bt(', '!tt?.deleted)return (rt==="restore"||(Se?.trash&&!V.cfg.ReadOnly&&tt.parents?.includes(He.rev)))?await Ui(V,ge,tt,Se):bt(')
 # Once fully staged, give the submit promise its completion turn before refreshing a large editor.
 # Avoid dispatching any keystroke to a now-stale editor between modal close and repaint.
 if m:rep('local32.then(ok=>{if(ok&&je.vaultId===scope32)repaint32()});',"""local32.then(ok=>{if(!ok||je.vaultId!==scope32)return;const ed=document.querySelector('#editor'),prior=ed?.inert;if(ed)ed.inert=true;setTimeout(()=>{try{if(je.vaultId===scope32)repaint32()}finally{if(ed)ed.inert=!!prior}},0)});""")
 else:rep('local32.then(ok=>{if(ok&&et.vaultId===scope32)repaint32()});',"""local32.then(ok=>{if(!ok||et.vaultId!==scope32)return;const ed=document.querySelector('#editor'),prior=ed?.inert;if(ed)ed.inert=true;setTimeout(()=>{try{if(et.vaultId===scope32)repaint32()}finally{if(ed)ed.inert=!!prior}},0)});""")
 v='/*verified-restore32*/\n'+v;assert s.count(h(old))==1;p.write_bytes(((s[:a.start(1)]+v+s[a.end(1):]).replace(h(old),h(v))).encode())
