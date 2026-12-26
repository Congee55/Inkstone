# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import re,sys,base64,hashlib
root=Path(sys.argv[1] if len(sys.argv)>1 else '.').resolve()
def replace(s,x,y):
 if s.count(x)!=1: raise ValueError(('bridge32',x[:120],s.count(x)))
 return s.replace(x,y)
def sri(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
for f,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:
 p=root/f;s=p.read_bytes().decode();a=next(a for a in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if 'const InkDirectory32=' in a[1]);old=a[1]
 if 'await InkDirectory32.preview(' in old: continue
 d=replace(old,'void InkDirectory32.preview(', 'await InkDirectory32.preview(')
 if m:
  d=replace(d,'if(!s.paused&&!busy)schedule(0)});remote=await call(s,op)','if(!s.paused&&!busy)schedule(0)});if(session!==s||s.cfg.Local!==api.vault())throw Error("连接位置已变更，请重新连接。");remote=await call(s,op)')
 else:
  d=replace(d,'if(!De.paused&&!K)Ht(0)});He=await Dr(De,ge)','if(!De.paused&&!K)Ht(0)});if(T!==De||De.cfg.Local!==M.vault())throw Error("连接位置已变更，请重新连接。");He=await Dr(De,ge)')
  d=replace(d,'()=>M.send({Local:De.cfg.Local,Vault:De.cfg.Vault,Provider:"webdav",Op:"pair-addresses",Pair:{}})','()=>({Pair:{Addresses:He.PairAddresses32||[]}})')
 if s.count(sri(old))!=1:raise ValueError('CSP mismatch')
 p.write_bytes((s[:a.start(1)]+d+s[a.end(1):]).replace(sri(old),sri(d),1).encode())
p=root/'sync-adapters/client/client.go';s=p.read_text('utf8')
if 'PairAddresses32 ' not in s:
 s=replace(s,'type Reply struct {','type Reply struct {\n PairAddresses32 []string `json:",omitempty"`')
 s=replace(s,'func Run(ctx context.Context, root string, q Request) Reply {','func Run(ctx context.Context, root string, q Request) Reply {\n if q.Op=="index-preview32"{if !q.ReadOnly||q.Target!=nil||q.Rollback!=nil||q.Provider=="peer"{return Reply{Error:"只读目录预览不可用。"}};limited,stop:=context.WithTimeout(ctx,1800*time.Millisecond);defer stop();ctx=limited}')
 s=replace(s,'case "create", "join", "scan":','case "create", "join", "scan":\n if (q.Op=="create"||q.Op=="join")&&!q.ReadOnly&&q.fixedDevice=="" {r.PairAddresses32=availableHostAddresses32()}')
 p.write_bytes(s.encode())
p=root/'sync-adapters/client/pair_cache32.go';s=p.read_text('utf8')
if 'func availableHostAddresses32' not in s:
 s=replace(s,'import ("net";','import ("runtime";"net";') if 'import ("net";' in s else replace(s,'"net"','"net"\n"runtime"')
 s+='\nfunc availableHostAddresses32()[]string {if runtime.GOOS!="windows"{return nil};return privateAddresses32()}\n'
 p.write_bytes(s.encode())
print('C32 terminal read-only receipt before authoritative join, pair route information piggybacked on successful native join; no ticket/lock bypass.')
