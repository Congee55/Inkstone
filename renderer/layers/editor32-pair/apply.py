# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import sys,re,hashlib,base64,shutil
R=Path(sys.argv[1] if len(sys.argv)>1 else '.').resolve()
P=Path(__file__).resolve().parent
def rep(s,x,y,n=1):
 if s.count(x)!=n:raise ValueError(('anchor',x[:150],s.count(x),n))
 return s.replace(x,y)
def edit(p,pairs,marker):
 p=R/p;s=p.read_text('utf8')
 if marker in s:return
 for x,y in pairs:s=rep(s,x,y)
 p.write_bytes(s.encode())
mods='sync-adapters/client/'
for name in ['index32.go','pair_cache32.go']:
 if (P/name).exists():shutil.copyfile(P/name,R/mods/name)
edit(mods+'client.go',[
 ('type Reply struct {','type Reply struct {\n JoinIndex32 []IndexRow32 \x60json:",omitempty"\x60'),
 ('\tmutex.Lock()\n\tdefer mutex.Unlock()\n\tr, err := execute','\tif strings.HasPrefix(q.Op,"pair-"){pairMu32.Lock(); defer pairMu32.Unlock()} else if q.Op!="index-preview32" {mutex.Lock(); defer mutex.Unlock()}\n\tr, err := execute'),
 ('if os.IsNotExist(err) && setup {','if os.IsNotExist(err) && q.Op=="index-preview32" { st=checkpoint{Device:"40000000-0000-4000-8000-000000000032",Scope:scope} } else if os.IsNotExist(err) && setup {'),
 ('if q.ReadOnly {\n\t\tengine = engine.ReadOnlyView()', 'if q.Op=="index-preview32" { if !q.ReadOnly || archive || q.Target!=nil || q.Rollback!=nil {return r,c.ErrUnconfirmed}; quick,stop:=context.WithTimeout(ctx,1800*time.Millisecond);defer stop(); scanned,e:=engine.ReadOnlyView().Scan(quick,&c.Snapshot{VaultID:q.Vault,Devices:st.Devices});if e!=nil{return r,e};r.JoinIndex32=readIndex32(quick,b,scanned);return r,nil }\n\tif q.ReadOnly {\n\t\tengine = engine.ReadOnlyView()'),
 ('\t\tr.Rev = rev.ID\n','\t\tsaveIndex32(ctx,b,q.Vault,st.Device,q,rev.ID)\n\t\tr.Rev = rev.ID\n')
], 'JoinIndex32')
edit(mods+'pair.go',[
 ('func ClosePairing()   { mutex.Lock(); defer mutex.Unlock(); stopPair() }','func ClosePairing()   { pairMu32.Lock(); defer pairMu32.Unlock(); stopPair() }'),
 ('for _, x := range privateAddresses() {','for _, x := range privateAddresses32() {'),
 ('Addresses: privateAddresses()','Addresses: privateAddresses32()'),
 ('\t\toffer = inv','\t\toffer = inv\n\t\tgo verifyInvite32(inv,p.Address)')],'verifyInvite32')
edit('sync-adapters/hub_server.go',[('if manifest || hint {','if manifest || hint || strings.HasPrefix(k, "catalog32/") {')],'"catalog32/"')
win='windows/'
edit(win+'connection_draft29_windows.go',[('|create|join|scan|read|get|','|pair-start|index-preview32|create|join|scan|read|get|')],'|index-preview32|')
edit(win+'unified_resume_windows.go',[
 ('case "hint-stage", "scan",','case "index-preview32", "pair-start", "hint-stage", "scan",'),
 ('case "join", "hint-stage", "scan",','case "index-preview32", "pair-start", "join", "hint-stage", "scan",')
],'"index-preview32"')
android='android/android-shell/app/src/main/java/io/github/congee55/inkstone/android/'
edit(android+'ConnectionDraft29.java',[('"create","join","scan"','"index-preview32","create","join","scan"')],'"index-preview32"')
edit(android+'UnifiedJobs.java',[
 ('return Arrays.asList("join","hint-stage"','return Arrays.asList("index-preview32","join","hint-stage"'),
 ('if(Arrays.asList("join","create","persistent-start","hint-stage"','if(Arrays.asList("index-preview32","join","create","persistent-start","hint-stage"'),
 ('if(Arrays.asList("hint-stage","scan","read","get","has","put","commit","watch").contains(op)&&!SyncLinkPolicy','if(Arrays.asList("index-preview32","hint-stage","scan","read","get","has","put","commit","watch").contains(op)&&!SyncLinkPolicy')
],'"index-preview32"')
css='.ink-dir32-open{align-self:flex-start;min-height:40px;padding:0 12px;background:var(--accent-soft);color:var(--accent);border:0;border-radius:8px}.ink-index32{margin:6px 4px;padding:8px;border:1px solid var(--border,#7883);border-radius:8px;max-height:40vh;overflow:auto}.ink-index32 small,.ink-dir32-folder{display:block;opacity:.76;font-size:12px}.ink-dir32-item{display:block;width:100%;text-align:left;padding:6px 9px;border:0;background:transparent;color:inherit;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ink-dir32-item:hover,.ink-dir32-item:focus-visible{background:var(--accent-soft)}@media(max-width:650px){.ink-dir32-item{min-height:40px}}'
def render(f,m):
 p=R/f;s=p.read_text('utf8')
 script=next(a for a in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if 'controller31.began(' in a[1]);old=script[1];d=old
 if 'const InkDirectory32=' in old:return
 d=rep(d,'const InkSession31=',(P/'renderer.js').read_text('utf8')+'\nconst InkSession31=')
 # Clear a preliminary catalog after failed setup, downgrade or scope loss.
 if m:
  d=rep(d,'}catch(e){if(session===s)session=null;throw e}', '}catch(e){InkDirectory32.clear(s);if(session===s)session=null;throw e}')
  d=rep(d,'if(cfg.ReadOnly)await preview(s,remote.Heads||{})','if(cfg.ReadOnly){InkDirectory32.clear(s);await preview(s,remote.Heads||{})}')
 else:
  d=rep(d,'catch(He){throw T===De&&(T=null),He}', 'catch(He){throw InkDirectory32.clear(De),T===De&&(T=null),He}')
  d=rep(d,'V.ReadOnly&&await Ls(De,He.Heads||{})','V.ReadOnly&&(InkDirectory32.clear(De),await Ls(De,He.Heads||{}))')
 # Read-only preflight sends no local data or write operation. Race the normal
 # verification: old workers or an unsupported provider are an optional miss.
 if m:
  d=rep(d,'try{remote=await call(s,op)}',"""try{if(op==='join')void InkDirectory32.preview(s,api,()=>session===s&&!s.cfg.ReadOnly&&api.vault()===s.cfg.Local,()=>{if(!s.paused&&!busy)schedule(0)});remote=await call(s,op)}""")
  d=rep(d,'controller31.snapshot(s,Heads);','InkDirectory32.align(s,Heads);controller31.snapshot(s,Heads);')
  d=rep(d,'for(const k of keys){\n    if(session!==s','for(const k of InkDirectory32.order(s,keys)){\n    if(session!==s')
  d=rep(d,'InkAsync31.worked(s,k,complete);','InkAsync31.worked(s,k,complete);InkDirectory32.done(s,k);')
  d=rep(d,'InkAsync31.cancel(session);hideCompare();','InkDirectory32.clear(session);InkAsync31.cancel(session);hideCompare();')
 else:
  d=rep(d,'try{He=await Dr(De,ge)}',"""try{if(ge==="join")void InkDirectory32.preview(De,M,()=>T===De&&!De.cfg.ReadOnly&&M.vault()===De.cfg.Local,()=>{if(!De.paused&&!K)Ht(0)});He=await Dr(De,ge)}""")
  d=rep(d,'controller31.snapshot(V,Le);','InkDirectory32.align(V,Le);controller31.snapshot(V,Le);')
  d=rep(d,'for(let mt of bt){if(T!==V||V.paused)return;try{const complete31=', 'for(let mt of InkDirectory32.order(V,bt)){if(T!==V||V.paused)return;try{const complete31=')
  d=rep(d,'InkAsync31.worked(V,mt,complete31),','InkAsync31.worked(V,mt,complete31),InkDirectory32.done(V,mt),')
  d=rep(d,'InkAsync31.cancel(T);','InkDirectory32.clear(T);InkAsync31.cancel(T);')
  d=rep(d,'controller31.began(De,V,He.Heads||{}),','controller31.began(De,V,He.Heads||{}),M.qr&&!V.ReadOnly&&InkDirectory32.warm(De,()=>T===De&&!De.cfg.ReadOnly&&M.vault()===De.cfg.Local,()=>M.send({Local:De.cfg.Local,Vault:De.cfg.Vault,Provider:"webdav",Op:"pair-addresses",Pair:{}})),')
  d=rep(d,'fC=async(me=!1)=>','fC=async(me=!1,forceChoice32=false)=>')
  d=rep(d,'let Xr=Ke("div"),YA=', 'let pausedForPair32=false;let Xr=Ke("div"),YA=')
  d=rep(d,'&&(T.paused=Vw,Ht(900))','&&pausedForPair32&&(pausedForPair32=false,T.paused=Vw,Ht(900))')
  d=rep(d,'Xr.append(Zr),qd();let xs=', '''Xr.append(Zr),qd();if(!me)Le(Xr,"更换地址或发现方式",async()=>{await mA();return fC(false,true)});let xs=''')
  # A previously confirmed address can be reused for the same live public
  # transport. LAN direct / token provisioning / advertise remain opt-in.
  d=rep(d,'const candidate28=T;if(T&&K)await','const candidate28=T;const trusted32=!forceChoice32&&!me&&T&&!T.paused&&!T.pendingAdmin&&!T.closed31&&InkDirectory32.ip(T);if(T&&K&&!trusted32)await')
  d=rep(d,'(!T||T.grant||K||Di||T.cfg.ReadOnly||!me&&T.cfg.Provider==="folder")','(!T||T.grant||K&&!trusted32||Di||T.cfg.ReadOnly||!me&&T.cfg.Provider==="folder")')
  d=rep(d,'let{Addresses:ut=[]}=await Wo("addresses",{});','let{Addresses:ut=[]}=trusted32?{Addresses:[trusted32]}:await Wo("addresses",{});')
  anchor=re.search(r'Le\(Xr,"[^"]+",async\(\)=>\{if\(Me===T&&K\)await InkSync28.idle28',d)[0]
  label=anchor[:anchor.index(',async()=>')]
  d=rep(d,anchor,'const open32=()=>InkDirectory32.guard(async()=>{if(Me===T&&K&&!trusted32&&!(!me&&!or.checked&&!Tt.checked))await InkSync28.idle28')
  d=rep(d,'Me!==T||K||Di||!ft.isConnected||Xw!==0','Me!==T||(K&&(me||or.checked||Tt.checked))||Di||!ft.isConnected||Xw!==0')
  d=rep(d,'Vw=Me.paused,Me.paused=!0;try{let Ir=await Wo("start"', 'Vw=Me.paused;if(me){pausedForPair32=true;Me.paused=!0};try{let Ir=await Wo("start"')
  d=rep(d,'Di={QR:Ir.QR};let Wr=Di;','if(!me)InkDirectory32.trust(Me,ft.value);Di={QR:Ir.QR};let Wr=Di;')
  d=rep(d,'}catch(Ir){throw await mA(),Ir}}})},qw=', '}catch(Ir){InkDirectory32.forget(Me);throw await mA(),Ir}}});'+label+',open32);if(trusted32)await open32()},qw=')
 def sri(a):return "'sha256-"+base64.b64encode(hashlib.sha256(a.encode()).digest()).decode()+"'"
 assert s.count(sri(old))==1
 s=(s[:script.start(1)]+d+s[script.end(1):]).replace(sri(old),sri(d),1).replace('</head>','<style id="index32">'+css+'</style></head>',1)
 p.write_bytes(s.encode())
render('windows/dist/index.html',False);render('android/android-shell/app/src/main/assets/index.html',True)
