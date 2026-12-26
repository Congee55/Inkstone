# SPDX-License-Identifier: GPL-3.0-only
"""Apply after local decision renderer; no callbacks cloned, no CSP relaxations."""
import sys,re,base64,hashlib
from pathlib import Path
def h(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
def rep(s,a,b):
 if s.count(a)!=1:raise ValueError('network32 anchor '+repr(a)+' count '+str(s.count(a)))
 return s.replace(a,b,1)
root=Path(sys.argv[1] if len(sys.argv)>1 else '.').resolve()
for mob,p in enumerate([root/'windows/dist/index.html',root/'android/android-shell/app/src/main/assets/index.html']):
 s=p.read_bytes().decode('utf8')
 if '/* ink-net32-batch */' in s:continue
 m,=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if 'Math.min(' in m[1] and 'put-batch' in m[1] and 'lastHintPoll' in m[1]]
 o=m[1];n='/* ink-net32-batch */\n'+o
 if mob:
  n=rep(n,"['github','gitea','forgejo'].includes(s.cfg.Provider)&&s.budget>1","['github','gitea','forgejo','webdav','s3'].includes(s.cfg.Provider)&&s.budget>1")
  n=rep(n,"Date.now()-s.lastHintPoll>3500","Date.now()-s.lastHintPoll>(s.incomingHints?.length||s.ownHintIDs?.length?3500:30000)")
  n=rep(n,'e.kind=reply?.ErrorKind||\'\'','e.retryAfterMs32=Number(reply?.RetryAfterMs32)||0;e.kind=reply?.ErrorKind||\'\'')
 else:
  n=rep(n,'["github","gitea","forgejo"].includes(V.cfg.Provider)&&V.budget>1','["github","gitea","forgejo","webdav","s3"].includes(V.cfg.Provider)&&V.budget>1')
  n=rep(n,'Date.now()-V.lastHintPoll>3500','Date.now()-V.lastHintPoll>(V.incomingHints?.length||V.ownHintIDs?.length?3500:30000)')
  n=rep(n,'He.kind=De?.ErrorKind||""','He.retryAfterMs32=Number(De?.RetryAfterMs32)||0,He.kind=De?.ErrorKind||""')
 assert s.count(h(o))==1;p.write_bytes(((s[:m.start(1)]+n+s[m.end(1):]).replace(h(o),h(n),1)).encode())
