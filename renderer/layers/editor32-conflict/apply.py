# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import hashlib,base64,re,sys
D=Path(__file__).resolve().parent
R=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else D.parent
def rep(s,a,b):
 if s.count(a)!=1:raise ValueError('required unique anchor: '+a[:150]+' -> '+str(s.count(a)))
 return s.replace(a,b)
def write(p,s):p.write_bytes(s.encode())
def injectgo():
 p=R/'sync-adapters/client/client.go';s=p.read_text('utf8')
 if 'Peer32 *PeerInfo32' not in s and 'Peer32 ' not in s:
  s=rep(s,'type Request struct {','type Request struct {\n StrictHeads32 bool `json:",omitempty"`');s=rep(s,'type Reply struct {','type Reply struct {\n Peer32 *PeerInfo32 `json:",omitempty"`');s=rep(s,'case "read":\n\t\trev, ok :=','case "read":\n  if len(q.Parents)>0 { r.Peer32=peerInfo32(s,q.Item,q.Rev,q.Parents) };\n\t\trev, ok :=')
  s=rep(s,'engine.Commit(ctx, s, rev, q.Confirm, source(data))','engine.CommitExpected32(ctx, s, rev, q.Confirm, source(data), q.StrictHeads32)');write(p,s)
 p=R/'sync-core/commit.go';s=p.read_text('utf8')
 if 'CommitExpected32' not in s:
  prefix='func (e *Engine) Commit(ctx context.Context, previous *Snapshot, r Revision, confirmDelete bool, src Source) error {'
  s=rep(s,prefix,prefix+'\n return e.CommitExpected32(ctx, previous,r,confirmDelete,src,false)\n}\n'+prefix.replace(' Commit(',' CommitExpected32(').replace('src Source)','src Source, strict bool)'))
  s=rep(s,'if _, ok := s.Revisions[r.ID]; ok {\n\t\treturn nil','if _, ok := s.Revisions[r.ID]; ok {\n  if strict && (len(s.Heads[r.Item])!=1 || s.Heads[r.Item][0].ID!=r.ID){return ErrPrecondition}; return nil');s=rep(s,'current := s.Heads[r.Item]','current := s.Heads[r.Item]\n if strict {if len(r.Parents)!=len(current){return ErrPrecondition};for i,h:=range current{if r.Parents[i]!=h.ID{return ErrPrecondition}}}');write(p,s)
 for n in ['peer32.go']:(R/'sync-adapters/client'/n).write_bytes((D/n).read_bytes())
def mod(s,m):
 if 'function makeConflict32(' in s:return s
 # Shared pure module and final materialization adapter.
 code=(D/'merge.js').read_text('utf8')+';\n'+(D/'engine.js').read_text('utf8')+'\n'
 s=rep(s,'const InkConflict31=',code+'const InkConflict31=')
 s=rep(s,'hh(n?.updated)].filter','hh(n?.updated??h.updated)].filter')
 s=rep(s,'h.deviceName||h.device_name','h.deviceName||h.device_name||h.deviceId?.slice(0,8)')
 s=rep(s,"name=el('strong',null,j?'对端版本':'本机版本')","name=el('strong',null,j?'对端版本 · '+(heads[which].deviceName||'来源设备未知'):'本机版本')")
 s=rep(s,"const out={action:key};if(key==='merge')","const out={action:key,selected32:rev};if(key==='merge')")
 style=""".ink32-fork-notice{display:flex;align-items:center;gap:10px;margin:5px 8px;padding:6px 12px;border-radius:8px;background:var(--accent-soft);color:var(--ink,CanvasText);font:inherit;font-size:13px}.ink32-fork-notice button{margin-inline-start:auto;background:transparent;color:var(--accent);border:0;min-height:40px;white-space:nowrap}"""
 if m:
  adapter="const cf32=makeConflict32({api:M,json:A,project:c,inflate:g,hash:u,key:o,uuid:a,assets:f,marker:d,mapDoc:h,call:Dr,read:as,receive:Ui,remember:Zn,check:Qn,prepare:St,track:Ua,store:p,compare:Bt,refresh:()=>{J=true;setTimeout(()=>void oi(),0)},session:()=>T});"
  s=rep(s,'function It(V,ge,Se=[],De=null){','function It(V,ge,Se=[],De=null){if(De&&!cf32.visible(T,V,{id:De.id},De.token).length)De=null;')
  anchor='async function Bt(V,ge){';s=rep(s,anchor,adapter+anchor)
  s=rep(s,'async function as(V,ge,Se){let{Body:De}=await Dr(V,"read",{Item:ge,Rev:Se.rev})','async function as(V,ge,Se,refs){let{Body:De,Peer32:peer}=await Dr(V,"read",{Item:ge,Rev:Se.rev,...(refs?{Parents:refs}:{})})')
  s=rep(s,'{n:He,files:De.Files||[]}}async function Ui','{n:He,files:De.Files||[],peer}}async function Ui')
  s=rep(s,'async function ai(V,ge,Se,De){','async function ai(V,ge,Se,De){const done32=await cf32.before(V,ge,Se,De);if(done32!=null)return done32;')
  s=rep(s,'V.currentHeads=Le;', 'V.currentHeads=Le;await cf32.start(V);') if s.count('V.currentHeads=Le;')==1 else rep(s,'V.currentHeads=Le,','V.currentHeads=Le,await cf32.start(V),')
  a=s.index("Ha();const dialog=Ke('dialog'),cmp=Ca={dialog}");b=s.index('async function Ar(',a);s=s[:a-1]+""";const peers=cf32.visible(V,ge.k,Se,pt);if(!peers.length){J=true;setTimeout(()=>void oi(),0);return}Ha();const dialog=Ke('dialog'),cmp=Ca={dialog};await InkConflict31.mount({dialog,note:He,heads:peers.map(v=>v.h),singleHead:true,readOnly:V.cfg.ReadOnly,mobile:!!M.mobilePolicy,read:h=>peers.find(v=>v.h.rev===h.rev),alive:()=>Ca===cmp,valid:()=>T===V,close:Ha,can:()=>T!==V||V.userHold?'同步已暂停，请重新核对。':'',submit:out=>cf32.decide(V,ge.k,Se,De,out,pt,out.selected32)})}"""+s[b:]
 else:
  adapter="const cf32=makeConflict32({api,json,project,inflate,hash:fingerprint,key:keyOf,uuid,assets,marker,mapDoc,call,read,receive,remember,check,prepare,track:trackIncomingPaths,store,compare:compareNote,refresh:()=>{again=true;setTimeout(()=>void round(),0)},session:()=>session});\n "
  s=rep(s,'function warn(k,label,actions=[],compare=null){','function warn(k,label,actions=[],compare=null){if(compare&&!cf32.visible(session,k,{id:compare.id},compare.token).length)compare=null;')
  anchor='async function compareNote(s,w){';s=rep(s,anchor,adapter+anchor)
  s=rep(s,'async function read(s,k,head){','async function read(s,k,head,refs){');s=re.sub(r"(async function read\(s,k,head,refs\)\{\s*)const \{Body\}=await call\(s,'read',\{Item:k,Rev:head.rev\}\)",r"\1const {Body,Peer32:peer}=await call(s,'read',{Item:k,Rev:head.rev,...(refs?{Parents:refs}:{})})",s,count=1)
  s=rep(s,'return {n,files:Body.Files||[]}', 'return {n,files:Body.Files||[],peer}');s=rep(s,'async function process(s,k,local,heads){','async function process(s,k,local,heads){\n  const done32=await cf32.before(s,k,local,heads);if(done32!=null)return done32;')
  s=rep(s,'s.currentHeads=Heads','s.currentHeads=Heads;await cf32.start(s)')
  a=s.index("hideCompare();const dialog=el('dialog'),c=comparison={dialog}");b=s.index('async function mergeDivergence',a);s=s[:a]+"""const peers=cf32.visible(s,w.k,local,identity);if(!peers.length){again=true;setTimeout(()=>void round(),0);return}hideCompare();const dialog=el('dialog'),c=comparison={dialog};await InkConflict31.mount({dialog,note,heads:peers.map(v=>v.h),singleHead:true,readOnly:s.cfg.ReadOnly,mobile:!!api.mobilePolicy,read:h=>peers.find(v=>v.h.rev===h.rev),alive:()=>comparison===c,valid:()=>session===s,close:hideCompare,can:()=>session!==s||s.userHold?'同步已暂停，请重新核对。':'',submit:out=>cf32.decide(s,w.k,local,heads,out,identity,out.selected32)})}\n """+s[b:]
 # Comparison is based on vetted local snapshots, never wait on network to open.
 if m:
  a=s.index('for(let Yt=0;Yt<24&&K;',s.index('async function Bt(V,ge){'));b=s.index('let Se=M.notes()',a);s=s[:a]+s[b:]
 else:
  a=s.index('for(let i=0;i<24&&busy;',s.index('async function compareNote(s,w){'));b=s.index('const local=api.notes()',a);s=s[:a]+s[b:]
 return s
def patch(p,m):
 d=p.read_text('utf8')
 if 'function makeConflict32(' in d:return
 if p.suffix=='.js':write(p,mod(d,m));return
 a=next(x for x in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'const InkConflict31=' in x[1]);s=mod(a[1],m);sh=lambda x:"'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
 d=rep(d[:a.start(1)]+s+d[a.end(1):],sh(a[1]),sh(s));d=d.replace('</head>', '<style id="ink32-fork-style">.ink32-fork-notice{display:flex;align-items:center;gap:10px;margin:5px 8px;padding:6px 12px;border-radius:8px;background:var(--accent-soft);color:var(--ink,CanvasText);font:inherit;font-size:13px}.ink32-fork-notice button{margin-inline-start:auto;background:transparent;color:var(--accent);border:0;min-height:40px;white-space:nowrap}</style></head>',1);write(p,d)
injectgo()
for name,mini in [('sync-adapters/render/unified.js',False),('android/android-shell/app/src/main/assets/index.html',False),('windows/dist/index.html',True)]:patch(R/name,mini)
