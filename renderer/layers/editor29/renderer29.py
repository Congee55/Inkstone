from pathlib import Path
import re,hashlib,base64,sys
r=Path(__file__).resolve().parents[1];here=r/'editor29'
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(d,mobile):
 if 'const InkCredentials29=' in d:return d
 a=next(m for m in re.finditer(r'<script([^>]*)>(.*?)</script>',d,re.S) if 'const syncUI27=InkSync27.board(' in m[2]);old=s=a[2]
 def edit(a,b):
  nonlocal s
  assert s.count(a)==1,(a,s.count(a));s=s.replace(a,b,1)
 # Board wrapper independently composed with specialist's layout after this pass.
 edit('function board(x,create){const b=create(x),','function board(x,create){InkCredentials29.bind(x);const b=create(x),')
 if mobile:
  edit('{Heads={}}=scan','{Heads={}}=scan;s.remotePending29=Number(scan.PendingRemote)||0')
  edit("return s.lastOK?'已同步'","return s.remotePending29?'有未完成的远端发布':s.lastOK?'已同步'")
  edit("report(warnings.length?'有 '","report(s.remotePending29?'其他设备有 '+s.remotePending29+' 项发布尚未完成；已核对部分可继续使用。':warnings.length?'有 '")
  edit("await start(cfg,op==='view'?'join':op)","await InkCredentials29.prepare(api,cfg,op);await start(cfg,op==='view'?'join':op)")
  edit('void queue(s)\n    report(s.remotePending29?', 'InkCredentials29.confirmed(api,s);void queue(s)\n    report(s.remotePending29?')
 else:
  edit('{Heads:Le={}}=pt;if(tt)', '{Heads:Le={}}=pt;V.remotePending29=Number(pt.PendingRemote)||0;if(tt)')
  edit('V.lastOK?"','V.remotePending29?"有未完成的远端发布":V.lastOK?"')
  edit('Qr(V),We(te.length?', 'Qr(V),We(V.remotePending29?"其他设备有 "+V.remotePending29+" 项发布尚未完成；已核对部分可继续使用。":te.length?')
  edit('Pn.type="password",await jn(Me,me==="view"?"join":me)','Pn.type="password",await InkCredentials29.prepare(M,Me,me),await jn(Me,me==="view"?"join":me)')
  edit('L=0,Qr(V),We(V.remotePending29?', 'L=0,InkCredentials29.confirmed(M,V),Qr(V),We(V.remotePending29?')
 s=(here/'credentials29.js').read_text('utf8')+'\n'+s;assert d.count(h(old))==1
 return (d[:a.start(2)]+s+d[a.end(2):]).replace(h(old),h(s))
pairs=[]
for path,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:
 f=r/path;out=patch(f.read_bytes().decode(),m);pairs.append((f,out))
for f,s in pairs:f.write_bytes(s.encode())
