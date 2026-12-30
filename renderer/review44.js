// Change review is scoped to this local vault and this verified device/session.
// Persist only receipts/identities; no credentials, document bodies or originals.
const InkReview44=(()=>{
 const prefs=new Map(),locks=new WeakMap(),panels=new WeakMap();
 const eligible=(s)=>!!s?.device&&!!s.scope&&s.firstConfirmed&&!s.cfg.ReadOnly&&!s.cfg.BackupID&&!s.cfg.ReviewID&&s.capability?.ConditionalWrites===true&&!s.downgraded&&!s.risk32&&!s.userHold&&!s.paused&&!s.pendingAdmin&&!s.disconnecting&&!s.leaving&&!s.closed31&&!s.stale31&&!s.rejoin38&&!s.remotePending29;
 const keyOf=id=>'removal-policy44:'+id;
 function policy(id,io){let p=prefs.get(id);if(!p){p={ready:false,on:false,writing:false};prefs.set(id,p);p.load=io(keyOf(id)).then(x=>{p.on=x===undefined||x===true;p.ready=x===undefined||typeof x==='boolean'},()=>{});}return p}
 function mount(anchor,local,io,wake){
  if(!local)return;const p=policy(local,io);let ui=panels.get(anchor);
  if(!ui){const box=document.createElement('div'),label=document.createElement('label'),cb=document.createElement('input'),hint=document.createElement('small');const state=document.createElement('span');state.className='ink-review44-state';state.setAttribute('aria-live','polite');cb.type='checkbox';cb.setAttribute('role','switch');box.className='ink-review44';label.append(cb,document.createTextNode('自动同步删除与移除（推荐）'));label.append(state);hint.textContent='仅本机此库。仅自动处理有可恢复历史的普通删除、原件引用和空文件夹；关闭后逐项核对。批量、冲突或无法核实的更改始终保留。';box.append(label,hint);anchor.after(box);ui={cb,state,box,local:null};panels.set(anchor,ui)}
  const sync=()=>{ui.cb.checked=p.writing?p.next:p.on;ui.cb.disabled=!p.ready||p.writing;ui.cb.setAttribute('aria-checked',String(ui.cb.checked));ui.state.textContent=p.writing?'保存中':!p.ready?'尚未读取':p.on?'已开启':'已关闭'};if(ui.local!==local){ui.local=local;void p.load.then(()=>{if(ui.local===local){sync()}})}
  sync();
  ui.cb.onchange=async e=>{if(!e.isTrusted||!p.ready||p.writing||ui.local!==local)return;
    const val=ui.cb.checked;p.next=val;p.writing=true;sync();try{await io(keyOf(local),val);p.on=val;wake()}catch{InkAsync31.toast('未保存此设置，保留原策略。',true)}finally{p.writing=false;if(ui.local===local){sync()}}};
 }
 let bind;
 function setup(local,io,wake){bind={local,io,wake}}
 function draw(anchor){if(bind)mount(anchor,bind.local(),bind.io,bind.wake)}
 const z=s=>s.review44||=( {req:new Map(),observed:new Map(),holds:{},heads:null,acks:new Map(),stale:new Set(),rev:new Map(),denied:new Map(),examined:new Set(),extraPass:new Map()} );
 const group=(s,reg,name,k,legacy)=>reg?.folderTrash?.some(g=>g.root===name&&g.folders?.length===1&&!g.ids?.length&&g.folders[0]===name&&g.folderIdentities?.length===1&&g.folderIdentities[0].path===name&&(g.folderIdentities[0].id===k||(!g.folderIdentities[0].id&&g.folderIdentities[0].origin===name&&legacy===k)));
 const removal=(r,n,files)=>{if(!r?.rev||r.deleted||!n)return false;if(n.trash)return true;if(!r.files?.length)return false;const refs=files(n,r);return r.files.some(f=>!refs.has(f.ID))};
 async function plan(s,heads,local,folders,api,io,files){
   const t=z(s),p=policy(s.cfg.Local,io);await p.load;
   if(!t.loaded){t.holds=await io(s.scope+':bulk44')||{};t.loaded=true}
   t.acks.clear();t.stale.clear();t.rev.clear();t.examined.clear();const intents=s.reviewRows44||[];for(const x of intents)if(x.kind==='decision44'&&!t.req.has(x.item))t.req.set(x.item,x);for(const [k,v] of t.req)if((v.base&&v.base!==s.rows[k]?.rev)||!Object.hasOwn(heads,k)&&!local.has(k)&&!Object.hasOwn(s.rows,k))t.stale.add(k);
   t.heads=new Map(Object.entries(heads).map(([k,hs])=>[k,hs.map(h=>h.rev).sort()]));
   t.incomplete=false;t.serial=InkLocal32.serial(api);
   const changes=[],old=JSON.stringify(t.holds);
   for(const [k,r] of Object.entries(s.rows)){
    if(t.holds[k]!==undefined&&t.holds[k]!==r.rev)delete t.holds[k];
    if(!r.rev||r.deleted)continue;const n=local.get(k),hs=heads[k]||[];
    // A changed incoming note which previously had originals may remove references. Until its body is read, count it conservatively in the batch gate.
    if((hs.length===1&&hs[0].rev!==r.rev&&(hs[0].deleted||r.files?.length))|| (r.kind==='folder'?!folders.has(k):!n||removal(r,n,files)))changes.push([k,r.rev]);
   }
   if(changes.length>3||changes.length>Math.max(2,Object.keys(s.rows).length*.3))for(const [k,rev] of changes)t.holds[k]=rev;
   if(JSON.stringify(t.holds)!==old)await io(s.scope+':bulk44',t.holds);
 }
 function can(s,k,heads,row){const t=z(s),p=prefs.get(s.cfg.Local);
  return eligible(s)&&p?.ready&&p.on&&!p.writing&&t.denied.get(k)!==row?.rev&&!t.holds[k]&&!t.req.has(k)&&!s.c32q?.has(k)&&!s.c32material?.has(k)&&!row?.pending?.length&&row?.rev&&!row.deleted&&heads.length===1}
 function accepted(s,k,token){const t=z(s),v=t.req.get(k);if(!v||t.stale.has(k))return '';t.examined.add(v.generation);
  if(v.token!==token||Date.now()-v.at>86400000||v.at>Date.now()+60000){t.stale.add(k);return ''}
  t.rev.set(k,s.rows[k]?.rev);return v.action}
 function record(s,k,row){const t=z(s);seen(s,k,row,true);if(t.heads&&row.rev&&(!t.heads.has(k)||t.heads.get(k).length<=1))t.heads.set(k,[row.rev]);
  if(t.rev.has(k)&&row.rev&&t.req.has(k))t.acks.set(k,t.req.get(k))}
 function seen(s,k,row,clean){if(clean&&row?.rev&&row.files?.length&&!row.deleted&&!row.pending?.length)z(s).observed.set(k,row.rev)}
 function refOK(s,k,row,heads,missing){return missing.length>0&&missing.length<=2&&missing.every(f=>Number.isSafeInteger(f.Size)&&f.Size>=0)&&missing.reduce((n,f)=>n+f.Size,0)<=8*1024*1024&&can(s,k,heads,row)&&heads[0].rev===row.rev&&z(s).observed.get(k)===row.rev}
 const hash44=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,'0')).join('');
 async function basis(s,digest=hash44){const items=[...z(s).heads].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([ID,Heads])=>({ID,Heads}));return digest(JSON.stringify({Vault:s.cfg.Vault,Items:items.length?items:null}))}
 function folderSafe(s,k,name,hs,reg,api,warns){const t=z(s);if(!t.heads||t.incomplete||s.remotePending29||warns.some(w=>w.k!==k&&!w.actions?.some(a=>a.action==='folderDelete'))||!api.ready()||t.serial===null||t.serial!==InkLocal32.serial(api)||api.folders().includes(name))return false;
  for(const [id,revs] of t.heads){const row=s.rows[id];if(revs.length!==1||!row||row.rev!==revs[0])return false;if(id!==k&&!row.deleted){const path=row.kind==='folder'?row.name:row.folder;if(typeof path!=='string'||path===name||path.startsWith(name+'/'))return false}}return true}
 const supported=(a,row)=>['folderDelete','folderCancel','folderAccept','toTrash44','acceptPeer44','delete','replace'].includes(a)||a==='restore'&&row?.actions?.some(x=>['replace','delete'].includes(x.action));
 async function enqueue(s,k,a,label,paint,kick,row){
  if(!supported(a.action,row))return InkAsync31.enqueue(s,k,a,label,paint,kick,row);
  const t=z(s),map=locks.get(s)||new Set;locks.set(s,map);
  if(!s?.device||!s.scope||s.cfg.ReadOnly||s.userHold||s.paused||s.risk32||s.closed31||s.stale31||s.disconnecting||s.leaving||s.pendingAdmin||map.has(k)||t.req.has(k)||!row.actions.some(v=>a===v))return {ok:false,message:'尚不能确认本项；请先核对状态。'};
  map.add(k);try{const v=await InkLocal32.put(s,{kind:'decision44',id:'decision44:'+k,item:k,base:s.rows[k]?.rev,token:a.token,action:a.action});t.req.set(k,v);paint();InkAsync31.toast('确认已保存在本机，等待后台核验；尚未宣布远端完成。');kick();return {ok:true}}catch{return {ok:false,message:'未能保存本次确认，未提交。'}}finally{map.delete(k)}
 }
 function row(s,w,b){const t=s&&z(s);if(!t?.req.has(w.k))return;b.disabled=true;b.title='决定已保存，正在等待版本核验';if(t.req.get(w.k).action===w.actions?.find(a=>a.text===b.textContent)?.action)b.textContent='已排队 · 待核验'}
 async function finish(s,valid,warnings){
  if(!valid||s.userHold||!s.review44)return;const t=z(s);
  const entries=new Map(t.acks);for(const k of t.stale)entries.set(k,t.req.get(k));
  for(const [k,v] of entries){if(!v||!t.stale.has(k)&&warnings.some(w=>w.k===k))continue;if(await InkLocal32.ack(s,v.id,v.generation)){t.extraPass.delete(v.generation);if(t.req.get(k)?.generation===v.generation)t.req.delete(k);if(t.stale.has(k))InkAsync31.toast('版本已变化，原确认已失效；请以最新状态为准。',true)}}
  if(entries.size&&!t.req.size&&!s.wake32&&!s.backoff32){const left=await InkLocal32.list(s);if(!left.length&&!s.wake32&&!s.backoff32&&!t.req.size)s.queued32=false}

 }
 // Incoming reference removals also obey opt-out. An unchanged one-parent note may adopt a peer
 // version automatically only after reading the historical body and verifying bounded original objects.
 async function peer(s,k,n,hs,row,hash,action,read,receive,has,ask,check){
  if(!n||n.trash||!row?.files?.length||row.deleted||hs.length!==1||hs[0].deleted||row.rev===hs[0].rev)return false;
  const h=hs[0],v=await read(h),missing=row.files.filter(f=>!v.files.some(x=>x.ID===f.ID));if(!missing.length)return false;
  const regular=h.parents?.length===1&&h.parents[0]===row.rev&&hash===row.hash&&!row.pending?.length;
  if(!regular){if(!action){ask('远端移除引用与本机版本不同；双方版本已保留',[['保留本机及对端副本','both44']]);return true}
   if(action==='both44')return 'conflict';return false}
  let approved=action==='acceptPeer44';
  if(!approved&&can(s,k,hs,row)&&missing.length<=2&&missing.reduce((total,f)=>total+f.Size,0)<=8*1024*1024&&missing.every(f=>Array.isArray(f.Parts)&&f.Parts.length<=8)){
   const history=await read({rev:row.rev});approved=missing.every(f=>history.files.some(p=>p.ID===f.ID&&p.Size===f.Size&&JSON.stringify(p.Parts)===JSON.stringify(f.Parts)));
   if(approved)for(const f of missing){for(const r of f.Parts){const got=await has(r,f.Size);if(got.Missing){approved=false;break}}if(!approved)break}
  }
  if(action!=='acceptPeer44'&&!can(s,k,hs,row))approved=false;if(!approved){ask('对端已移除原件引用，等待核对',[['采用对端引用更改','acceptPeer44']]);return true}
  check();await receive(h);return true
 }
 function refused(s,k,e,warn){if(e?.kind!=='item-review44')return false;const t=z(s);t.denied.set(k,s.rows[k]?.rev);if(t.req.has(k))t.stale.add(k);warn(k,'远端内容、原件或目录已变化；未确认移除，下轮按最新版本核对。');return true}
 async function end(s,valid,w){try{await finish(s,valid,w)}catch{if(valid)InkAsync31.toast('未能清理本机决定回执。将核对原版本，不重复写入。',true)}}
 // A second tap may land after its item was visited but before the previous round returns.
 // Request a fresh batched continuation, not a long idle timer. Do not spin on blocked items or retry unknown writes.
 function drain(s){if(!s?.review44||s.paused||s.userHold||s.pendingAdmin||s.closed31||s.stale31||s.disconnecting||s.holdForLink)return false;
  const t=z(s);let need=false;for(const v of t.req.values()){const n=t.extraPass.get(v.generation)||0;if(!t.examined.has(v.generation)&&n<2){need=true;t.extraPass.set(v.generation,n+1)}}return need}
 // Keep a second independent confirm button mounted across progress paints; its old
 // token is not authority until the fresh worker has checked it. Do not freeze conflict controls.
 const views=new WeakMap;
 const ordinary=w=>!w.compare&&w.actions?.length&&w.actions.every(a=>supported(a.action,w));
 function holdRows(s,ws){z(s).lastRows=ws.filter(ordinary).map(w=>({w,rev:s.rows[w.k]?.rev}))}
 function listUI(list,s,ws,busy){let v=views.get(list);if(!v||v.s!==s){list.replaceChildren();v={s,map:new Map()};views.set(list,v)}
  const rows=[...ws],seen=new Set(rows.map(w=>w.k)),alive=new Set,stamp=new Map;
  if(busy&&s)for(const {w,rev} of z(s).lastRows||[]){if(!seen.has(w.k)&&s.rows[w.k]?.rev===rev){rows.push(w);seen.add(w.k)}}
  const reuse=w=>{alive.add(w.k);const old=v.map.get(w.k);if(ordinary(w)&&s){const tag=JSON.stringify([w.label,w.actions,s.problem31,s.userHold,s.closed31,s.stale31,s.risk32,s.paused,s.pendingAdmin,z(s).req.get(w.k)?.generation]);stamp.set(w.k,tag);if(old?.tag===tag&&old.el.parentElement===list)return true}return false};
  const add=(w,el)=>{const old=v.map.get(w.k);if(old?.el.parentElement===list)old.el.replaceWith(el);else list.append(el);v.map.set(w.k,{el,tag:stamp.get(w.k)})};
  const done=()=>{for(const [k,vv] of v.map)if(!alive.has(k)){vv.el.remove();v.map.delete(k)}};
  return {rows,reuse,add,done}
 }
 return {listUI,holdRows,drain,peer,setup,draw,plan,can,refOK,folderSafe,group,basis,record,seen,accepted,enqueue,row,finish,end,refused,z}
})()
