# SPDX-License-Identifier: GPL-3.0-only
"""Replay renderer changes from exact C34. Accept only explicitly supplied baseline files."""
from pathlib import Path
import re,hashlib,base64,sys
D=Path(__file__).resolve().parent;R=D.parent
src=Path(sys.argv[1]).resolve()
paths=['android/android-shell/app/src/main/assets/index.html','windows/dist/index.html','sync-adapters/render/unified.js']
def h(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
def once(s,a,b,n=1):
 assert s.count(a)==n,(a[:90],s.count(a));return s.replace(a,b)
def lib(n):return (D/n).read_text('utf8').rstrip()+'\n'
def patch(s,m,asset=True):
 if 'function makeConflict32(A)' in s:
  s=lib('lineage.js')+lib('prefetch.js')+lib('dirty.js')+s
  s=once(s,'return {before,start,visible,decide,redraw}',"return {before,start,visible,decide,redraw,lineage:(s,heads)=>InkLineage35.reconcile({...A,merge:InkDiary35.merge},s,heads)}")
  if m:
   s=once(s,'doc:structuredClone(doc),created,updated,schemaVersion:2}', 'doc:structuredClone(doc),created,updated,schemaVersion:2,...InkLineage35.fields(n)}')
   s=once(s,'if(!error&&!s.userHold){controller31.fresh(s);','if(!error&&!more&&!again&&!warnings.length&&!s.risk32&&await cf32.lineage(s,Heads))more=true;\n   if(!error&&!s.userHold){controller31.fresh(s);')
  else:
   s=once(s,'doc:structuredClone(X),created:te,updated:J,schemaVersion:2}', 'doc:structuredClone(X),created:te,updated:J,schemaVersion:2,...InkLineage35.fields(M)}')
   s=once(s,'!Se&&!V.userHold&&(controller31.fresh(V),','!Se&&!ge&&!J&&!te.length&&!V.risk32&&await cf32.lineage(V,Le)&&(ge=true);!Se&&!V.userHold&&(controller31.fresh(V),')
  if asset:
   if m:
    s=once(s,"const hash=n?await fingerprint(n):''","const hash=await InkDirty35.hash(s,k,n,row,heads,x=>json({...x,updated:0}),fingerprint)")
    s=once(s,"s.indexDue35=!!scan.IndexPending35;" if 's.indexDue35=!!scan.IndexPending35;' in s else "InkDirectory32.align(s,Heads);","s.dirtyBatch35=batch33 instanceof Set&&scan.FastUnchanged32?batch33:null;InkDirectory32.align(s,Heads);")
    s=once(s,'local.set(await keyOf(s.cfg.Vault,n.id),structuredClone(n))','local.set(await InkRead35.key(s,n.id,keyOf),structuredClone(n))')
    s=once(s,'async function read(s,k,head,refs){','async function read(s,k,head,refs){const job=!refs&&InkRead35.take(s,k,head.rev);if(job){const z=await job;if(z.e)throw z.e;return z.v}return readBody35(s,k,head,refs)} async function readBody35(s,k,head,refs){')
    s=once(s,'for(const k of InkDirectory32.order(s,keys)){','const positions35=new Map(keys.map((k,i)=>[k,i]));InkRead35.start(s);for(const k of InkDirectory32.order(s,keys)){InkRead35.fill(s,keys,positions35.get(k),Heads,local,()=>session===s&&!hidden(s),readBody35);')
    s=once(s,'busy=false;InkPulse33.finish(s,','InkRead35.stop(s);busy=false;InkPulse33.finish(s,')
   else:
    s=once(s,'qe=Ue?await u(Ue):""','qe=await InkDirty35.hash(V,ge,Ue,He,De,x=>A({...x,updated:0}),u)')
    s=once(s,'InkDirectory32.align(V,Le);','V.dirtyBatch35=batch33 instanceof Set&&pt.FastUnchanged32?batch33:null;InkDirectory32.align(V,Le);')
    s=once(s,'Ue.set(await o(V.cfg.Vault,mt.id),structuredClone(mt))','Ue.set(await InkRead35.key(V,mt.id,o),structuredClone(mt))')
    s=once(s,'async function as(V,ge,Se,refs){','async function as(V,ge,Se,refs){const job=!refs&&InkRead35.take(V,ge,Se.rev);if(job){const z=await job;if(z.e)throw z.e;return z.v}return readBody35(V,ge,Se,refs)} async function readBody35(V,ge,Se,refs){')
    s=once(s,'for(let mt of InkDirectory32.order(V,bt)){','const positions35=new Map(bt.map((k,i)=>[k,i]));InkRead35.start(V);for(let mt of InkDirectory32.order(V,bt)){InkRead35.fill(V,bt,positions35.get(mt),Le,Ue,()=>T===V&&!document.hidden,readBody35);')
    s=once(s,'InkPulse33.finish(V,','InkRead35.stop(V);InkPulse33.finish(V,')
  s=once(s,'const InkMerge32=',lib('diary.js')+'\nconst InkMerge32=')
  # Apply only to verified heads of the same item. Mixed destructive histories stay explicit.
  anchor='if(base&&(row?.rev||list.some(v=>v.hash===hsh)))'
  s=once(s,anchor,'''const branch35=list.map(v=>({n:v.n,device:v.sources[0]}));if(!list.some(v=>v.hash===hsh))branch35.push({n,device:s.device});
  if(InkDiary35.month(n)&&branch35.every(v=>InkDiary35.month(v.n)===InkDiary35.month(n))){
   const common=base&&row?.rev?(list.find(v=>v.h.rev===base)?.n||(await read(s,k,{rev:base})).n):null;
   const merged=InkDiary35.merge(common,branch35.map(v=>v.n),branch35);if(merged)return commit(s,k,local,merged,heads,all)
  }
  '''+anchor)
  s=once(s,'const merged=InkMerge32.merge(common,[n,...list.map(v=>v.n)]);','const merged=InkMerge32.merge(common,[n,...list.map(v=>v.n)])||InkDiary35.merge(common,branch35.map(v=>v.n),branch35);')
  if m and 'const wantHints=' in s:s=s.replace('const wantHints=!s.lastHintPoll||Date.now()-s.lastHintPoll>(s.incomingHints?.length||s.ownHintIDs?.length?3500:30000)','const wantHints=s.cause33===\'manual\'&&(!s.lastHintPoll||Date.now()-s.lastHintPoll>30000)')
  elif not m:s=once(s,'tt=!V.lastHintPoll||Date.now()-V.lastHintPoll>(V.incomingHints?.length||V.ownHintIDs?.length?3500:30000)',"tt=V.cause33==='manual'&&(!V.lastHintPoll||Date.now()-V.lastHintPoll>30000)")
 if m and "const scan=await call(s,'scan',wantHints?{WantHints:true}:{}),{Heads={}}=scan;" in s:
  s=once(s,"const scan=await call(s,'scan',wantHints?{WantHints:true}:{}),{Heads={}}=scan;","const auto35=['wake','idle','hub'].includes(s.cause33)&&!batch33;const scan=await call(s,'scan',wantHints?{WantHints:true}:auto35?{AutoCheck35:true}:{});if(scan.CooldownWait35>0)return;const {Heads={}}=scan;")
 if asset and 'InkPulse33.finish(' in s:
  if m:
   s=once(s,'InkDirectory32.align(s,Heads);','s.indexDue35=!!scan.IndexPending35;InkDirectory32.align(s,Heads);')
   s=once(s,'busy=false;InkPulse33.finish(s,','busy=false;if(session===s&&s.indexDue35&&!s.userHold&&!s.paused&&!more&&!again&&!error&&!document.hidden){s.indexDue35=false;void call(s,"index-flush35").catch(()=>{})}InkPulse33.finish(s,')
  else:
   s=once(s,'InkDirectory32.align(V,Le);','V.indexDue35=!!pt.IndexPending35;InkDirectory32.align(V,Le);')
   s=once(s,'InkPulse33.finish(V,','(T===V&&V.indexDue35&&!V.userHold&&!V.paused&&!ge&&!J&&!Se&&!document.hidden&&(V.indexDue35=false,void Dr(V,"index-flush35").catch(()=>{}))),InkPulse33.finish(V,')
 if m and 'window.confirm(' in s:
  s=lib('mobile.js')+s.replace("button(extra,'启用定期备份',()=>{","button(extra,'启用定期备份',async()=>{")
  s=s.replace('window.confirm(','await confirm35(')
  s=s.replace("await confirm35('允许应用退出后发布本机已保存的正文？仅同步已有共同版本且无附件的笔记；不会发布草稿、删除或覆盖冲突。专用连接加密保存在本机，可随时清除。')","await confirm35('',true)||session!==s||!s.background||s.paused||s.cfg.Local!==api.vault()")
  # Avoid leaking URL userinfo or query parameters when showing setup targets.
  s=s.replace("title+'？请核对独立的空目录 '+dest.Endpoint","title+'？请核对独立的空目录 '+safePlace35(dest.Endpoint)").replace("'备份至：'+dest.Endpoint","'备份至：'+safePlace35(dest.Endpoint)").replace('计划，以后自动补备。停止定期备份会撤销这项授权。备份至：\'+dest.Endpoint','计划，以后自动补备。停止定期备份会撤销这项授权。备份至：\'+safePlace35(dest.Endpoint)')
  s='function safePlace35(x){try{const u=new URL(x);return u.protocol+"//"+u.host+u.pathname}catch{return "所选独立目录"}}\n'+s
  if 'const transfer=button(actions' in s:
   s=once(s,"clearFields();view.destination=!view.destination;paint()", "clearFields();view.destination=!view.destination;paint();if(view.destination)drawer35.open();else drawer35.restore()")
   s=once(s,"targetButtons.append(el('p','请为每一份备份或迁移选择新的空目录。", "const drawer35=migration35(settings,transfer,releaseMigration,paint,()=>session,()=>view,()=>busy);\n targetButtons.append(el('p','请为每一份备份或迁移选择新的空目录。")
   a="for(const [stage,title] of [['backup','1 · 创建迁移前备份']"
   s=once(s,a,"const steps35=el('div');steps35.className='c35-stepgrid';guide.append(steps35);"+a)
   s=once(s,"])button(guide,title,()=>migration(stage))","])button(steps35,title,()=>migration(stage)).dataset.step35=stage")
   s=once(s,"settings.hidden=!!session&&!view.destination","""settings.hidden=!!session&&!view.destination
   if(!view.destination)view.drawer35?.restore();for(const b of settings.querySelectorAll('[data-step35]')){const keys=['backup','review','copy','switch'],pos=keys.indexOf(b.dataset.step35),st=session?.migration?.Stage;const active=st==='copied'?3:st==='reviewed'||st==='resumable'?2:session?.rollbackLocation?1:0;b.dataset.phase35=pos<active?'done':pos===active?'ready':'blocked';b.disabled=!!busy||pos>active}""")
   s=once(s,"view={local33:api.vault(),","view={drawer35,local33:api.vault(),")
   if "cleanup:()=>{panel33.dispose();" in s:s=once(s,"cleanup:()=>{panel33.dispose();","cleanup:()=>{drawer35.restore();panel33.dispose();")
  if 'policy.append(cp,cold)' in s:
   s=once(s,"policy.append(cp,cold)","const ok=el('span','c35-authorized','已授权');ok.hidden=true;policy.append(cp,cold,ok)")
   s=once(s,"policy.hidden=!(s&&st?.ResumeOnOpen&&(!cold.hidden||st.PublishSaved));","policy.hidden=!(s&&(st?.PublishSaved||st?.ResumeOnOpen&&!cold.hidden));policy.querySelector('.c35-authorized').hidden=!st?.PublishSaved;")
 if 'name:"inkIdentity"' in s:
  s=lib('identity.js')+s
  arr,registry,find,vis,dayread=('Tr','je','Vo','Qo','bFe') if m else ('rn','et','fl','KA','g6e')
  # Preserve imported wiki UUIDs and avoid ambiguous title hints from an
  # archived lineage. Duplicate ordinary titles still remain ambiguous.
  norm,idx=('pt','a5') if m else ('Pt','bD')
  s=once(s,'if(!n||n.trash||!n.id)continue;let i='+norm+'(n);e.set(n.id,n)', 'if(!n||n.trash||!n.id)continue;const target35=InkLineage35.redirect('+registry+'?.vaultId,t,n);if(target35){if(!target35.trash)e.set(n.id,target35);continue}let i='+norm+'(n);e.set(n.id,n)')
  s=once(s,'(!e||e.count!==t.length)&&(e={count:t.length,...'+idx+'(t)}','(!e||e.count!==t.length||e.lineage35!==InkLineage35.epoch())&&(e={count:t.length,lineage35:InkLineage35.epoch(),...'+idx+'(t)}')
  s=once(s,vis+'=()=>'+arr+'.filter(t=>!t.trash)',vis+'=()=>'+arr+'.filter(t=>!t.trash&&!InkLineage35.redirect('+registry+'.vaultId,'+arr+',t))')
  s=once(s,'let i='+find+'(t);if(!i)return;','let i='+find+'(t);const redir35=InkLineage35.redirect('+registry+'.vaultId,'+arr+',i);if(redir35){if(redir35.trash)return;i=redir35;t=i.id}if(!i)return;')
  s=once(s,'for(let o of t){let A='+dayread+'(o.doc);','for(let o of t){if(InkLineage35.redirect('+registry+'.vaultId,t,o))continue;let A='+dayread+'(o.doc);')
  f,idfn,old=('Yf','tn','zEe') if m else ('Qg','Kn','Gwe')
  s=once(s,'doc:r||{type:"doc",content:[{type:"paragraph"}]},tags:n,star:!1,trash:!1,created:i,updated:i,versions:[]','doc:InkIdentity35.freshDoc(r||{type:"doc",content:[{type:"paragraph"}]}),tags:n,star:!1,trash:!1,created:i,updated:i,versions:[]')
  # All newly created blocks now arrive pre-addressed; old missing IDs use
  # deterministic note/path anchors even when a legacy note declares schemaVersion 2.
  s=once(s,'do o=n?'+old+'(e,a,A++):'+f+'();','do o='+old+'(e,a,A++);')
  s=once(s,'n.attrs.blockId='+f+'(),','n.attrs.blockId='+f+'(),Object.assign(n.attrs,InkIdentity35.attrs(n.attrs.blockId)),')
  s=once(s,f+'=()=>"b-"+'+idfn+'()',f+'=InkIdentity35.make')
  s=once(s,'attributes:{blockId:{default:null,rendered:!1,keepOnSplit:!1}}','attributes:{blockId:{default:null,rendered:!1,keepOnSplit:!1},createdAt:{default:null,rendered:!1,keepOnSplit:!1},originDeviceId:{default:null,rendered:!1,keepOnSplit:!1},variant35:{default:null,rendered:!1,keepOnSplit:!1},source35:{default:null,keepOnSplit:!1,renderHTML:a=>a.source35?{"data-version-source":String(a.source35).slice(0,48)+" · "+(Number.isSafeInteger(a.sourceTime35)&&Math.abs(a.sourceTime35)<=8640000000000000?new Date(a.sourceTime35).toISOString().slice(0,16).replace("T"," ")+" UTC":"时间未知")}:{ }},sourceTime35:{default:null,rendered:!1,keepOnSplit:!1}}')
  s=once(s,'t.setNodeAttribute(i,"blockId",s);','t.setNodeAttribute(i,"blockId",s);for(const [k,v] of Object.entries(InkIdentity35.attrs(s)))t.setNodeAttribute(i,k,v);')
  s=once(s,'s.attrs.blockId=o}i.add(o)','s.attrs.blockId=o}if(!s.attrs.createdAt){Object.assign(s.attrs,InkIdentity35.attrs(o))}i.add(o)')
  s=s.replace('n.attrs.attachmentUuid=n.attrs.blockId.slice(2)','n.attrs.attachmentUuid=crypto.randomUUID()').replace('"attachmentUuid",s.slice(2)','"attachmentUuid",crypto.randomUUID()')
  s=re.sub(r'attachmentUuid:h.attrs.attachmentUuid\|\|[fv].slice\(2\)', 'attachmentUuid:h.attrs.attachmentUuid||crypto.randomUUID()',s)
  a='content:tW(t)' if m else 'content:QV(t)'
  # Legacy headings already carry deterministic day identity. The monthly ID is valid across old local storage and federation constraints.
  oldnote='Tr' if m else 'rn'; toast='Re' if m else 'Pe'
  mark=a+'},["\\u65E5\\u8BB0"]);'+oldnote+'.push(r)'
  s=once(s,mark,a+'},["\\u65E5\\u8BB0"]);r.id="journal-month-"+t.slice(0,7);if('+oldnote+'.some(x=>x.id===r.id))return '+toast+'("月记身份已被占用，未覆盖原笔记。",true);'+oldnote+'.push(r)')
  if m:
   # Pass origin along the specific write, not window-wide: overlapping user edits remain dirty.
   s=once(s,'function YY(t,e,r=()=>{},n=e){','function YY(t,e,r=()=>{},n=e,src35="user"){')
   s=once(s,'?!1:YY(t,e,r,n)', '?!1:YY(t,e,r,n,src35)')
   s=once(s,'function cue(t,e){','function cue(t,e,src35="user"){')
   s=once(s,'cue(s,a).then','cue(s,a,src35).then')
   s=once(s,'(!r&&a.length&&queueMicrotask(()=>window.dispatchEvent(new CustomEvent("inkstone-local-save",{detail:{ids:a.map(n=>n.id)}}))))','(!r&&a.length&&queueMicrotask(()=>{const ids=a.filter(n=>src35!=="sync"||!e.some(v=>v.id===n.id)).map(n=>n.id);if(ids.length)window.dispatchEvent(new CustomEvent("inkstone-local-save",{detail:{ids,source:"user"}}))}))')
   s=once(s,'if(!await gn(n))throw Error("本机仍在等待保存','if(!await YY(je,[n],NV,Tr,"sync"))throw Error("本机仍在等待保存')
 return s
for path in paths:
 p=src/path;raw=p.read_bytes();doc=raw.decode();m=not path.startswith('windows')
 if path.endswith('.js'):
  # Keep the reusable Android/readable controller source byte-equivalent to
  # the checked product. This replaces the dormant pre-Pulse C32 event loop,
  # rather than keeping a second listener/scheduler generation in source.
  android=(R/paths[0]).read_text('utf8')
  match=re.search(r'<script>(.*?)</script>',android,re.S)
  assert match
  srcjs=match.group(1);end="Object.defineProperty(window,'InkstoneUnified',{value:Object.freeze({connect})})\n})()"
  assert srcjs.count(end)==1
  new=srcjs[:srcjs.index(end)+len(end)]+'\n'
  assert new.count("const InkPulse33=")==1 and 'window.confirm(' not in new and 'AutoCheck35' in new and 'InkRead35.fill' in new

 else:
  out=[]
  def apply(ma):
   s=ma.group(2);t=patch(s,m);out.append((h(s),h(t)));return ma.group(1)+t+'</script>'
  new=re.sub(r'(<script\b[^>]*>)(.*?)</script>',apply,doc,flags=re.S)
  for a,b in out:
   if a!=b:new=once(new,a,b)
  css='.ProseMirror [data-version-source]::before{content:attr(data-version-source);display:block;font-size:.76em;color:var(--muted);font-weight:normal}'
  new=new.replace('</head>','<style id="ink35">'+(lib('mobile.css') if m else '')+css+'</style></head>',1)
 (R/path).write_bytes(new.encode())
