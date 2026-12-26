from pathlib import Path
import re,hashlib,base64
base=Path(__file__).resolve().parent;root=base.parent
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(p,m):
 d=p.read_text('utf8');a=next(t for t in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'const syncUI27=' in t[1]);s=old=a[1]
 if 'const InkRealtime30=' in s:return
 def rep(x,y):
  nonlocal s
  assert s.count(x)==1,(m,x,s.count(x));s=s.replace(x,y)
 if m:
  rep("if(!warnings.length&&!more&&!s.heldMedia.size)s.lastOK=Date.now()", "if(InkRealtime30.reconciled(s,api,more,warnings,again))s.lastOK=Date.now()")
  rep("void resumed();maybeReconnect()", "void InkRealtime30.resume(session,resumed);maybeReconnect()")
  rep("  edited()\n }\n async function logout", "  edited('wake')\n }\n async function logout")
  rep("if(!api.ready()||hidden(s))","if(s.fgChecking30){schedule(180);return}if(!api.ready()||hidden(s))")
  rep("e.kind=reply?.ErrorKind||'';throw e","e.kind=reply?.ErrorKind||'';if(reply?.RateLimited)s.rateLimited30=true;throw e")
  rep("if(!error&&!s.userHold){","if(!error&&!s.userHold){s.rateLimited30=false;")
  rep('const edited=()=>{if(!session)',"const edited=(reason='save')=>{if(!session)")
  rep('if(busy)again=true;else schedule()}','if(session.paused||session.pendingAdmin||session.disconnecting)return;const ms=InkRealtime30.notify(session,reason);if(ms<0)return;if(busy)again=true;else schedule(ms)}')
  rep('const scan=await call(s,\'scan\',wantHints?{WantHints:true}:{}),{Heads={}}=scan;', "const scan=await call(s,'scan',wantHints?{WantHints:true}:{}),{Heads={}}=scan;InkRealtime30.scan(s,Heads);")
  rep("schedule(again?450:error?", "schedule(again?120:error?")
  rep('more&&!s.heldMedia?.size?250:8000','more&&!s.heldMedia?.size?250:InkRealtime30.delay(s)')
  rep("session.retryAt28=0;edited()","InkRealtime30.online(session);edited('wake')")
  rep("if(!document.hidden)edited()","if(!document.hidden)InkRealtime30.resume(session,resumed)")
  rep("window.addEventListener('inkstone-local-save',()=>{", """window.addEventListener('focus',()=>{if(!document.hidden)InkRealtime30.resume(session,resumed)});
 document.addEventListener('focusout',e=>{if(!document.hidden&&e.target?.closest?.('.ProseMirror')&&!e.relatedTarget?.closest?.('.ProseMirror'))edited('wake')});
 window.addEventListener('inkstone-local-save',()=>{""")
 else:
  rep("!te.length&&!ge&&!V.heldMedia.size&&(V.lastOK=Date.now())","InkRealtime30.reconciled(V,M,ge,te,J)&&(V.lastOK=Date.now())")
  rep("Xn(),xr()", "InkRealtime30.resume(T,Xn),xr()")
  rep("ei()}async function Ia(V)", "ei('wake')}async function Ia(V)")
  rep("if(!M.ready()||rr(V))","if(V.fgChecking30){Ht(180);return}if(!M.ready()||rr(V))")
  rep('He.kind=De?.ErrorKind||"",He}', 'He.kind=De?.ErrorKind||"",De?.RateLimited&&(V.rateLimited30=true),He}')
  rep('!Se&&!V.userHold&&(V.firstConfirmed','!Se&&!V.userHold&&(V.rateLimited30=false,V.firstConfirmed')
  rep('let ei=()=>{if(!T){xr();return}',"let ei=(reason='save')=>{if(!T){xr();return}")
  rep('Li(T);return}K?J=!0:Ht()};return window.addEventListener("inkstone-local-save"', """Li(T);return}if(T.paused||T.pendingAdmin||T.disconnecting)return;const ms=InkRealtime30.notify(T,reason);if(ms<0)return;K?J=!0:Ht(ms)};return window.addEventListener('focus',()=>{if(!document.hidden)InkRealtime30.resume(T,Xn)}),document.addEventListener('focusout',e=>{if(!document.hidden&&e.target?.closest?.('.ProseMirror')&&!e.relatedTarget?.closest?.('.ProseMirror'))ei('wake')}),window.addEventListener("inkstone-local-save" """.rstrip())
  rep('{Heads:Le={}}=pt;V.remotePending29=', '{Heads:Le={}}=pt;InkRealtime30.scan(V,Le);V.remotePending29=')
  rep('Ht(J?450:Se?', 'Ht(J?120:Se?')
  rep('ge&&!V.heldMedia?.size?250:8e3','ge&&!V.heldMedia?.size?250:InkRealtime30.delay(V)')
  rep('T.retryAt28=0;ei()', "InkRealtime30.online(T);ei('wake')")
  rep('document.hidden||ei()', "document.hidden||InkRealtime30.resume(T,Xn)")
 s=(base/'realtime30.js').read_text('utf8')+'\n'+s;assert d.count(digest(old))==1;p.write_bytes((d[:a.start(1)]+s+d[a.end(1):]).replace(digest(old),digest(s)).encode())
for f,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:patch(root/f,m)
