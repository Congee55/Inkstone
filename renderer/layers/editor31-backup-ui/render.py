# SPDX-License-Identifier: GPL-3.0-only
"""Apply at the end of the renderer chain; no native operation, credential or vault changes."""
from pathlib import Path
import sys,re,hashlib,base64
root=Path(sys.argv[1]).resolve()
here=Path(__file__).resolve().parent
def one(s,a,b):
 if s.count(a)!=1:raise ValueError('unexpected patch anchor: '+a[:110])
 return s.replace(a,b,1)
def rh(s,pattern,repl):
 t,n=re.subn(pattern,repl,s)
 if n!=1:raise ValueError('unexpected route anchor '+pattern)
 return t
def H(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(rel,win):
 p=root/rel; s=p.read_bytes().decode(); mark='/* ink31-backup-nav */'; css=(here/'backup.css').read_text('utf8').strip(); js=(here/'backup.js').read_text('utf8').strip()
 if mark in s:
  if '["legacy-import",' in s or (win and js not in s):raise ValueError('different backup or nav patch')
  return
 matches=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if '["legacy-import",' in m[1]]
 assert len(matches)==1
 m=matches[0];old=m[1]
 t=rh(old,r',\["legacy-import","[^"]+"\]','')
 t=one(t,'"legacy-import":"files",','')
 if win:
  t=one(t,'(r==="legacy-import"||r==="local-versions")','(r==="local-versions")')
  t=rh(t,r'r==="legacy-import"\?InkSync27\.legacy\(.+?return true\}\):\(r==="sync"\|\|r==="local-versions"\)', '(r==="sync"||r==="local-versions")')
  t=one(t,'const InkFinalUI30=',js+'\nconst InkFinalUI30=')
  t=one(t,'const cleanup=x.desktop?desktopGroup(x):null,draw=', 'const backup31=x.desktop?inkArchiveUI31(x):null,cleanup=x.desktop?desktopGroup(x):null,draw=')
  t=one(t,'prev(i);draw()};bridge.dispose=()=>{cleanup?.();dispose()};draw();return bridge}', 'prev(i);draw();backup31?.sync(i)};bridge.dispose=()=>{backup31?.dispose();cleanup?.();dispose()};draw();return bridge}')
 else:
  t=one(t,'r==="legacy-import"&&(m=\'<div id="s27-migration"></div>\'),','')
  t=one(t,'r==="legacy-import"&&InkSync27.legacy(fe("#s27-migration",c),(node,mode)=>window.InkstoneMobileSync.render(node,mode),true),','')
 assert '"legacy-import"' not in t
 t=mark+'\n'+t
 s=one(s[:m.start(1)]+t+s[m.end(1):],H(old),H(t))
 if win:s=s.replace('</head>','<style id="ink31-archive">'+css+'</style>\n</head>',1)
 p.write_bytes(s.encode());print(p,hashlib.sha256(p.read_bytes()).hexdigest())
patch('windows/dist/index.html',True);patch('android/android-shell/app/src/main/assets/index.html',False)

