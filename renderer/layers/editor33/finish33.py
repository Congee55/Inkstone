# SPDX-License-Identifier: GPL-3.0-only
"""Invariants at C33 layer boundaries. Source + inline-script hashes updated together."""
from pathlib import Path
import base64,hashlib,re
r=Path(__file__).resolve().parent.parent
def once(s,a,b):
 if s.count(a)!=1:raise ValueError(('unexpected source',s.count(a),a[:65]))
 return s.replace(a,b)
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
for win,name in [(True,'windows/dist/index.html'),(False,'android/android-shell/app/src/main/assets/index.html')]:
 p=r/name;raw=p.read_bytes().decode()
 if 'id="ink-pace33"' in raw:continue
 edited=0
 def tx(s):
  global edited
  a="We('已连接，正在核对变更…');Ht(0)" if win else "report('已连接，正在核对变更…');schedule(0)"
  b="We('已连接，正在核对变更…');queueMicrotask(()=>{if(T===De)Ht(0,'first')})" if win else "report('已连接，正在核对变更…');queueMicrotask(()=>{if(session===s)schedule(0,'first')})"
  if a in s:s=once(s,a,b);edited+=1
  if 'const InkRoutes33=' in s:
   # Draft handle info retains C29's opaque default; only the connection form requests account display.
   a=s.index('const InkRoutes33=');b=s.index('const InkSyncUI29=',a)
   s=s[:a]+s[a:b].replace("Op:'draft-info'","Op:'draft-display33'").replace('forget?!scope(t,v)','forget?!(scope(t,v)&&t.User===v.User)')+s[b:]
   s=s.replace("Op:'draft-info',Local:slot33","Op:'draft-display33',Local:slot33")
  a="...q,Op:erase?'persistent-erase33':'persistent-detach33',Confirm:true"
  if a in s:s=once(s,a,"...q,Op:erase?'persistent-erase33':'persistent-detach33',Confirm:true,...(erase?{ControlDraft33:s.draft31||s.cfg.DraftHandle||''}:{})")
  return s
 for m in reversed(list(re.finditer(r'<script[^>]*>(.*?)</script>',raw,re.S))):
  old=m[1];new=tx(old)
  if new!=old:
   raw=raw[:m.start(1)]+new+raw[m.end(1):];raw=once(raw,digest(old),digest(new))
 assert edited==1,(name,edited)
 css=(r/'editor33/pace.css').read_text('utf8');p.write_bytes(raw.replace('</head>','<style id="ink-pace33">'+css+'</style></head>',1).encode())
