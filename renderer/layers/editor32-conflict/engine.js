// SPDX-License-Identifier: GPL-3.0-only
// Background convergence and locally durable, revision-scoped resolutions. No secrets leave the native bridge.
function makeConflict32(A){
 const {api,json,project,inflate,hash,key,uuid,assets,marker,mapDoc,call,read,receive,remember,check,prepare,track,store,compare,refresh,session}=A;
 const versions=(heads)=>heads.map(h=>h.rev).sort(),freeze=x=>structuredClone(x);
 const notices=new Map();let activeSession=null,oldBox=null,frame=0;
 function redraw(){frame=0;const s=session(),id=api.current?.(),entry=s&&notices.get(id),host=document.querySelector('#editor'),identity=entry&&entry.s===s&&entry.token;
  if(!host||!identity||s.userHold||s.cfg.Local!==api.vault()){oldBox?.remove();oldBox=null;return}
  if(oldBox?.isConnected&&oldBox._token===identity)return;oldBox?.remove();const box=document.createElement('aside'),text=document.createElement('span'),btn=document.createElement('button');
  box.className='ink32-fork-notice';box.setAttribute('role','status');text.textContent=entry.unverified?'已保留独立副本，正在等待核对版本来源。':'此笔记有重叠修改，已保留独立副本。';btn.type='button';btn.textContent='查看版本';btn.onclick=e=>{if(e.isTrusted)void compare(s,{k:entry.k,compare:{id,token:entry.token}}).catch(()=>{refresh()})};box.append(text);if(!entry.unverified)box.append(btn);host.before(box);oldBox=box;box._token=identity
 }
 const repaint=()=>{if(!frame)frame=requestAnimationFrame(redraw)};document.addEventListener('click',repaint,true);document.addEventListener('keyup',repaint,true);
 function drop(n){if(n&&notices.delete(n.id)){if(activeSession)activeSession.forks32=notices.size;repaint()}}
 const stale=()=>{throw Error('版本已变化，请重新核对；已保存本机内容。')};
 const qid=k=>'cf32:'+k, same=(a,b)=>json(a)===json(b);
 async function start(s){if(activeSession!==s){activeSession=s;notices.clear();s.forks32=0;repaint()}const rows=await InkLocal32.list(s);s.c32q=new Map(rows.filter(r=>r.kind==='resolve32').map(r=>[r.item,r]));s.c32material=new Map(rows.filter(r=>r.kind==='cf-material32').map(r=>[r.item,r]));}
 function descriptors(lists){const m=new Map;for(const f of lists.flat()){const old=m.get(f.ID);if(old&&(old.Size!==f.Size||!same(old.Parts,f.Parts)))throw Error('原件描述不一致，已保留各版本。');m.set(f.ID,f)}return [...m.values()]}
 async function inspect(s,k,heads){const row=s.rows[k],refs=[...new Set([...(row?.rev?[row.rev]:[]),...versions(heads)])],sig=json(refs);s.c32cache ||= new Map();let saved=s.c32cache.get(k);if(saved?.sig===sig)return saved;
  const list=[];for(const h of heads.filter(h=>!h.deleted)){const info=await read(s,k,h,refs);const sources=Array.isArray(info.peer?.Devices)?info.peer.Devices:[];list.push({...info,sources,own:!!row?.rev&&h.rev===row.rev,hash:await hash(info.n),h:{...h,updated:info.n.updated,deviceName:sources.find(id=>id!==s.device)?.slice(0,8)||sources[0]?.slice(0,8)||'来源设备未知'}})}
  const base=list.length&&list.every(v=>v.peer?.Base===list[0].peer?.Base)?list[0].peer?.Base:null;
  saved={sig,list,base};if(s.c32cache.size>=40)s.c32cache.delete(s.c32cache.keys().next().value);s.c32cache.set(k,saved);return saved
 }
 async function applyLocal(s,k,n,files,local,stamp,extras={},available=local){
  const required=assets(n);files=files.filter(f=>required.has(f.ID));const material=freeze(n),pending=[],keep=new Map((available&&assets(project(available)))||[]),known=new Set(files.map(f=>f.ID));for(const id of assets(material).keys())if(!keep.has(id)&&!known.has(id))throw Error('缺少原件描述，原有笔记已保留。');
  mapDoc(material,b=>{if(!['attachment','image'].includes(b.type)||keep.has(b.attrs.assetId))return b;const label=marker(stamp,pending.length);pending.push({label,node:b});return {type:'paragraph',content:[{type:'text',text:label}]}});
  api.validate(material.doc);check(s,local);if(!local&&api.notes().some(n=>n.id===material.id))stale();
  let intent;if(pending.length){intent=await InkLocal32.put(s,{id:'cf32-material:'+k,kind:'cf-material32',item:k,noteID:n.id,pending,files,extras,previousRev:s.rows[k]?.rev||'',visibleHash:await hash(material)});s.c32material ||= new Map;s.c32material.set(k,intent);check(s,local)}
  await track(s,()=>api.apply({...material,trash:false,versions:[],revision:local?.revision||0},local?'replace':'add'));
  await remember(s,k,{...(s.rows[k]||{}),id:n.id,title:n.title,folder:n.folder,files,pending,...extras});
  if(intent){await InkLocal32.ack(s,intent.id,intent.generation);s.c32material.delete(k)}
 }
 async function recoverMaterial(s,k,local,intent){
  const old=s.rows[k]||{};if(local&&!local.trash&&local.id===intent.noteID&&(old.rev||'')===intent.previousRev){
   const visible=await hash(project(local))===intent.visibleHash;
   const marks=new Set;mapDoc(project(local),x=>{if(x.type==='paragraph'&&x.content?.length===1&&typeof x.content[0].text==='string')marks.add(x.content[0].text);return x});
   const present=intent.pending.filter(p=>marks.has(p.label));
   if(visible||present.length){await remember(s,k,{...old,id:local.id,title:local.title,folder:local.folder,files:descriptors([old.files||[],intent.files]),pending:present,...(visible?intent.extras:{})})}
  }
  await InkLocal32.ack(s,intent.id,intent.generation);s.c32material.delete(k)
 }
 async function preserve(s,k,v){const tag='cf32/copy/'+k+'/'+v.hash,sig=s.scope+':copy32:'+k+':'+v.hash;if(await store(sig))return;
  for(let attempt=0;attempt<16;attempt++){const id=await uuid(tag+(attempt?'/'+attempt:'')),item=await key(s.cfg.Vault,id),n=freeze(v.n);n.id=id;n.title+='（冲突副本）';
   const old=api.notes().find(x=>x.id===id),row=s.rows[item],hsh=await hash(n);
   if(old&&(old.trash||await hash(inflate(project(old),row))!==hsh)&&row?.copyOrigin32!==k)continue;
   if(!old){if(row?.rev||(s.currentHeads?.[item]||[]).length)continue;await applyLocal(s,item,n,v.files,null,v.h.rev,{copyOrigin32:k},v.local)}
   await store(sig,{id,rev:v.h.rev});return
  }throw Error('副本身份已被占用，原有版本已保留。')
 }
 async function localBranch(s,k,n,local,heads,row,hsh,list){
  // Publish an unrepresented offline edit as a fork, never make a divergent remote version its parent.
  if(!row?.rev||row.deleted||hsh===row.hash||list.some(v=>v.hash===hsh)||heads.some(h=>h.deleted))return false;
  const refs=assets(n);if((row.files||[]).some(f=>!refs.has(f.ID)))return false;
  const files=await prepare(s,n,row);if(!files)return false;check(s,local);const {Rev}=await call(s,'commit',{Item:k,Parents:[row.rev],Body:{Note:n,Files:files}});
  await remember(s,k,{...row,id:n.id,title:n.title,hash:hsh,rev:Rev,files});return true
 }
 async function commit(s,k,local,n,heads,allFiles){const row=s.rows[k],known=descriptors([row?.files||[],...allFiles]),files=await prepare(s,n,{...row,files:known});
  if(!files)return false;const hsh=await hash(n),parents=versions(heads);check(s,local);
  const {Rev}=await call(s,'commit',{Item:k,Parents:parents,StrictHeads32:true,Confirm:true,Body:{Note:n,Files:files}});check(s,local);
  if(await hash(inflate(project(local),row))!==hsh)await applyLocal(s,k,n,files,local,Rev,{rev:Rev,hash:hsh,deleted:false});
  else await remember(s,k,{...row,id:n.id,title:n.title,folder:n.folder,rev:Rev,hash:hsh,files,deleted:false});drop(local);return true
 }
 async function replay(s,k,local,heads,r){if(!local||local.trash||s.cfg.ReadOnly)return false;
  const row=s.rows[k],current=await hash(inflate(project(local),row)),wanted=await hash(r.note),basis=versions(heads);
  if(!same(r.basis,basis)){
   // A lost acknowledgement can already have persisted the identical result. Do not duplicate the write.
   // Otherwise keep the local decision as a new local edit; reconcile against the new remote heads as ordinary divergence.
   if(current!==wanted&&current===r.localHash){await applyLocal(s,k,r.note,r.files,local,r.basis[0]||'local');return false}
   if(current!==wanted)await preserve(s,k,{n:r.note,hash:wanted,files:r.files,h:{rev:r.basis[0]||wanted}});
   await InkLocal32.ack(s,r.id,r.generation);s.c32q.delete(k);return null
  }
  if(current!==wanted&&current!==r.localHash){await preserve(s,k,{n:r.note,hash:wanted,files:r.files,h:{rev:r.basis[0]||wanted}});await InkLocal32.ack(s,r.id,r.generation);s.c32q.delete(k);return null}
  if(current!==wanted){await applyLocal(s,k,r.note,r.files,local,r.basis[0]||'local');return false}
  if(!await commit(s,k,local,r.note,heads,[r.files]))return false;await InkLocal32.ack(s,r.id,r.generation);s.c32q.delete(k);return true
 }
 async function decide(s,k,local,heads,out,identity,selected){
  const entry=notices.get(local.id);if(session()!==s||entry?.token!==identity||entry.k!==k||s.userHold||s.cfg.ReadOnly )stale();
  local=api.notes().find(n=>n.id===local.id&&!n.trash);if(!local)stale();const row=s.rows[k],n=inflate(project(local),row),hsh=await hash(n),basis=versions(s.currentHeads?.[k]||[]);if(json([k,hsh,row?.rev,(s.currentHeads?.[k]||[]).map(h=>h.rev)])!==identity)stale();
  const state=entry.peers.find(v=>v.h.rev===(out.merge?.rev||selected));if(!state)stale();let chosen=freeze(n);const all=descriptors([row?.files||[],state.files]);
  if(out.action==='restore')chosen=freeze(state.n);else if(out.action==='merge'){const plan=out.merge;if(!plan||!Array.isArray(plan.indices)||typeof plan.extra!=='string'||plan.extra.length>6000)stale();const blocks=state.n.doc.content||[],allowed=new Set(InkConflict31.rows(blocks,n.doc.content||[]).filter(t=>t.diff).map(t=>t.i));if(plan.indices.some((v,i,a)=>!allowed.has(v)||(i&&v<=a[i-1])))stale();chosen.doc.content.push(...plan.indices.map(i=>freeze(blocks[i])));if(plan.extra.trim())chosen.doc.content.push({type:'paragraph',attrs:{blockId:crypto.randomUUID()},content:[{type:'text',text:plan.extra.trim()}]});chosen.updated=Date.now()}else if(!['local','both'].includes(out.action))stale();
  api.validate(chosen.doc);check(s,local);const rec=await InkLocal32.put(s,{id:qid(k),kind:'resolve32',item:k,basis,localHash:hsh,note:chosen,files:all});
  s.c32q ||=new Map();s.c32q.set(k,rec);s.queued32=true;
  if(await hash(chosen)!==hsh)await applyLocal(s,k,chosen,all,local,state.h.rev);drop(local);refresh();return {ok:true}
 }
 async function before(s,k,local,heads){
  if(activeSession!==s)await start(s);
  const materialRecord=s.c32material?.get(k);if(materialRecord){await recoverMaterial(s,k,local,materialRecord)}
  const r=s.c32q?.get(k);if(r){const done=await replay(s,k,local,heads,r);if(done!==null)return done}
  const row=s.rows[k];if(!local&&!row&&heads.length>1&&heads.every(h=>!h.deleted)&&!s.cfg.ReadOnly){const {list}=await inspect(s,k,heads);const seed=[...list].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:1))[0];await receive(s,k,seed.h);return false}
  if(heads.length===1&&row?.rev&&!row.deleted&&row.rev!==heads[0].rev&&!s.cfg.ReadOnly){const head=heads[0];
   if(head.deleted&&local&&!local.trash){const n=inflate(project(local),row),hsh=await hash(n);if(hsh!==row.hash){await preserve(s,k,{n,hash:hsh,files:row.files||[],h:{rev:hsh},local});check(s,local);await receive(s,k,head,local);drop(local);return true}}
   if(!head.deleted&&(!local||local.trash)){const v=await read(s,k,head);await preserve(s,k,{...v,hash:await hash(v.n),h:head});check(s,local);
    if(api.notes().some(x=>x.id===row.id&&!x.trash))stale();const {Rev}=await call(s,'commit',{Item:k,Parents:[head.rev],Delete:true,Confirm:true,StrictHeads32:true});await remember(s,k,{id:row.id,deleted:true,rev:Rev});drop(local);return true}
  }
  if(heads.length===1&&row?.rev===heads[0].rev){drop(local);return null}
  // Mixed destructive DAGs stay a per-note explicit review; never synthesize a text comparison to a tombstone.
  if(local&&!local.trash&&heads.length>1&&heads.some(h=>h.deleted)&&heads.some(h=>!h.deleted)){
   const {list}=await inspect(s,k,heads),n=inflate(project(local),row),hsh=await hash(n),sem=InkMerge32.content(n);
   const peers=InkMerge32.candidates(list.filter(v=>v.sources.length&&InkMerge32.content(v.n)!==sem),s.device,hsh);
   if(!s.cfg.ReadOnly)for(const v of peers)await preserve(s,k,v);
   if(peers.length){notices.set(n.id,{s,k,peers,token:json([k,hsh,row?.rev,heads.map(h=>h.rev)])});s.forks32=notices.size;repaint()}else drop(local);
   return null
  }
  if(!local||local.trash||heads.some(h=>h.deleted)||!heads.length){drop(local);return null}
  const n=inflate(project(local),row),hsh=await hash(n),fork=heads.length>1||(!row||row.rev!==heads[0].rev&&hsh!==row.hash);
  if(!fork){drop(local);return null}if(s.cfg.ReadOnly)return null;
  const {list,base}=await inspect(s,k,heads);if(!list.length)return null;
  if(list.some(v=>!v.sources.length)&&list.some(v=>v.hash!==hsh)){for(const v of list)if(v.hash!==hsh)await preserve(s,k,v);notices.set(n.id,{s,k,peers:[],token:json([k,hsh,versions(heads),'unknown']),unverified:true});s.forks32=notices.size;s.c32cache.delete(k);repaint();return true}
  const sem=InkMerge32.content(n),peers=InkMerge32.candidates(list.filter(v=>InkMerge32.content(v.n)!==sem),s.device,hsh),all=list.map(v=>v.files),sameAll=list.every(v=>v.hash===hsh);
  if(sameAll){if(heads.length===1){drop(local);return null}return commit(s,k,local,[...list].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:1))[0].n,heads,all)}
  if(base&&(row?.rev||list.some(v=>v.hash===hsh))){const common=list.find(v=>v.h.rev===base)?.n||(await read(s,k,{rev:base})).n;const merged=InkMerge32.merge(common,[n,...list.map(v=>v.n)]);if(merged)return commit(s,k,local,merged,heads,all)}
  if(await localBranch(s,k,n,local,heads,row,hsh,list))return false;
  for(const v of list)if(v.hash!==hsh&&InkMerge32.content(v.n)!==sem)await preserve(s,k,v);
  if(!peers.length){const ordered=list.every(v=>InkMerge32.content(v.n)===sem)?[...list].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:1)):[];return commit(s,k,local,ordered[0]?.n||n,heads,all)}
  const token=json([k,hsh,row?.rev,heads.map(h=>h.rev)]);notices.set(n.id,{s,k,token,peers});s.forks32=notices.size;repaint();return true
 }
 function visible(s,k,local,token){const entry=notices.get(local.id);if(!entry||entry.s!==s||entry.k!==k||entry.token!==token)return [];return entry.peers}
 return {before,start,visible,decide,redraw}
}