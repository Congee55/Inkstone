const InkMerge32=(()=>{
 const eq=(a,b)=>normal(a)===normal(b),normal=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const ambiguous=Symbol('ambiguous'), choose=(b,vs)=>{const changed=vs.filter(v=>!eq(b,v));return changed.every(x=>eq(changed[0],x))?(changed.length?changed[0]:b):ambiguous};
 const blockId=b=>b?.attrs?.blockId;
 function doc(base,vs){let whole=choose(base,vs);if(whole!==ambiguous)return whole;
  if(![base,...vs].every(d=>d?.type==='doc'&&Array.isArray(d.content)))return ambiguous;
  const hdr=d=>Object.fromEntries(Object.entries(d).filter(([k])=>k!=='content'));const header=choose(hdr(base),vs.map(hdr));if(header===ambiguous)return ambiguous;
  // Stable editor IDs first. Legacy paragraphs with no ID are aligned only when neighbouring
  // unique unchanged anchors bound exactly one old and one new block of the same type.
  const keys=d=>d.content.map(b=>blockId(b)?'id:'+blockId(b):'legacy:'+normal(b));
  const bkeys=keys(base),vkeys=vs.map(keys);if(bkeys.length>10000||vkeys.some(k=>k.length>10000))return ambiguous;
  if([bkeys,...vkeys].some(q=>new Set(q).size!==q.length))return ambiguous;
  const pos=new Map(bkeys.map((k,i)=>[k,i]));
  for(let j=0;j<vkeys.length;j++){const a=vkeys[j],have=new Set(a),missing=bkeys.some(k=>k.startsWith('legacy:')&&!have.has(k));if(!missing)continue;
   const anchors=[[-1,-1],...a.flatMap((k,i)=>pos.has(k)?[[pos.get(k),i]]:[]),[bkeys.length,a.length]];
   for(let x=1;x<anchors.length;x++){const [lo,vo]=anchors[x-1],[hi,vi]=anchors[x];if(hi<=lo)return ambiguous;
    const nb=hi-lo-1,nv=vi-vo-1;if(!nb||!nv)continue;
    if(nb===1&&nv===1&&bkeys[lo+1].startsWith('legacy:')&&a[vo+1].startsWith('legacy:')&&base.content[lo+1].type===vs[j].content[vo+1].type)a[vo+1]=bkeys[lo+1];
    else if(bkeys.slice(lo+1,hi).some(k=>k.startsWith('legacy:')))return ambiguous
   }
  }
  const bm=new Map(bkeys.map((k,i)=>[k,base.content[i]])),vm=vkeys.map((a,j)=>new Map(a.map((k,i)=>[k,vs[j].content[i]])));
  const result=new Map();for(const k of new Set([ ...bm.keys(), ...vm.flatMap(m=>[...m.keys()]) ])){let v=choose(bm.get(k),vm.map(m=>m.get(k)));if(v===ambiguous)return ambiguous;if(v!==undefined)result.set(k,v)}
  // Take an explicit reorder only when every reordered branch agrees. Additions keep their actual anchors.
  const bk=bkeys.filter(k=>result.has(k)),bset=new Set(bk);
  const changedOrder=vkeys.map(a=>a.filter(k=>bset.has(k))).filter(a=>{const present=new Set(a);return !eq(a,bk.filter(k=>present.has(k)))});
  if(changedOrder.some(a=>a.length!==bk.length||!eq(a,changedOrder[0])))return ambiguous;
  const order=changedOrder[0]||bk, next=new Map(order.map((k,i)=>[k,order[i+1]])),edges=new Map([...result.keys()].map(k=>[k,new Set()])),deg=new Map([...result.keys()].map(k=>[k,0]));
  function edge(a,b){if(a&&b&&!edges.get(a).has(b)){edges.get(a).add(b);deg.set(b,deg.get(b)+1)}}
  for(const k of order)edge(k,next.get(k));for(const a of vkeys){let prev;for (const k of a.filter(k=>result.has(k))){if(!bset.has(k)||!bset.has(prev))edge(prev,k);prev=k}}
  // Stable lexical tie-break for concurrent insertions with identical anchors.
  let ready=[...result.keys()].filter(k=>!deg.get(k)).sort().reverse(),out=[];while(ready.length){const k=ready.pop();out.push(result.get(k));for(const v of edges.get(k)){deg.set(v,deg.get(v)-1);if(!deg.get(v)){ready.push(v);ready.sort().reverse()}}}
  return out.length===result.size?{...header,content:out}:ambiguous
 }
 function merge(b,vs){if(!b||!vs.length||vs.some(n=>n.id!==b.id))return null;const out={};for(const k of new Set([...Object.keys(b),...vs.flatMap(Object.keys)])){
  const value=k==='doc'?doc(b.doc,vs.map(n=>n.doc)):k==='updated'?Math.max(...vs.map(n=>n.updated)):choose(b[k],vs.map(n=>n[k]));if(value===ambiguous)return null;if(value!==undefined)out[k]=value
 }return structuredClone(out)}
 function candidates(states,device,localHash){const unique=new Map();for(const v of states){if(v.hash===localHash||v.own||device&&v.sources.includes(device))continue;
  const old=unique.get(v.hash);if(!old||v.n.updated>old.n.updated||v.n.updated===old.n.updated&&v.h.rev<old.h.rev)unique.set(v.hash,v)}
  return [...unique.values()].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:a.h.rev>b.h.rev?1:0))}
 // C36: keep schema and rich content; discard only known transport/identity attributes.
 const technical=new Set(['createdAt','updatedAt','originDeviceId','deviceId','updated','revision','variant35','source35','sourceTime35']);
 function cloneNode(node,semantic=false){return visit(structuredClone(node));function visit(b){if(!b||typeof b!=='object'||Array.isArray(b)||typeof b.type!=='string')throw Error('无效的正文节点。');
  const x={...b};for(const k of technical)delete x[k];if(b.attrs){const a={...b.attrs};for(const k of technical)a[k]!==undefined&&delete a[k];if(semantic){delete a.blockId;if(b.type==='attachment'||b.type==='image')delete a.attachmentUuid}
   if(Object.keys(a).length)x.attrs=a;else delete x.attrs}
  if(b.content!==undefined){if(!Array.isArray(b.content))throw Error('无效的正文结构。');x.content=b.content.map(visit)}
  return x
 }}
 // Semantic projection only: do not call this on the stored/committed raw doc.
 // Ordinary collapsible HTML whitespace, NUL, ZWSP and BOM are editor padding
 // only in unmarked plain text of terminal top-level paragraphs. Layout spaces
 // (e.g. NBSP), bidi/joining characters, hard breaks and all structure survive.
 const padding36=/^[\t\n\f\r \u0000\u200b\ufeff]*$/u;
 function plain36(b,allowed){return Object.keys(b).every(k=>allowed.includes(k))&&(!b.attrs||Object.values(b.attrs).every(v=>v===null))&&(!b.marks||Array.isArray(b.marks)&&b.marks.length===0)}
 function placeholder(b){return b?.type==='paragraph'&&plain36(b,['type','content','attrs','marks'])&&(!b.content||b.content.every(t=>t.type==='text'&&plain36(t,['type','text','attrs','marks'])&&typeof t.text==='string'&&padding36.test(t.text)))}
 function content(n){if(!n||n.trash||n.deleted||n.doc?.type!=='doc'||!Array.isArray(n.doc.content))throw Error('无法核对正文。');
  const doc=cloneNode(n.doc,true);while(doc.content.length&&placeholder(doc.content.at(-1)))doc.content.pop();
  const days=n.doc.content.map((b,i)=>b.type==='heading'&&/^b-journal-day-\d{4}-\d{2}-\d{2}$/.test(b.attrs?.blockId)?[i,b.attrs.blockId]:null).filter(Boolean);
  return normal({title:n.title,folder:n.folder,tags:n.tags,star:n.star,doc,days,dailyDate:days.length?undefined:n.dailyDate,choices:n.metaChoices35})
 }

 return {merge,candidates,content,cloneNode}
})();
// SPDX-License-Identifier: GPL-3.0-only
// Block identity and origin are not an authorization or proof of authorship.
const InkIdentity35=(()=>{
 const bytes=()=>crypto.getRandomValues(new Uint8Array(16)),hex=a=>Array.from(a,x=>x.toString(16).padStart(2,'0')).join('');
 function block(){const a=bytes();let t=Date.now();for(let i=5;i>=0;i--){a[i]=t%256;t=Math.floor(t/256)}a[6]=0x70|(a[6]&15);a[8]=0x80|(a[8]&63);const h=hex(a);return 'b-'+[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-')}
 const make=block;
 function freshDoc(d){const doc=structuredClone(d);const walk=n=>{if(!n||n.type==='text'||n.type==='hardBreak')return;if(n.type!=='doc'&&['paragraph','heading','table','tableRow','tableCell','tableHeader','codeBlock','foldBlock','foldTitle','image','attachment','taskItem','listItem','blockquote','bulletList','orderedList','taskList','horizontalRule'].includes(n.type)&&!n.attrs?.blockId){const id=make();n.attrs={...n.attrs,blockId:id}}n.content?.forEach(walk)};walk(doc);return doc}
 return {make,freshDoc}
})();
function safePlace35(x){try{const u=new URL(x);return u.protocol+"//"+u.host+u.pathname}catch{return "所选独立目录"}}
// SPDX-License-Identifier: GPL-3.0-only
let activeDialog35=null;
function confirm35(body,cold=false){
 if(activeDialog35||document.hidden)return Promise.resolve(false);
 const owner=document.querySelector('dialog[open]'),focus=document.activeElement;
 return new Promise(resolve=>{
  const d=document.createElement('dialog');activeDialog35=d;d.className='ink-confirm35';
  const h=document.createElement('h3'),p=document.createElement('p'),row=document.createElement('footer'),cancel=document.createElement('button'),ok=document.createElement('button');
  h.id='ink-confirm35-title';h.textContent=cold?'开启退出后后台同步？':'请确认此操作';d.setAttribute('aria-labelledby',h.id);
  p.textContent=cold?'允许应用退出后继续发布本机已保存的纯文字正文（不含草稿、删除或冲突覆盖）。专用凭据将加密保存在本机，可随时在「断开连接」中清除。':String(body);
  cancel.type=ok.type='button';cancel.textContent='取消';ok.textContent=cold?'确认授权':'确认';ok.className='primary';row.append(cancel,ok);d.append(h,p,row);(focus?.closest?.('.c34-policy,.s28-sync,.ink-unified,.s27-form')||owner||document.body).append(d);
  // Top-layer dialogs keep the launcher's accent, including custom palettes.
  if(focus){const cs=getComputedStyle(focus);for(const [k,alt] of [['--accent','--brand'],['--accent-soft','--brand-soft'],['--ring','--brand-ring']]){const value=cs.getPropertyValue(k).trim()||cs.getPropertyValue(alt).trim();if(value)d.style.setProperty(k,value)}}
  let ended=false;const finish=v=>{if(ended)return;ended=true;mo.disconnect();document.removeEventListener('visibilitychange',off);activeDialog35=null;if(d.open)d.close();d.remove();if(focus?.isConnected)focus.focus({preventScroll:true});resolve(!!v)};
  const valid=()=>!document.hidden&&(!owner||owner.isConnected&&owner.open)&&(!focus||focus.isConnected);
  const off=()=>{if(!valid())finish(false)};const mo=new MutationObserver(off);mo.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});document.addEventListener('visibilitychange',off);
  ok.onclick=e=>{if(e.isTrusted)finish(valid())};cancel.onclick=()=>finish(false);d.oncancel=e=>{e.preventDefault();finish(false)};d.onclose=()=>finish(false);
  try{d.showModal();cancel.focus()}catch{finish(false)}
 })
}
// SPDX-License-Identifier: GPL-3.0-only
// A lineage receipt does not delete anything or grant permission. The archived
// source UUID/revision, attachment references and its native version history
// remain intact. A source is hidden only after BOTH bodies have been verified
// in their own item DAG and the canonical month's head has been acknowledged.
const InkLineage35=(()=>{
 const validID=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(x);
 function date(x){if(typeof x!=='string'||!/^\d{4}-\d\d-\d\d$/.test(x))return '';const t=new Date(x+'T00:00:00Z');return Number.isFinite(t.getTime())&&t.toISOString().startsWith(x)?x:''}
 function records(x){if(!Array.isArray(x)||x.length>4096)return [];const out=new Map;for(const r of x){if(!r||!validID(r.id)||typeof r.rev!=='string'||!/^[a-f0-9]{64}$/.test(r.rev)||typeof r.hash!=='string'||!/^[a-f0-9]{64}$/.test(r.hash))return [];out.set(r.id+'/'+r.rev,{id:r.id,rev:r.rev,hash:r.hash})}return [...out.keys()].sort().map(k=>out.get(k))}
 function month(n){const ds=(n?.doc?.content||[]).filter(b=>b.type==='heading'&&b.attrs?.blockId?.startsWith('b-journal-day-')).map(b=>date(b.attrs.blockId.slice(14)));if(!ds.length&&date(n?.dailyDate))ds.push(n.dailyDate);return ds.length&&ds[0]&&ds.every(d=>d&&d.slice(0,7)===ds[0].slice(0,7))?ds[0].slice(0,7):''}
 function key(n){const m=month(n);return m?'journal-month-'+m:''}
 const table=new Map;let epoch=0;
 function cache(v){let c=table.get(v);if(!c){c=new Map;try{const rows=JSON.parse(localStorage.getItem('inkstone.lineage35/'+v)||'[]');if(Array.isArray(rows)&&rows.length<=8192)for(const a of rows){if(a&&validID(a.id)&&validID(a.to))c.set(a.id,a)}}catch{};table.set(v,c)}return c}
 function bind(v,n,to,rev,hash){const c=cache(v);const r={id:n.id,to,rev,hash,native:n.revision||0,updated:n.updated};if(JSON.stringify(r)===JSON.stringify(c.get(n.id)))return false;if(c.size>=8192&&!c.has(n.id))return false;c.set(n.id,r);epoch++;try{localStorage.setItem('inkstone.lineage35/'+v,JSON.stringify([...c.values()]))}catch{}return true}
 function redirect(v,all,n){if(!n||!v)return null;const r=cache(v).get(n.id);if(!r||r.native!==(n.revision||0)||r.updated!==n.updated||key(n)!==r.to)return null;const target=all.find(a=>a.id===r.to);if(!target||key(target)!==r.to||!target.lineage35?.some(a=>a.id===n.id&&a.hash===r.hash&&a.rev===r.rev))return null;return target}
 function canonical(n,id,meta){const out=structuredClone(n);out.id=id;delete out.dailyDate;delete out.lineage35;if(date(n.dailyDate)&&!(out.doc.content||[]).some(b=>b.type==='heading'&&b.attrs?.blockId?.startsWith('b-journal-day-')))out.doc.content=[{type:'heading',attrs:{level:2,blockId:'b-journal-day-'+n.dailyDate},content:[{type:'text',text:n.dailyDate}]},...(out.doc.content||[])];for(const k of ['title','folder','tags','star','schemaVersion'])out[k]=structuredClone(meta[k]);return out}
 async function reconcile(A,s,heads){
  const {api,project,inflate,hash,key:remoteKey,read,track,merge,check}=A;
  if(!s||s.cfg.ReadOnly||s.userHold||s.paused||s.pendingAdmin||s.forks32||s.c32material?.size||s.c32q?.size||!api.ready())return false;
  const all=api.notes(), groups=new Map;for(const n of all){if(n.trash)continue;const id=key(n);if(!id)continue;if(!groups.has(id))groups.set(id,[]);groups.get(id).push(structuredClone(n))}
  // At most one mutation per pass. Each independent old UUID remains a valid
  // recoverable revision graph; no unverified tombstone is generated.
  for(const id of [...groups.keys()].sort()){
   const group=groups.get(id),existing=structuredClone(all.find(n=>n.id===id));if(existing&&(existing.trash||key(existing)!==id))continue;
   const sources=group.filter(n=>n.id!==id).sort((a,b)=>a.id<b.id?-1:1);if(!sources.length)continue;
   async function verified(n){const k=await remoteKey(s.cfg.Vault,n.id),row=s.rows[k],hh=heads[k];if(!row?.rev||row.deleted||row.pending?.length||hh?.length!==1||hh[0].deleted||hh[0].rev!==row.rev)return null;
    const body=inflate(project(n),row),finger=await hash(body);if(finger!==row.hash)return null;return {n,body,k,rev:row.rev,hash:finger,files:row.files||[]}}
   const owner=existing?await verified(existing):null;if(existing&&!owner)continue;
   const src=sources[0],receipts=records(owner?.body.lineage35),pending=[];
   for(const n of sources){const item=await verified(n);if(!item)continue;
    if(owner&&receipts.some(r=>r.id===n.id&&r.rev===item.rev&&r.hash===item.hash)){
     check(s,n);check(s,existing);bind(s.cfg.Local,n,id,item.rev,item.hash)
    }else pending.push(item)
   }
   if(!pending.length)continue;
   const part=pending[0],next=records([...receipts,{id:part.n.id,rev:part.rev,hash:part.hash}]);if(!next.length)continue;
   const meta=owner?.body||{...part.body,title:id.slice(-7)},rhs=canonical(part.body,id,meta),lhs=owner?canonical(owner.body,id,meta):null;
   let old=null;
   if(owner){const history=receipts.filter(r=>r.id===part.n.id).slice(-10);for(const r of history){const info=await read(s,part.k,{rev:part.rev},[part.rev,r.rev]);if(info.peer?.Base!==r.rev)continue;const ancestor=await read(s,part.k,{rev:r.rev});if(await hash(ancestor.n)===r.hash){old=canonical(ancestor.n,id,meta);break}}}
   let out=lhs?merge(old,[lhs,rhs],[{device:owner?.body.doc?.content?.[0]?.attrs?.originDeviceId||''},{device:part.body.doc?.content?.[0]?.attrs?.originDeviceId||''}]):rhs;
   if(!out)continue;out.lineage35=next;
   // Metadata differences are not used to identify notes. Keep the canonical
   // folder/title; preserve all original metadata on its unchanged source.
   out.tags=[...new Set([...(lhs?.tags||[]),...rhs.tags,...part.body.tags])].sort();out.star=!!(lhs?.star||part.body.star);
   api.validate(out.doc);check(s,part.n);check(s,existing);if(!existing&&api.notes().some(n=>n.id===id))continue;
   await track(s,()=>api.apply({...out,trash:false,versions:[],revision:existing?.revision||0},existing?'replace':'add'));s.full31=false;s.stableSerial32=null;return true
  }return false
 }
 function fields(n){const ext={};if(key(n)&&n?.metaChoices35){const h={};for(const k of ['title','folder']){const x=n.metaChoices35[k];if(Array.isArray(x)&&x.length&&x.length<=64&&x.every(v=>typeof v==='string'&&v.length<=1024))h[k]=[...new Set(x)].sort()}if(Object.keys(h).length)ext.metaChoices35=h}if(date(n?.dailyDate))ext.dailyDate=n.dailyDate;if(n?.id===key(n)&&n?.lineage35){const r=records(n.lineage35);if(r.length)ext.lineage35=r}return ext}
 return {records,date,key,fields,redirect,reconcile,epoch:()=>epoch}
})();
// SPDX-License-Identifier: GPL-3.0-only
// Only immutable body reads overlap. A parent proof, approval, application or
// publication always goes through the existing serialized path. No timers.
const InkRead35=(()=>{
 const plans=new WeakMap,keys=new WeakMap;
 async function key(s,id,make){let k=keys.get(s);if(!k){k=new Map;keys.set(s,k)}if(k.has(id))return k.get(id);const v=await make(s.cfg.Vault,id);if(k.size<20000)k.set(id,v);return v}
 function start(s){stop(s);plans.set(s,{cache:new Map,seen:new Set})}
 function stop(s){const p=plans.get(s);if(p){p.cache.clear();plans.delete(s)}}
 function fill(s,order,i,heads,local,valid,read){
  const p=plans.get(s);if(!p||!valid()||s.userHold||s.paused||s.risk32||s.choice||s.cfg.ReadOnly)return;
  for(const k of order.slice(i,i+3)){const hh=heads[k],row=s.rows[k];
   // Only absent local items. No speculative media or comparison/fork reads.
   if(!valid()||p.cache.size>=3||local.has(k)||row?.pending?.length||hh?.length!==1||hh[0].kind!=='note'||hh[0].deleted)continue;
   const h=hh[0],t=k+'/'+h.rev;if(p.seen.has(t))continue;p.seen.add(t);
   p.cache.set(t,Promise.resolve().then(()=>{if(plans.get(s)!==p||!valid()||s.paused||s.userHold)throw Error('已停止预取');return read(s,k,h)}).then(v=>({v}),e=>({e})))
  }
 }
 function take(s,k,rev){const p=plans.get(s),t=k+'/'+rev,f=p?.cache.get(t);if(f)p.cache.delete(t);return f}
 return {key,start,stop,fill,take}
})();
// SPDX-License-Identifier: GPL-3.0-only
// Trusted save ID lists are a performance hint, never proof of unchanged data.
// Cache only a previously hash-matched canonical body and exact observed heads.
// The normal deletion/folder safety gate always inspects the complete inventory.
const InkDirty35=(()=>{
 const seen=new WeakMap,limit=6<<20;
 const state=s=>{let x=seen.get(s);if(!x){x={rows:new Map,bytes:0};seen.set(s,x)}return x};
 async function hash(s,k,n,row,heads,token,fn){
  if(!n)return '';const st=state(s),r=st.rows.get(k),ok=row?.rev&&row.hash&&!row.deleted&&!row.pending?.length&&heads?.length===1&&!heads[0].deleted&&heads[0].rev===row.rev;
  const hint=s.dirtyBatch35;const eligible=ok&&hint instanceof Set&&!hint.has(n.id)&&!s.requests?.size&&!s.c32material?.size&&!s.c32q?.size&&!s.forks32&&!s.risk32&&!s.choice&&!s.nextChoice;
  const body=ok?token(n):'';if(eligible&&r?.rev===row.rev&&r.hash===row.hash&&r.body===body)return r.hash;
  const hash=await fn(n);if(r){st.bytes-=2*r.body.length;st.rows.delete(k)}
  if(ok&&hash===row.hash&&body.length<=256*1024&&st.bytes+2*body.length<=limit&&st.rows.size<8192){st.rows.set(k,{rev:row.rev,hash,body});st.bytes+=2*body.length}return hash
 }
 return {hash}
})();
// SPDX-License-Identifier: GPL-3.0-only
// One timing state for each verified session. Scheduling never grants an authorization.
const InkPulse33=(()=>{
 const sessions=new WeakMap(),ts=()=>performance.now(),info=s=>{let t=sessions.get(s);if(!t){t={end:-Infinity,due:0,save:0,streak:0,heads:null,changed:true,dirty:null};sessions.set(s,t)}return t};
 const empty=s=>s?.risk32||s?.paused||s?.userHold||s?.disconnecting||s?.leaving||s?.pendingAdmin;
 const hidden=()=>globalThis.__inkWindowHidden33===true||document.visibilityState==='hidden'||document.hidden;
 const compact=h=>JSON.stringify(Object.entries(h||{}).map(([k,v])=>[k,(v||[]).map(x=>x.rev||x.ID||'').sort()]).sort((a,b)=>a[0].localeCompare(b[0])));
 function heads(s,h){const t=info(s),v=compact(h);t.changed=t.heads!==v;t.heads=v;if(t.changed){t.streak=0;s.quiet33=false}}
 function save(s,ids){const t=info(s);t.streak=0;t.save=ts()+2500;if(!Array.isArray(ids)||!ids.length)t.dirty=false;else if(t.dirty!==false){t.dirty||=new Set();for(const id of ids)if(typeof id==='string'&&id.length<=200&&t.dirty.size<64)t.dirty.add(id);else {t.dirty=false;break}}}
 function take(s,why){const t=info(s);t.due=0;t.reason='';s.cause33=why;s.quiet33=(why==='idle'||why==='wake'||why==='hub')&&!!s.firstConfirmed&&!s.problem31&&!s.queued32;t.changed=false;const ids=t.dirty;t.dirty=null;t.save=0;return ids}
 function finish(s,{error,more,again}){const t=info(s);s.quiet33=false;t.end=ts();
 if(error||t.changed)t.streak=0;else if(!more&&!again&&(s.cause33==='idle'||s.cause33==='wake'||s.cause33==='hub'))t.streak=Math.min(6,t.streak+1)}
 function cadence(s,hide=hidden()){const t=info(s);return hide?300000:t.streak>=6?300000:t.streak>=3?180000:60000}
 function plan(s,ms,why,mobile,panel,busy,hide=hidden()){
  if(!s||empty(s)||hide&&mobile||panel)return null;
  const t=info(s),n=ts(),local=t.save>0||why==='save';
  if(hide&&!local){why='idle';ms=cadence(s,true)}else if(local&&why!=='continue'){why='save';ms=Math.max(0,t.save-n)}
  if(why==='wake'&&Date.now()-(s.lastOK||0)<15000){why='idle';ms=cadence(s,hide)}
  if(why==='idle'||why==='hub'||why==='wake'||why==='retry')ms=Math.max(ms,t.end+20000-n);
  if(busy)return null;
  const back=Math.max(InkSync28.waitMs(s,ms),Math.max(0,(s.retryAt28||0)-Date.now()));
  t.due=n+back;t.reason=why;return {wait:back,why};
 }
 function reset(s){if(s)info(s).due=0}
 // Retain only the sync page subtree within its own mounted dialog and vault.
 function keep(v,root,local){const old=v?.board33;if(!old||v.local33!==local||!v.pairView33?.()||!v.dialog33||v.dialog33!==root.closest('dialog,[role="dialog"]')||!v.dialog33.isConnected)return false;
 if(old.parentNode!==root)root.prepend(old);return true}
 function panel(box,slot,guide,quick,tab,notify){
  let launched=false,was=false,arm;
  const has=()=>tab()===0&&!!(launched||(slot.childElementCount&&!slot.hidden)||(guide&&!guide.hidden));
  const active=()=>box.isConnected&&has();
  const update=()=>{if(!box.isConnected)return;let v=active();if(v===was)return;was=v;notify(v)};
  const open=e=>{if(!e.isTrusted||!e.target.closest('.s27-short'))return;launched=true;update();clearTimeout(arm);arm=setTimeout(()=>{launched=false;update()},1200)};
  quick?.addEventListener('click',open,true);
  const mo=new MutationObserver(()=>{launched=false;update()});mo.observe(slot,{childList:true,attributes:true,attributeFilter:['hidden']});if(guide)mo.observe(guide,{childList:true,attributes:true,attributeFilter:['hidden']});
  return {active,has,update,dispose(){clearTimeout(arm);mo.disconnect();quick?.removeEventListener('click',open,true)}}
 }
 return {hidden,info,heads,save,take,finish,cadence,plan,reset,keep,panel}
})();

/*verified-restore32*/
/* ink-net32-batch */
// SPDX-License-Identifier: GPL-3.0-only
// Persist scoped intentions, never credentials. Local note store is authoritative after any crash.
// Ticket generations fence late acknowledgements; a lost ack triggers reconciliation, not replay of a blind write.
const InkLocal32=(()=>{
 let connection;
 function db(){return connection ||= new Promise((yes,no)=>{
   const r=indexedDB.open('Inkstone.LocalQueue32',1);
   r.onupgradeneeded=()=>{const t=r.result.createObjectStore('intents',{keyPath:['scope','id']});t.createIndex('scope','scope')};
   r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();connection=null};yes(r.result)};r.onerror=()=>{connection=null;no(r.error)}
 })}
 function scopeOf(s){if(!s?.scope||typeof s.scope!=='string')throw Error('未识别本机同步范围，已停止。');return s.scope}
 async function tx(mode,body){const d=await db();return new Promise((y,n)=>{let value,t;
  try{t=d.transaction('intents',mode,mode==='readwrite'?{durability:'strict'}:{});body(t.objectStore('intents'),v=>{value=v})}catch(e){n(e);return}
  t.oncomplete=()=>y(value);t.onerror=t.onabort=()=>n(t.error||Error('待同步改动尚未保存至本机。'))
 })}
 async function put(s,record){const scope=scopeOf(s);if(!record?.id||!record.kind)throw Error('待同步改动缺少身份。');const v={...record,scope,generation:crypto.randomUUID(),at:Date.now()};await tx('readwrite',(t,set)=>{t.put(v);set(v)});if(v.kind!=='backoff')s.queued32=true;return v}
 async function list(s){const scope=scopeOf(s);return tx('readonly',(t,set)=>{const q=t.index('scope').getAll(scope);q.onsuccess=()=>set(q.result)})}
 async function ack(s,id,generation){const scope=scopeOf(s);return tx('readwrite',(t,set)=>{const k=[scope,id],q=t.get(k);q.onsuccess=()=>{if(q.result&&generation&&q.result.generation===generation){t.delete(k);set(true)}else set(false)}})}
 async function dirty(s){if(!s?.scope||s.cfg.ReadOnly)return;const v=await put(s,{id:'local-changes',kind:'reconcile'});s.wake32=v;s.queued32=true;return v}
 async function resume(s){const rows=await list(s);s.wake32=rows.find(r=>r.id==='local-changes');s.backoff32=rows.find(v=>v.id==='backoff');if(s.backoff32)s.retryAt28=Math.min(Date.now()+86400000,Math.max(Date.now(),s.backoff32.next||0));s.queued32=rows.some(v=>v.id!=='backoff')}
 async function failed(s,kind){if(!['temporary','sync-timeout','native-busy'].includes(kind)||!s.scope)return;const attempt=Math.min(10,(s.backoff32?.attempt||0)+1),next=Math.max(s.serverBackoff32||0,Date.now()+Math.min(300000,1000*2**(attempt-1)));s.backoff32=await put(s,{kind:'backoff',id:'backoff',attempt,next});s.retryAt28=Math.max(s.retryAt28||0,next)}
 async function finish(s,seen){if(s.backoff32&&await ack(s,'backoff',s.backoff32.generation)){s.backoff32=null;}if(seen&&await ack(s,seen.id,seen.generation)&&s.wake32?.generation===seen.generation){s.wake32=null;s.queued32=false}}
 function gate(s,heads,local,rows){
  let incoming=[],outgoing=[],present=0,known=0;const empty=Object.keys(heads).length===0;
  for(const [k,n] of local){if(!n.trash)present++;const hs=heads[k]||[],row=rows[k];if(!row||row.kind==='folder'||row.deleted)continue;known++;if(hs.length!==1)continue;
    if(!n.trash&&hs[0].deleted&&hs[0].rev!==row.rev)incoming.push([k,hs[0].rev,n.revision]);
    if(n.trash&&!hs[0].deleted&&hs[0].rev===row.rev)outgoing.push([k,row.rev,n.revision]);
  }
  const reasons=[];
  if(incoming.length>present*.3)reasons.push('对端删除涉及 '+incoming.length+' / '+present+' 篇本机笔记');
  if(outgoing.length>known*.3)reasons.push('本机删除涉及 '+outgoing.length+' / '+known+' 篇已同步笔记');
  if(empty&&present>=20)reasons.push('远端为空，本机有 '+present+' 篇笔记');
  if(!reasons.length){s.risk32='';s.reviewBasis32='';s.allowed32='';return false}
  const all=empty?[...local].filter(([k,n])=>!n.trash).map(([k,n])=>[k,n.revision]).sort():[];
  const signature=JSON.stringify([incoming.sort(),outgoing.sort(),all]);
  if(s.allowed32===signature){s.risk32='';return false}
  s.risk32=reasons.join('；')+'。请核对后再继续。';s.reviewBasis32=signature;s.allowed32='';s.paused=true;s.full31=false;return true
 }
 function serial(api){const v=api.folderRegistry?.()?.serial;return Number.isSafeInteger(v)&&v>=0?v:null}
 function clean(s,scan,api){const v=serial(api);return v!==null&&s.stableSerial32===v&&scan?.FastUnchanged32===true&&s.full31&&!s.queued32&&!s.wake32&&!s.backoff32&&!s.c32q?.size&&!s.c32material?.size&&!s.forks32&&!s.choice&&!s.nextChoice&&!s.risk32&&!s.problem31&&!s.fgChecking30&&!s.pendingAdmin&&!s.holdForLink&&!s.remotePending29&&!s.incomingHints?.length&&!s.ownHintIDs?.length&&!s.requests?.size&&api.ready()&&!InkBackupReconcileRequest30.pending32(s)}
 const staged=new Map();
 function stageKey(m){return m.vaultId+':'+m.serial+':'+m.saveId}
 function persisted(m){staged.get(stageKey(m))?.(true)}
 function barrier(m,write){const k=stageKey(m);return new Promise(done=>{staged.set(k,done);Promise.resolve(write).then(x=>done(!!x),()=>done(false))}).finally(()=>staged.delete(k))}
 return {put,list,ack,dirty,resume,failed,finish,gate,serial,clean,persisted,barrier}
})();
/*C31 mobile archive readiness*/
/* ink-async31-v1 */
// SPDX-License-Identifier: GPL-3.0-only
// Local presentation only. Original button and event identity remain the authority.
const InkAsync31=(()=>{
 const queues=new WeakMap, controls=new WeakMap,fences=new WeakMap,unknown=new Map,leases=new Set, tickets=new WeakMap;
 const timeoutMsg='尚未收到执行结果。请先核对状态，不要重复提交。';
 const zh=(a)=>/确认删除/.test(a)?'正在确认删除…':/取消删除/.test(a)?'正在取消删除…':/清除|清理/.test(a)?'清理中…':/发布|更新.*链接/.test(a)?'发布中…':/取消分享/.test(a)?'撤销分享中…':/查询|上一页|下一页|查找/.test(a)?'查询中…':/断开/.test(a)?'断开中…':/授权/.test(a)?'授权处理中…':/预览/.test(a)?'读取预览中…':/校验/.test(a)?'校验中…':/导出/.test(a)?'导出中…':/导入/.test(a)?'导入中…':/恢复/.test(a)?'恢复中…':/备份/.test(a)?'备份中…':/连接|核对|检测/.test(a)?'核对中…':/选择/.test(a)?'选择中…':/刷新|读取/.test(a)?'读取中…':/合并|追加/.test(a)?'合并中…':(String(a||'处理').replace(/[…。.]+$/,'').slice(0,20)+'中…');
 let toastTimer;function toast(t,urgent=false){if(!t||!document.body)return;let d=document.getElementById('ink-async31-notice');if(!d){d=document.createElement('div');d.id='ink-async31-notice';d.setAttribute('role','status');document.body.append(d)}const where=document.querySelector('dialog[open]:last-of-type')||document.body;if(d.parentElement!==where)where.append(d);d.hidden=false;d.dataset.error=urgent?'yes':'no';d.textContent=String(t).slice(0,240);clearTimeout(toastTimer);toastTimer=setTimeout(()=>d.hidden=true,urgent?9000:3000)}
 function recovery(root,b){const area=root?.closest('dialog,.s28-sync,.s28-backup,.s30,.ink-unified,.ink-archive')||root;if(!area)return null;const buttons=[...area.querySelectorAll('button')];const ids=['share-connect','share-all'];for(const id of ids){const x=buttons.find(x=>x.id===id);if(x&&x!==b&&!x.disabled)return x}return buttons.find(x=>x!==b&&!x.disabled&&!x.inert&&!x.hidden&&x.offsetWidth>0&&/^(刷新状态|刷新核对|立即核对|查看恢复点|预览恢复点|校验并预览|重新连接)/.test(x.getAttribute('aria-label')||x.textContent.trim()))}
 function note(root,msg){if(!root?.isConnected)return;let t=root.querySelector(':scope > .inkasync31-note');if(!t){t=document.createElement('small');t.className='inkasync31-note';t.setAttribute('role','status');root.append(t)}t.textContent=msg;return t}
 function mark(b,label){if(!b)return;const old={aria:b.getAttribute('aria-busy'),name:b.getAttribute('aria-label'),title:b.getAttribute('title'),disabled:b.getAttribute('aria-disabled'),gate:e=>{e.preventDefault();e.stopImmediatePropagation()}};b.addEventListener('click',old.gate,true);b.setAttribute('aria-disabled','true');controls.set(b,old);b.dataset.inkPending31=label;b.setAttribute('aria-busy','true');b.setAttribute('aria-label',label);b.title=label}
 function clear(b){const old=controls.get(b);if(!old)return;controls.delete(b);b.removeEventListener('click',old.gate,true);delete b.dataset.inkPending31;for(const [key,prev] of [['aria-busy',old.aria],['aria-label',old.name],['title',old.title],['aria-disabled',old.disabled]])prev==null?b.removeAttribute(key):b.setAttribute(key,prev)}
 function cause(b,reason){if(!b)return;if(reason){if(!b.dataset.inkBlock31)b.dataset.inkOldTitle31=b.title;b.dataset.inkBlock31=reason;b.title=reason;b.setAttribute('aria-description',reason)}else if(b.dataset.inkBlock31){if(b.title===b.dataset.inkBlock31)b.title=b.dataset.inkOldTitle31||'';delete b.dataset.inkBlock31;delete b.dataset.inkOldTitle31;b.removeAttribute('aria-description')}}
 function view(s){let q=queues.get(s);if(!q){q=new Map;queues.set(s,q)}return q}
 function finish(q,k,ok,msg){const t=q?.get(k);if(!t)return;clearTimeout(t.timer);q.delete(k);t.resolve({ok,message:msg});if(ok)setTimeout(()=>toast(msg),0);else toast(msg,true)}
 function cancel(s,msg='连接或对账位置已变化，请刷新核对后重试。'){if(!s)return;const q=queues.get(s);if(q)for(const k of [...q.keys()])finish(q,k,false,msg)}
 function enqueue(s,k,a,label,paint,kick,row){if(!s||s.problem31||s.closed31||s.disconnecting||s.leaving||s.userHold||s.pendingAdmin)return Promise.resolve({ok:false,message:'当前同步操作未结束或已暂停，请先核对。'});const q=view(s);if(q.has(k))return Promise.resolve({ok:false,message:'本项正在处理，请稍后。'});let resolve;const p=new Promise(r=>resolve=r),t={k,a,label,paint,kick,row,resolve,state:'queued'};q.set(k,t);t.timer=setTimeout(()=>{if(t.state==='queued'){finish(q,k,false,'排队超时，本次未提交。请重新核对。');paint()}else{t.slow=true;toast(timeoutMsg,true);paint()}},90000);s.paused=false;paint();kick();return p}
 function take(s){const q=queues.get(s);if(!q)return null;for(const t of q.values())if(t.state==='queued'){t.state='running';tickets.set(t.a,t);queueMicrotask(()=>{if(q.get(t.k)===t)t.paint()});return t.a}return null}
 function check(s,k,token){const t=tickets.get(s.choice);if(t&&t.k===k){t.match=s.choice.token===token;t.revBefore=s.rows?.[k]?.rev}return s.choice?.token===token?s.choice.action:''}
 function worked(s,k,complete){const t=tickets.get(s.choice);if(t&&t.k===k&&t.match&&(complete||(s.rows?.[k]?.rev&&s.rows[k].rev!==t.revBefore)))t.applied=true}
 function ended(s,error,rows,valid){const q=queues.get(s);if(!q?.size)return;const t=tickets.get(s.choice);if(t){let ok=valid&&!s.holdForLink&&t.applied&&!rows.some(x=>x.k===t.k);if(!ok&&valid&&t.row&&!s.closed31&&!s.stale31&&error&&!rows.some(x=>x.k===t.k))rows.push(t.row);let msg=ok?({'确认删除':'已确认删除','取消删除':'已取消删除'}[t.label]||'已完成：'+t.label):error||'本项尚未确认或版本已变化，请重新核对。';finish(q,t.k,ok,msg)}
 if(!valid||s.closed31||s.stale31||s.paused||s.disconnecting||error)cancel(s,error||undefined);else if(q.size){const nx=q.values().next().value;queueMicrotask(()=>{if(q.has(nx.k))nx.kick()})}}
 function rows(s,list){if(!s)return list;const q=queues.get(s);return q?[...list,...[...q.values()].filter(t=>t.row&&!list.some(x=>x.k===t.k)).map(t=>t.row)]:list}
 function row(s,w,p,b,a){if(!s)return;const t=queues.get(s)?.get(w.k);if(!t){if(s.problem31&&!s.closed31&&!s.stale31){b.disabled=true;cause(b,'需先核对最新状态。请使用上方重试或重新连接。')}return;}const msg=t.slow?timeoutMsg:t.state==='queued'?'已排队，等待核对…':zh(t.label);if(p.firstChild?.nodeType===3){const n=w.label.lastIndexOf(' · ');p.firstChild.nodeValue=(n>=0?w.label.slice(0,n):w.label.replace(/(?:等待|正在)?(?:确认|取消)删除[。.…]*/g,'').trim()||'待核对记录')+(t.state==='queued'?' · 已排队':'')+' '};b.disabled=true;if(a.token===t.a.token&&a.action===t.a.action)mark(b,({'确认删除':'删除中…','取消删除':'恢复中…'}[t.label]||zh(t.label)));else cause(b,'本项其他操作正在执行')}
 function lockInfo(b,blocked){if(!b?.parentElement||b.matches('.c31-check'))return;const parent=b.parentElement;let t=parent.nextElementSibling;if(blocked&&(!t||!t.classList.contains('inkasync31-lock'))){t=document.createElement('small');t.className='inkasync31-note inkasync31-lock';t.setAttribute('role','status');parent.after(t)}if(t?.classList.contains('inkasync31-lock')){t.hidden=!blocked;t.textContent=blocked?'正在同步中，本轮结束后可再次操作。':''}}
 function label(b){return (b?.textContent?.trim()||b?.getAttribute('aria-label')||'处理').slice(0,80)}
 // A timed-out write is not a confirmed failure. Do not permit repeat writes on the
 // same object while its underlying promise is still live; non-mutating recovery stays available.
 async function run(b,fn,opt={}){if(!b)return await fn();const family=opt.key||b;if(controls.has(b)||fences.has(b)||unknown.has(family)||(opt.key&&leases.has(family))){const msg=fences.has(b)||unknown.has(family)?timeoutMsg:'此项正在处理。';toast(msg,true);throw Error(msg)}const name=opt.label||zh(label(b));const root=b.closest('.s27-state.c31-live')?.parentElement||opt.root||b.parentElement;let timer,slow=false,work,bar,groupNote;mark(b,name);if(opt.key)leases.add(family);const others=opt.siblings?[...opt.siblings].filter(x=>x!==b&&!x.disabled&&!x.inert):[];for(const x of others){x.inert=true;cause(x,'正在处理：'+name+' 请稍后再操作。')}
 try{if(others.length)groupNote=note(root,name+' 同组操作暂不可用。');work=Promise.resolve(fn());work.catch(()=>{});return await Promise.race([work,new Promise((_,bad)=>timer=setTimeout(()=>{slow=true;bad(Error(timeoutMsg))},opt.ms||(/备份|恢复|导入|导出/.test(name)?600000:150000)))])}
 finally{clearTimeout(timer);clear(b);if(opt.key)leases.delete(family);if(groupNote)groupNote.remove();for(const x of others){x.inert=false;cause(x,'')}if(slow){const fence={};if(opt.write!==false){fences.set(b,fence);unknown.set(family,fence);cause(b,timeoutMsg)}toast(timeoutMsg,true);bar=note(root,timeoutMsg);if(bar){const follow=recovery(root,b);if(follow){const jump=document.createElement('button');jump.type='button';jump.className='neutral';jump.textContent='查看核对入口';jump.onclick=()=>{const x=recovery(root,b);if(x){x.scrollIntoView({block:'nearest'});x.focus()}else bar.textContent='请从原页面重新核对状态。'};bar.append(' ',jump)}else bar.append(' 请先查看目标目录或恢复点；未核实前不要重复写入。')}work.finally(()=>{if(fences.get(b)===fence){fences.delete(b);if(unknown.get(family)===fence)unknown.delete(family);cause(b,'')}if(bar)bar.remove()}).catch(()=>{})}}}
 async function deadline(p,ms){let timer;try{return await Promise.race([p,new Promise((_,bad)=>timer=setTimeout(()=>bad(Error(timeoutMsg)),ms))])}finally{clearTimeout(timer)}}
 return {deadline,enqueue,take,check,worked,ended,cancel,rows,row,run,lockInfo,mark,clear,cause,toast,note,zh,label}
})();globalThis.InkAsync31=InkAsync31;

/* ink31-backup-nav */
// SPDX-License-Identifier: GPL-3.0-only
// Controller uses native handles, never reconstructs credentials or grants from labels.
// SPDX-License-Identifier: GPL-3.0-only
const InkDirectory32=(()=>{
 let entryBtn=null,originNote='',active=null,box=null,stamp='',priority='',page=0,opening='',busyQR=false;const trusted=new Map();
 const node=(tag,cls,txt)=>{const n=document.createElement(tag);n.className=cls;if(txt)n.textContent=txt;return n};
 function clear(s){if(s&&active?.s!==s)return;entryBtn?.remove();entryBtn=null;box?.remove();box=null;stamp='';priority='';opening='';page=0;active=null}
 function entry(s,count){
 const modal=document.querySelector('dialog.ink-settings[open]'),card=modal?.querySelector('.s27-state'),close=modal?.querySelector('header [data-act="close"]');
 if(!card||!close)return;
 if(!entryBtn?.isConnected){entryBtn=node('button','ink-dir32-open','查看笔记目录');entryBtn.type='button';card.after(entryBtn)}
 entryBtn.textContent='查看笔记目录 · '+count+' 篇待接收';
 entryBtn.onclick=()=>{if(!active?.alive()||active.s!==s||!modal.open||modal.querySelector('header [data-act="close"]')!==close)return;close.click();if(modal.open)return;const nav=document.querySelector('#mobile-library');if(nav?.offsetWidth&&!document.querySelector('#tree')?.offsetWidth)nav.click();box?.scrollIntoView({block:'nearest'});box?.querySelector('button')?.focus({preventScroll:true})}
 }
 function paint(){
  if(!active||!active.alive()){clear();return}
  const {s,rows,api}=active,tree=document.querySelector('#tree');if(!tree)return;
  const local=new Set(api.notes().filter(n=>!n.trash).map(n=>n.id));
  const list=rows.filter(x=>!local.has(x.NoteID)&&!(s.rows?.[x.Item]?.id&&local.has(s.rows[x.Item].id)))
  if(!list.length){entryBtn?.remove();entryBtn=null;box?.remove();box=null;stamp='';return}
  entry(s,list.length);if(!box?.isConnected){box=node('section','ink-index32');tree.before(box);stamp=''}
  page=Math.min(page,Math.floor((list.length-1)/40));
  const slice=list.slice(page*40,page*40+40),sig=JSON.stringify([list.length,priority,page,slice.map(x=>[x.Item,x.Rev])]);
  if(stamp===sig)return;stamp=sig;box.replaceChildren(node('strong','','正在接收 · '+list.length+' 篇'),node('small','','目录已载入，点按可优先获取正文'));
  let folder=null;for(const x of slice){
   const path=x.Folder||'未分类';if(path!==folder){box.append(node('div','ink-dir32-folder',path));folder=path}
   const b=node('button','ink-dir32-item',(x.Title||('笔记 '+x.Item.slice(0,8)))+' · '+(priority===x.Item?'已优先':'待下载'));b.type='button';
   b.onclick=()=>{if(!active?.alive())return;priority=x.Item;opening=x.Item;originNote=String(api.current?.()||'');paint();active.wake()};box.append(b)
  }
  if(list.length>40)for(const [label,d] of [['上一页',-1],['下一页',1]]){const b=node('button','',label);b.disabled=d<0?page===0:(page+1)*40>=list.length;b.onclick=()=>{page+=d;paint()};box.append(b)}
 }
 function accept(s,a,alive,wake,rows){if(!alive()||!Array.isArray(rows))return;
  if(active?.s!==s)clear();const clean=rows.filter(x=>x&&typeof x.Item==='string'&&typeof x.Rev==='string');
  active={s,api:a,alive,wake,todo:new Set(clean.map(x=>x.Item)),rows:clean.sort((x,y)=>(x.Folder||'').localeCompare(y.Folder||'')||(x.Title||'').localeCompare(y.Title||''))};paint()}
 async function preview(s,a,alive,wake){if(s.cfg.BackupID||s.cfg.ResumeHandle||s.cfg.ReadOnly||!alive())return;
  try{const r=await a.send({...s.cfg,Op:'index-preview32',ReadOnly:true});if(!r.Error)accept(s,a,alive,wake,r.JoinIndex32)}catch{}}
 function align(s,heads){if(active?.s!==s)return;active.rows=active.rows.filter(x=>heads[x.Item]?.length===1&&!heads[x.Item][0].deleted&&heads[x.Item][0].rev===x.Rev);paint()}
 function *order(s,list){const remaining=new Set(list);for(const k of list){if(active?.s===s&&priority&&remaining.has(priority)){const p=priority;priority='';remaining.delete(p);yield p}if(remaining.delete(k))yield k}}
 function done(s,k){if(active?.s!==s||!active.todo?.has(k))return;const id=s.rows?.[k]?.id;if(id&&opening===k){opening='';const b=[...document.querySelectorAll('#tree [data-act="open"][data-id]')].find(v=>v.dataset.id===id);if(b&&active.alive()&&String(active.api.current?.()||'')===originNote&&!document.activeElement?.closest('[contenteditable=true]')&&!document.querySelector('dialog[open]'))b.click()}if(id){active.todo.delete(k);if(!active.timer)active.timer=setTimeout(()=>{if(active?.s!==s)return;active.timer=0;paint()},60)}}
 const scope=s=>JSON.stringify([s.cfg.Local,s.cfg.Vault,s.cfg.Provider,s.cfg.Endpoint,s.cfg.Prefix,s.cfg.Region,s.cfg.User]);
 function ip(s){const e=trusted.get(scope(s));return e&&e.until>Date.now()?e.ip:''}
 function trust(s,value){trusted.clear();trusted.set(scope(s),{ip:value,until:Date.now()+180000})}
 async function warm(s,alive,addresses){try{const r=await addresses(),ips=r?.Pair?.Addresses;if(alive()&&ips?.length===1&&!ip(s))trust(s,ips[0])}catch{}}
 return {warm,accept,preview,align,order,done,clear,ip,trust,forget:s=>trusted.delete(scope(s)),guard:async fn=>{if(busyQR)return;busyQR=true;try{return await fn()}finally{busyQR=false}}}
})();
// SPDX-License-Identifier: GPL-3.0-only
// Read only scoped sync engine data. No toast, backup report or generic message argument.
const InkCloud33=(()=>{
 function state(s,m,busy,held,toggling,holdError,provider){
  const online=navigator.onLine!==false||s?.cfg?.Provider==='folder',phase=m.phase,err=String(m.error||''),items=m.items||0,stamp=Number(m.lastOK)||0;
  const pending=!!s&&(phase==='pending'||!!m.risk),paused=!!(s?.userHold||held),checking=!!s&&!paused&&!pending&&!holdError&&(busy||s.working||s.quiet33||m.busy||phase==='refresh');
  const backedOff=m.tries32||s?.backoff32?.attempt||0,waiting=!!s?.holdForLink||!online;
  const queued=m.queued32||s?.queued32,checked=!!s&&!err&&!waiting&&!paused&&!pending&&(m.consistent||(!checking&&!queued&&!items&&!backedOff&&s.lastOK&&s.full31&&!s.remotePending29))&&phase==='active';
  const ud=s?.heldUploads?.size||0,dd=s?.heldDownloads?.size||0,heldMedia=s?.heldMedia?.size||Math.max(ud,dd);
  const currentPass=checking&&s?.cloudScan33,reported=!!s?.cloudMedia33;
  const attachment=reported&&s.partTotal>0?{done:s.partDone||0,total:s.partTotal}:null;
  let label,desc,action='run';
  if(toggling){label='正在切换同步状态';desc='正在保存本机设置';action=null}
  else if(holdError){label='暂停状态待确认';desc='设备尚未确认暂停';action='hold'}
  else if(paused){label='已暂停';desc='自动同步已暂停';action='resume'}
  else if(!s||phase==='closed'||err){label=err?'同步需处理':'未连接';desc=err||'尚无连接';action=s&&m.recoverLabel?'recover':null}
  else if(phase==='readonly'){label='只读预览';desc='此连接未启用双向写入';action=null}
  else if(pending){label='等待确认';desc='请在多端同步设置中核对';action=null}
  else if(phase==='paused'){label='同步已暂停';desc='请在多端同步设置中核对';action=null}
  else if(m.localSaving){label='等待本机保存';desc='保存完成后核对';action=null}
  else if(waiting){label='已离线保存';desc='等待可用网络'}
  else if(checking){label='正在同步';desc=attachment&&attachment.done<attachment.total?'正在传输附件':currentPass&&s.textTotal>0?'正在核对正文变更':'正在核对设备清单';action='hold'}
  else if(items){label=items+' 项需核对';desc='查看多端同步设置'}
  else if(backedOff){label=backedOff>=3?'同步待重试':'等待重试';desc='等待下一次核对'}
  else if(heldMedia){label='附件待传输';desc='正文与附件分别核对'}
  else if(checked){label='已同步';desc='最近一轮核对完成'}
  else if(queued||s.remotePending29){label='已保存到本机';desc='等待推送更改'}
  else{label='待核对';desc='尚无本轮核对结果'}
  function row(name,fraction=null,kind='neutral'){return {name,fraction,kind}}
  let body=checked?row('✓ 已完成',1,'done'):row('待核对');
  if(checking){const total=Number(s.textTotal)||0,done=Number(s.textDone)||0;body=currentPass&&total>0?row(Math.min(total,done)+' / '+total,Math.min(1,done/total),'work'):row('进行中',null,'work')}
  else if(paused)body=row('已暂停');else if(err)body=row('待重试');
  let files=row('待核对');
  if(checking&&currentPass&&attachment){files=row(attachment.done+' / '+attachment.total+' 分块',Math.min(1,attachment.done/attachment.total),'work')}
  else if(heldMedia){files=row(heldMedia+' 项待传输')}
  else if(checked)files=reported?row('✓ 已完成',1,'done'):row('暂无待传输附件');
  else if(paused)files=row('已暂停');
  return {label,desc,checking:checking&&!err&&phase!=='readonly'&&!toggling,action,provider:provider||'此笔记库',time:stamp?new Date(stamp).toLocaleTimeString([],{hour12:false}):'',body,files};
 }
 function make(host,command,close){
  const el=(t,c,txt='')=>{const e=document.createElement(t);e.className=c;e.textContent=txt;return e};
  const head=el('header','cloud33-head'),lead=el('div','cloud33-title'),title=el('strong',''),spin=el('span','cloud33-spin'),tag=el('span','cloud33-provider'),sub=el('p','cloud33-sub');
  spin.setAttribute('aria-hidden','true');lead.append(title,spin);head.append(lead,tag);
  const makeRow=label=>{const section=el('div','cloud33-row'),line=el('div','cloud33-line'),text=el('span','',label),value=el('span','cloud33-value'),meter=el('div','cloud33-meter'),bar=el('span','');meter.setAttribute('role','progressbar');meter.setAttribute('aria-label',label);meter.append(bar);line.append(text,value);section.append(line,meter);return {section,value,meter,bar}};
  const b=makeRow('正文核对'),f=makeRow('附件传输'),foot=el('footer','cloud33-foot'),act=el('button','neutral cloud33-action'),exit=el('button','neutral','关闭');
  act.type=exit.type='button';foot.append(act,exit);exit.onclick=close;
  let lastCmd=null,pending=false;
  act.onclick=async e=>{if(!e.isTrusted||pending||act.disabled||!lastCmd)return;pending=true;act.disabled=true;try{await command(lastCmd)}finally{pending=false;act.disabled=false}};
  host.append(head,sub,b.section,f.section,foot);
  const paint=(d,r)=>{d.section.dataset.kind=r.kind;d.value.textContent=r.name;d.meter.setAttribute('aria-valuetext',r.name);
   if(r.fraction===null){d.meter.removeAttribute('aria-valuenow');d.bar.style.width='0'}else{const n=Math.round(r.fraction*100);d.meter.setAttribute('aria-valuenow',String(n));d.bar.style.width=n+'%'}}
  return v=>{title.textContent=v.label;spin.hidden=!v.checking;tag.textContent=v.provider;sub.textContent=(v.time?'最近成功 '+v.time+' · ':'')+v.desc;sub.title=sub.textContent;paint(b,v.body);paint(f,v.files);lastCmd=v.action;act.hidden=!v.action;act.textContent=({run:'立即同步',hold:'暂停同步',resume:'继续同步',recover:'重试同步'})[v.action]||'';act.disabled=pending||!v.action}
 }
 return {state,make}
})();

const InkSession31=(()=>{
 const route=['Provider','Local','Vault','Endpoint','Region','Prefix'];
 const equal=(a,b)=>a&&b&&route.every(k=>(a[k]||'')===(b[k]||''));
 const tag=(kind,msg)=>Object.assign(Error(msg),{kind});
 const closed=e=>e?.kind==='session-closed'||/^(会话已关闭[。.]?|同步会话已超时关闭，请重新连接[。.]?|session (?:is )?closed[.!]?|重新连接已失效，请在同步设置中核对连接。)$/i.test(String(e?.message??e).trim());
 const stale=e=>e?.kind==='stale-position'||/^(对端已更改，请重新核对。|stale (?:position|cursor)[.!]?)$/i.test(String(e?.message??e).trim());
 const isTimeout=e=>e?.kind==='sync-timeout'||/超时|timed? ?out/i.test(String(e?.message??e));
 const stamp=(h={})=>JSON.stringify(Object.keys(h).sort().map(k=>[k,(h[k]||[]).map(v=>[v.rev||'',v.kind||'',!!v.deleted]).sort((a,b)=>a[0].localeCompare(b[0]))]));
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 // Only explicit pre-dispatch backpressure may be retried. Network uncertainty or rejected authorization is not a queue signal.
 const saturated=e=>e?.kind==='native-busy'||/^(请等待正在进行的操作[。.]?|(?:网络请求|文件操作)繁忙，请稍后重试[。.]?)$/.test(String(e?.message||e).trim());
 async function readonly31(s,fn,verify){for(const delay of [0,150,450,1000,2000]){if(delay)await wait(delay);verify(s);try{return await fn()}catch(e){if(!saturated(e)||delay===2000)throw e}}}
 async function bounded(task,ms){let timer;try{return await Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(tag('sync-timeout','同步请求超时，请重试核对。')),ms)})])}finally{clearTimeout(timer)}}
 const prepared=new WeakMap();
 function remember(cfg,route){if(equal({...cfg,Local:route?.Local},route)&&route.DraftHandle)prepared.set(cfg,route.DraftHandle)}
 function make(a){
  let flight=null,detached='';
  const owned=(s)=>!!s&&s===a.current()&&s.cfg.Local===a.api.vault()&&!s.disconnecting&&!s.leaving;
  const safe=(s)=>{if(!owned(s)||s.userHold)throw tag('cancelled','同步位置或暂停状态已变化，本次操作已取消。');if(document.hidden)throw tag('foreground','请返回砚记前台后重试核对。');if(!a.api.ready())throw tag('save-pending','请待本机笔记保存完成后重试核对。')};
  async function ready(s){const deadline=Date.now()+10000;while(owned(s)&&!s.userHold&&!document.hidden&&!a.api.ready()&&Date.now()<deadline)await wait(90);safe(s)}
  function clear(s){InkAsync31.cancel(s);s.nextChoice=s.choice=null;s.cursor='';s.full31=false;s.watching31=false;a.clearItems()}
  function disconnectClosed(s){if(!owned(s))return;const local=s.cfg.Local;a.stopTimer();a.inhibit(local);a.stop();detached='同步会话已超时关闭，请重新连接';a.report(detached);a.paint()}
  function afterClosed(s){if(owned(s)&&s.closed31&&!s.cfg.ResumeHandle&&!s.draft31&&!s.cfg.DraftHandle){disconnectClosed(s);return true}if(owned(s)&&s.closed31&&!flight&&!s.risk32&&!s.userHold&&!document.hidden&&!s.autoRecover32&&Date.now()-(s.attempt32||0)>60000){s.attempt32=Date.now();s.autoRecover32=true;setTimeout(async()=>{try{if(owned(s)&&s.closed31&&!s.userHold&&!document.hidden)await run()}finally{s.autoRecover32=false}},80)}return false}
  function problem(s,e){
   if(!owned(s))return;if(e?.retryAfterMs32>0)s.serverBackoff32=Date.now()+Math.min(86400000,e.retryAfterMs32);
   if(closed(e)){clear(s);s.paused=true;s.closed31=true;s.problem31='同步会话已超时关闭，请重新连接';s.retry31='重新连接';a.stopTimer()}
   else if(e?.kind==='save-pending'||/正在保存|编辑期间内容已变化/.test(e?.message||'')){s.localSaving32=true;s.problem31=s.retry31='';s.full31=false;a.report('等待本机保存完成…');return}
   else if(stale(e)){clear(s);s.paused=true;s.stale31=true;s.problem31='远端位置已变化，正在刷新对账摘要。';s.retry31='刷新核对';a.stopTimer()}
   else{s.full31=false;s.problem31=e?.kind==='capability'?'此服务未通过安全写入复核，未恢复自动同步。请核对服务或重新连接并使用只读预览。':e?.kind==='save-pending'?'本机笔记尚未保存完成，请稍后重试核对。':e?.kind==='foreground'?'请返回砚记前台后重试核对。':isTimeout(e)?'同步请求超时，本机笔记已保留。请重新核对。':e?.kind==='attention'?'连接、授权或数据校验未通过，已暂停。请核对连接。':e?.kind==='network-policy'?'当前网络不符合已选同步策略。' :saturated(e)?'本机仍在处理其他请求，未能取得最新对账摘要。请稍后重试。':e?.kind==='temporary'?'暂时无法读取远端状态，请检查连接后重试。':'本轮核对未完成，本机笔记已保留。请检查连接后重试。';s.retry31='重试';if(isTimeout(e)){s.nextChoice=null;if(!s.firstConfirmed){s.paused=true;a.stopTimer()}}}
  }
  function snapshot(s,h,reset=false){if(!reset&&s.guard31!=null&&s.guard31!==stamp(h)){s.guard31=null;throw tag('stale-position','对端已更改，请重新核对。')}s.guard31=null;s.basis31=stamp(h);s.count31=Object.keys(h).length}
  async function saved(s){
   safe(s);const key=s.cfg.ResumeHandle?'ResumeHandle':'DraftHandle';
   if(key==='DraftHandle'&&!s.draft31&&!s.cfg.DraftHandle)return null;
   const r=await bounded(a.api.send({Local:s.cfg.Local,Op:key==='ResumeHandle'?'resume-on-open':'draft-info'}),20000);safe(s);
   const v=r?.Config;if(!r?.Enabled||r.Error||!equal(v,s.cfg)||!v[key]||r.Paused)return null;
   if(key==='DraftHandle'&&v.DraftHandle!==(s.draft31||s.cfg.DraftHandle))return null;
   const cfg=Object.fromEntries(route.map(k=>[k,v[k]||'']));cfg[key]=v[key];cfg.ReadOnly=!!s.cfg.ReadOnly;return cfg
  }
  async function open(s){
   const cfg=await saved(s);safe(s);
   if(!cfg){disconnectClosed(s);return false}
   const r=await bounded(a.api.send({...cfg,Op:'join'}),90000);safe(s);
   if(!r||r.Error)throw Object.assign(Error(r?.Error||'未能重新连接。'),{kind:r?.PreviewSafe===true?'capability':r?.ErrorKind||'other'});
   if(!r.Device||r.Device!==s.device)throw tag('attention','重新连接的设备身份已变化，请停止并重新配置。');if(!cfg.ReadOnly&&(!r.Capability?.ConditionalWrites||!r.Capability?.Read||!r.Capability?.Readback))throw tag('capability','未能验证此服务可安全写入。');
   s.cfg=cfg;s.capability=r.Capability||null;s.closed31=false;s.preview=undefined;return true
  }
  async function scan(s){safe(s);const r=await bounded(a.call(s,'scan'),130000);safe(s);return r.Heads||{}}
  function changed(s,heads){snapshot(s,heads,true);clear(s);s.stale31=false;s.paused=true;s.problem31='远端位置已更新：'+s.count31+' 项，本机 '+a.api.notes().filter(n=>!n.trash).length+' 篇。请核对新摘要后再确认。';s.retry31='';a.report(s.problem31)}
  async function refreshAfterStale(s){if(!owned(s)||!s.stale31||s.refreshing31)return;s.refreshing31=true;try{const h=await scan(s);changed(s,h)}catch(e){if(owned(s)){s.stale31=false;problem(s,e);a.report(s.problem31)}}finally{s.refreshing31=false;if(owned(s))a.paint()}}
  async function run(){
   if(flight)return;const s=a.current();if(!s){if(detached){a.focus();a.report(detached)}return}
   if(!owned(s)||s.cfg.ReadOnly||s.refreshing31||s.pendingAdmin||s.series?.running)return;
 if(s.quiet33&&s.flight33&&!s.paused&&!s.userHold){s.quiet33=false;a.paint();return s.flight33}
   if(!a.api.ready()&&!document.hidden){s.localSaving32=true;a.report('等待本机保存完成…');a.paint();return}const approval=s.paused||!s.firstConfirmed||s.closed31||s.stale31;const ticket={s};flight=ticket;a.stopTimer();a.paint();
   try{
    if(s.userHold){await a.unhold();return}if(s.risk32)s.allowed32=s.reviewBasis32;
    // Wait only for the current, owned round/watch; pendingAdmin prevents a successor.
    s.pendingAdmin=true;const until=Date.now()+130000;
    try{while(a.busy()){if(!owned(s)||s.userHold)throw tag('cancelled','同步位置已变化，本次核对已取消。');if(Date.now()>=until)throw tag('sync-timeout','当前核对尚未返回，已停止新请求。请稍后重试。');await wait(70)}}finally{s.pendingAdmin=false}
    await ready(s);s.paused=true;s.nextChoice=null;s.retryAt28=0;a.resetErrors();
    const before=s.basis31;let repaired=false;
    const recoverOnce=async()=>{if(repaired)throw tag('session-closed','同步会话已超时关闭，请重新连接');repaired=true;return await readonly31(s,()=>open(s),safe)};
    const readHeads=()=>readonly31(s,()=>scan(s),safe);
    let h;
    if(s.closed31){if(!await recoverOnce())return;h=await readHeads()}
    else{try{h=await readHeads()}catch(e){if(!closed(e))throw e;problem(s,e);if(!await recoverOnce())return;h=await readHeads()}}
    // Re-read the pre-commit snapshot after a late expiry. Never replay the prior write,
    // nextChoice, or a changed revision. One click is permitted at most one successful rejoin.
    for(;;){
     if((s.risk32||s.reviewBasis32)&&before!=null&&before!==stamp(h)){changed(s,h);return}
     snapshot(s,h,true);s.guard31=(approval||repaired)?s.basis31:null;s.closed31=s.stale31=false;s.problem31=s.retry31='';s.paused=false;
     try{await a.round()}catch(e){if(!closed(e))throw e;problem(s,e)}
     if(!owned(s)||!s.closed31||repaired)return;
     s.paused=true;s.nextChoice=s.choice=null;if(!await recoverOnce())return;h=await readHeads()
    }
   }catch(e){if(owned(s)&&e?.kind!=='cancelled'){problem(s,e);if(e?.kind!=='save-pending'&&!s.localSaving32){s.paused=true;a.report(s.problem31)}}}
   finally{if(flight===ticket)flight=null;if(owned(s)){if(s.stale31)await refreshAfterStale(s);a.paint()}else a.paint()}
  }
  function model(){
   const s=a.current(),items=s?a.count():0;const now=Date.now();const valid=s&&owned(s);
   const phase=!s?(detached?'closed':'local'):!s.device?'connecting':s.closed31?'closed':s.refreshing31||s.stale31?'refresh':s.cfg.ReadOnly?'readonly':s.userHold?'paused':s.problem31&&s.retry31?'retry':s.paused?s.firstConfirmed?'paused':'pending':s.firstConfirmed?'active':'connecting';
   return {quiet33:!!s?.quiet33,phase:s?.risk32?'pending':phase,risk:s?.risk32||'',localSaving:!!s?.localSaving32,queued32:!!s?.queued32,tries32:s?.backoff32?.attempt||0,nextRetry32:s?.backoff32?.next||0,busy:!!flight||!!s?.refreshing31||!!s?.pendingAdmin||a.busy()&&!s?.quiet33,confirmed:!!s?.firstConfirmed,consistent:!!valid&&phase==='active'&&!items&&!flight&&(!a.busy()||s.watching31||s.quiet33)&&a.api.ready()&&s.full31===true&&!s.problem31&&!s.remotePending29&&!s.heldMedia?.size&&!s.holdForLink&&navigator.onLine!==false,lastOK:s?.lastOK||0,items,error:s?.problem31||(!s?detached:''),recoverLabel:s?.retry31||(!s&&detached?'重新连接':''),listening:!!valid&&s.watching31===true&&!s.paused&&!s.problem31&&now-s.watchAt31<45000,polling:!!valid&&phase==='active'&&!s.problem31&&!s.holdForLink&&navigator.onLine!==false,loading:!!flight||!!s?.refreshing31}
  }
  function began(s,cfg,heads){detached='';s.draft31=prepared.get(cfg)||cfg.DraftHandle||'';snapshot(s,heads,true)}
  return {run,problem,afterClosed,snapshot,changed,refreshAfterStale,model,began,reset(){detached=''},fresh(s){if(owned(s)){s.problem31=s.retry31='';s.stale31=false}},recover:()=>run()}
 }
 return {make,remember,closed,stale,bounded,stamp}
})();
// SPDX-License-Identifier: GPL-3.0-only
// Scoped per renderer session. No endpoint, token, plaintext title or note text in the status journal.
const InkBackup30=(()=>{
 const sessions=new WeakMap(),initialConsents30=new WeakMap(),initialEpochs30=new WeakMap();let current=null;
 const fixedButtons30=new WeakMap,liveButtons30={now:null,stop:null};
 function isAction(node,kind){const a=fixedButtons30.get(node);return !!(a&&liveButtons30[a.kind]===node&&(!kind||kind===a.kind))}
 function transientStop30(node){
  if(!isAction(node,'stop'))return false;
  const s=fixedButtons30.get(node).session(),st=s&&sessions.get(s),p=s?.series;
  // Recognition only: cancellation still checks native plan state and scope.
  return !!(st&&p&&p===st.plan&&p.sealed30!==true&&demand(st))
 }
 function fixedPlanAction(node,kind){
  const a=fixedButtons30.get(node);if(!a||liveButtons30[a.kind]!==node||kind&&kind!==a.kind)return false;
  const s=a.session(),st=s&&sessions.get(s),p=s?.series;
  // This checks the current actual native-enrolled plan, not an editable DOM
  // label, a renderer-selected route, or a stale button from another vault.
  return !!(st&&p&&p===st.plan&&p.sealed30===true&&typeof p.planID==='string'&&/^[a-f0-9-]{16,80}$/.test(p.planID)&&demand(st))
 }
 function refreshActionLabels(){
  const b=liveButtons30.now;if(!b)return;
  const label=fixedPlanAction(b)?'立即备份':'创建只读备份';
  function text(n){if(n.nodeType===3){if(['创建只读备份','立即备份'].includes(n.nodeValue.trim()))n.nodeValue=label;return}for(const c of n.childNodes||[])text(c)}
  text(b);if(b.hasAttribute?.('aria-label'))b.setAttribute('aria-label',label);const original=fixedButtons30.get(b)?.title;if(fixedPlanAction(b))b.setAttribute('title','使用本机已授权的固定独立备份位置；更换请先停止计划。');else if(original!=null)b.setAttribute('title',original);else b.removeAttribute('title')
 }
 function action(node,kind,session){if(!node||!['now','stop'].includes(kind))throw Error('备份入口无效。');
  fixedButtons30.set(node,{kind,session,title:node.getAttribute?.("title")});liveButtons30[kind]=node;refreshActionLabels();return node
 }
 function hashText(s){let h=2166136261;for(const c of String(s??'')){h^=c.codePointAt(0);h=Math.imul(h,16777619)}return h>>>0}
 function stamp(api){const m=new Map;for(const n of api.notes()){if(n&&n.id)m.set(n.id,[n.revision??'',n.updated??n.updatedAt??'',!!n.trash,hashText(n.folder)].join('\0'))}return m}
 const pending=(st)=>st.known ? st.dirty.size : null;
 function emit(st){if(st!==current||st.local!==st.api.vault())return;refreshActionLabels();const t=Date.now(),n=pending(st);const warning=st.failures>=3||!!(n&&st.since&&t-st.since>=st.interval);const message=st.blocked|| (st.failures?'远端备份未完成，已保留上一恢复点。':n?('有 '+n+' 篇笔记尚未备份'):!st.covered?'等待首次对账和备份':'远端恢复点已覆盖本轮核对的改动');window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:{local:st.local,target:'remote',enabled:true,coveredAt:st.covered,pendingCount:n,firstDirtyAt:st.since,failures:st.failures,warning,message}}))}
 function refresh(st){const now=stamp(st.api),base=st.baseline||st.seen;if(base){if(st.baseline)st.dirty.clear();for(const [k,v] of now)if(base.get(k)!==v)st.dirty.add(k);for(const k of base.keys())if(!now.has(k))st.dirty.add(k)}st.seen=now;if(st.dirty.size&&!st.since)st.since=Date.now();if(!st.dirty.size)st.since=0}
 function ledgerKey(st){return typeof st.plan.planID==='string'&&/^[a-f0-9-]{16,80}$/.test(st.plan.planID)?'inkstone-remote-backup-coverage/v2/'+st.local+'/'+st.plan.planID:''}
 function ledger(st,restore){const k=ledgerKey(st);if(!k)return;try{if(restore){const v=JSON.parse(localStorage.getItem(k)||'null');if(!v||v.cover!==st.covered||!Array.isArray(v.rows)||v.rows.length>50000)return;st.baseline=new Map(v.rows);st.since=Number.isFinite(v.since)?v.since:0;st.known=true;refresh(st)}else if(st.baseline){localStorage.setItem(k,JSON.stringify({cover:st.covered,since:st.since,rows:[...st.baseline]}))}}catch{}}
 function persistDirty(st){const k=ledgerKey(st);if(k&&st.lastSavedSince!==st.since){st.lastSavedSince=st.since;ledger(st,false)}}
 function bind(api,s,wake,sync){let state=sessions.get(s);if(state&&state.plan===s.series)return state;
 const st={api,s,plan:s.series,local:s.cfg.Local,interval:Math.max(60000,s.series?.interval||3600000),wake,sync,dirty:new Set(),known:false,since:0,covered:0,failures:0,tick:0,reconciled:0,required:1,failUntil:0,blocked:'',seen:null};current=st;sessions.set(s,st);refresh(st);emit(st);return st}
 function demand(st){return !st.revoking30&&st===current&&st.s.series===st.plan&&st.api.vault()===st.local&&!st.s.disconnecting&&!st.s.leaving}
 function request(local,sync,id){window.dispatchEvent(new CustomEvent('inkstone-sync-request-reconciliation30',{detail:{local,id}}));sync(0)}
 function afterSave(){const st=current;if(!st||!demand(st))return;st.tick++;refresh(st);st.required=Date.now();st.requestID=null;st.headsHash='';persistDirty(st);emit(st);if(!st.s.series.running&&Date.now()>=Math.max(st.checked||0,st.covered)+st.interval&&Date.now()>=st.failUntil)st.wake(st.s,30000)}
 function ready(api,s,wake,sync){let st=bind(api,s,wake,sync);const discard=()=>{st.force30=false;st.forceUntil30=0};if(!demand(st)){discard();return false}refresh(st);if(st.failUntil>Date.now()){discard();wake(s,st.failUntil-Date.now());return false}
 if(api.mobilePolicy&&s.series.dest.Provider==='s3'&&!['wifi','wired','unmetered'].includes(s.linkPolicy?.link)){discard();st.blocked='远端备份等待 Wi-Fi；请在本机自动备份中查看本地恢复点。';emit(st);wake(s,60000);return false}
 if(!st.headsHash||!st.reconciled||st.reconciled<st.required||st.requestID||Date.now()-st.reconciled>60000){discard();st.blocked='先核对已保存的改动，再更新远端恢复点。';emit(st);if(!st.requestID){st.requestID=crypto.randomUUID();st.requestAt=Date.now()}request(st.local,sync,st.requestID);wake(s,3000);return false}
 st.blocked='';st.start=st.tick;st.candidate=new Map(st.seen);return true}
 function wrote(s,r){const st=sessions.get(s);if(!st||!demand(st)||!r?.Backup30?.ID)return;st.covered=r.Backup30.At;st.checked=Date.now();st.failures=0;st.failUntil=0;st.blocked='';st.known=true;st.baseline=st.candidate||new Map(st.seen);st.dirty.clear();st.since=0;refresh(st);ledger(st,false);emit(st)}
 function failed(s){const st=sessions.get(s);if(!st||!demand(st))return 60000;st.failures++;st.headsHash='';st.reconciled=0;st.requestID=null;const delay=Math.min(900000,15000*2**Math.min(6,st.failures-1));st.failUntil=Date.now()+delay;emit(st);return delay}
 function unbind(s){dropInitialConsent30(s);const st=sessions.get(s);if(st!==current||!st)return;window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:{local:st.local,target:'remote',enabled:false,coveredAt:st.covered,pendingCount:pending(st),failures:st.failures,warning:false,message:'已停止本次会话的远端备份；已有恢复点保留。'}}));current=null;refreshActionLabels()}
 function activate(){const st=current;if(!st||!demand(st)||st.plan.running||document.hidden)return;const now=Date.now();if(now<st.failUntil)return;refresh(st);if(now>=(st.checked||0)+st.interval){st.required=now;st.requestID??=crypto.randomUUID();request(st.local,st.sync,st.requestID);st.wake(st.s,500)}emit(st)}
 window.addEventListener('inkstone-local-save',afterSave);
 window.addEventListener('inkstone-sync-reconciled30',e=>{const st=current;if(!st||!demand(st)||e.detail?.local!==st.local)return;if(st.requestID&&(e.detail.requestID!==st.requestID||!/^[a-f0-9]{64}$/.test(e.detail.headsHash||'')))return;st.headsHash=/^[a-f0-9]{64}$/.test(e.detail.headsHash||'')?e.detail.headsHash:'';st.requestID=null;st.reconciled=Date.now();if(!st.plan.running&&st.reconciled>=Math.max((st.checked||0)+st.interval,st.failUntil)){st.wake(st.s,20)}})
 window.addEventListener('online',activate);window.addEventListener('focus',activate);document.addEventListener('visibilitychange',()=>{if(!document.hidden)activate()})
 window.addEventListener('inkstone-backup-state-request30',e=>{if(current&&demand(current)&&(!e.detail?.local||e.detail.local===current.local))emit(current)});
 async function catalog(api,d,v,local,rows){const r=await api.send({...d,Local:local,Vault:v,Op:'backup-inspect',Item:'catalog30',Confirm:true,Target:d});if(api.vault()!==local)throw Error('库已切换。');if(r?.Error||!r)throw Error(r?.Error||'未能读取远端恢复点。');const map=new Map;for(const x of rows||[])if(x?.id)map.set(x.id,x);for(const x of r.BackupEntries30||[])if(x?.ID)map.set(x.ID,{id:x.ID,time:x.Time,keepTip30:!!x.Tip});return [...map.values()]}
 async function manual(api,s,schedule,valid){
 if(!valid()||s.paused||s.cfg.ReadOnly||!api.ready())throw Error('请先恢复双向同步并保存改动。');
 const local=api.vault(),id=crypto.randomUUID();await new Promise((resolve,reject)=>{let done=false;const finish=fn=>{if(done)return;done=true;clearTimeout(timer);window.removeEventListener('inkstone-sync-reconciled30',heard);fn()};
 const heard=e=>{if(e.detail?.local!==local||e.detail?.requestID!==id||!/^[a-f0-9]{64}$/.test(e.detail?.headsHash||''))return;s.manualBackupHeads30=e.detail.headsHash;setTimeout(()=>finish(()=>valid()&&api.vault()===local?resolve():reject(Error('库已切换，请重新核对。'))),0)};
 const timer=setTimeout(()=>finish(()=>reject(Error('尚未完成双向核对，未发布远端恢复点。请检查联网或待处理变更。'))),45000);window.addEventListener('inkstone-sync-reconciled30',heard);request(local,schedule,id)});
 if(api.mobilePolicy&&typeof api.mobilePolicy==='function'){const p=await api.mobilePolicy(local);if(!['wifi','wired','unmetered'].includes(p?.link))throw Error('请连 Wi-Fi 再创建远端备份，本机备份不受影响。')}
 }
 const tries=new WeakMap;
 function safeOp(api,s,op,heads){if(op==='backup-plan30-ready'&&!/^[a-f0-9]{64}$/.test(heads||''))throw Error('请先完成本轮双向核对。');return api.send({Op:op,Local:s.cfg.Local,Vault:s.cfg.Vault,Confirm:op!=='backup-plan30-state',...(op==='backup-plan30-ready'?{ExpectedBackupHeads30:heads}:{})})}
 function safePlan(p){return p?.Enabled===true&&['1','24','168','month'].includes(p.Unit)&&[3,7,30].includes(p.Limit)&&['folder','s3'].includes(p.Provider)}
 async function recover(api,s,wake,sync,get){if(!s||s.series||s.cfg.ReadOnly||s.paused||s.cfg.Local!==api.vault()||!s.lastOK||Date.now()-(tries.get(s)||0)<60000)return;tries.set(s,Date.now());
 try{const p=(await safeOp(api,s,'backup-plan30-state'))?.BackupPlan30;if(get()!==s||s.series||!safePlan(p)||s.cfg.Local!==api.vault())return;
 s.series={sealed30:true,planID:p.PlanID,dest:{Provider:p.Provider},completed:p.Completed||0,errors:0,limit:p.Limit,rotate:p.Rotate,unit:p.Unit,interval:p.Unit==='month'?new Date(new Date().getFullYear(),new Date().getMonth()+1,1).valueOf()-new Date(new Date().getFullYear(),new Date().getMonth(),1).valueOf():Number(p.Unit)*3600000};
 const st=bind(api,s,wake,sync);st.covered=p.LastAt||0;st.checked=p.LastAt||0;st.known=false;st.failures=p.Failures||0;st.blocked=p.NeedsReview?'远端恢复点需要重新核对。':'已恢复本机加密保存的备份计划，等待核对。';ledger(st,true);emit(st);wake(s,Math.max(20,Math.min(st.interval,(st.checked+st.interval)-Date.now())))}catch{}}
 const routeFields30=['Provider','Local','Vault','Endpoint','Prefix','Region'];
 const privateSource30=['User','Password','Token','Key','Certificate','SFTPKey'];
 const route30=q=>routeFields30.map(k=>typeof q[k]==='string'?q[k]:q[k]==null||q[k]===''?'':null);
 const sameRoute30=(a,b)=>a.every((x,i)=>x!==null&&x===b[i]);
 const draftHandle30=h=>typeof h==='string'&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(h);
 function initialConsent30(api,s){
  const p=s?.series;
  // Only invoked by the actual 'enable periodic backup' handler immediately
  // after its explicit destination confirmation. Consent is memory-only.
  if(!p||p.sealed30||!s.cfg.ResumeHandle||s.cfg.Local!==api.vault()||!p.dest)return;
  const route=route30(s.cfg);if(route.slice(0,4).some(x=>!x)||route.includes(null))return;
  Object.freeze(p.dest);
  const at=Date.now(),epoch=(initialEpochs30.get(s)||0)+1;initialEpochs30.set(s,epoch);initialConsents30.set(p,{s,p,target:p.dest,route,local:s.cfg.Local,handle:s.cfg.ResumeHandle,epoch,at,until:at+120000});
 }
 function dropInitialConsent30(s){if(!s)return;initialEpochs30.set(s,(initialEpochs30.get(s)||0)+1);if(s.series)initialConsents30.delete(s.series)}
 function canUseInitial30(api,s,p,st,c){
  return !!(c&&c.s===s&&c.p===p&&c.epoch===(initialEpochs30.get(s)||0)&&c.target===p.dest&&c.local===api.vault()&&s.series===p&&s.cfg.ResumeHandle===c.handle&&!s.cfg.DraftHandle&&demand(st)&&!s.paused&&!s.userHold&&!s.cfg.ReadOnly&&!document.hidden&&api.ready()&&Date.now()>=c.at&&Date.now()<=c.until&&sameRoute30(c.route,route30(s.cfg))&&!privateSource30.some(k=>s.cfg[k]!=null&&s.cfg[k]!=='')&&/^[a-f0-9]{64}$/.test(st.headsHash||'')&&st.reconciled>=st.required&&st.reconciled<=Date.now()&&!st.requestID&&Date.now()-st.reconciled<=60000)
 }
 function sourceReauth30(){return {Deferred30:'source-reauth'}}
 async function coldInitial30(api,s,p,st,call,data){
  const consent=initialConsents30.get(p);initialConsents30.delete(p); // single use, even on a rejected query
  if(!canUseInitial30(api,s,p,st,consent))return sourceReauth30();
  const expected=st.headsHash,reconciled=st.reconciled,tick=st.tick;let draft;try{draft=await api.send({Op:'draft-info',Local:s.cfg.Local})}catch{return sourceReauth30()}
  const cfg=draft?.Config;
  if(!canUseInitial30(api,s,p,st,consent)||st.headsHash!==expected||st.reconciled!==reconciled||st.tick!==tick||!draft||draft.Error||draft.Enabled!==true||!cfg||!sameRoute30(consent.route,route30(cfg))||!draftHandle30(cfg.DraftHandle)||privateSource30.some(k=>cfg[k]!=null&&cfg[k]!==''))return sourceReauth30();
  // The already-present scoped native DraftHandle path authorizes this one
  // backup, without giving ResumeHandle Target rights or reading a password.
  // JSON transport omits undefined ResumeHandle. No session/route mutation.
  const exact=st.headsHash;
  let result;try{result=await call(s,'backup',{...data,ExpectedBackupHeads30:exact,ResumeHandle:undefined,DraftHandle:cfg.DraftHandle})}catch{return sourceReauth30()}
  if(!result||result.Error||!demand(st)||!result.Backup30?.ID||result.Backup30.ID!==result.Generation)return sourceReauth30();
  if(!safePlan(result.BackupPlan30))p.coldOneTime30=true;
  return result
 }
 async function run(api,s,call){const p=s.series,st=sessions.get(s);if(!p||!st||!demand(st))throw Error('备份计划已改变。');
 if(p.sealed30){
 const requestedNow=st.force30===true&&Date.now()<=(st.forceUntil30||0);
 // Consent is single-use even if the native readiness/transfer fails. It is
 // never restored by a timer, network recovery, a stale callback or another vault.
 st.force30=false;st.forceUntil30=0;
 const ack=await safeOp(api,s,'backup-plan30-ready',st.headsHash);if(!ack||ack.Error||!demand(st))throw Error(ack?.Error||'请重新核对备份授权。');
 let r=await safeOp(api,s,requestedNow?'backup-plan30-run-now':'backup-plan30-run');
 if(!r||!demand(st))throw Error('未能完成已授权的增量备份。');
 if(r.ErrorKind==='backoff')r={...r,Deferred30:'backoff'};
 if(r?.BackupPlan30?.Enabled===false&&!r.Generation&&!r.Error)r={...r,Deferred30:'plan-disabled'};
 if(r.Deferred30){if(!['reconcile','unmetered','not-due','backoff','plan-disabled'].includes(r.Deferred30))throw Error('备份未返回可识别的状态。');return r}
 if(r.Error)throw Error(r.Error);return r}
 const data={Item:'incremental30',Target:p.dest,Confirm:true,ExpectedBackupHeads30:st.headsHash,BackupPlan30:{Unit:p.unit,Rotate:p.rotate,Limit:p.limit}};const r=s.cfg.ResumeHandle?await coldInitial30(api,s,p,st,call,data):await call(s,'backup',data);if(r?.Deferred30==='source-reauth')return r;if(safePlan(r.BackupPlan30)){p.sealed30=true;p.stored30=true;p.planID=r.BackupPlan30.PlanID}else{p.notSaved30=true}
 return r}
 async function stopPlan(api,s,cancel){if(!s)return;if(s.series){const p=s.series,st=sessions.get(s);dropInitialConsent30(s);if(st)st.revoking30=true;
 // A not-yet-enrolled transient plan must be cancellable, but never mistake
 // an unreadable/lost native state for a successful revocation. In-flight
 // initial backups retain the existing native stop path.
 if(!p.sealed30&&!p.running){
  let status;try{status=await safeOp(api,s,'backup-plan30-state')}catch{}
  if(!status||status.Error||!status.BackupPlan30||typeof status.BackupPlan30.Enabled!=='boolean'||s.series!==p||api.vault()!==s.cfg.Local){if(st)st.revoking30=false;throw Error('尚未确认本机备份授权状态，请稍后重试停止。')}
  if(status.BackupPlan30.Enabled===false&&!status.BackupPlan30.PlanID){cancel(s,'本次独立备份尚未登记，已取消。已有恢复点保留。');return}
 }
 const r=await safeOp(api,s,'backup-plan30-stop');if(!r||r.Error){if(st)st.revoking30=false;throw Error(r?.Error||'未能撤销已保存的备份计划。')}}try{const k=ledgerKey(sessions.get(s));if(k)localStorage.removeItem(k)}catch{}cancel(s)}
 async function force(api,s,wake,sync,get){if(!s||!s.series?.sealed30||s.series.running)return;
 const existing=sessions.get(s);if(existing?.failUntil>Date.now())throw Error('备份正在等待重试，请稍后再试。');
 await manual(api,s,sync,()=>get()===s&&!s.series.running);
 const st=bind(api,s,wake,sync);if(!demand(st)||st.failUntil>Date.now()||s.paused||s.cfg.ReadOnly)throw Error('同步或备份状态已改变，请稍后再试。');
 st.headsHash=s.manualBackupHeads30;st.reconciled=Date.now();st.requestID=null;st.required=st.reconciled;
 st.force30=true;st.forceUntil30=Date.now()+60000;wake(s,0)}
 function deferred(s,r){
 const st=sessions.get(s);if(!st||!demand(st)||!r?.Deferred30)return null;
 const code=r.Deferred30;let delay=60000,message='';
 if(code==='not-due'){message='尚未到下次自动备份时间；已有恢复点保留。';delay=Math.min(st.interval,60000)}
 else if(code==='reconcile'){message='源已更新，等待完成双向核对。';st.reconciled=0;st.headsHash='';st.requestID=null;st.required=Date.now();delay=3000}
 else if(code==='unmetered'){message='远端备份等待非计费网络；本机备份不受影响。'}
 else if(code==='backoff'){message='正在等待远端备份重试；已有恢复点保留。';delay=Math.max(15000,st.failUntil-Date.now(),60000)}
 else if(code==='plan-disabled'){message='自动备份计划已停止；已有恢复点保留。'}
 else if(code==='source-reauth'){message='未能确认独立备份登记，不会重复提交。请先在多端同步重新核对已记住的连接，再登记独立备份位置。已有恢复点保留。'}
 else throw Error('备份未返回可识别的状态。');
 // Deferred is not a new failure or a successful coverage receipt.
 st.blocked=message;emit(st);return {message,delay,stop:code==='plan-disabled'||code==='source-reauth'}
 }
 function includeTips(rows,kept){const ids=new Set(kept.map(x=>x.id));return [...(rows||[]).filter(x=>x.keepTip30&&!ids.has(x.id)),...kept]}
 function message(s){return s?.series?.sealed30?'已在本机加密保存计划。':s?.series?.notSaved30?'本次备份已完成；计划仅本次会话有效。':''}
 return {bind,ready,wrote,failed,unbind,catalog,manual,recover,run,stopPlan,message,force,deferred,includeTips,action,fixedPlanAction,isAction,initialConsent30,dropInitialConsent30,transientStop30};
})();

// SPDX-License-Identifier: GPL-3.0-only
// This is a rendezvous, NOT an authorization. It neither starts a connection,
// changes a permission nor initiates any local/remote IO. A request can only
// be fulfilled by an already-authorized fresh round for its own active vault.
const InkBackupReconcileRequest30=(()=>{
 'use strict';
 const queue=new Map(),passes=new WeakMap();let writes=0;
 const now=()=>performance.now();
 const prune=()=>{const t=now();for(const [id,v] of queue)if(t-v.when>45000)queue.delete(id)};
 window.addEventListener('inkstone-local-save',()=>{writes++});
 window.addEventListener('inkstone-sync-request-reconciliation30',e=>{
  const local=e.detail?.local,id=e.detail?.id;prune();
  if(typeof local!=='string'||local.length<1||local.length>128||
     typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)||
     queue.has(id)||queue.size>=12)return;
  queue.set(id,{id,local,when:now()});
 });
 const begin=s=>{prune();const rows=[...queue.values()].filter(x=>x.local===s?.cfg?.Local);
   if(rows.length)passes.set(s,{rows,writes});else passes.delete(s)};
 const observe=(s,hash)=>{const p=passes.get(s);if(p)p.hash=typeof hash==='string'&&/^[0-9a-f]{64}$/.test(hash)?hash:''};
 const committed=s=>{const p=passes.get(s);if(p)p.published=true};
 const finish=(api,s,state)=>{
  const pass=passes.get(s);passes.delete(s);if(!pass)return;
  queueMicrotask(()=>{
   // Recheck the exact session, pending edits, held data, vault switch,
   // native reconnect validation and UI scope after the async round settles.
   if(!pass.hash||pass.published||writes!==pass.writes||!state()||!s.firstConfirmed||s.cfg.ReadOnly||s.downgraded||
      s.cfg.Local!==api.vault()||!api.ready()||document.hidden||s.fgChecking30||s.pendingAdmin||
      s.disconnecting||s.leaving||s.paused||s.userHold||s.stopping||s.remotePending29||
      s.holdForLink||s.heldMedia?.size||s.heldUploads?.size||s.heldDownloads?.size||
      s.incomingHints?.length||s.ownHintIDs?.length||s.nextChoice)return;
   prune();for(const x of pass.rows)if(queue.get(x.id)===x){
    queue.delete(x.id);window.dispatchEvent(new CustomEvent('inkstone-sync-reconciled30',
     {detail:{local:x.local,requestID:x.id,headsHash:pass.hash}}));
   }
  });
 };
 return Object.freeze({begin,observe,committed,finish,pending32:s=>passes.has(s)});
})();

// inkstone-c30-duplicate-notes-v1
// SPDX-License-Identifier: GPL-3.0-only
// Factory identities only; never infer a private user's note identity from a title or content hash.
const InkDup30=(()=>{
 const titles=['砚记使用手册','知识库整理清单','一周阅读计划','灵感收集','周复盘'];
 const ids=['5aa0f7d9-1209-840e-96d9-78c9dcb8890f','7d79684f-717d-8e28-ae61-3e5f807571c2','23ba1031-da92-86a7-b0d1-69d7ad725189','4431cd70-2398-8877-b4ba-e6f640cf2f8e','eebbb0c8-7d71-81a4-9b9e-faa2674fc839'];
 const epoch=Date.UTC(2026,11,17); // built-in template edition, not the user's creation/edit time
 function seed(a){if(a.length!==titles.length||a.some((n,i)=>n.title!==titles[i]))throw Error('内置示例版本不一致。');a.forEach((n,i)=>{n.id=ids[i];n.created=n.updated=epoch+i});return a}
 let factory,baseline;
 function reference(fn){factory=fn;baseline=null}
 const json=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const fields=new Set(['id','title','folder','doc','tags','star','trash','created','updated','versions','schemaVersion','revision']);
 function blockID(id,path){const s=id+'/'+path+'/0';let a=2166136261,b=2246822507;for(let i=0;i<s.length;i++){let c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,3266489909)}return 'b-'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')}
 // Exact template document (including formatting, tasks, links, tags, star and folder).
 // Accept only initial path-derived block IDs, not copied/edited blocks with new IDs.
 function shape(n,byId){let ok=true;
  function walk(x,p){if(!x||typeof x!=='object')return x;const z={...x};
   if(z.attrs&&Object.hasOwn(z.attrs,'blockId')){if(z.attrs.blockId!==blockID(n.id,p))ok=false;z.attrs={...z.attrs,blockId:'(factory)'}}
   if(z.marks)z.marks=z.marks.map(m=>{if(m.type!=='wikiTarget')return m;let t=byId.get(m.attrs?.targetId);if(!t||!titles.includes(t.title))ok=false;return {...m,attrs:{...m.attrs,targetId:t?.title}}});
   if(z.content)z.content=z.content.map((c,i)=>walk(c,p+'_'+i));return z}
  const doc=walk(n.doc,'0');return ok?json([n.title,n.folder,n.tags,!!n.star,doc]):null
 }
 function targets(doc,cb){if(!doc)return;for(const m of doc.marks||[])if(m.type==='wikiTarget')cb(m.attrs?.targetId);for(const c of doc.content||[])targets(c,cb)}
 // This is strictly a preview; absence of old provenance means never auto-trash.
 function plan(notes){
  if(!factory)return [];
  let simple=notes.filter(n=>!n.trash&&titles.includes(n.title)&&n.updated===n.created&&Number.isSafeInteger(n.created)&&n.schemaVersion===2&&!n.versions?.length&&Object.keys(n).every(k=>fields.has(k)));
  if(new Set(simple.map(n=>n.title)).size===simple.length)return [];
  if(!baseline){const a=factory(),m=new Map(a.map(n=>[n.id,n]));baseline=new Map(a.map(n=>[n.title,shape(n,m)]))}
  const all=new Map(notes.map(n=>[n.id,n])),sets=new Map();for(const n of simple){const expected=baseline.get(n.title);if(!expected||shape(n,all)!==expected)continue;if(!sets.has(n.title))sets.set(n.title,[]);sets.get(n.title).push(n)}
  const extra=new Map();for(const [title,g] of sets){g.sort((a,b)=>Number(ids.includes(b.id))-Number(ids.includes(a.id))||a.created-b.created||a.id.localeCompare(b.id));for(const n of g.slice(1))extra.set(n.id,{id:n.id,title,keep:g[0].id,rev:n.revision||0})}
  // Never strand a wiki link from a retained note, its history, or a previously trashed note.
  const todo=notes.filter(n=>!extra.has(n.id));for(let i=0;i<todo.length;i++){const n=todo[i],protect=id=>{if(extra.delete(id))todo.push(all.get(id))};targets(n.doc,protect);for(const v of n.versions||[])targets(v.doc,protect)}
  return [...extra.values()].sort((a,b)=>a.title.localeCompare(b.title)||a.id.localeCompare(b.id))
 }
 function mount(x){const api=x.api;if(!api?.trashExamples30||!x.sync)return;
  const rows=plan(api.notes());if(!rows.length)return;
  const box=document.createElement('details'),summary=document.createElement('summary'),help=document.createElement('p'),list=document.createElement('ul'),btn=document.createElement('button'),msg=document.createElement('p');
  const vault=api.vault();box.className='s29-guide dup30-review';summary.textContent='核对重复内置示例（'+rows.length+'）';help.textContent='以下笔记与未修改的内置示例一致。请核对编号；不操作会保留全部，确认只移到本机回收站。请在断开同步后核对；不会自动删除云端记录。';
  btn.textContent='确认将列出的重复示例移到回收站';btn.type='button';btn.className='s29-button';msg.setAttribute('role','status');
  for(const r of rows){const li=document.createElement('li');li.textContent=r.title+'：保留 '+r.keep.slice(0,8)+'…，移至回收站 '+r.id.slice(0,8)+'…';li.title=r.keep+' / '+r.id;list.append(li)}
  box.append(summary,help,list,btn,msg);x.sync.append(box);
  btn.addEventListener('click',async e=>{if(!e.isTrusted||btn.disabled)return;btn.disabled=true;try{
   if(!box.isConnected||vault!==api.vault()||x.session())throw Error('请先断开同步，重新打开本页核对。');
   if(!api.ready()||json(plan(api.notes()))!==json(rows))throw Error('笔记已变化或正在保存，请重新打开本页核对。');
   await api.trashExamples30(rows.map(r=>r.id));msg.textContent='已移到回收站，可恢复。你的其他笔记未改动。';list.hidden=true;btn.hidden=true;
  }catch(err){msg.textContent=err.message;btn.disabled=false}})
 }
 // A restore-as-copy is allowed once per remote library / immutable source revision.
 // A locally edited or trashed restore copy never gets overwritten on a repeated click.
 async function recoveredId(vault,item,rev){if(!vault||!item||!rev)throw Error('备份缺少版本身份，未恢复。');const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json(['inkstone/restore-once/v1',vault,item,rev])));const h=[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')}
 return Object.freeze({seed,reference,plan,mount,recoveredId});
})();
// SPDX-License-Identifier: GPL-3.0-only
// Delays affect only opportunities to run an existing authorized scan; never commit a dirty editor or reset a failure by typing.
const InkRealtime30=(()=>{
 const states=new WeakMap(),now=()=>performance.now();
 const state=(s,t)=>{let a=states.get(s);if(!a){a={hot:t,first:0,lastWake:-1e6,heads:null};states.set(s,a)}return a};
 function notify(s,reason,t=now()){if(!s)return 0;const a=state(s,t);a.hot=t;
  if(reason==='save'){if(!a.first)a.first=t;return Math.max(0,Math.min(350,a.first+1100-t))}
  if(reason==='wake'&&t-a.lastWake<220)return -1;
  if(reason==='wake')a.lastWake=t;return 25
 }
 function scan(s,heads,t=now()){const a=state(s,t);a.first=0;
  // No note content or credentials retained. Unordered heads, including multiple conflict heads, are a network activity hint only.
  let count=0,moved=false;const m=new Map();
  for(const [k,v] of Object.entries(heads||{})){if(++count>20000){a.heads=null;return}const rev=Array.isArray(v)?v.map(x=>x.rev||x.ID||'').sort().join('|'):'';m.set(k,rev);if(a.heads&&a.heads.get(k)!==rev)moved=true}
  if(!a.heads||moved||a.heads.size!==m.size){a.hot=t;a.gen=(a.gen||0)+1}a.heads=m
 }
 function delay(s,t=now()){const a=state(s,t),idle=Math.max(0,t-a.hot),p=s.cfg.Provider;
  if(['github','gitea','forgejo'].includes(p))return idle<45000?12000:idle<180000?30000:75000;
  if(['onedrive','googledrive','dropbox'].includes(p))return idle<45000?5500:idle<180000?15000:40000;
  if(s.linkPolicy&&['mobile','metered','cellular'].includes(s.linkPolicy.link))return idle<45000?5500:idle<180000?12000:30000;
  return idle<45000?2200:idle<180000?7000:24000
 }
 function resume(s,fn){if(!s)return Promise.resolve().then(fn);if(s.fgChecking30)return s.fgChecking30;
 const checked=Promise.resolve().then(fn).finally(()=>{if(s.fgChecking30===checked)s.fgChecking30=null});s.fgChecking30=checked;return checked}
 function online(s){if(s&&!s.rateLimited30)s.retryAt28=0}
 function reconciled(s,api,more,warnings,again){
 if(!s||more||again||warnings.length||!api.ready()||s.cfg.Local!==api.vault()||s.cfg.ReadOnly||s.downgraded||s.holdForLink||s.userHold||s.paused||s.pendingAdmin||s.disconnecting||s.stopping||s.remotePending29||s.heldMedia?.size||s.heldUploads?.size||s.heldDownloads?.size||document.hidden)return false;
 const t=now(),a=state(s,t);if(a.gen!==a.done||!a.lastSignal||t-a.lastSignal>=300000){a.done=a.gen;a.lastSignal=t;const local=s.cfg.Local;queueMicrotask(()=>{if(api.ready()&&api.vault()===local&&!s.paused&&!s.disconnecting&&!s.userHold)window.dispatchEvent(new CustomEvent('inkstone-sync-reconciled30',{detail:{local}}))})}return true
 }
 return {notify,scan,delay,resume,online,reconciled}
})();
// SPDX-License-Identifier: GPL-3.0-only
// UI only. All account, capability, authorization and data operations stay in their native handlers.
// SPDX-License-Identifier: GPL-3.0-only. Layout and safe copy only; does not modify sync engine state.
// SPDX-License-Identifier: GPL-3.0-only
// Presentation only. No IPC, credential access, synthetic clicks, or timer-based state estimates.
// SPDX-License-Identifier: GPL-3.0-only
// These are configuration controls (not remote jobs). Their painted intent is never used by the engine as authorization.
// SPDX-License-Identifier: GPL-3.0-only
// Presentation layer only. Do not copy passwords, synthesize clicks, or infer authorization from UI.
function panel34(x, parts) {
 const {conn,group,menu,more,edit,leave,section,bg,rs,note,ids}=parts;
 const el=(tag,cls,txt)=>{const n=document.createElement(tag);n.className=cls;if(txt)n.textContent=txt;return n};
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','20');svg.setAttribute('height','20');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
 for(const cx of [5,12,19]){const c=document.createElementNS(svg.namespaceURI,'circle');c.setAttribute('cx',cx);c.setAttribute('cy','12');c.setAttribute('r','1.8');c.setAttribute('fill','currentColor');svg.append(c)}more.replaceChildren(svg);
 // Keep actions as native buttons. WebView2 exposes ARIA menuitems without the normal UIA Invoke path.
 const popupID='c34-actions-'+String(++panel34.seq);menu.id=popupID;more.removeAttribute('aria-haspopup');more.setAttribute('aria-controls',popupID);
 menu.setAttribute('role','group');menu.setAttribute('aria-label','连接操作');
 const sep=el('div','c34-divide');sep.setAttribute('role','separator');leave.before(sep);
 const wrap=more.parentNode;
 const close=()=>{menu.hidden=true;more.setAttribute('aria-expanded','false')};
 function keepInView(){requestAnimationFrame(()=>{if(menu.hidden||!wrap.isConnected)return;
  const b=menu.getBoundingClientRect();for(let n=wrap.parentElement;n;n=n.parentElement){const cs=getComputedStyle(n);if(!/(auto|scroll)/.test(cs.overflowY)||n.scrollHeight<=n.clientHeight)continue;const r=n.getBoundingClientRect();if(b.bottom>r.top+n.clientTop+n.clientHeight-2||b.top<r.top+n.clientTop){menu.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});break}}
 })}
 wrap.addEventListener('click',e=>{if(more.contains(e.target)&&!menu.hidden)keepInView()});
 wrap.addEventListener('keydown',e=>{if(e.key==='Tab'&&!menu.hidden)setTimeout(()=>{if(!wrap.contains(document.activeElement))close()},0)});
 wrap.addEventListener('keydown',e=>{
  if(!e.isTrusted||more.disabled)return;
  if(e.target===more&&['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();menu.hidden=false;more.setAttribute('aria-expanded','true');(e.key==='ArrowDown'?edit:leave).focus();keepInView();return}
  if(menu.hidden||!menu.contains(e.target))return;
  if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();(e.key==='Home'?edit:e.key==='End'?leave:e.target===edit?leave:edit).focus()}
 });
 const desc=(btn,txt)=>{const row=btn.parentElement,copy=el('div','c34-pref-copy'),sub=el('small','c34-help',txt);
 const id='c34-'+btn.dataset.c33Control+'-'+String(++panel34.seq);sub.id=id;btn.setAttribute('aria-describedby',id);copy.append(row.firstElementChild,sub);row.prepend(copy)};
 desc(bg,x.desktop?'最小化窗口后仍继续核对，退出应用后停止':'退到后台按系统调度预取正文，退出应用后停止');
 desc(rs,'本机加密保存连接凭据，下次打开自动续连');
 // Detach obsolete presentation, leaving controller references (and all persistence/verification paths) intact.
 const legacy=x.c30||x.mobileUI31, durable=x.durable28;
 const bgRow=legacy?.bg?.closest('.u30-swrow,.c31-pref');bgRow?.remove();x.info?.remove();
 for(const n of conn.querySelectorAll(':scope>.u30-ids,:scope>.u30-mobile-ids'))n.remove();
 legacy?.bgInfo?.remove();
 const cold=x.mobileUI31?.cold;
 // C33 only offers a trusted, explicitly confirmed one-way authorization here, not an independent "off".
 // Keep that original action, conditional on auto-resume; never mutate the saved policy on render.
 let policy=null,grant=null;
 if(cold){
   policy=el('div','c34-policy');policy.hidden=true;grant=el('small','c34-help');
   const t=el('span','', '退出后也同步已保存的正文');cold.textContent='授权';cold.setAttribute('aria-label','授权退出后同步已保存的正文');cold.classList.add('c34-grant');
   const cp=el('div','c34-pref-copy');cp.append(t,grant);const ok=el('span','c35-authorized','已授权');ok.hidden=true;policy.append(cp,cold,ok);section.insertBefore(policy,note);
 }
 durable?.remove();
 x.actions.classList.add('c34-aux');
 // This control opens the per-connection destination wizard, distinct from the backup tab.
 const paint=s=>{
  if(!policy)return;const st=x.mobileUI31.getState();
  policy.hidden=!(s&&(st?.PublishSaved||st?.ResumeOnOpen&&!cold.hidden));policy.querySelector('.c35-authorized').hidden=!st?.PublishSaved;
  if(!policy.hidden){const t=st.PublishSaved?'已单独授权；在「断开连接」中清除配置可撤销':'独立授权，仅发布已有共同版本且无附件的已保存正文';if(grant.textContent!==t)grant.textContent=t}
 };
 return paint
}
panel34.seq=0;
function controls33(x){
 const {box,end,run}=x, core=x.controls33;if(!core)return {paint(){},dispose(){}};
 const $=(tag,k,t)=>{const n=document.createElement(tag);if(k)n.className=k;if(t)n.textContent=t;return n};
 const button=(action,text,cls)=>{const b=$('button',cls||'c33-btn',text);b.type='button';b.dataset.c33Control=action;return b};
 const conn=x.actions?.closest('.s28-controls'),group=end.parentNode;
 if(!conn||!group)return {paint(){},dispose(){}};
 box.classList.add('c33-controls');end.dataset.c33Retired='';group.classList.add('c33-top-actions');
 const pause=button('pause','暂停同步'),more=button('more','···'),slot=$('span','c33-menu-wrap'),menu=$('div','c33-menu'),edit=button('edit','修改连接配置'),leave=button('disconnect','断开连接','c33-btn c33-red');
 more.setAttribute('aria-label','更多连接操作');more.setAttribute('aria-expanded','false');more.setAttribute('aria-haspopup','true');menu.hidden=true;menu.append(edit,leave);slot.append(more,menu);group.append(pause,slot);
 function open(on){menu.hidden=!on;more.setAttribute('aria-expanded',String(on))}
 const connectable=()=>{const s=x.session();return !!(box.isConnected&&x.active()===0&&s&&s.cfg.Local===x.api.vault())};
 const allowed=e=>e.isTrusted&&connectable();
 more.onclick=e=>{if(allowed(e))open(menu.hidden)};const outside=e=>{if(!slot.contains(e.target))open(false)},esc=e=>{if(e.key==='Escape'&&!menu.hidden){e.stopPropagation();open(false);more.focus()}};document.addEventListener('pointerdown',outside,true);slot.addEventListener('keydown',esc);
 const section=$('section','c33-switches'),note=$('span','c33-log-status');note.setAttribute('role','status');note.hidden=true;conn.prepend(section);section.append(note);
 const pref=(id,title)=>{const l=$('div','c33-row'),t=$('span','',title),b=button(id,'','c33-switch');b.setAttribute('aria-label',title);b.setAttribute('role','switch');b.setAttribute('aria-checked','false');l.append(t,b);section.insertBefore(l,note);return b};
 const bg=pref('background','本次会话后台同步'),rs=pref('resume','打开此库时自动恢复双向同步');
 const ids=$('div','c33-ids');conn.append(ids);const draw34=panel34(x,{conn,group,menu,more,edit,leave,section,bg,rs,note,ids});let idsOwner=null,idsKey='',pending=null,op=null,dlg=null,disposed=false;
 function meta(s){const key=JSON.stringify([s?.cfg.Vault,s?.device]);if(s===idsOwner&&key===idsKey)return;idsOwner=s;idsKey=key;ids.replaceChildren();if(!s)return;for(const [name,v] of [['库 ID',s.cfg.Vault],['本机 ID',s.device]]){if(!v)continue;const row=$('div','c33-id'),txt=$('span','',name),val=$('code','',String(v).slice(0,8)),copy=button('copy','复制','c33-copy');copy.setAttribute('aria-label','复制完整'+name);copy.onclick=async e=>{if(!allowed(e)||x.session()!==s)return;try{await navigator.clipboard.writeText(String(v));InkAsync31.toast(name+' 已复制')}catch{val.textContent=String(v);val.style.whiteSpace='normal'}};row.append(txt,val,copy);ids.append(row)}}
 const say=(t,err=false)=>{note.hidden=!t;note.textContent=t||'';if(t&&err)InkAsync31.toast(t,true)};
 const pub=s=>{const v={};for(const k of ['Local','Vault','Provider','Endpoint','Prefix','Region'])v[k]=s.cfg[k]||'';if(['webdav','sftp'].includes(v.Provider))v.User=s.cfg.User||'';return v};
 const req=async q=>{const r=await x.api.send(q);if(!r||r.Error)throw Error(r?.Error||'未收到本机操作回执。');return r};
 const ready=()=>core.state()||null;
 function change(b,get,fn){b.onclick=async e=>{
  if(!allowed(e)||pending||op||b.disabled)return;const s=x.session(),before=get(s),want=!before,t=pending={s,b,want};b.setAttribute('aria-checked',String(want));say('');
  try{
   // Commit track/thumb intent first. Dispatch native work after a painting
   // opportunity; bound the wait when the tab is backgrounded between events.
   await new Promise(go=>{let fired=false;const next=()=>{if(!fired){fired=true;go()}};const fallback=setTimeout(next,45);requestAnimationFrame(()=>setTimeout(()=>{clearTimeout(fallback);next()},0))});
   if(disposed||x.session()!==s||x.api.vault()!==s.cfg.Local)throw Error('连接已切换，未更改设置。');
   await fn(s,want);if(x.session()===s)await core.refresh();if(x.session()===s&&get(s)!==want)throw Error('本机未确认设置变更，保留原状态。')}
  catch(err){if(x.session()===s){say(err?.message||'未能保存设置，已恢复原状态。',true);try{await core.refresh()}catch{}}}
  finally{if(pending===t)pending=null;if(!disposed)paint()}
 }}
 change(bg,s=>!!s.background,async(s,v)=>{await core.bg();if(x.session()===s&&s.background!==v)throw Error('本次后台设置未保存，请重试。')});
 change(rs,()=>!!ready()?.ResumeOnOpen,async(s,v)=>{const st=await req({Op:'persistent-state',Local:s.cfg.Local});if(x.session()!==s)throw Error('同步会话已改变。');if(st.Enabled&&(!v||st.ResumeOnOpen||!x.api.tree||s.cfg.ResumeHandle||knownPrefs.get(s)===true||st.Manual)){const q=pub(s);delete q.User;const r=await req({...q,Op:v?'persistent-resume-on33':'persistent-resume-off33',Confirm:true});if(r.ResumeOnOpen!==v)throw Error('自动恢复设置未保存。');knownPrefs.set(s,true)}
 else if(v){const r=await req({...s.cfg,Op:'persistent-start',Confirm:true,ForegroundOnly:true,ResumeOnOpen:true,JobID:s.jobID||''});if(!r.Enabled)throw Error('当前连接未完成本机授权。');if(st.Enabled){const p=pub(s);delete p.User;await req({...p,Op:'persistent-resume-on33',Confirm:true})}knownPrefs.set(s,true)}else throw Error('未找到这份本机授权。')});
 const knownPrefs=new WeakMap();
 async function hold(want){if(op||pending)return;const t=op={kind:'hold'};if(want)say('正暂停新任务，等待当前操作收尾…');try{await core.hold(want);say('')}catch(e){say(e.message||'本机未确认同步状态。',true)}finally{if(op===t)op=null;if(!disposed)paint()}}
 pause.onclick=e=>{if(allowed(e))void hold(!x.session().userHold)};
 const resumed=e=>{if(e.isTrusted&&connectable()&&x.session()?.userHold){e.preventDefault();e.stopImmediatePropagation();void hold(false)}};
 run.addEventListener('click',resumed,true);
 async function disconnect(erase,editing){if(!connectable()||op||pending)return;const s=x.session(),p=pub(s),t=op={kind:'disconnect'};open(false);try{
 if(['webdav','sftp'].includes(p.Provider)&&!p.User&&s.draft31){
  const d=(await req({Op:'draft-display33',Local:p.Local})).Config;
  if(x.session()!==s||p.Local!==x.api.vault())throw Error('笔记库或连接已切换。');
  if(d?.DraftHandle===s.draft31&&InkRoutes33.scope(d,p))p.User=d.User||'';
 }
 if(s.series?.running||s.migrationInFlight)throw Error('请等待当前备份或迁移结束后再断开。');const result=await core.detach(s,erase);if(!result?.Stopped)throw Error('连接尚未确认断开。');
  if(disposed||p.Local!==x.api.vault())return;window.dispatchEvent(new CustomEvent(erase?'ink33-connection-forget':editing?'ink33-connection-edit':'ink33-connection-recent',{detail:p}));InkAsync31.toast(erase?'已断开并清除本机连接配置':editing?'请修改连接配置':'已断开；已记住的配置仍保留')}
 catch(e){InkAsync31.toast(e.message||'断开未完成，请重新核对。',true)}
 finally{if(op===t)op=null;if(!disposed)paint()}}
 edit.onclick=e=>{if(allowed(e))void disconnect(false,true)};
 leave.onclick=e=>{if(!allowed(e)||op||dlg)return;open(false);const s=x.session(),d=dlg=$('dialog','c33-dialog'),h=$('h3','','断开当前同步？'),p=$('p','','断开后将停止多端同步，不会删除本机或远端已有的笔记。'),label=$('label','c33-confirm-opt'),ck=$('input');ck.type='checkbox';ck.dataset.c33Control='erase';label.append(ck,document.createTextNode('同时清除本机保存的服务器地址与密码'));const foot=$('div','c33-foot'),cancel=button('cancel','取消'),confirm=button('confirm','确认断开');ck.onchange=()=>{confirm.textContent=ck.checked?'断开并清除配置':'确认断开';confirm.classList.toggle('c33-red',ck.checked)};cancel.onclick=ev=>{if(ev.isTrusted)d.close()};confirm.onclick=ev=>{if(!ev.isTrusted||!allowed(ev)||s!==x.session())return;const erase=ck.checked;d.close();void disconnect(erase,false)};foot.append(cancel,confirm);d.append(h,p,label,foot);document.body.append(d);d.setAttribute('aria-label',h.textContent);d.addEventListener('close',()=>{if(dlg===d)dlg=null;d.remove();if(connectable())more.focus()},{once:true});d.showModal();cancel.focus()};
 function paint(){if(disposed)return;const s=x.session(),st=ready(),live=!!s,paused=!!s?.userHold;box.dataset.c33Paused=String(paused);pause.hidden=!live;const label33=paused?'继续同步':'暂停同步';if(pause.textContent!==label33)pause.textContent=label33;slot.hidden=!live;section.hidden=!live;draw34(s);meta(s);if(!live){open(false);return}
 for(const [b,v]of [[bg,!!s.background],[rs,!!st?.ResumeOnOpen]]){b.setAttribute('aria-checked',String(pending?.b===b&&pending.s===s?pending.want:v));b.disabled=!!(pending||op||s.cfg.ReadOnly||s.paused||s.disconnecting||s.pendingAdmin||s.lanOnly&&b===rs||(!st&&b===rs)||!core.bgAllowed(s)&&b===bg||!core.resumeAllowed(s)&&b===rs);b.title=b.disabled?(pending||op?'设置正在保存，请稍候':s.paused?'请先继续同步':'当前连接尚未授权或不支持该选项'):''}
 pause.disabled=!!(op||pending||s.disconnecting);more.disabled=!!(op||pending||s.disconnecting);if(paused){const pill=box.querySelector('.c31-live-pill'),label=pill?.querySelector('span:last-child'),desc=box.querySelector('.c31-live-state');
 if(pill)pill.dataset.tone='neutral';if(label&&label.textContent!=='已暂停')label.textContent='已暂停';let at=Number.isFinite(s.lastOK)&&s.lastOK>0?' · 最近成功 '+new Date(s.lastOK).toLocaleTimeString('zh-CN',{hour12:false}):'';if(desc){desc.hidden=false;desc.textContent='自动同步已暂停'+at}}
 }
 return {paint,dispose(){disposed=true;dlg?.close();document.removeEventListener('pointerdown',outside,true);run.removeEventListener('click',resumed,true)}}
}
const InkConnected31=(()=>{
'use strict';
const node=(tag,cls='',label='')=>{const n=document.createElement(tag);if(cls)n.className=cls;if(label)n.textContent=label;return n};
const set=(n,text)=>{if(n.textContent!==text)n.textContent=text};
const hide=(n,v)=>{if(n.hidden!==v)n.hidden=v};
// SPDX-License-Identifier: GPL-3.0-only. Keep the original preference/authorization controls and event handlers.
function deadline31(work,ms=45000){let clock;try{return Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{clock=setTimeout(()=>reject(Error('请求超时，结果尚未核实。请刷新状态后重试。')),ms)})]).finally(()=>clearTimeout(clock))}catch(e){clearTimeout(clock);throw e}}
function mobile31(x,cap,device){
 const m=x.mobileUI31,media=x.media28;if(x.desktop||!m||!media||!device)return ()=>{};
 const controls=device.querySelector('.s28-controls'),durable=x.durable28,du=durable.closest('details.s28-durable-wrap');
 const capMeta=node('small','c31-pill c31-cap-count'),devMeta=node('small','c31-dev-meta','查看设备与授权'),mediaMeta=node('small','c31-dev-meta');cap.querySelector('summary').append(capMeta);device.querySelector('summary').append(devMeta);media.querySelector('summary').append(mediaMeta);media.open=false;media.classList.add('c31-fold');
 // Identity and both background preferences now live together, not in a separate disclosure.
 controls.append(durable);du?.remove();durable.classList.add('c31-mobile-durable');
 const row=(button,title,where)=>{const r=node('div','c31-pref'),n=node('span','',title);r.append(n,button);where.prepend(r);button.classList.add('c31-toggle');button.setAttribute('role','switch');button.setAttribute('aria-label',title);return r};
 const bgRow=row(m.bg,'允许本次会话后台同步',controls),resumeRow=row(m.start,'打开此库时自动恢复双向同步',durable),off=node('button','c31-toggle');
 off.type='button';off.setAttribute('role','switch');off.setAttribute('aria-label','打开此库时自动恢复双向同步');off.setAttribute('aria-checked','true');resumeRow.append(off);
 const cleanup=node('div','c31-clear-credentials'),stop=m.stop;stop.before(cleanup);cleanup.append(stop);stop.classList.add('c31-durable-action');
 const note=node('p','c31-durable-note');note.setAttribute('role','status');note.hidden=true;durable.append(note);let ticket=null,uncertain=false;
 const guard=()=>x.active()===0&&x.box.isConnected&&!!x.api.vault()&&(!x.session()||x.session()?.cfg.Local===x.api.vault());
 const oldStop=stop.onclick;
 const retryState=node('button','c31-query-state','刷新授权状态');retryState.type='button';retryState.hidden=true;note.after(retryState);
 const say=t=>{hide(note,!t);set(note,t)};
 async function verifiedState(local){const result=await deadline31(()=>x.api.send({Local:local,Op:'persistent-state'}),20000);if(!result||result.Error||typeof result.Enabled!=='boolean')throw Error('暂时无法核实授权状态，请刷新后重试。');if(guard()&&x.api.vault()===local)await deadline31(()=>m.refreshState(),20000);return result}
 retryState.onclick=async e=>{if(!e.isTrusted||ticket||!guard())return;const local=x.api.vault(),t=ticket={button:retryState,label:'查询中…'};paint();try{const v=await verifiedState(local);if(guard()&&x.api.vault()===local){uncertain=false;say(v.Enabled?'此设备仍有后台授权。':'已确认此设备没有后台授权。')}}catch(err){if(guard())say(err.message)}finally{if(ticket===t)ticket=null;paint()}};
 async function change(sender,e){
  if(!e.isTrusted||sender.disabled||!guard()||ticket||uncertain||x.sync31?.()?.loading||sender===off&&(stop.disabled||stop.hidden))return;
  const local=x.api.vault(),was=!!m.getState()?.Enabled,old=x.message?.textContent;
  if(sender===off&&!was)return;
  if(was&&!await confirm35('清除本机保存的此连接凭据，并关闭自动恢复与后台授权？本机笔记和远端文件不变。'))return;
  const t=ticket={button:sender,label:was?'清除中…':'授权中…'};say(was?'正在关闭后台授权并清除本机凭据…':'正在保存后台预取授权…');paint();
  try{await deadline31(()=>oldStop.call(stop,e),90000);if(!guard()||local!==x.api.vault())return;const v=await verifiedState(local);if(!guard()||local!==x.api.vault())return;
   if(!!v.Enabled===was)say(x.message?.textContent&&x.message.textContent!==old?x.message.textContent:(was?'凭据未清除，仍保留原授权；可以重试。':'授权未生效，请检查同步状态后重试。'));else say(was?'已关闭后台授权并清除本机凭据。':'后台预取授权已保存。')
  }catch(err){if(guard()&&local===x.api.vault()){uncertain=true;say(err?.message||'授权处理未完成，请刷新授权状态。')}}finally{if(ticket===t)ticket=null;paint()}
 }
 stop.onclick=e=>change(stop,e);off.onclick=e=>change(off,e);
 const blocked=new Map();
 function lock(btn,reason){if(reason){if(!blocked.has(btn))blocked.set(btn,{disabled:btn.disabled,title:btn.title});btn.disabled=true;btn.title=reason}
 else if(blocked.has(btn)){const prev=blocked.get(btn);btn.disabled=prev.disabled;btn.title=prev.title;blocked.delete(btn)}}
 for(const label of media.querySelectorAll(':scope>label')){const input=label.querySelector('input[type=checkbox]'),select=label.querySelector('select');if(input){label.classList.add('c31-pref','c31-media-pref');input.classList.add('c31-toggle');input.setAttribute('role','switch')}if(select){label.classList.add('c31-select-row');const holder=node('span','c31-select-wrap');select.before(holder);holder.append(select)}}
 const clear=[...media.querySelectorAll(':scope>button')].find(n=>n.textContent==='清理下载缓存');if(clear){const foot=node('div','c31-cache-line');clear.before(foot);foot.append(clear)}
 function paint(){const st=m.getState(),sess=x.session(),capText=cap.querySelector('.c31-cap-source')?.textContent||'',ok=capText.split(/\r?\n/).filter(v=>/^已验证[：:]/.test(v)).length;set(capMeta,ok?ok+' 项已验证':sess?.cfg?.ReadOnly?'只读':'待核对');capMeta.dataset.tone=ok?'ok':'neutral';const mode=sess?.linkPolicy?.mode,cache=sess?.linkPolicy?.cacheMiB;const modes={smart:'智能按需',wifi:'仅 Wi-Fi',all:'全部下载',manual:'手动下载'};set(mediaMeta,mode?[modes[mode]||'查看策略',Number.isFinite(cache)?'缓存 '+cache+' MiB':''].filter(Boolean).join(' · '):'查看策略');
 hide(bgRow,!!m.bg.hidden);m.bg.setAttribute('aria-checked',String(!!sess?.background));m.start.setAttribute('aria-checked','false');hide(off,!st?.ResumeOnOpen);hide(resumeRow,!!m.start.hidden&&!st?.ResumeOnOpen);hide(cleanup,!!stop.hidden);cleanup.dataset.erase=String(!!st?.Enabled);if(st?.Enabled){stop.setAttribute('aria-label','关闭后台授权并清除本机凭据')}else{stop.removeAttribute('aria-label')}
 const gate=x.sync31?.()?.loading?'正在核对同步状态，请稍后操作。':'';
 const reason=ticket?ticket.label+' 请稍后操作。':uncertain?'授权结果待核实，请先刷新授权状态。':gate;
 for(const btn of [stop,off,m.start,m.bg]){lock(btn,reason);if(ticket?.button===btn){btn.setAttribute('aria-busy','true');btn.dataset.c31Pending=ticket.label}else{btn.removeAttribute('aria-busy');delete btn.dataset.c31Pending}}
 if(ticket&&!note.hidden)note.classList.add('c31-working');else note.classList.remove('c31-working');
 if(gate&&!ticket&&!uncertain)say(gate);else if(!gate&&note.textContent==='正在核对同步状态，请稍后操作。')say('');
 hide(retryState,!uncertain);retryState.disabled=!!ticket;retryState.setAttribute('aria-busy',String(ticket?.button===retryState));set(retryState,ticket?.button===retryState?'查询中…':'刷新授权状态')
 }
 return paint
}

function board(x,compose){
 const b=compose(x),q=(root,sel)=>root?.querySelector(sel),{sync,box,run,end,list28:list}=x;
 const state=q(sync,'.s27-state'),actions=q(state,'.s27-buttons'),oldReview=list?.closest('.s28-review');if(!state||!actions||!oldReview)return b;
 const tag=x.desktop?'c31-desktop':'c31-mobile';box.classList.add('c31-sync-ui',tag);
 const copy=node('div','c31-current'),head=node('div','c31-head'),kicker=node('span','c31-kicker','当前服务'),name=node('strong','c31-name'),pill=node('span','c31-pill c31-live-pill'),mark=node('i','c31-dot'),pillLabel=node('span'),status=node('p','c31-live-state');
 pill.append(mark,pillLabel);mark.setAttribute('aria-hidden','true');head.append(name,pill);copy.append(kicker,head,status);state.prepend(copy);copy.hidden=true;
 run.classList.add('c31-check');end.classList.add('c31-stop');
 const alert=node('div','c31-alert'),alertIcon=node('span','c31-alert-icon','!'),alertText=node('span','c31-alert-text'),recover=node('button','c31-recover');alertIcon.setAttribute('aria-hidden','true');alertText.setAttribute('role','status');recover.type='button';alert.append(alertIcon,alertText,recover);state.after(alert);alert.hidden=true;
 const review=node('section','c31-review s28-review'),rh=node('div','c31-review-head'),heading=node('strong','','待核对项目'),count=node('span','c31-pill c31-count'),empty=node('div','c31-clear'),check=node('span','c31-checkmark','✓'),emptyCopy=node('span','c31-clear-copy','所有项目已完成核对，本地与远端数据保持一致，暂无冲突项'),refresh=node('button','c31-refresh'),reload=node('span','c31-reload','↻'),rfTitle=node('span','','刷新核对'),info=node('p','c31-no-proof');refresh.type='button';for(const el of [reload,check])el.setAttribute('aria-hidden','true');refresh.append(rfTitle,reload);empty.append(check,emptyCopy,refresh);rh.append(heading,count);oldReview.replaceWith(review);review.append(rh,list,empty,info);review.hidden=true;
 const cap=x.cap28,device=x.actions?.closest('.s28-section');for(const fold of [cap,device])if(fold){fold.classList.add('c31-fold');fold.open=false;}
 const capSource=q(cap,':scope>div'),checks=node('ul','c31-cap-rows');let capCache=null,capVerified=0;
 if(capSource){capSource.classList.add('c31-cap-source');capSource.after(checks)}
 const pairing=x.pairing;let pairPanel=null;
 function tidyPair(){if(!x.desktop||!pairing)return;const btn=[...pairing.querySelectorAll('button')].find(v=>v.textContent.trim()==='显示三分钟配对码');if(!btn||btn.closest('.c31-pair-line'))return;
 const parent=btn.parentElement,labels=[...parent.querySelectorAll(':scope>label')].filter(v=>v.querySelector('input[type=checkbox]')),discover=labels.find(v=>v.textContent.includes('三分钟内允许附近设备发现'));if(!discover)return;const row=node('div','c31-pair-line');btn.before(row);row.append(discover,btn);btn.classList.add('c31-pair-button');pairPanel=parent}
 function displayCapabilities(){if(!capSource)return;const value=capSource.textContent||'';if(value===capCache)return;capCache=value;capVerified=0;const frag=document.createDocumentFragment();for(const line of value.split(/\r?\n/).filter(Boolean)){const match=/^(已验证|未验证)[：:]\s*(.+)$/.exec(line),ok=match?.[1]==='已验证';if(ok)capVerified++;const li=node('li','c31-cap-row'),icon=node('span','c31-cap-status',ok?'✓':match?'!':'·');li.dataset.tone=match?(ok?'ok':'warn'):'neutral';icon.setAttribute('aria-hidden','true');li.setAttribute('aria-label',line);li.append(icon,node('span','',match?match[2]:line));frag.append(li)}checks.replaceChildren(frag)}
 const capMeta=q(cap,'.u30-summary'),devMeta=q(device,'.u30-summary');capMeta?.classList.add('c31-pill','c31-cap-count');devMeta?.classList.add('c31-dev-meta');
 const paintMobile=mobile31(x,cap,device);
 let lastBusy=false,clicked=false,recovering=false,localIssue='',disposed=false,lastView=null;
 function current(){try{return x.sync31?.()||null}catch{return null}}
 function guard(e){return e.isTrusted&&!disposed&&box.isConnected&&x.active()===0}
 recover.addEventListener('click',async e=>{if(!guard(e)||recovering||clicked)return;const st=current();if(!st||st.busy)return;if(!st.recoverLabel&&!localIssue){x.run.scrollIntoView({block:'nearest'});x.run.focus({preventScroll:true});return}
 const repair=st.recoverLabel?x.recover31:x.refresh31;if(typeof repair!=='function')return;recovering=true;localIssue='';draw();try{await repair()}catch(err){localIssue=err?.message||'恢复未完成，请重试。'}finally{recovering=false;if(!disposed)draw()}});
 refresh.addEventListener('click',async e=>{if(!guard(e)||recovering)return;const st=current();if(!st||st.busy||clicked||st.phase!=='active'||st.error||st.items!==0||!st.consistent||!st.confirmed)return;
 clicked=true;localIssue='';draw();try{await x.refresh31()}catch(err){localIssue=err?.message||'刷新核对未完成，请重试。'}finally{clicked=false;if(!disposed)draw()}
 });
/* C32: one state owner, one visible control label, one retry action. */
 const slow=node('aside','c32-slow');slow.setAttribute('role','status');slow.hidden=true;alert.after(slow);
 let tSlow=0,progressKey=null,nowSlow=false;
 const clearSlow=()=>{clearTimeout(tSlow);progressKey=null;nowSlow=false;slow.hidden=true};
 const oc33=x.c30||x.mobileUI31;for(const b33 of [oc33?.bg,oc33?.start])if(b33)b33.dataset.c33Retired='';if(x.c30?.stop)x.c30.stop.dataset.c33Retired='';if(x.info)x.info.dataset.c33Retired='';const c33=controls33(x); x.durable28?.classList.add('c33-dev-durable');
 function freeRun(s,sess){return !!sess&&!s?.loading&&!s?.localSaving&&!sess.cfg.ReadOnly&&!sess.pendingAdmin&&!sess.series?.running&&!sess.disconnecting&&!sess.leaving&&(!s?.busy||s.listening||sess.watching31)}
 run.addEventListener('click',e=>{const s=current();if(run.disabled||s?.loading||s?.localSaving||!freeRun(s,x.session())){e.preventDefault();e.stopImmediatePropagation();return}localIssue=''},true);
 function draw(){if(disposed)return;const s=current(),sess=x.session(),phase=s?.phase||'local',saving=!!s?.localSaving,items=Number.isSafeInteger(s?.items)&&s.items>=0?s.items:null;
 const checking=!!(s?.loading||(s?.busy&&!s?.listening&&!sess?.watching31)||clicked||recovering),isErr=!saving&&!!(s?.error||localIssue),risk=String(s?.risk||'');
 const pending=!saving&&!checking&&(phase==='pending'||!!risk);
 const forks32=Number.isSafeInteger(sess?.forks32)&&sess.forks32>0?sess.forks32:0;
 const reviewedForks=!!(forks32&&sess&&phase==='active'&&s.confirmed&&!saving&&!isErr&&!checking&&!items&&!s.queued32);
 const proof=!forks32&&!!(sess&&phase==='active'&&s.confirmed&&s.consistent&&!isErr&&!saving&&!checking&&!s.queued32&&items===0);
 const view=!!s&&(!!sess||phase==='closed'||phase==='retry'||isErr);
 state.classList.toggle('c31-live',view);hide(copy,!view);sync.classList.toggle('c31-with-error',isErr);
 sync.classList.toggle('c32-summary-only',view&&(pending||saving||checking||isErr||proof)&&(!x.message?.textContent||/远端.*本机|确认后|核对|本机笔记尚未保存|后台操作已返回/.test(x.message.textContent)));
 const retriable=!!(sess&&isErr&&!risk&&!saving&&!sess.cfg.ReadOnly&&s?.recoverLabel);
 hide(alert,!isErr||checking);if(isErr){set(alertText,String(s?.error||localIssue));set(recover,s?.recoverLabel||'重新连接');hide(recover,!!sess);recover.disabled=checking;recover.setAttribute('aria-busy','false')}
 if(checking&&!saving&&sess){const stamp=[sess.device||'',phase,sess.textDone||0,sess.mediaDone||0,sess.lastOK||0].join(':');if(stamp!==progressKey){clearSlow();progressKey=stamp;tSlow=setTimeout(()=>{if(!disposed&&progressKey===stamp){nowSlow=true;set(slow,'核对耗时较长，仍在后台进行。你可以继续编辑笔记。');slow.hidden=false}},60000)}}else clearSlow();
 const tone=saving?'neutral':checking?'accent':isErr||pending||phase==='paused'||items>0?'warn':proof?'ok':'neutral';
 pill.dataset.tone=tone;
 set(name,sess?(x.providers28?.[sess.cfg.Provider]||'同步服务'):'尚未连接');
 set(pillLabel,saving?'等待本机保存':checking?'正在核对':isErr?(phase==='closed'?'会话已关闭':phase==='pending'?'等待重新确认':'连接需处理'):pending?'等待确认':phase==='paused'?'已暂停':items>0?'有项目待核对':proof?'已同步':reviewedForks?'已完成核对':s?.queued32?'等待推送':phase==='active'&&s?.confirmed?'已开启自动同步':phase==='readonly'?'只读连接':phase==='connecting'?'连接中':'尚未连接');
 const at=Number.isFinite(s?.lastOK)&&s.lastOK>0?'最近成功 '+new Date(s.lastOK).toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
 let desc;if(saving)desc='等待本机保存完成，随后自动核对';else if(pending){const remote=Number.isSafeInteger(sess?.count31)?'远端 '+sess.count31+' 项':'';const local=x.api.notes?.()?.filter(n=>!n.trash)?.length;desc=[remote,Number.isSafeInteger(local)?'本机 '+local+' 篇':'','确认后开始前台自动同步'].filter(Boolean).join(' · ')}
 else if(checking)desc=['正在核对变更',at].filter(Boolean).join(' · ');else if(isErr)desc=at||'本机笔记已保留';else if(s?.queued32)desc='本机已保存 · '+s.queued32+' 项等待推送';else desc=[at,s?.listening?'实时监听中':s?.polling?'定期核对中':phase==='active'?'前台自动同步':phase==='readonly'?'仅预览远端数据':''].filter(Boolean).join(' · ');
 set(status,desc);status.title=desc;hide(status,!desc);
 if(view&&sess){const label=saving?'等待保存':checking?'核对中…':retriable?(s.recoverLabel==='重新连接'?'重新连接':'立即重试'):risk?'核对并确认风险':pending?'确认并开始自动同步':phase==='paused'?'继续同步':'立即核对';
 set(run,label);run.title=label;const disabled32=!freeRun(s,sess)||checking;if(run.disabled!==disabled32)run.disabled=disabled32;run.setAttribute('aria-busy',String(checking&&!saving));run.setAttribute('aria-label',label)}
 hide(review,!sess&&!isErr);set(count,items===null?'尚未核对':items+' 项待处理');count.dataset.tone=items>0?'warn':'neutral';
 hide(info,true);hide(empty,!!items&&!saving&&!checking&&!risk);const kind=checking?'busy':proof?'ok':'info';empty.dataset.c32=kind;empty.dataset.checking=String(checking);set(check,checking?'':proof?'✓':'ⓘ');set(emptyCopy,saving?'等待本机保存完成…':checking?'正在核对本地与远端…':risk?risk:reviewedForks?'核对已完成，已保留 '+forks32+' 篇笔记的冲突副本。':proof?'所有项目已完成核对，本地与远端数据保持一致，暂无冲突项':pending?'确认同步前，将重新核对本地与远端。':isErr?'尚未核实本轮结果。':s?.queued32?'本机已保存，等待后台推送。':phase==='readonly'?'当前为只读连接，尚未确认双端一致。':'尚未完成本轮核对。');set(rfTitle,'刷新核对');refresh.disabled=checking||saving||!proof;hide(refresh,!checking&&!proof);refresh.title=checking?'核对进行中':'';refresh.setAttribute('aria-busy','false');
 c33.paint();paintMobile();displayCapabilities();if(capMeta&&capVerified>0)set(capMeta,capVerified+' 项已验证');if(capMeta){const ok=!isErr&&!!sess&&/^\d+ 项已验证$/.test(capMeta.textContent);capMeta.dataset.tone=ok?'ok':'neutral'}
 }
 // C28 mutates its legacy status text asynchronously. Observe source nodes, never our own writes.
 const mo=new MutationObserver(draw);for(const el of [x.message,list,x.run])if(el)mo.observe(el,el===x.run?{attributes:true,attributeFilter:['disabled'],childList:true}:{childList:true});
 const layoutObserver=new MutationObserver(()=>{tidyPair();displayCapabilities()});if(pairing)layoutObserver.observe(pairing,{childList:true,subtree:true});if(capSource)layoutObserver.observe(capSource,{childList:true});tidyPair();
 const oldSync=b.sync,dispose=b.dispose;b.sync=i=>{oldSync(i);if(i===0)draw()};b.dispose=()=>{disposed=true;c33.dispose();clearSlow();mo.disconnect();layoutObserver.disconnect();dispose()};draw();return b
}
return {board};
})();
/* C31: Android archive UI */
// SPDX-License-Identifier: GPL-3.0-only
// Android-only presentation. Move the original trusted controls; never synthesize an activation.
function inkMobileArchive31(x){
 const q=(r,s)=>r?.querySelector(s),el=(t,c='',v='')=>{const e=document.createElement(t);if(c)e.className=c;if(v)e.textContent=v;return e},write=(e,v)=>{if(e&&e.textContent!==v)e.textContent=v};
 const svg=(d)=>{const ns='http://www.w3.org/2000/svg',e=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');for(const [k,v]of Object.entries({viewBox:'0 0 24 24',height:'17',width:'17',fill:'none',stroke:'currentColor','stroke-width':'1.65','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))e.setAttribute(k,v);p.setAttribute('d',d);e.append(p);return e};
 const ic={point:'M3.5 7h17v12.5h-17z M2.8 4.4h18.4v3H2.8z M9 11h6',loc:'M3.2 7.4V5.2h6l2.1 2.2h9.5v11.5H3.2z',recover:'M3 9h5 M3 9V4 M3.2 9a8.2 8.2 0 1 1 .5 7 M12 7.5V12l3 2',refresh:'M20 8.7A8.3 8.3 0 1 0 20 15 M20.5 4v5h-5'};
 const fold=(d,path)=>{const s=q(d,':scope>summary');if(!s)return;d.classList.add('m31-fold');if(!q(s,'svg'))s.prepend(svg(path))};
 const sw=(b,on,label)=>{b.classList.add('m31-sw');b.setAttribute('role','switch');b.setAttribute('aria-label',label);b.setAttribute('aria-checked',String(on));b.title=label};
 const local=q(x.backup,'.m30-backup-card'),remote=q(x.backup,'.s28-remote');if(!local||!remote)return;
 const find=k=>q(local,'[data-m30-backup='+k+']'),on=find('enable'),off=find('disable'),choose=find('choose'),now=find('now'),refresh=find('status'),field=q(local,'.m30-field'),line=q(local,'.m30-backup-status'),caption=q(local,'.m30-backup-caption'),head=q(local,':scope>strong'),cold=q(local,'.m30-cold'),choices=q(local,'select[aria-label="已核验的恢复点"]'),all=[...local.querySelectorAll('button')],preview=all.find(b=>b.textContent==='预览恢复点'),exportB=all.find(b=>b.textContent==='导出此恢复点为 ZIP'),importB=q(local,'[data-act="backup-menu"]'),choiceLine=exportB?.nextElementSibling,actions=q(local,'.m30-actions');
 if(!head||!line||!on||!off||!choose||!now||!refresh||!choices||!cold||!field||!preview||!importB||!choiceLine)return;
 const row=el('div','m31-heading'),switchBox=el('div','m31-switchbox'),bar=el('div','m31-local-status'),dir=el('div','m31-directory'),copy=el('div','m31-copy'),dirMeta=el('span','','正在核对…'),ops=el('div','m31-secondary'),recovery=el('section','m31-recovery'),label=el('label','m31-labeled'),cap=el('span','','选择恢复点'),holder=el('span','m31-selectwrap'),empty=el('small','m31-empty','尚无本机恢复点'),hint=el('span','m31-dir-title','备份目录');
 local.classList.add('m31-local');head.before(row);row.append(head,switchBox);sw(on,false,'本机定期备份');sw(off,true,'本机定期备份');switchBox.append(on,off);
 refresh.setAttribute('aria-label','刷新备份状态');refresh.title='刷新状态';refresh.replaceChildren(svg(ic.refresh));bar.append(line,refresh);line.textContent='正在核对本机备份状态…';copy.append(hint,dirMeta);dir.append(copy,choose);label.append(cap,holder);holder.append(choices);ops.append(preview,importB);recovery.append(label,empty,ops,exportB,choiceLine,cold);fold(cold,ic.recover);
 local.append(caption,bar,dir,field,now,recovery);actions.remove();x.backActions.remove();
 // A new view starts unverified, not temporarily enabled while the first native status is pending.
 on.disabled=true;off.hidden=true;now.disabled=true;let directoryReady=false,hadStatus=false,entryRead=false;const why=el('small','m31-disabled-reason','核对目录授权后可开始备份。');why.id='b31-local-reason-'+crypto.randomUUID();now.after(why);for(const b of [now,on])b.setAttribute('aria-describedby',why.id);const reason=m=>{write(why,m);why.hidden=!m;for(const b of [now,on]){if(m)b.title=m;else b.removeAttribute('title')}};reason(why.textContent);
 function localPaint(d){if(d?.target!=='local'||d.local!==x.api.vault())return;if(d.statusError31){directoryReady=false;hadStatus=false;now.disabled=on.disabled=true;write(dirMeta,'未能核对目录授权');bar.dataset.tone='warn';reason('请先刷新并核对备份状态。');return}if(typeof d.ready==='boolean'){directoryReady=d.ready;hadStatus=true;reason(directoryReady?'':'请先选择独立目录，再开始备份。');write(dirMeta,directoryReady?(d.directoryLabel||'已选择独立备份目录'):'尚未选择独立目录');dirMeta.title=dirMeta.textContent}if(typeof d.enabled==='boolean'&&hadStatus){on.hidden=d.enabled;off.hidden=!d.enabled;on.disabled=!directoryReady||d.enabled;off.disabled=!d.enabled;choose.disabled=d.enabled;const freq=q(field,'select');freq.disabled=d.enabled;if(d.period&&d.enabled)freq.value=d.period;now.disabled=!directoryReady}
 const warn=d.warning||Number(d.failures)>0,ok=Number(d.coveredAt)>0&&d.pendingCount===0;bar.dataset.tone=warn?'warn':ok?'ok':'neutral';}
 const selection=()=>{const none=!choices.options.length||choices.hidden;label.hidden=none;preview.disabled=none;preview.hidden=false;empty.hidden=!none;ops.dataset.count=none?'1':'2';if(none)exportB.hidden=true};
 const mo=new MutationObserver(selection);mo.observe(choices,{childList:true,attributes:true,attributeFilter:['hidden']});selection();
 const target=q(remote,'.s27-target'),pane=q(x.work,'.m30-remote-plan'),freq=q(pane,'select[aria-label="备份间隔"]'),rotate=q(pane,'select[aria-label="备份保留方式"]'),count=q(pane,'select[aria-label="本次最多备份"]'),start=[...(pane?.querySelectorAll('button')||[])].find(b=>b.textContent.trim()==='启用定期备份'),originalNow=[...x.work.querySelectorAll('button')].find(b=>InkBackup30.isAction(b,'now')),stop=x.seriesStop;
 const onState=e=>{if(!x.box.isConnected)return;localPaint(e.detail);if(e.detail?.target==='remote'&&e.detail.local===x.api.vault())planPaint()};window.addEventListener('inkstone-backup-state30',onState);
 fold(target,ic.loc);fold(x.panels,ic.point);
 const planRow=el('div','m31-plan-row'),planCopy=el('div','m31-copy'),planHint=el('small'),begin=el('button','m31-switch-start'),cancel=el('button','','取消设置'),confirmBar=el('div','m31-confirmbar'),grid=el('div','m31-plan-grid'),countLabel=el('label','m30-field'),draftMsg=el('p','m31-draft-msg'),lifecycle={draft:false,dirty:false,owner:null,local:'',tab:-1};let lastState=null,cleanup=()=>{};
 function planPaint(){if(!pane||!start||!stop||!freq||!rotate||!count)return;const s=x.session(),p=s&&s.cfg?.Local===x.api.vault()?s.series:null,tab=x.active();if(lifecycle.owner!==s||lifecycle.local!==x.api.vault()||tab!==1){lifecycle.draft=false;lifecycle.dirty=false;lastState=null}lifecycle.owner=s;lifecycle.local=x.api.vault();lifecycle.tab=tab;if(p&&lastState!==p){lifecycle.dirty=false;lifecycle.draft=false}
 // Retain a staged adjustment only when the original plan was actually stopped.
 if(lastState&&!p&&lifecycle.dirty){lifecycle.draft=true;lifecycle.dirty=false}
 lastState=p||null;const draft=!p&&lifecycle.draft;if(p&&!lifecycle.dirty){freq.value=String(p.unit);rotate.value=p.rotate?'rotate':'limit';if([...count.options].some(o=>o.value===String(p.limit)))count.value=String(p.limit)}
 countLabel.hidden=count.hidden=rotate.value!=='limit';begin.hidden=!!p;begin.disabled=!s||s.paused||s.disconnecting||s.cfg?.ReadOnly;begin.setAttribute('aria-expanded',String(draft));stop.hidden=!p;start.hidden=!draft;confirmBar.hidden=!draft;freq.disabled=rotate.disabled=count.disabled=!p&&!draft;
 write(planHint,p?(p.sealed30&&p.planID?'计划已开启。':'已开启本次计划，等待首次归档。')+(p.rotate?'按近 7 日、4 周、12 月轮换。':'达到 '+p.limit+' 份后暂停。'):draft?'选择频率与轮换方式，确认授权后才会启动。':'按频率生成独立恢复点，可按日、周、月轮换。');
 draftMsg.hidden=!(p&&lifecycle.dirty);if(!draftMsg.hidden)write(draftMsg,'更改尚未生效。请先关闭原计划，再确认启用新设置。');pane.dataset.m31Plan=p?'active':draft?'draft':'off'}
 if(start&&stop&&originalNow&&freq&&rotate&&count){remote.classList.add('m31-remote');pane.classList.add('m31-plan');const prevInfo=q(pane,':scope>p');if(prevInfo)prevInfo.hidden=true;sw(begin,false,'定期按计划备份');sw(stop,true,'定期按计划备份');begin.type=cancel.type='button';planCopy.append(el('strong','','定期按计划备份'),planHint);planRow.append(planCopy,begin,stop);pane.prepend(planRow);planCopy.classList.add('m31-plan-copy');grid.append(freq.closest('label'),rotate.closest('label'));countLabel.append(el('span','','最多保留'),count);write(start,'确认启用计划');confirmBar.append(start,cancel);pane.append(grid,countLabel,draftMsg,confirmBar);
 // Stop remains the original trust-bound button. An unconfirmed draft never writes settings or credentials.
 const changed=()=>{if(x.session()?.series)lifecycle.dirty=true;planPaint()};
 for(const n of [freq,rotate,count])n.addEventListener('change',changed);
 const clicks=e=>{const b=e.target.closest('button');if(b!==begin&&b!==cancel||!e.isTrusted)return;e.preventDefault();e.stopPropagation();const s=x.session();if(!s||s.cfg?.Local!==x.api.vault()||s.series||s.paused||s.disconnecting||s.cfg.ReadOnly)return;
 lifecycle.draft=b===begin?!lifecycle.draft:false;if(lifecycle.draft){target.open=true}else if(b===cancel)target.open=false;planPaint()};
 x.backup.addEventListener('click',clicks,true);cleanup=()=>{x.backup.removeEventListener('click',clicks,true);for(const n of [freq,rotate,count])n.removeEventListener('change',changed)};
 originalNow.classList.add('m31-soft-create');x.work.append(originalNow);planPaint()}
 return {sync(){planPaint();if(x.active()!==1){entryRead=false;return}if(!entryRead){entryRead=true;queueMicrotask(()=>{if(x.box.isConnected&&x.active()===1&&!hadStatus&&refresh.dataset.loading!=='true')x.readStatus()})}},dispose(){mo.disconnect();cleanup();window.removeEventListener('inkstone-backup-state30',onState)}};
}
const InkFinalUI30=(()=>{
'use strict';
const one=(n,s)=>n?.querySelector(s),el=(tag,c='',t='')=>{const d=document.createElement(tag);if(c)d.className=c;if(t)d.textContent=t;return d};
function mobileIdentity(x){
 const out=el('div','u30-mobile-ids'),live=()=>x.box.isConnected&&x.session()?.cfg?.Local===x.api.vault(),status=el('span','u30-mobile-copy-sr');status.setAttribute('role','status');x.info.classList.add('u30-mobile-source');x.info.after(out);out.hidden=true;let owner=null,fingerprint='';
 return ()=>{const s=x.session(),next=(s?.cfg?.Vault||'')+'|'+(s?.device||'')+'|'+(s?.cfg?.Local||'');if(!s||!s.device||!s.cfg?.Vault||!live()){owner=null;fingerprint='';out.hidden=true;out.replaceChildren(status);status.textContent='';return}if(s===owner&&next===fingerprint&&!out.hidden)return;owner=s;fingerprint=next;out.replaceChildren(status);status.textContent='';for(const [title,value]of [['库 ID',s.cfg.Vault],['本机 ID',s.device]]){const row=el('div','u30-mobile-id'),label=el('span','',title),short=el('code','',String(value).slice(0,8)),copy=el('button','u30-mobile-copy','复制');copy.type='button';copy.setAttribute('aria-label','复制完整'+title);copy.onclick=async e=>{if(!e.isTrusted||x.session()!==s||!live()||!row.isConnected)return;try{await navigator.clipboard.writeText(value);if(live()&&x.session()===s)status.textContent=title+' 已复制'}catch{if(!live()||x.session()!==s||!row.isConnected)return;const field=el('input','u30-mobile-full');field.type='text';field.readOnly=true;field.value=value;field.setAttribute('aria-label','完整'+title+'，请长按复制');const shrink=el('button','u30-mobile-copy','收起');shrink.type='button';shrink.onclick=ev=>{if(ev.isTrusted&&row.isConnected&&x.session()===s){row.replaceChildren(label,short,copy);copy.focus()}};row.replaceChildren(label,field,shrink);field.focus();field.select();status.textContent='请长按复制完整'+title} };row.append(label,short,copy);out.append(row)}out.hidden=false}
}
function desktopGroup(x){
 const card=one(x.backup,'.s28-local'),area=one(card,'.u30-local-actions'),now=one(area,'button.u30-primary'),bar=one(card,'.s27-buttons');if(now){now.textContent='立即备份';now.setAttribute('aria-label','立即执行本机增量备份');if(bar){now.hidden=true;bar.prepend(now);bar.classList.add('u30-final-actions')}}
 const select=one(x.panels,'select');if(!select)return ()=>{};function empty(){if(!select.options.length)select.add(new Option('暂无恢复点，可在下方输入编号',''))}
 const observer=new MutationObserver(empty);observer.observe(select,{childList:true});empty();return ()=>observer.disconnect()
}
function board(x,build){const bridge=build(x);const cleanup=x.desktop?desktopGroup(x):null,draw=x.desktop?()=>{}:mobileIdentity(x);const prev=bridge.sync,dispose=bridge.dispose;bridge.sync=i=>{prev(i);draw()};bridge.dispose=()=>{cleanup?.();dispose()};draw();return bridge}
return {board}
})();
// Local, non-secret locator only. Legacy portable files are intentionally host-only.
const InkRoutes33=(()=>{
 const kinds=new Set(['webdav','hub','s3','sftp','gitea','forgejo','github','folder','onedrive','dropbox','googledrive','saf']),ids=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
 const key=id=>'inkstone-recent-verified-v33/'+id;
 function clean(d){if(!d||!kinds.has(d.Provider)||!d.Local||!ids.test(d.Vault)||!d.Endpoint)return null;const p=d.Provider,ep=String(d.Endpoint);
 if(ep.length>2048||/[\x00-\x1f]/.test(ep))return null;
 if(/(?:bearer\s|(?:access_token|refresh_token|client_secret|password|token|sig)=)/i.test(ep)||/[?#]/.test(ep))return null;
 if(ep.includes('://')){try{const u=new URL(ep);if(u.username||u.password||u.search||u.hash)return null}catch{return null}}
 if(!['folder','saf','onedrive','googledrive','dropbox'].includes(p)){let u;try{u=new URL(ep)}catch{return null};if(u.protocol!==(p==='sftp'?'sftp:':'https:')||u.username||u.password||u.search||u.hash)return null}
 if(p==='saf'||p==='folder')return null; // folders need this OS's picker grant
 return {Local:d.Local,Provider:p,Endpoint:ep,Vault:d.Vault,Region:d.Region||'',Prefix:d.Prefix||'',User:['sftp','webdav'].includes(p)?String(d.User||'').slice(0,256):''}}
 function k(d){return JSON.stringify([d.Provider,d.Endpoint,d.Region||'',d.Prefix||'',d.Vault,d.User||''])}
 function read(id){try{return(JSON.parse(localStorage.getItem(key(id))||'[]')).filter(d=>d.Local===id).map(clean).filter(Boolean).slice(0,12)}catch{return []}}
 function write(d,forget=false){if(!d?.Local)return; const a=read(d.Local),v=clean(d);if(!v)return;const b=a.filter(t=>forget?!(scope(t,v)&&t.User===v.User):k(t)!==k(v));if(!forget)b.unshift(v);try{if(b.length)localStorage.setItem(key(d.Local),JSON.stringify(b.slice(0,12)));else localStorage.removeItem(key(d.Local))}catch{}}
 function scope(a,b){return ['Local','Provider','Endpoint','Region','Prefix','Vault'].every(k=>(a?.[k]||'')===(b?.[k]||''))}
 async function known(api,d){let a;try{a=(await api.send({Op:'draft-display33',Local:d.Local}))?.Config}catch{};return a?.DraftHandle&&scope(a,d)&&(!['webdav','sftp'].includes(d.Provider)||!!d.User&&d.User===a.User)?a:null}
 return {clean,scope,k,read,write,known};
})();

const InkSyncUI29=(()=>{
'use strict';
const el=(t,c='',v='')=>{const n=document.createElement(t);if(c)n.className=c;if(v)n.textContent=v;return n};
const button=(v,fn,c='')=>{const b=el('button','s29-button '+c,v);b.type='button';b.onclick=e=>{if(e.isTrusted)fn()};return b};
const text=(e,v)=>{if(e&&e.textContent!==v)e.textContent=v};
const fieldLabel=(node,v)=>{const l=node?.closest('label');if(l?.firstChild?.nodeType===3&&l.firstChild.nodeValue!==v)l.firstChild.nodeValue=v};
const fold=(v,c='')=>{const d=el('details','s29-fold '+c);d.append(el('summary','',v));return d};
const slim=(v,n=48)=>Array.from(v).slice(0,n).join('');
function favorites(f,x,nickname){
 if(!f)return;const body=f.querySelector(':scope>div'),sel=body?.querySelector('select'),name=body?.querySelector('input'),ta=body?.querySelector('textarea');if(!body||!sel||!name||!ta)return;
 const bs=[...body.querySelectorAll('button')],save=bs.find(b=>b.textContent==='另存为新配置'),load=bs.find(b=>b.textContent==='载入配置'),del=bs.find(b=>b.textContent==='移除此配置'),ex=bs.find(b=>b.textContent.startsWith('导出非敏感')),im=bs.find(b=>b.textContent==='预填导入配置');if(![save,load,del,ex,im].every(Boolean))return;
 text(f.querySelector('summary'),'连接收藏与导入');f.classList.add('s29-favorites');body.classList.add('s29-favbody');
 const h=el('div','s29-fieldrow'),actions=el('div','s29-tools'),add=fold('收藏当前位置','s29-subfold'),saveRow=el('div','s29-group'),exchange=fold('跨设备传递位置','s29-subfold'),exchangeRow=el('div','s29-tools'),lab=el('label','s29-fieldlabel','名称（可选）'),hint=el('p','s29-caption','只复制服务类型、公开主机和库编号，不含账号、密码、密钥或目录。');
 const id='s29-fn-'+Math.random().toString(36).slice(2,10);name.id=id;lab.htmlFor=id;name.placeholder='留空将使用服务名称';ta.rows=3;ta.spellcheck=false;ta.placeholder='在此粘贴另一台设备导出的位置文本';ta.setAttribute('aria-label','跨设备连接位置');
 for(const node of [sel,name,ta])node.removeAttribute('style');text(load,'使用');text(del,'移除');text(save,'收藏');text(ex,'生成位置文本');text(im,'填入此页');
 // The existing saved-profile validator still checks uniqueness and length. Derive only from a fixed provider label,
 // never from a URL / username, and only when explicitly saving with no name.
 save.addEventListener('click',e=>{if(!e.isTrusted||name.value.trim())return;const base=slim(nickname()+' 同步',35),used=new Set(Array.from(sel.options,o=>o.text));let v=base;for(let k=2;used.has(v);k++)v=base+' '+k;name.value=v},true);
 h.append(sel,actions);actions.append(load,del);saveRow.append(name,save);add.append(lab,saveRow);exchangeRow.append(ex,im);exchange.append(hint,ta,exchangeRow);body.replaceChildren(h,add,exchange);
 const update=()=>{load.disabled=del.disabled=!sel.value};sel.addEventListener('change',update);const watch=new MutationObserver(update);watch.observe(sel,{childList:true});update();
 exchange.addEventListener('toggle',()=>{if(!exchange.open)ta.value=''});
 return ()=>{watch.disconnect();ta.value=''}
}
function board(x,create){
 const b=create(x),{box,settings,select,connect,endpoint,pass,user,vault,active,session}=x;box.classList.add('s29');
 const prof=settings.querySelector('.s28-profile'),adv=settings.querySelector('.s28-advanced'),pick=settings.querySelector('.s27-provider')||select.closest('label'),oldHeading=settings.querySelector(':scope>.s28-title');if(oldHeading)oldHeading.hidden=true;
 select.closest('label').classList.add('s29-provider-label');
 const provider=()=>x.providers28?.[select.value]||select.selectedOptions[0]?.textContent||'同步服务';
 const destroyFav=favorites(prof,x,provider),actions=[...connect.querySelectorAll('button')],newBtn=actions.find(z=>z.textContent==='新建独立库'),joinBtn=actions.find(z=>z.textContent==='加入已有库'),viewBtn=actions.find(z=>z.textContent.includes('只读核对'));if(!pick||!newBtn||!joinBtn||!viewBtn)return b;
 const section=el('div','s29-welcome'),k=el('div','s29-eyebrow','连接向导'),title=el('h3','s29-head'),sub=el('p','s29-copy'),count=el('span','s29-counter'),headrow=el('div','s29-headrow');headrow.append(title,count);section.append(k,headrow,sub);
 const steps=el('div','s29-steps');steps.setAttribute('aria-label','连接步骤');const stepLabels=['选择服务','填写连接','开始同步'];const stepSpans=stepLabels.map((t,i)=>{const a=el('span','',t);a.prepend(el('i','',String(i+1)));steps.append(a);return a});section.append(steps);
 const presets=el('div','s29-presets'),presetTitle=el('span','s29-label','WebDAV 服务'),choices=el('div','s29-chips');presets.append(presetTitle,choices);const presetBtns=[];
 let step=1,inf=false,intent='create',autoInferred=false;const guide=el('div','s29-guide'),guideTitle=el('b'),guideText=el('p');guide.append(guideTitle,guideText);
 const backing=el('div','s29-connect-mode'),modes=el('div','s29-segments'),reason=el('p','s29-hint');modes.setAttribute('role','group');modes.setAttribute('aria-label','连接目标');const newMode=button('第一次同步',()=>setIntent('create')),oldMode=button('已有同步库',()=>{setIntent('join');void identify33()});modes.append(newMode,oldMode);backing.append(modes,reason);
 const issue=el('p','s29-issue');issue.setAttribute('role','alert');issue.hidden=true;const nav=el('div','s29-nav'),next=button('下一步',()=>{if(step===2&&!valid())return;show(Math.min(3,step+1),true)},'s29-next'),back=button('上一步',()=>show(Math.max(1,step-1),true));nav.append(back,next);
 // Keep actual inputs and click targets (including WebDAV capability testing) rather than mirroring values.
 const place=n=>{if(n)n.classList.add('s29-keep')};for(const n of [pick,select.closest('label'),connect,prof,section,presets,guide,nav,issue,backing])place(n);
 section.classList.add('s29-keep');settings.prepend(section);pick.after(presets,guide);connect.before(backing,issue);connect.after(nav);if(prof)settings.append(prof);const idLabel=vault.closest('label'),anchor=document.createComment('library-id-home');idLabel.before(anchor);
 const fail=(v,node)=>{issue.textContent=v;issue.hidden=false;node?.setAttribute('aria-invalid','true');node?.focus();issue.scrollIntoView({block:'nearest'});return false};const clear=()=>{issue.hidden=true;issue.textContent='';for(const n of [vault,endpoint])n.removeAttribute('aria-invalid')};
 const baseHints=[endpoint,user,pass].map(n=>n.placeholder);
 const isWebdav=()=>select.value==='webdav';const official=h=>/^(?:[a-z0-9-]+\.)+(?:infini-cloud\.net|teracloud\.jp)$/i.test(h);
 function valid(){clear();const v=endpoint.value.trim();if(!v)return fail(['folder','saf'].includes(select.value)?'请先选择一个专用同步目录。':'请先填写同步位置。',endpoint);
 if(isWebdav()){let u;try{u=new URL(v)}catch{return fail('请输入完整的 HTTPS 目录地址。',endpoint)}if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search)return fail('请填写 HTTPS 目录地址，不要附带登录信息或查询参数。',endpoint);
 if((inf||official(u.hostname))&&!official(u.hostname))return fail('这不是 InfiniCLOUD 主机。若使用其他服务，请返回选择「其他 WebDAV」。',endpoint);
 if((inf||official(u.hostname))&&(!/^\/dav\/.+/.test(u.pathname)||/\.json\/?$/i.test(u.pathname)))return fail('请使用 My Page 的 /dav/ 地址加专用子目录，不要填 /v2/dav/ 或 .json 文件。',endpoint);}
 return true}
 const setPreset=val=>{inf=val;autoInferred=false;clear();paintPreset()};for(const [v,label] of [[false,'其他 WebDAV'],[true,'InfiniCLOUD']]){const a=button(label,()=>setPreset(v),'s29-chip');choices.append(a);presetBtns.push(a)}
 function paintPreset(){const dav=isWebdav(),hasSaved=!!settings.querySelector('[data-ink29-uses-saved="true"]')||[user,pass].some(n=>n.placeholder.startsWith('使用本机已记住'));if(!dav){const byType={s3:['https://存储服务/专用桶','Access Key ID','Secret Access Key'],sftp:['sftp://主机/专用目录','SFTP 用户名','SFTP 密码'],hub:['https://你的砚记同步服务','','此设备的访问令牌'],github:['https://github.com/用户/私有仓库','','仅此仓库的访问令牌'],gitea:['https://主机/用户/私有仓库','','仅此仓库的访问令牌'],forgejo:['https://主机/用户/私有仓库','','仅此仓库的访问令牌'],onedrive:['例如 inkstone-sync','OAuth 客户端编号',''],googledrive:['例如 inkstone-sync','OAuth 客户端编号',''],dropbox:['例如 inkstone-sync','OAuth 客户端编号','']};const ph=byType[select.value]||baseHints;[endpoint,user,pass].forEach((n,i)=>{if(!i||!hasSaved)n.placeholder=ph[i]||''});}presets.hidden=!dav||step!==1;guide.hidden=!dav||step!==2;for(let i=0;i<2;i++)presetBtns[i].setAttribute('aria-pressed',String(i===Number(inf)));if(dav){fieldLabel(endpoint,inf?'WebDAV 专用目录地址':'WebDAV 目录地址');fieldLabel(user,inf?'Connection ID':'用户名');fieldLabel(pass,inf?'Apps Password':'密码或应用密码');endpoint.placeholder=inf?'https://服务器.infini-cloud.net/dav/InkstoneSync/':'https://服务器/笔记同步目录/';if(!hasSaved){user.placeholder=inf?'My Page 显示的 Connection ID':'服务提供的用户名';pass.placeholder=inf?'My Page 生成的应用密码':'输入服务密码或应用密码';}text(guideTitle,inf?'InfiniCLOUD · Apps Connection':'使用独立目录');text(guideText,inf?'在 My Page 开启 Apps Connection，复制 WebDAV Connection URL，再加上专用子目录，例如 InkstoneSync/。':'填写同步目录，不要使用备份目录、网盘分享链接或单个文件。')}}
 function setIntent(v){intent=v;newMode.setAttribute('aria-pressed',String(v==='create'));oldMode.setAttribute('aria-pressed',String(v==='join'));reason.textContent=v==='create'?'选择空目录，在这里建立同步库。其他设备稍后加入。':'优先使用本机保存的位置与库编号；新设备只读识别所选目录，也可扫码。';newBtn.classList.toggle('s29-off',v!=='create');joinBtn.classList.toggle('s29-off',v!=='join');newBtn.classList.toggle('s29-primary',v==='create');joinBtn.classList.toggle('s29-primary',v==='join');viewBtn.classList.toggle('s29-off',v!=='join');viewBtn.setAttribute('title','只读查看，不向远端写入');if(step===3&&intent==='join'){idLabel.classList.add('s29-join-id','s29-keep');backing.after(idLabel)}else{anchor.after(idLabel);idLabel.classList.remove('s29-join-id','s29-keep')} }
 function show(i,focus=false){step=i;paintRecent33();settings.dataset.s29Step=String(i);clear();text(title,['选择同步服务','填写连接信息','核对并开始同步'][i-1]);text(sub,[ '选两台设备都能访问的位置，笔记仍保存在本机。','账户只用于当前服务。请勿填写分享链接。','先选择你在这台设备上要做的事。'][i-1]);text(count,i+' / 3');stepSpans.forEach((v,k)=>{v.classList.toggle('s29-done',k<i-1);if(k===i-1)v.setAttribute('aria-current','step');else v.removeAttribute('aria-current')});pick.classList.toggle('s29-off',i!==1);if(pick!==select.closest('label'))select.closest('label').classList.toggle('s29-off',i!==1);backing.hidden=i!==3;connect.classList.toggle('s29-off',i!==3);back.hidden=i===1;next.hidden=i===3;text(next,i===1?'下一步：填写连接':'下一步：核对');setIntent(intent);paintPreset();if(focus){title.tabIndex=-1;title.focus({preventScroll:true});section.scrollIntoView({block:'nearest'})}}
 nav.classList.add('s29-keep');settings.addEventListener('input',e=>{if(e.target===endpoint||e.target===vault)clear()});select.addEventListener('change',()=>{inf=false;autoInferred=false;paintPreset()});endpoint.addEventListener('blur',()=>{if(isWebdav()&&!inf&&!autoInferred)try{if(official(new URL(endpoint.value).hostname)){inf=true;autoInferred=true;paintPreset()}}catch{}});
 const validateAction=e=>{const t=e.target.closest('button');if(!t||!e.isTrusted)return;if(t!==joinBtn&&t!==newBtn&&t!==viewBtn)return;if(!valid()){e.stopImmediatePropagation();show(2,true);valid();return}if(t!==newBtn&&!vault.value.trim()){e.stopImmediatePropagation();fail(discovering33?'正在识别库编号，请稍候。':'请核对服务器授权与目录，或扫码/在另一端「设备与连接选项」复制库 ID。',vault)}};connect.addEventListener('click',validateAction,true);
 // Favorites live outside the stepped form flow, so loading one must never leave stale provider labels or identity hints.
 let pendingLoad=false,loadWatch=null;
  box.addEventListener('click',e=>{if(e.isTrusted&&e.target.closest('.s28-pair-guide button')?.textContent==='配置同步位置')show(1)},true);
 let touched29=false;for(const mode of ['pointerdown','keydown','click','input'])settings.addEventListener(mode,e=>{if(e.isTrusted)touched29=true},{capture:true});
 const localSlot29=x.api.vault();settings.addEventListener('ink29-draft-loaded',event=>{const r=event.detail;if(!r||r.local!==localSlot29||x.api.vault()!==localSlot29||r.provider!==select.value||r.endpoint!==endpoint.value||(r.vault||'')!==vault.value||(r.region||'')!==(x.region?.value||'')||(r.prefix||'')!==(x.prefix?.value||''))return;if(!box.isConnected||x.active()!==0||session()||touched29||step!==1||!settings.querySelector('[data-ink29-uses-saved="true"]'))return;
  if(isWebdav())try{inf=official(new URL(endpoint.value).hostname)}catch{};show(2,false);setIntent(vault.value?'join':'create');
 });
 // Event-based form reconciliation; no dependence on a toast's translated text.
const slot33=x.api.vault(), open33=()=>box.isConnected&&x.active()===0&&!session()&&slot33===x.api.vault();
const values33=()=>({Local:slot33,Provider:select.value,Endpoint:endpoint.value.trim(),Prefix:x.prefix?.value.trim()||'',Region:x.region?.value.trim()||'',Vault:vault.value.trim(),User:user.value.trim()});
let fillEpoch33=0;function changed33(){fillEpoch33++}
settings.addEventListener('input',changed33,true);settings.addEventListener('change',changed33,true);
function apply33(v){
 if(!open33()||v.Local!==slot33||![...select.options].some(o=>o.value===v.Provider))return false;
 if(select.value!==v.Provider){select.value=v.Provider;select.dispatchEvent(new Event('change',{bubbles:true}))}
 for(const [a,k]of [[endpoint,'Endpoint'],[x.prefix,'Prefix'],[x.region,'Region'],[vault,'Vault'],[user,'User']])if(a)a.value=v[k]||'';
 for(const a of [pass,x.token,x.cert,x.key])if(a)a.value='';changed33();return true
}
async function bindDraft33(){
 if(!open33())return false;const before=fillEpoch33,v=values33(),d=await InkRoutes33.known(x.api,v);
 if(!open33()||before!==fillEpoch33||!InkRoutes33.scope(v,values33())||!d||[pass,x.key,x.cert,x.token].some(a=>a?.value))return false;
 return InkCredentials29.adopt33(x.api,d);
}
let pickedRoute33='';const pin33=el('div','s29-recent33 s29-keep'),recentBtn=button('重新连接',()=>void reconnect33()),recentPick=el('select','s29-recent-pick'),recentText=el('small','s29-caption');let recentList33=[],connecting33=false,sealedRoute33=null,readOnce33=false,epochRoute33=0;
recentPick.addEventListener('change',()=>{const d=recentList33[Number(recentPick.value)];pickedRoute33=d?InkRoutes33.k(d):''});recentPick.setAttribute('aria-label','最近使用的已验证连接');pin33.append(recentPick,recentBtn,recentText);section.after(pin33);
function paintRecent33(){recentList33=InkRoutes33.read(slot33);
 if(sealedRoute33){const saved=sealedRoute33;recentList33=[saved,...recentList33.filter(d=>InkRoutes33.k(d)!==InkRoutes33.k(saved)&&!(saved.User&&!d.User&&InkRoutes33.scope(saved,d)))];}
 if(!readOnce33&&!session()){readOnce33=true;const gen=epochRoute33;setTimeout(async()=>{if(!box.isConnected||slot33!==x.api.vault())return;
 try{const d=(await x.api.send({Op:'draft-display33',Local:slot33})).Config;if(gen!==epochRoute33||!box.isConnected||slot33!==x.api.vault()||!d?.DraftHandle||d.Local!==slot33)return;
 sealedRoute33=InkRoutes33.clean(d);if(sealedRoute33)paintRecent33()}catch{}},120)}
 pin33.hidden=!recentList33.length||!!session()||![1,2].includes(step);recentPick.replaceChildren();for(const [i,d]of recentList33.entries()){const o=new Option((x.providers28?.[d.Provider]||d.Provider)+' · '+(d.User?d.User+' · ':'')+d.Endpoint+' · '+d.Vault.slice(0,8),String(i));recentPick.add(o)}const pos=recentList33.findIndex(d=>InkRoutes33.k(d)===pickedRoute33);if(pos>=0)recentPick.selectedIndex=pos}
async function reconnect33(){if(connecting33||!open33())return;const raw=recentList33[Number(recentPick.value)];if(!raw||!apply33(raw))return;connecting33=true;recentBtn.disabled=true;try{if(await bindDraft33()){show(3);setIntent('join');await x.join33()}else{show(2,true);setIntent('join');pass.focus();reason.textContent='位置和库编号已填入。请在此设备登录后加入。'}}catch(e){fail(e.message||'无法重连，请核对位置与本机授权。',endpoint)}finally{connecting33=false;recentBtn.disabled=false}}
const onEdit33=e=>{const v=e.detail;if(v?.Local!==slot33||!apply33(v))return;show(2,true);setIntent('join');void bindDraft33()};
const onRecent33=e=>{const d=e.detail;if(d?.Local!==slot33)return;if(d.User||!['webdav','sftp'].includes(d.Provider)||!InkRoutes33.read(slot33).some(r=>r.User&&InkRoutes33.scope(r,d)))InkRoutes33.write(d);paintRecent33()};
const onForget33=e=>{const d=e.detail;if(d?.Local!==slot33)return;epochRoute33++;sealedRoute33=null;InkRoutes33.write(d,true);InkCredentials29.drop33(x.api);if(x.purge33&&!InkRoutes33.read(slot33).some(r=>InkRoutes33.scope(r,d)&&r.User!==d.User))void x.purge33(d).catch(()=>{if(open33())fail('已清除凭据，移除本地收藏时失败。可在收藏列表中重试。',endpoint)});paintRecent33()};
window.addEventListener('ink33-connection-edit',onEdit33);window.addEventListener('ink33-connection-recent',onRecent33);window.addEventListener('ink33-connection-forget',onForget33);
settings.addEventListener('ink33-fill',()=>{if(!open33())return;changed33();inf=false;autoInferred=false;try{inf=isWebdav()&&official(new URL(endpoint.value).hostname)}catch{};show(2,true);setIntent('join');void bindDraft33()});
const discoverHelp33=el('small','s29-caption');idLabel.append(discoverHelp33);let discovering33=false;
async function identify33(force=false){
 if(!open33()||discovering33||vault.value||intent!=='join'||!valid())return;
 const before=fillEpoch33,v=values33(),still=()=>open33()&&before===fillEpoch33&&intent==='join'&&!vault.value&&step===3;discovering33=true;
 try{
  let d;try{d=(await x.api.send({Op:'draft-display33',Local:slot33})).Config}catch{}
  if(!still())return;const match=t=>['Provider','Endpoint','Region','Prefix'].every(k=>(t?.[k]||'')===(v[k]||''))&&(!['webdav','sftp'].includes(v.Provider)||!!v.User&&v.User===t.User);
  let found=[...new Set([...InkRoutes33.read(slot33),...(d?.Local===slot33?[d]:[])].filter(match).map(t=>t.Vault).filter(Boolean))];
  if(found.length>1){discoverHelp33.textContent='此位置记录了多个库，请从最近连接中选择或扫码核对。';return}
  if(found.length===1){vault.value=found[0];await bindDraft33();discoverHelp33.textContent='已从本机匹配位置填入编号，加入时将验证远端身份。';return}
  if(!['webdav','s3','folder','hub'].includes(v.Provider)||x.key?.value){discoverHelp33.textContent='请扫描电脑配对码，或在已连接设备的「设备与连接选项」复制库 ID。';return}
  discoverHelp33.textContent='正在只读识别所选位置的库编号…';
  const rep=await x.api.send({...v,Password:pass.value,Token:x.token?.value||'',Certificate:x.cert?.value.trim()||'',ReadOnly:true,Op:'vault-identify33'});
  if(!still())return;if(rep?.VaultFound33&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(rep.VaultFound33)){vault.value=rep.VaultFound33;discoverHelp33.textContent='已从远端库标记识别。加入时会再次核验。'}else{discoverHelp33.textContent=rep?.Diagnostic==='DAV_UNAUTHORIZED'?'未能验证账号。请检查应用密码。':'未能只读识别。请核对独立目录和授权，或扫描配对码/复制另一端库 ID。'}
 }catch{if(still())discoverHelp33.textContent='识别未完成。请检查网络或复制另一端库 ID。'}finally{discovering33=false}
}


 const destination=el('header','s29-destination');destination.append(el('strong','','备份或迁移位置'),el('p','s29-caption','请选择与当前同步库分开的新目录。不会清空原位置。'));settings.prepend(destination);
 const previous=b.sync,dispose=b.dispose;let wasConnected=false;show(1);b.sync=i=>{previous(i);const live=!!session();settings.classList.toggle('s29-connected',live);if(live){issue.hidden=true;destination.hidden=false;if(idLabel.classList.contains('s29-join-id')){anchor.after(idLabel);idLabel.classList.remove('s29-join-id','s29-keep')}}else{destination.hidden=true;if(wasConnected)show(1)}wasConnected=live};destination.hidden=true;b.dispose=()=>{window.removeEventListener('ink33-connection-edit',onEdit33);window.removeEventListener('ink33-connection-recent',onRecent33);window.removeEventListener('ink33-connection-forget',onForget33);loadWatch?.disconnect();destroyFav?.();dispose()};return b;
}
return Object.freeze({board});
})();

const InkCredentials29=(()=>{
 const providers=new Set(['webdav','s3','hub','sftp','github','gitea','forgejo']),owners=new WeakMap(),planned=new WeakMap();
 const equal=(a,b)=>['Provider','Endpoint','Vault','Prefix','Region'].every(k=>(a[k]||'')===(b[k]||''));
 function bind(x){const {api,settings,select,endpoint,user,pass,key,cert,vault,prefix,region,token}=x;
  const local=api.vault(),row=document.createElement('div'),lab=document.createElement('label'),remember=document.createElement('input'),forget=document.createElement('button'),status=document.createElement('small');row.dataset.ink29CredentialRow='';remember.dataset.ink29Remember='';remember.type='checkbox';remember.checked=true;lab.append(remember,document.createTextNode(' 在本机加密记住连接，首次同步后自动重连'));forget.type='button';forget.dataset.ink29Forget='';forget.textContent='清除此设备已记住的连接';forget.hidden=true;row.append(lab,forget,status);settings.append(row);
  const c={x,local,remember,status,forget,saved:null,serial:0};owners.set(api,c);
  const current=()=>owners.get(api)===c&&api.vault()===local;
  const pref='inkstone-remember-connection29/'+local;
  const opt=v=>{try{if(v)localStorage.removeItem(pref);else localStorage.setItem(pref,'off')}catch{}};
  try{remember.checked=localStorage.getItem(pref)!=='off'}catch{}
  c.tail=Promise.resolve();c.work=task=>(c.tail=c.tail.catch(()=>{}).then(task));
  c.choice=0;c.busy=false;c.stored=false;
  const placeholders=new Map(),defaults=()=>{const inf=select.value==='webdav'&&/\.(?:teracloud\.jp|infini-cloud\.net)(?:[:/]|$)/i.test(endpoint.value);return [inf?'Connection ID':'用户名或 Access Key ID',inf?'Apps Password':'密码或访问密钥','可选的端到端加密密钥']};
  const changedPlaceholder=()=>{const normal=defaults();[user,pass,key].forEach((f,i)=>{if(['使用本机已记住的账号','使用本机已记住的凭据','沿用本机已保存的设置'].includes(f.placeholder))f.placeholder=placeholders.get(f)||normal[i]})};
  const change=()=>{c.serial++;c.saved=null;row.dataset.ink29UsesSaved='false';changedPlaceholder();row.hidden=!providers.has(select.value)};
  [select,endpoint,user,pass,key,cert,vault,prefix,region,token].forEach(a=>{a.addEventListener('input',change);a.addEventListener('change',change)});
  change();let serial=c.serial,touchedBeforeFill=false;
  const firstTouch=e=>{if(e.isTrusted)touchedBeforeFill=true};for(const type of ['pointerdown','keydown','click','input'])settings.addEventListener(type,firstTouch,{capture:true});
  let fill=(v)=>{if(!current()||!v||v.Local!==local||!providers.has(v.Provider)||!v.DraftHandle)return;
    forget.hidden=false;c.stored=true;if(touchedBeforeFill||!remember.checked||c.serial!==serial||x.session()||[endpoint,user,pass,key,vault].some(e=>e.value.trim()))return;
    if(![...select.options].some(o=>o.value===v.Provider))return;select.value=v.Provider;select.dispatchEvent(new Event('change',{bubbles:true}));for(let [f,k]of [[endpoint,'Endpoint'],[prefix,'Prefix'],[region,'Region'],[vault,'Vault']])f.value=v[k]||'';
    c.saved=v;if(v.User&&['webdav','sftp'].includes(v.Provider))user.value=v.User;row.dataset.ink29UsesSaved='true';[user,pass,key].forEach(f=>placeholders.set(f,f.placeholder));user.placeholder='使用本机已记住的账号';pass.placeholder='使用本机已记住的凭据';key.placeholder='沿用本机已保存的设置';row.hidden=false;settings.dispatchEvent(new CustomEvent('ink29-draft-loaded',{bubbles:true,detail:{local,provider:v.Provider,endpoint:v.Endpoint,vault:v.Vault||'',region:v.Region||'',prefix:v.Prefix||''}}));status.textContent='此连接已加密保存在本机。'};
  api.send({Op:'draft-info',Local:local}).then(r=>{if(current()&&r?.Enabled)fill(r.Config)}).catch(()=>{});
  async function revoke(e,fromSwitch){
   if(!e.isTrusted||!current()||c.busy)return;
   if(fromSwitch&&remember.checked){++c.choice;opt(true);status.textContent='下次连接时会在本机加密保存。';return}
   ++c.choice;++c.serial;planned.delete(api);const prev=!fromSwitch?remember.checked:true;
   c.busy=true;remember.disabled=forget.disabled=true;
   try{await c.work(async()=>{
    if(!current())return;
    const [d,profile]=await Promise.all([api.send({Op:'draft-info',Local:local}),api.send({Op:'persistent-state',Local:local})]);
    if(!current())return;
    if(d?.Error||profile?.Error||!d||!profile)throw Error();
    const has=c.stored||d.Enabled||profile.Enabled;
    if(has&&x.session()){remember.checked=prev;status.textContent='请先断开当前连接，再关闭记住或清除凭据。';return}
    if(has&&!await confirm35('清除这个笔记库在此设备记住的连接与自动重连授权？本机笔记和远端文件不会删除。')){remember.checked=prev;if(prev&&d.Enabled&&!c.saved){serial=c.serial;fill(d.Config)}return}
    if(has){let a=await api.send({Op:'persistent-stop',Local:local,Confirm:true});if(!a?.Stopped)throw Error();let b=await api.send({Op:'draft-forget',Local:local,Confirm:true});if(!b?.Stopped)throw Error()}
    opt(false);if(!current())return;c.stored=false;change();if(has)for(const a of [user,pass,key,token])a.value='';remember.checked=false;forget.hidden=true;status.textContent=has?'已清除此设备的连接。':'此库仅在当前会话使用凭据。';
   })}catch{if(current()){remember.checked=prev;status.textContent='未确认已清除，请重试。'}}finally{c.busy=false;remember.disabled=forget.disabled=false}
  }
  forget.onclick=e=>void revoke(e,false);remember.onchange=e=>void revoke(e,true);
 }
 async function prepare(api,cfg,op){const c=owners.get(api);if(!c||api.vault()!==c.local||!providers.has(cfg.Provider))return;if(c.busy)throw Error('正在更改凭据设置，请稍后重试。');if(c.saved&&equal(cfg,c.saved)&&cfg.User&&cfg.User===c.saved.User&&!cfg.Password)cfg.User='';
  const choice=c.choice,local=c.local,match=c.saved&&equal(cfg,c.saved)&&!['User','Password','Token','Key','Certificate','SFTPKey'].some(k=>cfg[k]);if(match&&c.remember.checked){cfg.DraftHandle=c.saved.DraftHandle}
  if(!c.remember.checked){planned.delete(api);return}
  if(!match){
   if(!cfg.Password&&!cfg.Token&&!cfg.SFTPKey&&cfg.User&&c.saved)throw Error('账号已变化，请填写此账号的凭据。');
   if(op!=='view')waiting33.set(cfg,{c,choice,local})
  }else if(op!=='view'){InkSession31.remember(cfg,c.saved)}
  if(op!=='view')planned.set(api,{local,route:{Provider:cfg.Provider,Endpoint:cfg.Endpoint,Vault:cfg.Vault,Region:cfg.Region,Prefix:cfg.Prefix},owner:c});else planned.delete(api)
 }
 function confirmed(api,s){const p=planned.get(api);if(p&&p.owner.remember.checked&&s.firstConfirmed&&s.lastOK&&!s.cfg.ReadOnly&&!s.downgraded&&s.cfg.Local===api.vault()&&equal(s.cfg,p.route))InkRoutes33.write({...s.cfg,User:s.cfg.User||p.owner.saved?.User||''});if(!p||!p.owner.remember.checked||p.owner.busy||s.remotePending29||s.cfg.ReadOnly||s.cfg.ResumeHandle||s.cfg.Local!==p.local||api.vault()!==p.local||!equal(s.cfg,p.route)||s.downgraded||!s.firstConfirmed||!s.lastOK)return;planned.delete(api);
  p.owner.work(()=>p.owner.remember.checked&&!p.owner.busy&&api.vault()===p.local?api.send({...s.cfg,Op:'persistent-start',ResumeOnOpen:true,ForegroundOnly:true,Confirm:true,JobID:s.jobID||''}):{}).then(r=>{if(api.vault()===p.local)p.owner.status.textContent=r?.Enabled?'下次打开此库时将自动核对并重连。':'凭据已加密保存；下次请手动连接。'}).catch(()=>{p.owner.status.textContent='自动重连未启用；已保存的连接仍可使用。'})
 }
 const waiting33=new WeakMap();
 async function verified33(api,cfg){const w=waiting33.get(cfg);if(!w)return;waiting33.delete(cfg);const {c,choice,local}=w,live=()=>api.vault()===local&&owners.get(api)===c&&c.remember.checked&&!c.busy&&choice===c.choice;
  if(!live()||cfg.ReadOnly){planned.delete(api);return}
  try{await c.work(async()=>{if(!live())return;const res=await api.send({...cfg,Op:'draft-save',Local:local,Confirm:true});if(!res?.Enabled||!live())throw Error();c.stored=true;c.forget.hidden=false;const info=await api.send({Op:'draft-info',Local:local});if(!live()||!info?.Enabled||!equal(cfg,info.Config))throw Error();InkSession31.remember(cfg,info.Config);c.status.textContent='此连接已核验并加密保存在本机。'})}
  catch{planned.delete(api);c.status.textContent='此会话可用，但凭据未确认已保存。'}
 }
 function adopt33(api,v){const c=owners.get(api);if(!c||c.busy||api.vault()!==c.local||v.Local!==c.local||!v.DraftHandle||!c.remember.checked)return false;c.saved=v;c.stored=true;c.forget.hidden=false;
 c.x.settings.querySelector('[data-ink29-credential-row]').dataset.ink29UsesSaved='true';if(v.User)c.x.user.value=v.User;c.x.pass.placeholder='已加密保存，留空则沿用原密码';c.x.key.placeholder='沿用本机已保存的设置';c.status.textContent='本机已保存此位置和账号的凭据。';return true}
 return {bind,prepare,verified33,adopt33,drop33:api=>{const c=owners.get(api);if(c){c.saved=null;c.stored=false;c.forget.hidden=true}},confirmed}
})();
// SPDX-License-Identifier: GPL-3.0-only
// Sync presentation and per-session retry timing. Never interpret labels as permission or reopen a provider.
const InkSync28=(()=>{
'use strict';
const el=(tag,cls='',label='')=>{const n=document.createElement(tag);n.className=cls;if(label)n.textContent=label;return n};
const btn=(text,click)=>{const b=el('button','s28-sub',text);b.type='button';b.addEventListener('click',e=>{if(e.isTrusted)click()});return b};
const title=(text,sub='')=>{const n=el('header','s28-title');n.append(el('strong','',text));if(sub)n.append(el('small','',sub));return n};
function waitMs(s,requested,now=Date.now()){return Math.max(0,requested||0,s?.retryAt28?Math.min(300000,s.retryAt28-now):0)}
function retry(s,kind,errors,now=Date.now()){if(!s)return;if(kind==='temporary'&&!s.paused){s.retryAt28=now+Math.min(300000,1000*2**Math.min(Math.max(1,errors),9))}else s.retryAt28=0}
// Never copy secret input values. Keep the real element/handler and the underlying session state.
// A user-approved one-shot action may wait for a safe scan/watch boundary, but never take over an active admin operation.
async function idle28(s,current,busy,stop,resume,owned){
 if(!s||s!==current()||s.pendingAdmin||s.disconnecting||s.leaving||s.userHold||!owned())throw Error('连接或备份位置已变化，请重新核对。');
 if(!busy())return;
 const before=s.paused;s.pendingAdmin=true;stop();
 try{for(let n=0;n<380&&busy();n++){if(current()!==s||s.disconnecting||s.leaving||s.userHold||s.paused!==before||!owned())throw Error('备份操作已取消，原笔记未改动。');await new Promise(resolve=>setTimeout(resolve,100))}
 if(s.closed31)throw Error('同步会话已超时关闭，请重新连接');if(s!==current()||!owned()||s.userHold||s.disconnecting||s.leaving||s.paused!==before)throw Error('位置已变化，本次操作已取消；请重新核对。');if(busy())throw Error('当前核对尚未返回。请等待本轮完成后重试。');
 }finally{s.pendingAdmin=false;if(s===current()&&!s.paused&&!s.disconnecting)resume()}
}
function board(x,create){InkCredentials29.bind(x);queueMicrotask(()=>InkDup30.mount(x));const b=create(x),{box,sync,backup,hist,settings,top,info,run,end,actions,pairing,panels,connect,message}=x;box.classList.add('s28');
 const c=box.querySelector('.s27-state'),notice=el('div','s28-note'),state=el('div','s28-state-copy'),kind=el('span','s28-kicker','此笔记库'),name=el('strong'),subtitle=el('small'),dot=el('i','s28-dot');
 c.prepend(state);state.append(dot,kind,name,subtitle);top.hidden=true;notice.hidden=true;notice.append(message);c.after(notice);pairing.classList.add('s28-pair');pairing.setAttribute('aria-label','设备配对');settings.prepend(title('手动连接','选择一处独立的同步位置。已有笔记库请选择「加入已有库」。'));settings.querySelector(':scope>.s27-note')?.remove();
 const advanced=settings.querySelector('.s27-advanced'),profile=[...settings.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent==='本库连接配置');if(profile)profile.classList.add('s28-profile');if(advanced)advanced.classList.add('s28-advanced');
 // Host local pairing can only start after a writable session is verified. Explain that gate visibly where tapped,
 // instead of forcing an unrelated picker open or requesting network/camera on a configuration-only click.
 const quick=box.querySelector('.s27-quick'),pairHint=el('section','s28-pair-guide');quick.after(pairHint);pairHint.hidden=true;
 for(const q of quick.querySelectorAll('.s27-short'))q.addEventListener('click',e=>{if(!e.isTrusted||x.session()||!x.desktop)return;e.stopImmediatePropagation();e.preventDefault();const lan=q.innerText.includes('局域网');pairHint.replaceChildren(title(lan?'局域网直连':'配对手机',lan?'先连接可写的同步库。两台设备连接同一网络后，在这里生成临时直连码。':'先新建或加入可写的同步库。连接成功后，在这里生成三分钟配对码。'),btn('配置同步位置',()=>{pairHint.hidden=true;settings.scrollIntoView({block:'nearest'});(settings.querySelector('.s27-provider>button')||x.select)?.focus({preventScroll:true})}),btn('收起',()=>{pairHint.hidden=true;q.focus()}));pairHint.hidden=false},true);
 const ac=el('details','s28-section'),opt=el('div','s28-controls');ac.append(el('summary','','设备与连接选项'),opt);actions.before(ac);opt.append(actions);
 // The grant list is a sibling of the original action toolbar. Keep it inside the disclosure,
 // and never leave one-time material behind if the user closes or clears its preview.
 const device=x.device28;let deviceMo=null;
 if(device){device.classList.add('s28-devices');opt.append(device);
  const clearOne=()=>{const row=device.querySelector('.s28-grant-once');if(row){const i=row.querySelector('input');if(i){i.value='';i.type='password'}row.remove()}};
  const polishDevices=()=>{for(const raw of device.querySelectorAll(':scope>p')){
   if(!/^(设备|管理端)\s*·/.test(raw.firstChild?.textContent||''))continue;const txt=raw.firstChild;if(txt.nodeType===3){const nm=el('span','s28-device-label',txt.textContent);txt.replaceWith(nm);raw.classList.add('s28-device-row')}
  }const input=device.querySelector(':scope>input[aria-label="一次性显示的设备令牌"]');
  if(input){const hint=input.previousElementSibling,reveal=input.nextElementSibling,del=reveal?.nextElementSibling;const row=el('section','s28-grant-once');input.before(row);if(hint?.tagName==='P')row.append(hint);row.append(input);if(reveal?.tagName==='BUTTON')row.append(reveal);if(del?.tagName==='BUTTON'){row.append(del);del.addEventListener('click',e=>{if(e.isTrusted)clearOne()},{once:true})}}
  if(!ac.open)clearOne();
  };
  deviceMo=new MutationObserver(polishDevices);deviceMo.observe(device,{childList:true,subtree:true});ac.addEventListener('toggle',()=>{if(!ac.open)clearOne()});polishDevices();
 }
 const detailsOf=(node,heading,cl)=>{if(!node)return null;const d=el('details','s28-section '+cl);d.append(el('summary','',heading));node.before(d);d.append(node);return d};
 const list=x.list28,cap=x.cap28,media=x.media28,durable=x.durable28;cap?.classList.add('s28-section');media?.classList.add('s28-media');media?.classList.add('s28-section');const durableWrap=detailsOf(durable,'设备后台授权','s28-durable-wrap');if(info)opt.prepend(info);const warnWrap=el('section','s28-review');if(list){list.before(warnWrap);warnWrap.append(title('待核对项目','仅下列项目需要处理，未冲突的笔记继续同步。'),list);list.classList.add('s28-review-list')}
 // All destinations reflect a specific operation. Don't clear the user's in-progress form when they open and close a
 // preview without filling a backup target. Reset/deauthorize only when a distinct backup target is actually selected.
 const remote=backup.querySelector(':scope>.s27-card:last-of-type'),local=backup.querySelector(':scope>.s27-card:first-of-type');local?.classList.add('s28-local');remote?.classList.add('s28-remote');panels.classList.add('s28-section');hist.classList.add('s28-history');sync.classList.add('s28-sync');backup.classList.add('s28-backup');
 let noticeTab=0;const enrichMessage=(changes)=>{const s=x.session(),txt=(message.textContent||'').trim();const normal=!txt||txt==='未连接'||/^(已完成本轮核对|正在核对逐设备清单)/.test(txt);const i=x.active();if(changes?.some?.(r=>r.target===message))noticeTab=i;if(i===1&&local?.isConnected){if(notice.parentElement!==backup)local.before(notice)}else if(notice.previousElementSibling!==c)c.after(notice);notice.hidden=normal||noticeTab!==i;notice.dataset.kind=s?.retryAt28>Date.now()||s?.paused&&s?.firstConfirmed||/失败|拒绝|未能|无法|须|请先|请填写|已保留/.test(txt)?'attention':'info';name.textContent=s?(x.providers28?.[s.cfg.Provider]||'已连接的同步库'):'尚未连接同步服务';const retryPending=s?.retryAt28>Date.now();const status=s?x.status28?.()||top.textContent:'笔记只保存在本机';kind.textContent=x.session()?'当前服务':'多端同步';subtitle.textContent=s?status+(s.lastOK?' · 最近成功 '+new Date(s.lastOK).toLocaleTimeString():''):status;dot.dataset.state=!s?'local':retryPending||s.paused?'waiting':s.lastOK?'ready':'work';if(s&&retryPending&&!s.paused&&!run.disabled)run.textContent='立即重试';if(list)warnWrap.hidden=!list.childNodes.length;ac.hidden=!s;if(durableWrap)durableWrap.hidden=!s||durable.hidden;if(s)pairHint.hidden=true;notice.setAttribute('aria-live','polite')};
 // The old renderer replaces status text on every tick. Observe the original node; don't force refresh/network.
 const mo=new MutationObserver(enrichMessage);mo.observe(message,{childList:true});if(list)mo.observe(list,{childList:true});if(durable)mo.observe(durable,{attributes:true,attributeFilter:['hidden']});mo.observe(run,{attributes:true,attributeFilter:['disabled']});
 const oldSync=b.sync,oldDispose=b.dispose;b.sync=i=>{oldSync(i);enrichMessage()};b.dispose=()=>{mo.disconnect();deviceMo?.disconnect();if(device){for(const i of device.querySelectorAll('input'))i.value='';device.replaceChildren()}oldDispose()};enrichMessage();return b}
return {board,waitMs,retry,idle28};
})();

// SPDX-License-Identifier: GPL-3.0-only
// Backup destinations use their own ephemeral form and never borrow the account or key from an active sync profile.
function inkBackupFields28(x,rt,row,type,typeLabel){
 const el=(t,txt='')=>{const e=document.createElement(t);e.textContent=txt;return e},fields={},labels={},root=document.createElement('div');
 root.className='s28-bfields';row.replaceChildren(typeLabel,root);
 const defs=[['Endpoint','备份位置地址','独立的存储桶 HTTPS 地址'],['Prefix','备份对象前缀','例如 inkstone-backups'],['Region','存储区域','例如 auto'],['User','Access Key ID','输入备份位置的账号标识'],['Password','Secret Access Key','输入专用访问密钥',1],['Token','会话令牌（可选）','仅临时凭据需要',1],['Certificate','固定服务证书（可选）','可信的 Base64 DER'],['Vault','原笔记库编号','来自原同步库的编号'],['Key','备份加密密钥（可选）','64 位十六进制',1]];
 for(const [k,n,ph,secret]of defs){const l=el('label',n),i=el('input');i.placeholder=ph;i.autocomplete='off';i.spellcheck=false;i.type=secret?'password':'text';i.maxLength=k==='Certificate'?65536:k==='Key'?64:8192;l.append(i);fields[k]=i;labels[k]=l;root.append(l);
 if(secret){const b=el('button','显示');b.type='button';b.className='s28-reveal';b.setAttribute('aria-label','显示'+n);b.onclick=e=>{if(!e.isTrusted)return;e.preventDefault();i.type=i.type==='password'?'text':'password';const visible=i.type==='text';b.textContent=visible?'隐藏':'显示';b.setAttribute('aria-label',(visible?'隐藏':'显示')+n);b.setAttribute('aria-pressed',String(visible))};l.classList.add('s28-pw');l.append(b)}}
 const pick=el('button','选择独立备份目录');pick.className='s28-sub';pick.type='button';root.append(pick);pick.onclick=async e=>{if(!e.isTrusted||!x.api.pick||!owned())return;InkBackup30.dropInitialConsent30(x.session());const l=x.api.vault(),scope=epoch;try{const p=await x.api.pick();if(owned()&&scope===epoch&&l===x.api.vault()&&type.value==='folder'&&typeof p==='string'&&p){fields.Endpoint.value=p;invalidate()}}catch{if(owned()){x.message.textContent='未能选择独立备份目录。'}}};
 let vault='',owner=null,epoch=0,opened=false;const owned=()=>opened&&x.active()===1&&x.api.vault()===vault&&owner===x.session();
 const invalidate=(identity=true)=>{epoch++;x.clearPreview28(identity);if(owned()&&x.session()?.cfg.Local!==undefined&&x.session().cfg.Local!==vault)release()};
 function erase(){for(const [k,i] of Object.entries(fields)){i.value='';if(['Key','Password','Token'].includes(k)){i.type='password';const b=labels[k].querySelector('button');b.textContent='显示';b.setAttribute('aria-label','显示'+labels[k].firstChild.textContent);b.setAttribute('aria-pressed','false')}}}
 function configure(){const folder=type.value==='folder';for(const k of ['Prefix','Region','User','Password','Certificate','Token'])labels[k].hidden=folder;labels.Vault.hidden=!!owner;fields.Endpoint.readOnly=folder;fields.Endpoint.placeholder=folder?'选择与同步库分离的备份目录':'独立的存储桶 HTTPS 地址';pick.hidden=!folder;fields.Region.placeholder='例如 auto'}
 function release(){opened=false;epoch++;vault='';owner=null;erase();x.clearPreview28(true)}
 function open(){if(owned())return;release();vault=x.api.vault();owner=x.session();opened=true;configure()}
 type.onchange=e=>{if(!owned())return;if(e?.isTrusted)InkBackup30.dropInitialConsent30(x.session());epoch++;erase();configure();invalidate()};
 root.addEventListener('input',e=>{if(!owned())return;if(e.isTrusted)InkBackup30.dropInitialConsent30(x.session());if([fields.Endpoint,fields.User,fields.Region,fields.Prefix].includes(e.target)){for(const k of ['Password','Token','Key'])if(fields[k].value){fields[k].value='';fields[k].type='password';const b=labels[k].querySelector('button');b.textContent='显示';b.setAttribute('aria-pressed','false');b.setAttribute('aria-label','显示'+labels[k].firstChild.textContent)}}invalidate(![fields.Password,fields.Token,fields.Key].includes(e.target))});
 return {is:()=>opened,usable:owned,stamp:()=>epoch,open,release,vault:()=>owned()?fields.Vault.value.trim():'',read:()=>{if(!owned())throw Error('备份位置已关闭或库已切换。请重新选择，未使用同步服务凭据。');const p=type.value;if(!['s3','folder'].includes(p))throw Error('不支持的备份位置。');const dto={Provider:p};for(const k of ['Endpoint','Prefix','Region','User','Password','Token','Certificate','Key'])dto[k]=p==='folder'&&!['Endpoint','Key'].includes(k)?'':['Password','Token','Key'].includes(k)?fields[k].value:fields[k].value.trim();return dto},wipe:erase};
}

/* SPDX-License-Identifier: GPL-3.0-only. Offline Inkstone editor, C28. */
const Ink28=(()=>{
const clamp=(n,l,h)=>Math.max(l,Math.min(h,n)), dataNum=(v,l,h)=>v!=null&&v!==''&&Number.isInteger(+v)&&+v>=l&&+v<=h?+v:null;
const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
function glyph(key){const paths={row:'M12 3v18M7 8l5-5 5 5M7 16l5 5 5-5',column:'M3 12h18M8 7l-5 5 5 5M16 7l5 5-5 5',scale:'M4 9V4h5M20 15v5h-5M4 4l6 6m10 10-6-6',close:'m6 6 12 12M6 18 18 6',copy:'M8 8h12v13H8zM5 16H3V3h12v2'};const n='http://www.w3.org/2000/svg',s=document.createElementNS(n,'svg'),p=document.createElementNS(n,'path');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-width','1.7');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');p.setAttribute('d',paths[key]);s.appendChild(p);return s}
function button(label,txt,cls){const b=el('button',cls,txt);b.type='button';b.title=label;b.setAttribute('aria-label',label);const icon=({'ink28-row':'row','ink28-column':'column','ink28-scale':'scale','ink28-x':'close'})[cls];if(icon)b.replaceChildren(glyph(icon));else if(cls==='ink28-copy'&&txt==='复制公式')b.prepend(glyph('copy'));return b}
const delimit=(n,raw)=>n==='blockMath'?'$$\n'+raw+'\n$$':'$'+raw+'$';
function copyText(slice){let math=false;slice.content.descendants(n=>{if(['inlineMath','blockMath'].includes(n.type.name))math=true});if(!math)return '';return slice.content.textBetween(0,slice.content.size,'\n\n',n=>['inlineMath','blockMath'].includes(n.type.name)?delimit(n.type.name,n.attrs.latex):n.type.spec.leafText?.(n)||'')}
let activePanel,geometryClose;
function back(){if(activePanel){activePanel('cancel');return true}if(geometryClose){geometryClose();return true}return false}
window.addEventListener('keydown',e=>{if(!e.isComposing&&e.keyCode!==229&&e.key==='Escape'&&back()){e.preventDefault();e.stopImmediatePropagation()}},true);
function mathView({node,editor,getPos},block){
 let live=node,panel=null,gone=false,onGone=null;
 const dom=el(block?'div':'span','ink-math-node '+(block?'display':'inline')),out=el('span');out.tabIndex=0;out.role='button';dom.contentEditable='false';dom.dataset.formula=block?'block':'inline';dom.append(out);
 function draw(raw,target){try{katex.render(raw,target,{displayMode:block,trust:false,throwOnError:true,maxExpand:500,maxSize:20,strict:'ignore',output:'htmlAndMathml'});return true}catch{target.textContent=raw;return false}}
 function paint(){let raw=String(live.attrs.latex);dom.dataset.latex=raw;out.setAttribute('aria-label','编辑公式：'+raw);dom.classList.toggle('invalid',!draw(raw,out))}
 function open(){if(gone||!editor.isEditable||panel)return;if(activePanel&&activePanel('outside')===false)return;const opened=String(live.attrs.latex),p=el('section','ink28-math-panel');p.role='dialog';p.setAttribute('aria-label','编辑公式');panel=p;
 const hdr=el('header','ink28-hdr'),ico=el('span','ink28-formula-mark','ƒ'),title=el('strong','','编辑公式'),x=button('取消编辑','×','ink28-x');hdr.append(ico,title,x);
 const area=el('textarea','ink28-source');area.maxLength=32768;area.rows=block?3:2;area.spellcheck=false;area.setAttribute('aria-label','LaTeX 公式源码');area.value=opened;
 const preview=el('div','ink28-preview'),msg=el('div','ink28-info');msg.role='status';msg.hidden=true;
 const foot=el('footer','ink28-actions'),cp=button('复制公式（含 LaTeX 定界符）','复制公式','ink28-copy'),ok=button('保存公式','完成','ink28-save');foot.append(cp,ok);p.append(hdr,area,preview,msg,foot);document.body.append(p);
 let raf=0;const vp=window.visualViewport,refresh=()=>{if(!panel||raf)return;raf=requestAnimationFrame(()=>{raf=0;if(!panel||!dom.isConnected)return;const r=dom.getBoundingClientRect(),w=vp?.width||innerWidth,h=vp?.height||innerHeight,ox=vp?.offsetLeft||0,oy=vp?.offsetTop||0;
 p.style.maxHeight=Math.max(96,h-16)+'px';p.style.width=Math.max(120,Math.min(w-24,368))+'px';const pr=p.getBoundingClientRect(),below=r.bottom+8,above=r.top-pr.height-8;
 p.style.left=clamp(r.left,ox+8,Math.max(ox+8,ox+w-pr.width-8))+'px';p.style.top=clamp(below+pr.height<=oy+h-8?below:above,oy+8,Math.max(oy+8,oy+h-pr.height-8))+'px'})};
 const status=t=>{msg.textContent=t;msg.hidden=!t;refresh()};
 const update=()=>{const valid=draw(area.value,preview);preview.classList.toggle('invalid',!valid);status(valid?'':'公式暂未排好，源码仍可保存。');refresh()};update();
 function close(why){if(!panel)return;const val=area.value,save=why==='save'||why==='outside';const pos=typeof getPos==='function'&&!gone?getPos():null;
 if(save&&val!==opened){const current=!gone&&typeof pos==='number'&&!editor.isDestroyed?editor.state.doc.nodeAt(pos):null;
 if(!current||current.type!==live.type||current.attrs.latex!==opened){status('原公式已变化。请复制当前源码，关闭后重新编辑。');return false}
 editor.view.dispatch(editor.state.tr.setNodeMarkup(pos,undefined,{...current.attrs,latex:val}).setMeta('closeHistory$',true))}
 panel=null;onGone=null;if(activePanel===close)activePanel=null;p.remove();cancelAnimationFrame(raf);document.removeEventListener('pointerdown',outside,true);document.removeEventListener('scroll',refresh,true);window.removeEventListener('resize',refresh);vp?.removeEventListener('resize',refresh);vp?.removeEventListener('scroll',refresh);
 if((why==='save'||why==='cancel')&&!gone&&dom.isConnected)out.focus({preventScroll:true});return true}
 function outside(e){if(!p.contains(e.target)&&!dom.contains(e.target)&&close('outside')===false){e.preventDefault();e.stopImmediatePropagation()}}
 onGone=()=>{if(area.value===opened){close('destroy');return}ok.disabled=true;status('原公式已移除。这里保留了你的源码，请复制后关闭。')};
 p.addEventListener('focusout',e=>{if(e.relatedTarget&&p.contains(e.relatedTarget))return;setTimeout(()=>{if(panel===p&&!p.contains(document.activeElement)&&document.hasFocus())close('outside')},0)});
 p.addEventListener('keydown',e=>{if(e.isComposing)return;if(e.key==='Tab'&&((e.target===ok&&!e.shiftKey)||(e.target===x&&e.shiftKey))){e.preventDefault();if(close('outside')!==false)out.focus({preventScroll:true});return}if(e.key==='Escape'||(e.target===area&&e.key==='Enter'&&!e.shiftKey)){e.preventDefault();e.stopPropagation();close(e.key==='Escape'?'cancel':'save')}});
 // Clipboard action deliberately exports canonical LaTeX, never KaTeX glyphs or MathML.
 cp.onclick=async()=>{const text=delimit(live.type.name,area.value);let done=false;
 try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);done=true}}catch{}
 if(!done){const t=el('textarea','ink28-clip');t.value=text;p.append(t);t.focus();t.select();try{done=document.execCommand('copy')}catch{}t.remove()}
 status(done?'已复制完整 LaTeX 公式。':'未能写入剪贴板，请选中源码手动复制。')};
 x.onclick=()=>close('cancel');ok.onclick=()=>close('save');area.oninput=update;
 if(activePanel&&activePanel!==close){p.remove();panel=null;return}activePanel=close;document.addEventListener('pointerdown',outside,true);document.addEventListener('scroll',refresh,true);window.addEventListener('resize',refresh);vp?.addEventListener('resize',refresh);vp?.addEventListener('scroll',refresh);
 area.focus({preventScroll:true});area.select();refresh()}
 paint();dom.onclick=e=>{if(!e.shiftKey&&!e.ctrlKey&&!e.metaKey)open()};out.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open()}};
 return {dom,stopEvent:e=>['mousedown','mouseup','click','keydown','keyup'].includes(e.type)&&dom.contains(e.target),ignoreMutation:()=>true,update(n){if(n.type!==live.type)return false;live=n;paint();return true},destroy(){gone=true;if(panel&&onGone)onGone()}}
}
function tableView(Base){return class extends Base{
 constructor(...args){super(...args);this.stage=document.createElement('div');this.stage.className='ink28-touch-stage';this.table.before(this.stage);this.stage.append(this.table);this.geometry(args[0]);this.ink28observer=new ResizeObserver(()=>this.measure());this.ink28observer.observe(this.dom);this.ink28observer.observe(this.table)}
 update(n){if(!super.update(n))return false;this.geometry(n);return true}
 measure(){if(!this.stage)return;const w=this.dom.clientWidth,t=this.table,stage=this.stage,s=Number(t.dataset.inkScale||100)/100;if(w>0&&t.style.getPropertyValue('--ink28-base-width')!==w+'px')t.style.setProperty('--ink28-base-width',w+'px');
 if(s!==1){const sw=Math.ceil(t.offsetWidth*s)+'px',sh=Math.ceil(t.offsetHeight*s)+'px';if(stage.style.width!==sw)stage.style.width=sw;if(stage.style.height!==sh)stage.style.height=sh}}
 geometry(n){const pct=dataNum(n.attrs.tableScale,50,200)||100;const t=this.table,st=this.stage;t.dataset.inkScale=pct;t.classList.toggle('ink28-auto-width',!t.style.width);this.dom.classList.toggle('ink28-sized-table',pct!==100);if(pct===100){st.style.cssText='display:contents';t.style.removeProperty('transform');t.style.removeProperty('transform-origin');t.style.removeProperty('position');t.style.removeProperty('left');t.style.removeProperty('top')}else{st.style.display='block';st.style.position='relative';t.style.position='absolute';t.style.left='0';t.style.top='0';t.style.transformOrigin='top left';t.style.transform='scale('+(pct/100)+')'}this.measure()}
 ignoreMutation(m){if(this.stage&&m.target===this.stage&&m.type==='attributes')return true;return super.ignoreMutation(m)}
 destroy(){this.ink28observer?.disconnect();if(super.destroy)super.destroy()}
 }}
function geometry(Extension,writeColumn,readColumn){return Extension.create({name:'ink28TableGeometry',
 addGlobalAttributes(){return [{types:['tableRow'],attributes:{rowHeight:{default:null,parseHTML:n=>dataNum(n.getAttribute('data-ink-row-height'),24,512),renderHTML:a=>dataNum(a.rowHeight,24,512)?{'data-ink-row-height':a.rowHeight,style:'height:'+a.rowHeight+'px'}:{}}}},{types:['table'],attributes:{tableScale:{default:null,parseHTML:n=>dataNum(n.getAttribute('data-ink-scale'),50,200),renderHTML:a=>dataNum(a.tableScale,50,200)&&a.tableScale!==100?{'data-ink-scale':a.tableScale}:{}}}}]},
 onCreate(){this.storage.geometry=mount(this.editor,writeColumn,readColumn)},onDestroy(){this.storage.geometry?.destroy()}
})}
function mount(ed,writeColumn,readColumn){const host=ed.view.dom;let row,table,cell,raf=0,drag=null,menu=null,active=null;
 const tools=el('div','ink28-table-tools');tools.hidden=true;const rowB=button('拖动调整行高，点击精确设置','↕','ink28-row'),scaleB=button('拖动缩放整张表格，点击精确设置','⤢','ink28-scale');const colB=button('拖动调整列宽，点击精确设置','↔','ink28-column');tools.append(rowB,colB,scaleB);document.body.append(tools);const vp=window.visualViewport;
 function positions(){if(!row?.isConnected||!table?.isConnected||!host.contains(row)||!ed.isEditable)return null;try{if(!cell||cell.parentElement!==row)return null;const near=ed.state.doc.resolve(ed.view.posAtDOM(cell,0));let r,t,c;for(let i=near.depth;i>0;i--){const n=near.node(i);if((n.type.name==='tableCell'||n.type.name==='tableHeader')&&c===undefined)c=near.before(i);if(n.type.name==='tableRow'&&r===undefined)r=near.before(i);if(n.type.name==='table'&&t===undefined){t=near.before(i);break}}return r!=null&&t!=null?{r,t,c}:null}catch{return null}}
 function closeMenu(){if(menu){menu.remove();menu=null;if(geometryClose===closeMenu)geometryClose=null}}function hide(){if(drag)cancel();row=table=cell=active=null;closeMenu();tools.hidden=true}
 function layout(){raf=0;if(!ed.isEditable||!row||!table?.isConnected||!row?.isConnected){hide();return}if(document.querySelector('dialog[open],.ink28-math-panel')&&!drag){tools.hidden=true;return}const rr=row.getBoundingClientRect(),tr=table.getBoundingClientRect(),clip=table.closest('.tableWrapper')?.getBoundingClientRect()||tr,editor=host.getBoundingClientRect(),ox=vp?.offsetLeft||0,oy=vp?.offsetTop||0,w=ox+(vp?.width||innerWidth),h=oy+(vp?.height||innerHeight);
 const l=Math.max(ox+8,tr.left,clip.left,editor.left),r=Math.min(w-8,tr.right,clip.right,editor.right),top=Math.max(oy+8,clip.top),bottom=Math.min(h-8,clip.bottom);if(r-l<64||rr.bottom<top||rr.top>bottom||rr.bottom<0||rr.top>h){tools.hidden=true;return}tools.hidden=false;rowB.style.left=clamp(l+4,6,w-34)+'px';rowB.style.top=clamp(rr.bottom-13,Math.max(6,top-13),Math.min(h-26,bottom-12))+'px';
 scaleB.style.left=clamp(r-31,l+34,w-34)+'px';scaleB.style.top=clamp(tr.bottom-14,Math.max(6,top-14),Math.min(h-29,bottom-13))+'px';
 const cr=cell?.getBoundingClientRect();if(cr){colB.style.left=clamp(cr.right-14,l+10,Math.max(l+10,r-31))+'px';colB.style.top=clamp(rr.top-26,Math.max(6,top-23),Math.min(h-29,bottom-20))+'px'}
 if(menu){const a=active.getBoundingClientRect(),m=menu.getBoundingClientRect();menu.style.left=clamp(a.left-10,ox+8,Math.max(ox+8,w-m.width-8))+'px';menu.style.top=clamp(a.bottom+m.height+7<h?a.bottom+5:a.top-m.height-5,oy+7,Math.max(oy+7,h-m.height-7))+'px'}}
 function request(){if(!raf)raf=requestAnimationFrame(layout)}
 function pick(e){if(drag)return;const c=e.target.closest?.('td,th');if(c&&host.contains(c)&&ed.isEditable){const r=c.parentElement,t=c.closest('table');if(r!==row&&menu){closeMenu()}row=r;table=t;cell=c;request()}else if(!tools.contains(e.target)&&!menu?.contains(e.target))hide()}
 function commit(pos,kind,value){if(kind==='column'){if(typeof pos!=='number'||!Number.isInteger(value))return false;writeColumn(ed.view,pos,value);return true}const obj=ed.state.doc.nodeAt(pos);if(!obj||obj.type.name!==(kind==='row'?'tableRow':'table'))return false;const key=kind==='row'?'rowHeight':'tableScale';const v=kind==='scale'&&value===100?null:value;if(obj.attrs[key]===v)return true;ed.view.dispatch(ed.state.tr.setNodeAttribute(pos,key,v).setMeta('closeHistory$',true));return true}
 function current(kind){if(kind==='column'){const c=positions()?.c,n=Number.isInteger(c)&&ed.state.doc.nodeAt(c);return n?readColumn(ed.view,c,n.attrs):56}return kind==='row'?Math.round(row.getBoundingClientRect().height/(Number(table.dataset.inkScale||100)/100)):Number(table.dataset.inkScale||100)}
 function bounds(k){return k==='row'?[24,512]:k==='column'?[56,2400]:[50,200]}
 function form(kind,b){closeMenu();const loc=positions();if(!loc)return;const p=el('section','ink28-geometry-panel');menu=p;geometryClose=closeMenu;active=b;p.role='dialog';p.setAttribute('aria-label',kind==='row'?'行高':kind==='column'?'列宽':'表格缩放');const label=el('label','',kind==='row'?'行高（像素）':kind==='column'?'列宽（像素）':'整张表格缩放（%）'),v=el('input');const [min,max]=bounds(kind);v.type='number';v.min=min;v.max=max;v.value=clamp(current(kind),min,max);label.append(v);const apply=button('应用设置','应用','ink28-save'),reset=button('恢复自动尺寸','恢复默认','ink28-copy');if(kind==='column')reset.hidden=true;p.append(label,reset,apply);document.body.append(p);layout();
 const choose=q=>{if(!v.reportValidity()&&q!==null)return;const now=positions();if(now?.r!==loc.r||now?.t!==loc.t||now?.c!==loc.c){hide();return}commit(kind==='row'?now.r:kind==='column'?now.c:now.t,kind,q);closeMenu();request()};reset.onclick=()=>choose(null);apply.onclick=()=>choose(+v.value);v.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();choose(+v.value)}else if(e.key==='Escape'){closeMenu();b.focus()}};if(!matchMedia("(pointer:coarse)").matches){v.focus({preventScroll:true});v.select()}}
 function cancel(){if(!drag)return;const d=drag;drag=null;d.guide?.remove();d.btn.classList.remove('active');try{d.btn.releasePointerCapture(d.id)}catch{}request()}
 for(const [b,kind] of [[rowB,'row'],[scaleB,'scale'],[colB,'column']]){
 b.onclick=e=>{if(e.detail===0)form(kind,b)};b.onpointerdown=e=>{if(e.button!==0||!row||!table)return;e.preventDefault();e.stopPropagation();const loc=positions();if(!loc)return;closeMenu();const element=kind==='row'?row:table,prop=kind==='row'?'height':'zoom';drag={btn:b,id:e.pointerId,kind,x:e.clientX,y:e.clientY,loc,element,prop,prior:element.style[prop],base:current(kind),scale:Number(table.dataset.inkScale||100),width:table.getBoundingClientRect().width,moved:false,doc:ed.state.doc};b.setPointerCapture(e.pointerId);b.classList.add('active')};
 b.onpointermove=e=>{const d=drag;if(d?.btn!==b||e.pointerId!==d.id)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;if(!d.moved&&Math.hypot(dx,dy)<4)return;d.moved=true;const [lo,hi]=bounds(kind);d.value=clamp(Math.round(kind==='row'?d.base+dy*100/d.scale:kind==='column'?d.base+dx*100/d.scale:d.base+(Math.abs(dx)>=Math.abs(dy)?dx:dy)/Math.max(140,Math.min(d.width,480))*100),lo,hi);if(!d.guide){d.guide=el('div','ink28-geometry-guide '+kind);tools.append(d.guide)}const br=(kind==='row'?row:kind==='column'?cell:table).getBoundingClientRect(),ratio=d.value/d.base;d.guide.style.left=br.left+'px';d.guide.style.top=br.top+'px';d.guide.style.width=(kind==='row'?br.width:br.width*ratio)+'px';d.guide.style.height=(kind==='row'?d.value*d.scale/100:kind==='column'?br.height:br.height*ratio)+'px';d.guide.dataset.value=d.value+(kind==='scale'?'%':' px');request()};b.onpointercancel=()=>cancel();b.onlostpointercapture=()=>cancel();
 b.onpointerup=e=>{const d=drag;if(d?.btn!==b||e.pointerId!==d.id)return;const now=positions();cancel();if(!now||ed.state.doc!==d.doc||now.r!==d.loc.r||now.t!==d.loc.t||now.c!==d.loc.c)return;if(!d.moved){form(kind,b);return}commit(kind==='row'?now.r:kind==='column'?now.c:now.t,kind,d.value);request()}
 }
 const changed=()=>{if(!drag)request()};document.addEventListener('pointerdown',pick,true);document.addEventListener('scroll',request,true);window.addEventListener('resize',request);vp?.addEventListener('resize',request);ed.on('transaction',changed);
 return {destroy(){cancel();hide();cancelAnimationFrame(raf);tools.remove();document.removeEventListener('pointerdown',pick,true);document.removeEventListener('scroll',request,true);window.removeEventListener('resize',request);vp?.removeEventListener('resize',request);ed.off('transaction',changed)}}}
return {geometry,mathView,copyText,tableView,back,latexText:n=>delimit(n.type.name,n.attrs.latex)}
})();

;// SPDX-License-Identifier: GPL-3.0-only
// C27 presentation layer. Retain original form controls and handlers; never copy any credentials.
const InkSync27=(()=>{
'use strict';
const el=(t,c='',txt='')=>{const n=document.createElement(t);if(c)n.className=c;if(txt)n.textContent=txt;return n};
const btn=(t,fn,c='')=>{const b=el('button','s27-btn '+c,t);b.type='button';if(fn)b.addEventListener('click',e=>{if(e.isTrusted)fn(e)});return b};
const icons={link:'M9 15l6-6m-6 8-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 8a4 4 0 0 0 6 0l5-5a4 4 0 0 0-6-6l-2 2',qr:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M15 14h3v3h3v4h-4v-3h-3z',lan:'M4 3h16v8H4z M12 11v5M5 16h14M5 16v4m14-4v4m-7-4v4',hist:'M4 7a8 8 0 1 1-1 9M2 4v5h5m5-3v6l4 2',git:'M6 4v13m2-5c7 0 9-2 9-5M8 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0m0 15a2 2 0 1 1-4 0 2 2 0 0 1 4 0m11-14a2 2 0 1 1-4 0 2 2 0 0 1 4 0',eye:'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',closed:'m3 3 18 18 M10 5c7-1 11 5 12 7a18 18 0 0 1-4 5M6 6c-2 2-4 4-5 6 3 5 8 9 14 6',cloud:'M7 18a5 5 0 1 1 1-10 6 6 0 0 1 11 2 4 4 0 0 1 0 8z',code:'m8 6-5 6 5 6m8-12 5 6-5 6m-3-15-2 18',disk:'M3 5h18v14H3z M6 15h4m7 0h1',down:'m6 9 6 6 6-6',next:'m9 6 6 6-6 6',check:'m4 12 5 5L20 6',dropbox:'m2 7 5-3 5 3-5 4zm10 0 5-3 5 3-5 4zM2 14l5-3 5 3-5 4zm10 0 5-3 5 3-5 4zm-4 5 4 3 4-3',googledrive:'m8 3 7 0 8 14-4 5H5l-4-5zm0 0 8 14h7M1 17h15l-4-7',s3:'m12 2 9 5v10l-9 5-9-5V7z M3 7l9 5 9-5m-9 5v10',hub:'M5 19c1-7 3-12 14-15-1 9-6 14-14 15zm0 0L16 8',sftp:'M4 5h16v14H4z m3 4 3 3-3 3m6 0h4',folder:'M3 6h6l2 2h10v11H3z',github:'M8 21v-4c-3-1-4-3-4-6 0-1 0-2 1-3-1-2-1-3 0-4l4 2a11 11 0 0 1 6 0l4-2c1 1 1 2 0 4 1 1 1 2 1 3 0 3-1 5-4 6v4',gitea:'M4 7h13v4h2c3 0 3-6-2-5M5 8l2 11h7l2-11 M9 10v5m0-2 3-2',forgejo:'M6 20V8c0-2 2-4 4-4h7m-3-3 3 3-3 3M6 15c0-3 3-5 6-5h4',webdav:'M2 8h5l2-3h12v14H2z M7 14h10m-3-3 3 3-3 3',onedrive:'M3 16a4 4 0 0 1 3-5 6 6 0 0 1 11-3 5 5 0 0 1 2 10H6z',gitee:'M18 6H8a4 4 0 0 0-4 4v7a2 2 0 0 0 2 2h10a3 3 0 0 0 3-3v-4h-8v3h5'};
const icon=(key,size=18)=>{const ns='http://www.w3.org/2000/svg',s=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');s.setAttribute('width',size);s.setAttribute('height',size);s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');p.setAttribute('d',icons[key]||icons.cloud);for(const [k,v]of Object.entries({fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linecap':'round','stroke-linejoin':'round'}))p.setAttribute(k,v);s.append(p);return s};
const groups=[['推荐与通用',['hub','webdav','s3']],['网盘授权 · OAuth',['onedrive','googledrive','dropbox']],['专用私有仓库',['github','gitea','forgejo']],['本地与其他',['folder','saf','sftp','peer']]];
const names={webdav:'WebDAV',hub:'砚记同步服务',s3:'S3 / R2',onedrive:'OneDrive',googledrive:'Google Drive',dropbox:'Dropbox',github:'GitHub',gitea:'Gitea',forgejo:'Forgejo',sftp:'SFTP',folder:'本地文件夹',saf:'Android 文档目录',peer:'局域网直连'};
function chooser(select){const label=select.parentElement,wrap=el('div','s27-provider'),toggle=btn('',show),pop=el('div','s27-picker');select.classList.add('s27-native');select.tabIndex=-1;select.setAttribute('aria-hidden','true');toggle.setAttribute('aria-label','存储通道');toggle.setAttribute('aria-haspopup','listbox');pop.setAttribute('role','listbox');pop.setAttribute('aria-label','可用存储通道');pop.hidden=true;
 // Do not nest secondary buttons inside a label. Preserve the original select's parent label.
 label.after(wrap);label.classList.add('s27-source-label');wrap.append(toggle,pop);const p=el('span','s27-lab','存储通道');wrap.prepend(p);
 const keys=new Map([...select.options].map(o=>[o.value,o.textContent])),opts=[];
 function draw(){const id=select.value;toggle.replaceChildren(icon(id),el('span','',names[id]||keys.get(id)),icon('down',16));toggle.setAttribute('aria-expanded',String(!pop.hidden));for(const b of opts){b.setAttribute('aria-selected',String(b.dataset.value===id));b.lastChild.hidden=b.dataset.value!==id}}
 function close(focus=false){if(pop.hidden)return;pop.hidden=true;draw();if(focus)toggle.focus({preventScroll:true})}
 function show(){if(!pop.hidden){close(true);return}pop.hidden=false;draw();opts.find(b=>b.dataset.value===select.value)?.focus({preventScroll:true})}
 for(const [title,ids]of groups){const known=ids.filter(id=>keys.has(id));if(!known.length)continue;pop.append(el('small','s27-group',title));for(const id of known){const b=btn('',()=>{if(select.value!==id){select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}))}close(true)});b.dataset.value=id;b.setAttribute('role','option');b.append(icon(id),el('span','',names[id]||keys.get(id)));if(id==='hub')b.append(el('small','s27-tag','推荐'));else if(id==='webdav'||id==='s3')b.append(el('small','c33-desc',id==='webdav'?'坚果云 / InfiniCLOUD / 自建':'兼容对象存储'));const check=el('span','s27-tick');check.append(icon('check',15));b.append(check);pop.append(b);opts.push(b)}}
 function out(e){if(!wrap.contains(e.target))close()}
 toggle.addEventListener('keydown',e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();show()}});
 pop.addEventListener('keydown',e=>{const i=opts.indexOf(document.activeElement),j=({Home:0,End:opts.length-1,ArrowDown:(i+1)%opts.length,ArrowUp:(i+opts.length-1)%opts.length})[e.key];if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true)}else if(j!==undefined){e.preventDefault();opts[j].focus()}});
 wrap.addEventListener('focusout',e=>{if(e.relatedTarget&&!wrap.contains(e.relatedTarget))close()});document.addEventListener('pointerdown',out,true);
 select.addEventListener('change',draw);draw();return {draw,wrap,close,dispose:()=>document.removeEventListener('pointerdown',out,true)}}
function fields(root){for(const x of root.querySelectorAll('input:not([type=checkbox]):not([type=file]):not([type=radio]),select,textarea')){if(x.matches('[type=hidden]'))continue;
 if(!x.placeholder&&x.tagName==='INPUT'){const t=x.parentElement?.firstChild?.textContent||'';x.placeholder=/证书/.test(t)?'可选 · Base64 DER':/库编号/.test(t)?'已有库填写库编号':/密钥.*64/.test(t)?'可选 · 64 位十六进制':/独立目录地址/.test(t)?'https://…':/用户名/.test(t)?'输入账号或 Access Key ID':/密码/.test(t)?'输入密码或专用密钥':/令牌/.test(t)?'输入访问令牌':/区域/.test(t)?'例如 auto':/前缀/.test(t)?'例如 inkstone-vault':'请输入'+(t.split('（')[0]||'内容')}
 if(x.type!=='password'||x.hasAttribute('data-s27-secret'))continue;
 // Keep the original label > input relationship; provider logic mutates parentNode.hidden and firstChild.
 x.setAttribute('data-s27-secret','');const label=x.parentElement;if(!label||label.tagName!=='LABEL')continue;label.classList.add('s27-secret');const b=btn('',e=>{e.preventDefault();x.type=x.type==='password'?'text':'password';paint();x.focus({preventScroll:true})},'s27-eye');const paint=()=>{const exposed=x.type!=='password';b.replaceChildren(icon(exposed?'closed':'eye',16));b.setAttribute('aria-label',exposed?'隐藏内容':'显示内容');b.setAttribute('aria-pressed',String(exposed))};paint();label.append(b);
 const observer=new MutationObserver(()=>{if(label.isConnected)paint();else observer.disconnect()});observer.observe(x,{attributes:true,attributeFilter:['type']})}}
const title=(t,desc)=>{const d=el('div','s27-copy');d.append(el('strong','',t));if(desc)d.append(el('small','',desc));return d};
function card(t,desc){const c=el('section','s27-card');c.append(title(t,desc));return c}
function actionCard(k,t,desc,button){const c=el('section','s27-card s27-action-card');c.append(icon(k,21),title(t,desc));if(button)c.append(button);return c}
function board(x){const {box,sync,backup,hist,settings,dash,top,info,actions,run,end,qr,pairing,connect,target,work,panels,backActions,backMsg,histMsg,select,primary,active,session,api,choose,more,clean,preview,desktop,winExport}=x;
 box.classList.add('s27');dash.classList.add('s27-tabs');box.querySelector(':scope > h4')?.remove();
 const message=x.message;message.classList.add('s27-message');settings.classList.add('s27-form');connect.classList.add('s27-buttons');settings.querySelector(':scope > p')?.classList.add('s27-note');primary.classList.add('s27-primary');
 // Only optional credentials and identity go into advanced; leave account-specific required options reachable.
 const adv=el('details','s27-advanced');adv.append(el('summary','','高级与加密选项'));const literals=[...settings.children];for(const n of literals){const s=n.firstChild?.textContent||n.textContent||'';if((n.tagName==='LABEL'&&/固定 HTTPS|库编号（创建|端到端加密密钥|临时会话令牌|桶内独立前缀|区域（R2/.test(s))||(n.tagName==='BUTTON'&&/生成并显示新库密钥|分配 Google|清除此笔记库/.test(n.textContent)))adv.append(n)}
 settings.insertBefore(adv,connect);const picker=chooser(select);fields(settings);
 const typeUpdate=()=>{for(const p of settings.querySelectorAll('[data-s27-secret]')){p.type='password'}picker?.draw();fields(settings)};select.addEventListener('change',typeUpdate);for(const f of settings.querySelectorAll('input:not([data-s27-secret])')){f.addEventListener('input',()=>{if(f===x.endpoint)settings.querySelectorAll('[data-s27-secret]').forEach(s=>s.type='password')})}
 connect.addEventListener('click',ev=>{if(!ev.isTrusted||!ev.target.closest('button')||['新建独立库','扫码配对'].includes(ev.target.closest('button').textContent)||x.vault.value||!x.endpoint.value.trim())return;adv.open=true;requestAnimationFrame(()=>x.vault.focus({preventScroll:false}))},true);
 const state=el('div','s27-state'),stateActions=el('div','s27-buttons');top.before(state);state.append(top,stateActions);stateActions.append(run,end);
 // Reuse actual trusted button objects; do not dispatch synthetic clicks/requests.
 const quick=el('section','s27-quick');state.after(quick);const pairBtns=[...actions.querySelectorAll('button')].filter(b=>['配对手机','局域网直连'].includes(b.textContent));
 function quickBtn(b,t,k,desc){const was=b.onclick;b.classList.add('s27-short');b.replaceChildren(icon(k,22),title(t,desc),icon('next',15));b.onclick=e=>{if(!e.isTrusted)return;if(desktop&&!session()){message.textContent='请先新建或加入可写的同步库，再在本机生成配对码。';adv.open=false;select.classList.contains('s27-native')?picker.wrap.querySelector('button').focus():select.focus();return}was?.call(b,e);requestAnimationFrame(()=>{if(pairing.childNodes.length)pairing.scrollIntoView({block:'nearest'})})};quick.append(b)}
 if(qr){quickBtn(qr,'扫描配对码','qr','连接已有设备');const lan=btn('',()=>{if(!session())x.scan?.()});lan.classList.add('s27-short');lan.append(icon('lan',22),title('局域网直连','扫描同一网络内的电脑'),icon('next',15));quick.append(lan)}
 for(const b of pairBtns){const p=b.textContent==='配对手机';quickBtn(b,p?'配对手机（扫码）':'局域网直连',p?'qr':'lan',p?'让手机加入此笔记库':'在同一网络连接两台设备')}
 quick.after(pairing);
 // Backup target controls exist only after an explicit disclosure. Never put the primary connection form in the backup pane.
 const remote=card('远端独立备份'),empty=el('div','s27-empty'),jump=btn('前往多端同步',()=>choose(0,true)),rt=el('details','s27-advanced s27-target'),rtRow=el('div','s27-target-form'),type=el('select'),typeLabel=el('label','','备份位置');type.setAttribute('aria-label','备份位置');for(const [id,t] of [['folder','本机独立目录'],['s3','S3 / R2 独立备份位置']])if([...select.options].some(o=>o.value===id))type.add(new Option(t,id));typeLabel.append(type);rt.append(el('summary','','独立备份位置与凭据'),rtRow);empty.append(el('p','','启用定期远端备份前请先接入多端同步'),jump);remote.append(empty,rt,work,panels);backup.append(remote);backMsg.remove();let lent=false,lastTab=-1;const b28=inkBackupFields28(x,rt,rtRow,type,typeLabel);x.bindBackup28(b28);const ret=()=>{if(lent){lent=false;b28.release()}};const lend=()=>{if(!lent){lent=true;b28.open()}};rt.addEventListener('toggle',()=>{if(active()!==1)return;if(rt.open)lend();else ret()});panels.addEventListener('toggle',()=>{if(active()===1&&panels.open){rt.open=true;lend()}});const fixedPlanNotice30=el('small','s27-note','当前计划固定于本机已授权的独立目标。更换位置请先停止定期备份。');fixedPlanNotice30.hidden=true;fixedPlanNotice30.setAttribute('role','status');rtRow.after(fixedPlanNotice30);rt.addEventListener('toggle',()=>{if(!rt.open)fixedPlanNotice30.hidden=true});
 work.addEventListener('click',e=>{const b30=e.target.closest('button');if(!e.isTrusted||!b30)return;const fixed=InkBackup30.fixedPlanAction(b30)||InkBackup30.transientStop30(b30);
 if(fixed&&InkBackup30.fixedPlanAction(b30,'now')&&lent&&rt.open){fixedPlanNotice30.hidden=false;if([...rtRow.querySelectorAll('input')].some(i=>i.value.trim()!=='')){e.preventDefault();e.stopImmediatePropagation();return}}
 else fixedPlanNotice30.hidden=true;
 if(!fixed&&!lent){e.preventDefault();e.stopImmediatePropagation();rt.open=true;lend();type.focus()}},true);
 const supplied=backup.querySelector(':scope > section:not(.s27-card)');let local,line,localDetails=null,doStatus=async()=>{};
 if(supplied){local=supplied;local.classList.add('s27-card');local.style.removeProperty('background');const desc=local.querySelector(':scope > p:not([role])');if(desc){desc.textContent='本机 ZIP 独立于同步。保留近 7 日、4 周、12 月的恢复点，请选用自己控制的目录。';desc.classList.add('s27-note')}const heading=local.querySelector('strong');if(heading)heading.textContent=local.classList.contains('m30-backup-card')?'本机自动备份':'本机备份与恢复';if(local.classList.contains('m30-backup-card')&&desc)desc.textContent='仅备份有变化的笔记，原件只存一份。请使用自己控制的独立目录。';const b=[...local.querySelectorAll('button')].find(b=>b.textContent==='立即备份');b?.classList.add('s27-primary');local.append(backActions)}
 else{local=card('本机备份与恢复','独立保存笔记、附件与本机版本，不改变同步位置。');localDetails=el('dl','s27-facts');line=el('p','s27-note');const row=el('div','s27-buttons'),now=btn('立即备份',async()=>{if(!winExport)return;now.disabled=true;const id=api.vault();try{const r=await winExport();if(local.isConnected&&api.vault()===id)line.textContent=r?'已生成并校验备份：'+r.path:'已取消备份。'}catch(e){if(local.isConnected)line.textContent=e.message||'未完成备份。'}finally{now.disabled=false;if(local.isConnected)void doStatus()}},'s27-primary');const openSettings=el('button','s27-btn','本机备份与导入');openSettings.type='button';openSettings.dataset.settingsPage='export';row.append(now,openSettings);local.append(localDetails,row,line);backup.prepend(local);backActions.remove();
 doStatus=async()=>{const id=api.vault();let p;try{p=await window.inkVaultArchive?.({action:'policy'})}catch{}if(!local.isConnected||active()!==1||id!==api.vault())return;localDetails.replaceChildren();const facts=p&&typeof p.dir==='string'?[['备份目录',p.dir||'尚未选择'],['备份周期',p.enabled?'每 '+p.hours+' 小时':'未开启'],['保留份数',Number.isInteger(p.keep)?p.keep+' 份':'未设置'],['上次定期备份',Number(p.last)>0?new Date(p.last).toLocaleString():'尚无记录']]:[['备份状态','未能读取本机备份设置']];for(const [k,v]of facts)localDetails.append(el('dt','',k),el('dd','',v))}}
 if(supplied)backup.prepend(local);histMsg.remove();const v=hist.querySelector('[data-act=versions]'),g=hist.querySelector('[data-settings-page=local-versions]');if(v)v.textContent='查看版本';if(g)g.textContent='打开版本库';hist.replaceChildren(actionCard('hist','当前笔记版本历史','查看改动前的内容，可按版本恢复为副本。',v),actionCard('git','本机 Git 版本库',g?'查看本机提交与差异，预览后再恢复。':'Git 版本库由 Windows 桌面端管理。',g));const timeline=card('最近版本'),items=el('ul','s27-timeline');timeline.append(items);hist.append(timeline);
 function history(){items.replaceChildren();const rows=[];for(const n of api.notes()){if(n.trash)continue;for(const v of n.versions||[]){if(!Number.isFinite(v.at)||v.at<=0)continue;const entry={at:v.at,title:v.title||n.title||'未命名笔记'};let i=rows.findIndex(x=>x.at<entry.at);if(i<0)i=rows.length;if(i<6){rows.splice(i,0,entry);if(rows.length>6)rows.pop()}}};for(const v of rows){const li=el('li');li.append(el('time','',new Date(v.at).toLocaleString()),el('span','',v.title));items.append(li)}if(!rows.length)items.append(el('li','s27-note','笔记库还没有版本记录。'))}
 const bridge={sync(i){if(i!==lastTab){if(lastTab===1){ret();rt.open=panels.open=false}if(i===1){void doStatus()}if(i===2)history();lastTab=i}const live=session();end.hidden=!live;stateActions.hidden=!live;quick.hidden=!!live&&!desktop;if(qr)qr.hidden=!!live;empty.hidden=!!live;work.hidden=!live;rt.hidden=!live&&!panels.open;state.dataset.connected=String(!!live);info.hidden=!live;picker?.draw()},
 preview(){rt.hidden=false;rt.open=true;lend()},dispose(){picker?.dispose();ret()}};panels.addEventListener('toggle',()=>{if(active()===1){rt.hidden=!session()&&!panels.open;if(!session()&&!panels.open){rt.open=false;ret()}}});return bridge}
function legacy(root,render,mobile,guard){if(!root)return;root.classList.add('s27','s27-migration');const tabs=el('nav','s27-tabs'),body=el('section','s27-card s27-legacy-body');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','迁移来源');const ss=['Gitee 旧快照（只读）','旧版增量同步（WebDAV / S3 / GitHub）'];const bs=[];let ix=-1;
 function draw(i){if(i===ix)return;if(ix>=0&&guard&&!guard()){let h=root.querySelector('.s28-busy');if(!h){h=el('p','s28-busy');h.setAttribute('role','status');tabs.after(h)}h.textContent='旧迁移操作正在进行，请等待结束后再切换。';return}root.querySelector('.s28-busy')?.remove();ix=i;for(let k=0;k<bs.length;k++){bs[k].setAttribute('aria-selected',String(k===i));bs[k].tabIndex=k===i?0:-1}body.replaceChildren();const unit=el('div');body.append(unit);if(!mobile)render(unit,i?'legacy':'gitee');else if(i){render(unit,'legacy');const hint=el('p','s27-note','Android 可接入旧版 WebDAV / S3。GitHub 旧增量库请在电脑迁移后再加入新库。');unit.prepend(hint)}else{const h=title('Gitee 旧快照','Gitee 只读迁移由 Windows 端完成。将确认过的笔记备份导入手机，或通过新的同步库接收。');h.firstChild.append(el('small','s27-tag','Gitee · 只读'));const go=el('button','s27-btn s27-primary','选择备份并预览导入');go.type='button';go.dataset.act='backup-menu';unit.append(h,go)}polish()}
 function polish(){if(ix===1&&!mobile){const old=body.querySelector('#ink-schedule-card');if(old&&!old.closest('.s28-old-schedule')){const owner=old.parentElement,d=el('details','s28-old-schedule'),caption=el('summary','','旧版定期上传');d.append(caption,old);owner.append(d)}const st28=body.querySelector('.ink-schedule-state');if(st28){const cap=st28.closest('.s28-old-schedule')?.querySelector('summary');if(cap){const txt='旧版定期上传 · '+st28.textContent.trim();if(cap.textContent!==txt)cap.textContent=txt}}}const manual=body.querySelector('#ink-sync-manual'),form=manual?.querySelector('#sync-connection');if(manual&&ix===0){manual.querySelector('.ink-sync-tabs')?.remove();const heading=manual.querySelector('h4');if(heading&&!heading.querySelector('.s27-tag')){heading.textContent='旧快照只读迁移 ';heading.append(el('small','s27-tag','Gitee'))}if(form){const pull=form.querySelector('#sync-pull'),check=form.querySelector('#sync-check'),clear=form.querySelector('#sync-clear'),row=pull?.parentElement;if(row&&!row.classList.contains('s27-migration-actions')){pull?.classList.add('s27-primary');if(check&&pull&&clear){row.classList.add('s27-migration-actions');clear.parentElement.closest('details')?.setAttribute('hidden','');row.append(check,pull,clear)}}const token=form.querySelector('[name=token]');token?.closest('label')?.parentElement?.classList.add('s27-full')} }fields(body)}
 const mo=new MutationObserver(()=>{if(root.isConnected)polish();else mo.disconnect()});mo.observe(body,{childList:true,subtree:true});for(let i=0;i<ss.length;i++){const b=btn(mobile?(i?'旧版增量同步':'Gitee 旧快照'):ss[i],()=>draw(i));b.setAttribute('aria-label',mobile?(i?'旧版增量同步（WebDAV / S3）':'Gitee 旧快照（只读）'):ss[i]);b.setAttribute('role','tab');b.onkeydown=e=>{const j=({Home:0,End:1,ArrowRight:1-i,ArrowLeft:1-i})[e.key];if(j!==undefined){e.preventDefault();draw(j);bs[j].focus()}};bs.push(b);tabs.append(b)}root.replaceChildren(tabs,body);draw(0)}
return {board:x=>InkConnected31.board(x,v=>InkFinalUI30.board(v,v=>InkSyncUI29.board(v,y=>InkSync28.board(y,board)))),legacy}
})();


;!function(e,t){"object"==typeof exports&&"object"==typeof module?module.exports=t():"function"==typeof define&&define.amd?define([],t):"object"==typeof exports?exports.katex=t():e.katex=t()}("undefined"!=typeof self?self:this,function(){return function(){"use strict";var e={d:function(t,r){for(var n in r)e.o(r,n)&&!e.o(t,n)&&Object.defineProperty(t,n,{enumerable:!0,get:r[n]})},o:function(e,t){return Object.prototype.hasOwnProperty.call(e,t)}},t={};e.d(t,{default:function(){return go}});class r extends Error{constructor(e,t){let n,o,s="KaTeX parse error: "+e;const i=t&&t.loc;if(i&&i.start<=i.end){const e=i.lexer.input;n=i.start,o=i.end,n===e.length?s+=" at end of input: ":s+=" at position "+(n+1)+": ";const t=e.slice(n,o).replace(/[^]/g,"$&\u0332");let r,l;r=n>15?"\u2026"+e.slice(n-15,n):e.slice(0,n),l=o+15<e.length?e.slice(o,o+15)+"\u2026":e.slice(o),s+=r+t+l}super(s),this.name="ParseError",this.position=void 0,this.length=void 0,this.rawMessage=void 0,Object.setPrototypeOf(this,r.prototype),this.position=n,null!=n&&null!=o&&(this.length=o-n),this.rawMessage=e}}var n=r;const o=/([A-Z])/g,s=e=>e.replace(o,"-$1").toLowerCase(),i={"&":"&amp;",">":"&gt;","<":"&lt;",'"':"&quot;","'":"&#x27;"},l=/[&><"']/g,a=e=>String(e).replace(l,e=>i[e]),c=e=>"ordgroup"===e.type||"color"===e.type?1===e.body.length?c(e.body[0]):e:"font"===e.type?c(e.body):e,h=new Set(["mathord","textord","atom"]),m=e=>h.has(c(e).type),u={displayMode:{type:"boolean",description:"Render math in display mode, which puts the math in display style (so \\int and \\sum are large, for example), and centers the math on the page on its own line.",cli:"-d, --display-mode"},output:{type:{enum:["htmlAndMathml","html","mathml"]},description:"Determines the markup language of the output.",cli:"-F, --format <type>"},leqno:{type:"boolean",description:"Render display math in leqno style (left-justified tags)."},fleqn:{type:"boolean",description:"Render display math flush left."},throwOnError:{type:"boolean",default:!0,cli:"-t, --no-throw-on-error",cliDescription:"Render errors (in the color given by --error-color) instead of throwing a ParseError exception when encountering an error."},errorColor:{type:"string",default:"#cc0000",cli:"-c, --error-color <color>",cliDescription:"A color string given in the format 'rgb' or 'rrggbb' (no #). This option determines the color of errors rendered by the -t option.",cliProcessor:e=>"#"+e},macros:{type:"object",cli:"-m, --macro <def>",cliDescription:"Define custom macro of the form '\\foo:expansion' (use multiple -m arguments for multiple macros).",cliDefault:[],cliProcessor:(e,t)=>(t.push(e),t)},minRuleThickness:{type:"number",description:"Specifies a minimum thickness, in ems, for fraction lines, `\\sqrt` top lines, `{array}` vertical lines, `\\hline`, `\\hdashline`, `\\underline`, `\\overline`, and the borders of `\\fbox`, `\\boxed`, and `\\fcolorbox`.",processor:e=>Math.max(0,e),cli:"--min-rule-thickness <size>",cliProcessor:parseFloat},colorIsTextColor:{type:"boolean",description:"Makes \\color behave like LaTeX's 2-argument \\textcolor, instead of LaTeX's one-argument \\color mode change.",cli:"-b, --color-is-text-color"},strict:{type:[{enum:["warn","ignore","error"]},"boolean","function"],description:"Turn on strict / LaTeX faithfulness mode, which throws an error if the input uses features that are not supported by LaTeX.",cli:"-S, --strict",cliDefault:!1},trust:{type:["boolean","function"],description:"Trust the input, enabling all HTML features such as \\url.",cli:"-T, --trust"},maxSize:{type:"number",default:1/0,description:"If non-zero, all user-specified sizes, e.g. in \\rule{500em}{500em}, will be capped to maxSize ems. Otherwise, elements and spaces can be arbitrarily large",processor:e=>Math.max(0,e),cli:"-s, --max-size <n>",cliProcessor:parseInt},maxExpand:{type:"number",default:1e3,description:"Limit the number of macro expansions to the specified number, to prevent e.g. infinite macro loops. If set to Infinity, the macro expander will try to fully expand as in LaTeX.",processor:e=>Math.max(0,e),cli:"-e, --max-expand <n>",cliProcessor:e=>"Infinity"===e?1/0:parseInt(e)},globalGroup:{type:"boolean",cli:!1}};function p(e){if(Object.prototype.hasOwnProperty.call(e,"default")&&void 0!==e.default)return e.default;return function(e){if("string"!=typeof e)return e.enum[0];switch(e){case"boolean":return!1;case"string":return"";case"number":return 0;case"object":return{};default:throw new Error("Unexpected schema type; settings must declare an explicit default.")}}(Array.isArray(e.type)?e.type[0]:e.type)}function d(e,t,r,n){const o=Object.prototype.hasOwnProperty.call(r,t)?r[t]:void 0,s=Object.prototype.hasOwnProperty.call(n,"processor")?n.processor:void 0;e[t]=void 0!==o?s?s(o):o:p(n)}class g{constructor(e){void 0===e&&(e={}),this.displayMode=void 0,this.output=void 0,this.leqno=void 0,this.fleqn=void 0,this.throwOnError=void 0,this.errorColor=void 0,this.macros=void 0,this.minRuleThickness=void 0,this.colorIsTextColor=void 0,this.strict=void 0,this.trust=void 0,this.maxSize=void 0,this.maxExpand=void 0,this.globalGroup=void 0,e=e||{};for(const t of Object.keys(u)){const r=u[t];r&&d(this,t,e,r)}}isTrusted(e){if("url"in e&&e.url&&!e.protocol){const t=(e=>{const t=/^[\x00-\x20]*([^\\/#?]*?)(:|&#0*58|&#x0*3a|&colon)/i.exec(e);return t?":"!==t[2]?null:/^[a-zA-Z][a-zA-Z0-9+\-.]*$/.test(t[1])?t[1].toLowerCase():null:"_relative"})(e.url);if(null==t)return!1;e.protocol=t}const t="function"==typeof this.trust?this.trust(e):this.trust;return Boolean(t)}}class f{constructor(e,t,r){this.id=void 0,this.size=void 0,this.cramped=void 0,this.id=e,this.size=t,this.cramped=r}sup(){return b[y[this.id]]}sub(){return b[x[this.id]]}fracNum(){return b[w[this.id]]}fracDen(){return b[v[this.id]]}cramp(){return b[k[this.id]]}text(){return b[z[this.id]]}isTight(){return this.size>=2}}const b=[new f(0,0,!1),new f(1,0,!0),new f(2,1,!1),new f(3,1,!0),new f(4,2,!1),new f(5,2,!0),new f(6,3,!1),new f(7,3,!0)],y=[4,5,4,5,6,7,6,7],x=[5,5,5,5,7,7,7,7],w=[2,3,4,5,6,7,6,7],v=[3,3,5,5,7,7,7,7],k=[1,1,3,3,5,5,7,7],z=[0,1,2,3,2,3,2,3];var S={DISPLAY:b[0],TEXT:b[2],SCRIPT:b[4],SCRIPTSCRIPT:b[6]};const M=[{name:"latin",blocks:[[256,591],[768,879]]},{name:"cyrillic",blocks:[[1024,1279]]},{name:"armenian",blocks:[[1328,1423]]},{name:"brahmic",blocks:[[2304,4255]]},{name:"georgian",blocks:[[4256,4351]]},{name:"cjk",blocks:[[12288,12543],[19968,40879],[65280,65376]]},{name:"hangul",blocks:[[44032,55215]]}];const A=[];function T(e){for(let t=0;t<A.length;t+=2)if(e>=A[t]&&e<=A[t+1])return!0;return!1}M.forEach(e=>e.blocks.forEach(e=>A.push(...e)));const C=e=>e+" "+e,B=80,q={doubleleftarrow:"M262 157\nl10-10c34-36 62.7-77 86-123 3.3-8 5-13.3 5-16 0-5.3-6.7-8-20-8-7.3\n 0-12.2.5-14.5 1.5-2.3 1-4.8 4.5-7.5 10.5-49.3 97.3-121.7 169.3-217 216-28\n 14-57.3 25-88 33-6.7 2-11 3.8-13 5.5-2 1.7-3 4.2-3 7.5s1 5.8 3 7.5\nc2 1.7 6.3 3.5 13 5.5 68 17.3 128.2 47.8 180.5 91.5 52.3 43.7 93.8 96.2 124.5\n 157.5 9.3 8 15.3 12.3 18 13h6c12-.7 18-4 18-10 0-2-1.7-7-5-15-23.3-46-52-87\n-86-123l-10-10h399738v-40H218c328 0 0 0 0 0l-10-8c-26.7-20-65.7-43-117-69 2.7\n-2 6-3.7 10-5 36.7-16 72.3-37.3 107-64l10-8h399782v-40z\nm8 0v40h399730v-40zm0 194v40h399730v-40z",doublerightarrow:"M399738 392l\n-10 10c-34 36-62.7 77-86 123-3.3 8-5 13.3-5 16 0 5.3 6.7 8 20 8 7.3 0 12.2-.5\n 14.5-1.5 2.3-1 4.8-4.5 7.5-10.5 49.3-97.3 121.7-169.3 217-216 28-14 57.3-25 88\n-33 6.7-2 11-3.8 13-5.5 2-1.7 3-4.2 3-7.5s-1-5.8-3-7.5c-2-1.7-6.3-3.5-13-5.5-68\n-17.3-128.2-47.8-180.5-91.5-52.3-43.7-93.8-96.2-124.5-157.5-9.3-8-15.3-12.3-18\n-13h-6c-12 .7-18 4-18 10 0 2 1.7 7 5 15 23.3 46 52 87 86 123l10 10H0v40h399782\nc-328 0 0 0 0 0l10 8c26.7 20 65.7 43 117 69-2.7 2-6 3.7-10 5-36.7 16-72.3 37.3\n-107 64l-10 8H0v40zM0 157v40h399730v-40zm0 194v40h399730v-40z",leftarrow:"M400000 241H110l3-3c68.7-52.7 113.7-120\n 135-202 4-14.7 6-23 6-25 0-7.3-7-11-21-11-8 0-13.2.8-15.5 2.5-2.3 1.7-4.2 5.8\n-5.5 12.5-1.3 4.7-2.7 10.3-4 17-12 48.7-34.8 92-68.5 130S65.3 228.3 18 247\nc-10 4-16 7.7-18 11 0 8.7 6 14.3 18 17 47.3 18.7 87.8 47 121.5 85S196 441.3 208\n 490c.7 2 1.3 5 2 9s1.2 6.7 1.5 8c.3 1.3 1 3.3 2 6s2.2 4.5 3.5 5.5c1.3 1 3.3\n 1.8 6 2.5s6 1 10 1c14 0 21-3.7 21-11 0-2-2-10.3-6-25-20-79.3-65-146.7-135-202\n l-3-3h399890zM100 241v40h399900v-40z",leftbrace:"M6 548l-6-6v-35l6-11c56-104 135.3-181.3 238-232 57.3-28.7 117\n-45 179-50h399577v120H403c-43.3 7-81 15-113 26-100.7 33-179.7 91-237 174-2.7\n 5-6 9-10 13-.7 1-7.3 1-20 1H6z",leftbraceunder:"M0 6l6-6h17c12.688 0 19.313.3 20 1 4 4 7.313 8.3 10 13\n 35.313 51.3 80.813 93.8 136.5 127.5 55.688 33.7 117.188 55.8 184.5 66.5.688\n 0 2 .3 4 1 18.688 2.7 76 4.3 172 5h399450v120H429l-6-1c-124.688-8-235-61.7\n-331-161C60.687 138.7 32.312 99.3 7 54L0 41V6z",leftgroup:"M400000 80\nH435C64 80 168.3 229.4 21 260c-5.9 1.2-18 0-18 0-2 0-3-1-3-3v-38C76 61 257 0\n 435 0h399565z",leftgroupunder:"M400000 262\nH435C64 262 168.3 112.6 21 82c-5.9-1.2-18 0-18 0-2 0-3 1-3 3v38c76 158 257 219\n 435 219h399565z",leftharpoon:"M0 267c.7 5.3 3 10 7 14h399993v-40H93c3.3\n-3.3 10.2-9.5 20.5-18.5s17.8-15.8 22.5-20.5c50.7-52 88-110.3 112-175 4-11.3 5\n-18.3 3-21-1.3-4-7.3-6-18-6-8 0-13 .7-15 2s-4.7 6.7-8 16c-42 98.7-107.3 174.7\n-196 228-6.7 4.7-10.7 8-12 10-1.3 2-2 5.7-2 11zm100-26v40h399900v-40z",leftharpoonplus:"M0 267c.7 5.3 3 10 7 14h399993v-40H93c3.3-3.3 10.2-9.5\n 20.5-18.5s17.8-15.8 22.5-20.5c50.7-52 88-110.3 112-175 4-11.3 5-18.3 3-21-1.3\n-4-7.3-6-18-6-8 0-13 .7-15 2s-4.7 6.7-8 16c-42 98.7-107.3 174.7-196 228-6.7 4.7\n-10.7 8-12 10-1.3 2-2 5.7-2 11zm100-26v40h399900v-40zM0 435v40h400000v-40z\nm0 0v40h400000v-40z",leftharpoondown:"M7 241c-4 4-6.333 8.667-7 14 0 5.333.667 9 2 11s5.333\n 5.333 12 10c90.667 54 156 130 196 228 3.333 10.667 6.333 16.333 9 17 2 .667 5\n 1 9 1h5c10.667 0 16.667-2 18-6 2-2.667 1-9.667-3-21-32-87.333-82.667-157.667\n-152-211l-3-3h399907v-40zM93 281 H400000 v-40L7 241z",leftharpoondownplus:"M7 435c-4 4-6.3 8.7-7 14 0 5.3.7 9 2 11s5.3 5.3 12\n 10c90.7 54 156 130 196 228 3.3 10.7 6.3 16.3 9 17 2 .7 5 1 9 1h5c10.7 0 16.7\n-2 18-6 2-2.7 1-9.7-3-21-32-87.3-82.7-157.7-152-211l-3-3h399907v-40H7zm93 0\nv40h399900v-40zM0 241v40h399900v-40zm0 0v40h399900v-40z",lefthook:"M400000 281 H103s-33-11.2-61-33.5S0 197.3 0 164s14.2-61.2 42.5\n-83.5C70.8 58.2 104 47 142 47 c16.7 0 25 6.7 25 20 0 12-8.7 18.7-26 20-40 3.3\n-68.7 15.7-86 37-10 12-15 25.3-15 40 0 22.7 9.8 40.7 29.5 54 19.7 13.3 43.5 21\n 71.5 23h399859zM103 281v-40h399897v40z",leftlinesegment:C("M40 281 V428 H0 V94 H40 V241 H400000 v40z"),leftbracketunder:C("M0 0 h120 V290 H399995 v120 H0z"),leftbracketover:C("M0 440 h120 V150 H399995 v-120 H0z"),leftmapsto:C("M40 281 V448H0V74H40V241H400000v40z"),leftToFrom:"M0 147h400000v40H0zm0 214c68 40 115.7 95.7 143 167h22c15.3 0 23\n-.3 23-1 0-1.3-5.3-13.7-16-37-18-35.3-41.3-69-70-101l-7-8h399905v-40H95l7-8\nc28.7-32 52-65.7 70-101 10.7-23.3 16-35.7 16-37 0-.7-7.7-1-23-1h-22C115.7 265.3\n 68 321 0 361zm0-174v-40h399900v40zm100 154v40h399900v-40z",longequal:C("M0 50 h400000 v40H0z m0 194h40000v40H0z"),midbrace:"M200428 334\nc-100.7-8.3-195.3-44-280-108-55.3-42-101.7-93-139-153l-9-14c-2.7 4-5.7 8.7-9 14\n-53.3 86.7-123.7 153-211 199-66.7 36-137.3 56.3-212 62H0V214h199568c178.3-11.7\n 311.7-78.3 403-201 6-8 9.7-12 11-12 .7-.7 6.7-1 18-1s17.3.3 18 1c1.3 0 5 4 11\n 12 44.7 59.3 101.3 106.3 170 141s145.3 54.3 229 60h199572v120z",midbraceunder:"M199572 214\nc100.7 8.3 195.3 44 280 108 55.3 42 101.7 93 139 153l9 14c2.7-4 5.7-8.7 9-14\n 53.3-86.7 123.7-153 211-199 66.7-36 137.3-56.3 212-62h199568v120H200432c-178.3\n 11.7-311.7 78.3-403 201-6 8-9.7 12-11 12-.7.7-6.7 1-18 1s-17.3-.3-18-1c-1.3 0\n-5-4-11-12-44.7-59.3-101.3-106.3-170-141s-145.3-54.3-229-60H0V214z",oiintSize1:"M512.6 71.6c272.6 0 320.3 106.8 320.3 178.2 0 70.8-47.7 177.6\n-320.3 177.6S193.1 320.6 193.1 249.8c0-71.4 46.9-178.2 319.5-178.2z\nm368.1 178.2c0-86.4-60.9-215.4-368.1-215.4-306.4 0-367.3 129-367.3 215.4 0 85.8\n60.9 214.8 367.3 214.8 307.2 0 368.1-129 368.1-214.8z",oiintSize2:"M757.8 100.1c384.7 0 451.1 137.6 451.1 230 0 91.3-66.4 228.8\n-451.1 228.8-386.3 0-452.7-137.5-452.7-228.8 0-92.4 66.4-230 452.7-230z\nm502.4 230c0-111.2-82.4-277.2-502.4-277.2s-504 166-504 277.2\nc0 110 84 276 504 276s502.4-166 502.4-276z",oiiintSize1:"M681.4 71.6c408.9 0 480.5 106.8 480.5 178.2 0 70.8-71.6 177.6\n-480.5 177.6S202.1 320.6 202.1 249.8c0-71.4 70.5-178.2 479.3-178.2z\nm525.8 178.2c0-86.4-86.8-215.4-525.7-215.4-437.9 0-524.7 129-524.7 215.4 0\n85.8 86.8 214.8 524.7 214.8 438.9 0 525.7-129 525.7-214.8z",oiiintSize2:"M1021.2 53c603.6 0 707.8 165.8 707.8 277.2 0 110-104.2 275.8\n-707.8 275.8-606 0-710.2-165.8-710.2-275.8C311 218.8 415.2 53 1021.2 53z\nm770.4 277.1c0-131.2-126.4-327.6-770.5-327.6S248.4 198.9 248.4 330.1\nc0 130 128.8 326.4 772.7 326.4s770.5-196.4 770.5-326.4z",rightarrow:"M0 241v40h399891c-47.3 35.3-84 78-110 128\n-16.7 32-27.7 63.7-33 95 0 1.3-.2 2.7-.5 4-.3 1.3-.5 2.3-.5 3 0 7.3 6.7 11 20\n 11 8 0 13.2-.8 15.5-2.5 2.3-1.7 4.2-5.5 5.5-11.5 2-13.3 5.7-27 11-41 14.7-44.7\n 39-84.5 73-119.5s73.7-60.2 119-75.5c6-2 9-5.7 9-11s-3-9-9-11c-45.3-15.3-85\n-40.5-119-75.5s-58.3-74.8-73-119.5c-4.7-14-8.3-27.3-11-40-1.3-6.7-3.2-10.8-5.5\n-12.5-2.3-1.7-7.5-2.5-15.5-2.5-14 0-21 3.7-21 11 0 2 2 10.3 6 25 20.7 83.3 67\n 151.7 139 205zm0 0v40h399900v-40z",rightbrace:"M400000 542l\n-6 6h-17c-12.7 0-19.3-.3-20-1-4-4-7.3-8.3-10-13-35.3-51.3-80.8-93.8-136.5-127.5\ns-117.2-55.8-184.5-66.5c-.7 0-2-.3-4-1-18.7-2.7-76-4.3-172-5H0V214h399571l6 1\nc124.7 8 235 61.7 331 161 31.3 33.3 59.7 72.7 85 118l7 13v35z",rightbraceunder:"M399994 0l6 6v35l-6 11c-56 104-135.3 181.3-238 232-57.3\n 28.7-117 45-179 50H-300V214h399897c43.3-7 81-15 113-26 100.7-33 179.7-91 237\n-174 2.7-5 6-9 10-13 .7-1 7.3-1 20-1h17z",rightgroup:"M0 80h399565c371 0 266.7 149.4 414 180 5.9 1.2 18 0 18 0 2 0\n 3-1 3-3v-38c-76-158-257-219-435-219H0z",rightgroupunder:"M0 262h399565c371 0 266.7-149.4 414-180 5.9-1.2 18 0 18\n 0 2 0 3 1 3 3v38c-76 158-257 219-435 219H0z",rightharpoon:"M0 241v40h399993c4.7-4.7 7-9.3 7-14 0-9.3\n-3.7-15.3-11-18-92.7-56.7-159-133.7-199-231-3.3-9.3-6-14.7-8-16-2-1.3-7-2-15-2\n-10.7 0-16.7 2-18 6-2 2.7-1 9.7 3 21 15.3 42 36.7 81.8 64 119.5 27.3 37.7 58\n 69.2 92 94.5zm0 0v40h399900v-40z",rightharpoonplus:"M0 241v40h399993c4.7-4.7 7-9.3 7-14 0-9.3-3.7-15.3-11\n-18-92.7-56.7-159-133.7-199-231-3.3-9.3-6-14.7-8-16-2-1.3-7-2-15-2-10.7 0-16.7\n 2-18 6-2 2.7-1 9.7 3 21 15.3 42 36.7 81.8 64 119.5 27.3 37.7 58 69.2 92 94.5z\nm0 0v40h399900v-40z m100 194v40h399900v-40zm0 0v40h399900v-40z",rightharpoondown:"M399747 511c0 7.3 6.7 11 20 11 8 0 13-.8 15-2.5s4.7-6.8\n 8-15.5c40-94 99.3-166.3 178-217 13.3-8 20.3-12.3 21-13 5.3-3.3 8.5-5.8 9.5\n-7.5 1-1.7 1.5-5.2 1.5-10.5s-2.3-10.3-7-15H0v40h399908c-34 25.3-64.7 57-92 95\n-27.3 38-48.7 77.7-64 119-3.3 8.7-5 14-5 16zM0 241v40h399900v-40z",rightharpoondownplus:"M399747 705c0 7.3 6.7 11 20 11 8 0 13-.8\n 15-2.5s4.7-6.8 8-15.5c40-94 99.3-166.3 178-217 13.3-8 20.3-12.3 21-13 5.3-3.3\n 8.5-5.8 9.5-7.5 1-1.7 1.5-5.2 1.5-10.5s-2.3-10.3-7-15H0v40h399908c-34 25.3\n-64.7 57-92 95-27.3 38-48.7 77.7-64 119-3.3 8.7-5 14-5 16zM0 435v40h399900v-40z\nm0-194v40h400000v-40zm0 0v40h400000v-40z",righthook:"M399859 241c-764 0 0 0 0 0 40-3.3 68.7-15.7 86-37 10-12 15-25.3\n 15-40 0-22.7-9.8-40.7-29.5-54-19.7-13.3-43.5-21-71.5-23-17.3-1.3-26-8-26-20 0\n-13.3 8.7-20 26-20 38 0 71 11.2 99 33.5 0 0 7 5.6 21 16.7 14 11.2 21 33.5 21\n 66.8s-14 61.2-42 83.5c-28 22.3-61 33.5-99 33.5L0 241z M0 281v-40h399859v40z",rightlinesegment:C("M399960 241 V94 h40 V428 h-40 V281 H0 v-40z"),rightbracketunder:C("M399995 0 h-120 V290 H0 v120 H400000z"),rightbracketover:C("M399995 440 h-120 V150 H0 v-120 H399995z"),rightToFrom:"M400000 167c-70.7-42-118-97.7-142-167h-23c-15.3 0-23 .3-23\n 1 0 1.3 5.3 13.7 16 37 18 35.3 41.3 69 70 101l7 8H0v40h399905l-7 8c-28.7 32\n-52 65.7-70 101-10.7 23.3-16 35.7-16 37 0 .7 7.7 1 23 1h23c24-69.3 71.3-125 142\n-167z M100 147v40h399900v-40zM0 341v40h399900v-40z",twoheadleftarrow:"M0 167c68 40\n 115.7 95.7 143 167h22c15.3 0 23-.3 23-1 0-1.3-5.3-13.7-16-37-18-35.3-41.3-69\n-70-101l-7-8h125l9 7c50.7 39.3 85 86 103 140h46c0-4.7-6.3-18.7-19-42-18-35.3\n-40-67.3-66-96l-9-9h399716v-40H284l9-9c26-28.7 48-60.7 66-96 12.7-23.333 19\n-37.333 19-42h-46c-18 54-52.3 100.7-103 140l-9 7H95l7-8c28.7-32 52-65.7 70-101\n 10.7-23.333 16-35.7 16-37 0-.7-7.7-1-23-1h-22C115.7 71.3 68 127 0 167z",twoheadrightarrow:"M400000 167\nc-68-40-115.7-95.7-143-167h-22c-15.3 0-23 .3-23 1 0 1.3 5.3 13.7 16 37 18 35.3\n 41.3 69 70 101l7 8h-125l-9-7c-50.7-39.3-85-86-103-140h-46c0 4.7 6.3 18.7 19 42\n 18 35.3 40 67.3 66 96l9 9H0v40h399716l-9 9c-26 28.7-48 60.7-66 96-12.7 23.333\n-19 37.333-19 42h46c18-54 52.3-100.7 103-140l9-7h125l-7 8c-28.7 32-52 65.7-70\n 101-10.7 23.333-16 35.7-16 37 0 .7 7.7 1 23 1h22c27.3-71.3 75-127 143-167z",tilde1:"M200 55.538c-77 0-168 73.953-177 73.953-3 0-7\n-2.175-9-5.437L2 97c-1-2-2-4-2-6 0-4 2-7 5-9l20-12C116 12 171 0 207 0c86 0\n 114 68 191 68 78 0 168-68 177-68 4 0 7 2 9 5l12 19c1 2.175 2 4.35 2 6.525 0\n 4.35-2 7.613-5 9.788l-19 13.05c-92 63.077-116.937 75.308-183 76.128\n-68.267.847-113-73.952-191-73.952z",tilde2:"M344 55.266c-142 0-300.638 81.316-311.5 86.418\n-8.01 3.762-22.5 10.91-23.5 5.562L1 120c-1-2-1-3-1-4 0-5 3-9 8-10l18.4-9C160.9\n 31.9 283 0 358 0c148 0 188 122 331 122s314-97 326-97c4 0 8 2 10 7l7 21.114\nc1 2.14 1 3.21 1 4.28 0 5.347-3 9.626-7 10.696l-22.3 12.622C852.6 158.372 751\n 181.476 676 181.476c-149 0-189-126.21-332-126.21z",tilde3:"M786 59C457 59 32 175.242 13 175.242c-6 0-10-3.457\n-11-10.37L.15 138c-1-7 3-12 10-13l19.2-6.4C378.4 40.7 634.3 0 804.3 0c337 0\n 411.8 157 746.8 157 328 0 754-112 773-112 5 0 10 3 11 9l1 14.075c1 8.066-.697\n 16.595-6.697 17.492l-21.052 7.31c-367.9 98.146-609.15 122.696-778.15 122.696\n -338 0-409-156.573-744-156.573z",tilde4:"M786 58C457 58 32 177.487 13 177.487c-6 0-10-3.345\n-11-10.035L.15 143c-1-7 3-12 10-13l22-6.7C381.2 35 637.15 0 807.15 0c337 0 409\n 177 744 177 328 0 754-127 773-127 5 0 10 3 11 9l1 14.794c1 7.805-3 13.38-9\n 14.495l-20.7 5.574c-366.85 99.79-607.3 139.372-776.3 139.372-338 0-409\n -175.236-744-175.236z",vec:"M377 20c0-5.333 1.833-10 5.5-14S391 0 397 0c4.667 0 8.667 1.667 12 5\n3.333 2.667 6.667 9 10 19 6.667 24.667 20.333 43.667 41 57 7.333 4.667 11\n10.667 11 18 0 6-1 10-3 12s-6.667 5-14 9c-28.667 14.667-53.667 35.667-75 63\n-1.333 1.333-3.167 3.5-5.5 6.5s-4 4.833-5 5.5c-1 .667-2.5 1.333-4.5 2s-4.333 1\n-7 1c-4.667 0-9.167-1.833-13.5-5.5S337 184 337 178c0-12.667 15.667-32.333 47-59\nH213l-171-1c-8.667-6-13-12.333-13-19 0-4.667 4.333-11.333 13-20h359\nc-16-25.333-24-45-24-59z",widehat1:"M529 0h5l519 115c5 1 9 5 9 10 0 1-1 2-1 3l-4 22\nc-1 5-5 9-11 9h-2L532 67 19 159h-2c-5 0-9-4-11-9l-5-22c-1-6 2-12 8-13z",widehat2:"M1181 0h2l1171 176c6 0 10 5 10 11l-2 23c-1 6-5 10\n-11 10h-1L1182 67 15 220h-1c-6 0-10-4-11-10l-2-23c-1-6 4-11 10-11z",widehat3:"M1181 0h2l1171 236c6 0 10 5 10 11l-2 23c-1 6-5 10\n-11 10h-1L1182 67 15 280h-1c-6 0-10-4-11-10l-2-23c-1-6 4-11 10-11z",widehat4:"M1181 0h2l1171 296c6 0 10 5 10 11l-2 23c-1 6-5 10\n-11 10h-1L1182 67 15 340h-1c-6 0-10-4-11-10l-2-23c-1-6 4-11 10-11z",widecheck1:"M529,159h5l519,-115c5,-1,9,-5,9,-10c0,-1,-1,-2,-1,-3l-4,-22c-1,\n-5,-5,-9,-11,-9h-2l-512,92l-513,-92h-2c-5,0,-9,4,-11,9l-5,22c-1,6,2,12,8,13z",widecheck2:"M1181,220h2l1171,-176c6,0,10,-5,10,-11l-2,-23c-1,-6,-5,-10,\n-11,-10h-1l-1168,153l-1167,-153h-1c-6,0,-10,4,-11,10l-2,23c-1,6,4,11,10,11z",widecheck3:"M1181,280h2l1171,-236c6,0,10,-5,10,-11l-2,-23c-1,-6,-5,-10,\n-11,-10h-1l-1168,213l-1167,-213h-1c-6,0,-10,4,-11,10l-2,23c-1,6,4,11,10,11z",widecheck4:"M1181,340h2l1171,-296c6,0,10,-5,10,-11l-2,-23c-1,-6,-5,-10,\n-11,-10h-1l-1168,273l-1167,-273h-1c-6,0,-10,4,-11,10l-2,23c-1,6,4,11,10,11z",baraboveleftarrow:"M400000 620h-399890l3 -3c68.7 -52.7 113.7 -120 135 -202\nc4 -14.7 6 -23 6 -25c0 -7.3 -7 -11 -21 -11c-8 0 -13.2 0.8 -15.5 2.5\nc-2.3 1.7 -4.2 5.8 -5.5 12.5c-1.3 4.7 -2.7 10.3 -4 17c-12 48.7 -34.8 92 -68.5 130\ns-74.2 66.3 -121.5 85c-10 4 -16 7.7 -18 11c0 8.7 6 14.3 18 17c47.3 18.7 87.8 47\n121.5 85s56.5 81.3 68.5 130c0.7 2 1.3 5 2 9s1.2 6.7 1.5 8c0.3 1.3 1 3.3 2 6\ns2.2 4.5 3.5 5.5c1.3 1 3.3 1.8 6 2.5s6 1 10 1c14 0 21 -3.7 21 -11\nc0 -2 -2 -10.3 -6 -25c-20 -79.3 -65 -146.7 -135 -202l-3 -3h399890z\nM100 620v40h399900v-40z M0 241v40h399900v-40zM0 241v40h399900v-40z",rightarrowabovebar:"M0 241v40h399891c-47.3 35.3-84 78-110 128-16.7 32\n-27.7 63.7-33 95 0 1.3-.2 2.7-.5 4-.3 1.3-.5 2.3-.5 3 0 7.3 6.7 11 20 11 8 0\n13.2-.8 15.5-2.5 2.3-1.7 4.2-5.5 5.5-11.5 2-13.3 5.7-27 11-41 14.7-44.7 39\n-84.5 73-119.5s73.7-60.2 119-75.5c6-2 9-5.7 9-11s-3-9-9-11c-45.3-15.3-85-40.5\n-119-75.5s-58.3-74.8-73-119.5c-4.7-14-8.3-27.3-11-40-1.3-6.7-3.2-10.8-5.5\n-12.5-2.3-1.7-7.5-2.5-15.5-2.5-14 0-21 3.7-21 11 0 2 2 10.3 6 25 20.7 83.3 67\n151.7 139 205zm96 379h399894v40H0zm0 0h399904v40H0z",baraboveshortleftharpoon:"M507,435c-4,4,-6.3,8.7,-7,14c0,5.3,0.7,9,2,11\nc1.3,2,5.3,5.3,12,10c90.7,54,156,130,196,228c3.3,10.7,6.3,16.3,9,17\nc2,0.7,5,1,9,1c0,0,5,0,5,0c10.7,0,16.7,-2,18,-6c2,-2.7,1,-9.7,-3,-21\nc-32,-87.3,-82.7,-157.7,-152,-211c0,0,-3,-3,-3,-3l399351,0l0,-40\nc-398570,0,-399437,0,-399437,0z M593 435 v40 H399500 v-40z\nM0 281 v-40 H399908 v40z M0 281 v-40 H399908 v40z",rightharpoonaboveshortbar:"M0,241 l0,40c399126,0,399993,0,399993,0\nc4.7,-4.7,7,-9.3,7,-14c0,-9.3,-3.7,-15.3,-11,-18c-92.7,-56.7,-159,-133.7,-199,\n-231c-3.3,-9.3,-6,-14.7,-8,-16c-2,-1.3,-7,-2,-15,-2c-10.7,0,-16.7,2,-18,6\nc-2,2.7,-1,9.7,3,21c15.3,42,36.7,81.8,64,119.5c27.3,37.7,58,69.2,92,94.5z\nM0 241 v40 H399908 v-40z M0 475 v-40 H399500 v40z M0 475 v-40 H399500 v40z",shortbaraboveleftharpoon:"M7,435c-4,4,-6.3,8.7,-7,14c0,5.3,0.7,9,2,11\nc1.3,2,5.3,5.3,12,10c90.7,54,156,130,196,228c3.3,10.7,6.3,16.3,9,17c2,0.7,5,1,9,\n1c0,0,5,0,5,0c10.7,0,16.7,-2,18,-6c2,-2.7,1,-9.7,-3,-21c-32,-87.3,-82.7,-157.7,\n-152,-211c0,0,-3,-3,-3,-3l399907,0l0,-40c-399126,0,-399993,0,-399993,0z\nM93 435 v40 H400000 v-40z M500 241 v40 H400000 v-40z M500 241 v40 H400000 v-40z",shortrightharpoonabovebar:"M53,241l0,40c398570,0,399437,0,399437,0\nc4.7,-4.7,7,-9.3,7,-14c0,-9.3,-3.7,-15.3,-11,-18c-92.7,-56.7,-159,-133.7,-199,\n-231c-3.3,-9.3,-6,-14.7,-8,-16c-2,-1.3,-7,-2,-15,-2c-10.7,0,-16.7,2,-18,6\nc-2,2.7,-1,9.7,3,21c15.3,42,36.7,81.8,64,119.5c27.3,37.7,58,69.2,92,94.5z\nM500 241 v40 H399408 v-40z M500 435 v40 H400000 v-40z"};class I{constructor(e){this.children=void 0,this.classes=void 0,this.height=void 0,this.depth=void 0,this.maxFontSize=void 0,this.style=void 0,this.children=e,this.classes=[],this.height=0,this.depth=0,this.maxFontSize=0,this.style={}}hasClass(e){return this.classes.includes(e)}toNode(){const e=document.createDocumentFragment();for(let t=0;t<this.children.length;t++)e.appendChild(this.children[t].toNode());return e}toMarkup(){let e="";for(let t=0;t<this.children.length;t++)e+=this.children[t].toMarkup();return e}toText(){return this.children.map(e=>{if("toText"in e)return e.toText();throw new Error("Expected MathDomNode with toText, got "+e.constructor.name)}).join("")}}const R={pt:1,mm:7227/2540,cm:7227/254,in:72.27,bp:1.00375,pc:12,dd:1238/1157,cc:14856/1157,nd:685/642,nc:1370/107,sp:1/65536,px:1.00375},O={ex:!0,em:!0,mu:!0},E=function(e){return"string"!=typeof e&&(e=e.unit),e in R||e in O||"ex"===e},H=function(e,t){let r;if(e.unit in R)r=R[e.unit]/t.fontMetrics().ptPerEm/t.sizeMultiplier;else if("mu"===e.unit)r=t.fontMetrics().cssEmPerMu;else{let o;if(o=t.style.isTight()?t.havingStyle(t.style.text()):t,"ex"===e.unit)r=o.fontMetrics().xHeight;else{if("em"!==e.unit)throw new n("Invalid unit: '"+e.unit+"'");r=o.fontMetrics().quad}o!==t&&(r*=o.sizeMultiplier/t.sizeMultiplier)}return Math.min(e.number*r,t.maxSize)},N=function(e){return+e.toFixed(4)+"em"},D=function(e){return e.filter(e=>e).join(" ")},L=function(e){let t="";for(const r of Object.keys(e)){const n=e[r];void 0!==n&&(t+=s(r)+":"+n+";")}return t},F=function(e,t,r){if(this.classes=e||[],this.attributes={},this.height=0,this.depth=0,this.maxFontSize=0,this.style=r||{},t){t.style.isTight()&&this.classes.push("mtight");const e=t.getColor();e&&(this.style.color=e)}},P=function(e){const t=document.createElement(e);t.className=D(this.classes),Object.assign(t.style,this.style);for(const e of Object.keys(this.attributes))t.setAttribute(e,this.attributes[e]);for(let e=0;e<this.children.length;e++)t.appendChild(this.children[e].toNode());return t},V=/[\s"'>/=\x00-\x1f]/,G=function(e){let t="<"+e;this.classes.length&&(t+=' class="'+a(D(this.classes))+'"');const r=L(this.style);r&&(t+=' style="'+a(r)+'"');for(const e of Object.keys(this.attributes)){if(V.test(e))throw new n("Invalid attribute name '"+e+"'");t+=" "+e+'="'+a(this.attributes[e])+'"'}t+=">";for(let e=0;e<this.children.length;e++)t+=this.children[e].toMarkup();return t+="</"+e+">",t};class j{constructor(e,t,r,n){this.children=void 0,this.attributes=void 0,this.classes=void 0,this.height=void 0,this.depth=void 0,this.width=void 0,this.maxFontSize=void 0,this.style=void 0,this.italic=void 0,F.call(this,e,r,n),this.children=t||[]}setAttribute(e,t){this.attributes[e]=t}hasClass(e){return this.classes.includes(e)}toNode(){return P.call(this,"span")}toMarkup(){return G.call(this,"span")}}class U{constructor(e,t,r,n){this.children=void 0,this.attributes=void 0,this.classes=void 0,this.height=void 0,this.depth=void 0,this.maxFontSize=void 0,this.style=void 0,F.call(this,t,n),this.children=r||[],this.setAttribute("href",e)}setAttribute(e,t){this.attributes[e]=t}hasClass(e){return this.classes.includes(e)}toNode(){return P.call(this,"a")}toMarkup(){return G.call(this,"a")}}class Y{constructor(e,t,r){this.src=void 0,this.alt=void 0,this.classes=void 0,this.height=void 0,this.depth=void 0,this.maxFontSize=void 0,this.style=void 0,this.alt=t,this.src=e,this.classes=["mord"],this.height=0,this.depth=0,this.maxFontSize=0,this.style=r}hasClass(e){return this.classes.includes(e)}toNode(){const e=document.createElement("img");return e.src=this.src,e.alt=this.alt,e.className="mord",Object.assign(e.style,this.style),e}toMarkup(){let e='<img src="'+a(this.src)+'" alt="'+a(this.alt)+'"';const t=L(this.style);return t&&(e+=' style="'+a(t)+'"'),e+="'/>",e}}const X={"\xee":"\u0131\u0302","\xef":"\u0131\u0308","\xed":"\u0131\u0301","\xec":"\u0131\u0300"};class W{constructor(e,t,r,n,o,s,i,l){this.text=void 0,this.height=void 0,this.depth=void 0,this.italic=void 0,this.skew=void 0,this.width=void 0,this.maxFontSize=void 0,this.classes=void 0,this.style=void 0,this.text=e,this.height=t||0,this.depth=r||0,this.italic=n||0,this.skew=o||0,this.width=s||0,this.classes=i||[],this.style=l||{},this.maxFontSize=0;const a=function(e){for(let t=0;t<M.length;t++){const r=M[t];for(let t=0;t<r.blocks.length;t++){const n=r.blocks[t];if(e>=n[0]&&e<=n[1])return r.name}}return null}(this.text.charCodeAt(0));a&&this.classes.push(a+"_fallback"),/[\xee\xef\xed\xec]/.test(this.text)&&(this.text=X[this.text])}hasClass(e){return this.classes.includes(e)}toNode(){const e=document.createTextNode(this.text);let t=null;return this.italic>0&&(t=document.createElement("span"),t.style.marginRight=N(this.italic)),this.classes.length>0&&(t=t||document.createElement("span"),t.className=D(this.classes)),Object.keys(this.style).length>0&&(t=t||document.createElement("span"),Object.assign(t.style,this.style)),t?(t.appendChild(e),t):e}toMarkup(){let e=!1,t="<span";this.classes.length&&(e=!0,t+=' class="',t+=a(D(this.classes)),t+='"');let r="";this.italic>0&&(r+="margin-right:"+N(this.italic)+";"),r+=L(this.style),r&&(e=!0,t+=' style="'+a(r)+'"');const n=a(this.text);return e?(t+=">",t+=n,t+="</span>",t):n}}class _{constructor(e,t){this.children=void 0,this.attributes=void 0,this.children=e||[],this.attributes=t||{}}toNode(){const e=document.createElementNS("http://www.w3.org/2000/svg","svg");for(const t of Object.keys(this.attributes))e.setAttribute(t,this.attributes[t]);for(let t=0;t<this.children.length;t++)e.appendChild(this.children[t].toNode());return e}toMarkup(){let e='<svg xmlns="http://www.w3.org/2000/svg"';for(const t of Object.keys(this.attributes))e+=" "+t+'="'+a(this.attributes[t])+'"';e+=">";for(let t=0;t<this.children.length;t++)e+=this.children[t].toMarkup();return e+="</svg>",e}}class ${constructor(e,t){this.pathName=void 0,this.alternate=void 0,this.pathName=e,this.alternate=t}toNode(){const e=document.createElementNS("http://www.w3.org/2000/svg","path");return this.alternate?e.setAttribute("d",this.alternate):e.setAttribute("d",q[this.pathName]),e}toMarkup(){return this.alternate?'<path d="'+a(this.alternate)+'"/>':'<path d="'+a(q[this.pathName])+'"/>'}}class Z{constructor(e){this.attributes=void 0,this.attributes=e||{}}toNode(){const e=document.createElementNS("http://www.w3.org/2000/svg","line");for(const t of Object.keys(this.attributes))e.setAttribute(t,this.attributes[t]);return e}toMarkup(){let e="<line";for(const t of Object.keys(this.attributes))e+=" "+t+'="'+a(this.attributes[t])+'"';return e+="/>",e}}var K={"AMS-Regular":{32:[0,0,0,0,.25],65:[0,.68889,0,0,.72222],66:[0,.68889,0,0,.66667],67:[0,.68889,0,0,.72222],68:[0,.68889,0,0,.72222],69:[0,.68889,0,0,.66667],70:[0,.68889,0,0,.61111],71:[0,.68889,0,0,.77778],72:[0,.68889,0,0,.77778],73:[0,.68889,0,0,.38889],74:[.16667,.68889,0,0,.5],75:[0,.68889,0,0,.77778],76:[0,.68889,0,0,.66667],77:[0,.68889,0,0,.94445],78:[0,.68889,0,0,.72222],79:[.16667,.68889,0,0,.77778],80:[0,.68889,0,0,.61111],81:[.16667,.68889,0,0,.77778],82:[0,.68889,0,0,.72222],83:[0,.68889,0,0,.55556],84:[0,.68889,0,0,.66667],85:[0,.68889,0,0,.72222],86:[0,.68889,0,0,.72222],87:[0,.68889,0,0,1],88:[0,.68889,0,0,.72222],89:[0,.68889,0,0,.72222],90:[0,.68889,0,0,.66667],107:[0,.68889,0,0,.55556],160:[0,0,0,0,.25],165:[0,.675,.025,0,.75],174:[.15559,.69224,0,0,.94666],240:[0,.68889,0,0,.55556],295:[0,.68889,0,0,.54028],710:[0,.825,0,0,2.33334],732:[0,.9,0,0,2.33334],770:[0,.825,0,0,2.33334],771:[0,.9,0,0,2.33334],989:[.08167,.58167,0,0,.77778],1008:[0,.43056,.04028,0,.66667],8245:[0,.54986,0,0,.275],8463:[0,.68889,0,0,.54028],8487:[0,.68889,0,0,.72222],8498:[0,.68889,0,0,.55556],8502:[0,.68889,0,0,.66667],8503:[0,.68889,0,0,.44445],8504:[0,.68889,0,0,.66667],8513:[0,.68889,0,0,.63889],8592:[-.03598,.46402,0,0,.5],8594:[-.03598,.46402,0,0,.5],8602:[-.13313,.36687,0,0,1],8603:[-.13313,.36687,0,0,1],8606:[.01354,.52239,0,0,1],8608:[.01354,.52239,0,0,1],8610:[.01354,.52239,0,0,1.11111],8611:[.01354,.52239,0,0,1.11111],8619:[0,.54986,0,0,1],8620:[0,.54986,0,0,1],8621:[-.13313,.37788,0,0,1.38889],8622:[-.13313,.36687,0,0,1],8624:[0,.69224,0,0,.5],8625:[0,.69224,0,0,.5],8630:[0,.43056,0,0,1],8631:[0,.43056,0,0,1],8634:[.08198,.58198,0,0,.77778],8635:[.08198,.58198,0,0,.77778],8638:[.19444,.69224,0,0,.41667],8639:[.19444,.69224,0,0,.41667],8642:[.19444,.69224,0,0,.41667],8643:[.19444,.69224,0,0,.41667],8644:[.1808,.675,0,0,1],8646:[.1808,.675,0,0,1],8647:[.1808,.675,0,0,1],8648:[.19444,.69224,0,0,.83334],8649:[.1808,.675,0,0,1],8650:[.19444,.69224,0,0,.83334],8651:[.01354,.52239,0,0,1],8652:[.01354,.52239,0,0,1],8653:[-.13313,.36687,0,0,1],8654:[-.13313,.36687,0,0,1],8655:[-.13313,.36687,0,0,1],8666:[.13667,.63667,0,0,1],8667:[.13667,.63667,0,0,1],8669:[-.13313,.37788,0,0,1],8672:[-.064,.437,0,0,1.334],8674:[-.064,.437,0,0,1.334],8705:[0,.825,0,0,.5],8708:[0,.68889,0,0,.55556],8709:[.08167,.58167,0,0,.77778],8717:[0,.43056,0,0,.42917],8722:[-.03598,.46402,0,0,.5],8724:[.08198,.69224,0,0,.77778],8726:[.08167,.58167,0,0,.77778],8733:[0,.69224,0,0,.77778],8736:[0,.69224,0,0,.72222],8737:[0,.69224,0,0,.72222],8738:[.03517,.52239,0,0,.72222],8739:[.08167,.58167,0,0,.22222],8740:[.25142,.74111,0,0,.27778],8741:[.08167,.58167,0,0,.38889],8742:[.25142,.74111,0,0,.5],8756:[0,.69224,0,0,.66667],8757:[0,.69224,0,0,.66667],8764:[-.13313,.36687,0,0,.77778],8765:[-.13313,.37788,0,0,.77778],8769:[-.13313,.36687,0,0,.77778],8770:[-.03625,.46375,0,0,.77778],8774:[.30274,.79383,0,0,.77778],8776:[-.01688,.48312,0,0,.77778],8778:[.08167,.58167,0,0,.77778],8782:[.06062,.54986,0,0,.77778],8783:[.06062,.54986,0,0,.77778],8785:[.08198,.58198,0,0,.77778],8786:[.08198,.58198,0,0,.77778],8787:[.08198,.58198,0,0,.77778],8790:[0,.69224,0,0,.77778],8791:[.22958,.72958,0,0,.77778],8796:[.08198,.91667,0,0,.77778],8806:[.25583,.75583,0,0,.77778],8807:[.25583,.75583,0,0,.77778],8808:[.25142,.75726,0,0,.77778],8809:[.25142,.75726,0,0,.77778],8812:[.25583,.75583,0,0,.5],8814:[.20576,.70576,0,0,.77778],8815:[.20576,.70576,0,0,.77778],8816:[.30274,.79383,0,0,.77778],8817:[.30274,.79383,0,0,.77778],8818:[.22958,.72958,0,0,.77778],8819:[.22958,.72958,0,0,.77778],8822:[.1808,.675,0,0,.77778],8823:[.1808,.675,0,0,.77778],8828:[.13667,.63667,0,0,.77778],8829:[.13667,.63667,0,0,.77778],8830:[.22958,.72958,0,0,.77778],8831:[.22958,.72958,0,0,.77778],8832:[.20576,.70576,0,0,.77778],8833:[.20576,.70576,0,0,.77778],8840:[.30274,.79383,0,0,.77778],8841:[.30274,.79383,0,0,.77778],8842:[.13597,.63597,0,0,.77778],8843:[.13597,.63597,0,0,.77778],8847:[.03517,.54986,0,0,.77778],8848:[.03517,.54986,0,0,.77778],8858:[.08198,.58198,0,0,.77778],8859:[.08198,.58198,0,0,.77778],8861:[.08198,.58198,0,0,.77778],8862:[0,.675,0,0,.77778],8863:[0,.675,0,0,.77778],8864:[0,.675,0,0,.77778],8865:[0,.675,0,0,.77778],8872:[0,.69224,0,0,.61111],8873:[0,.69224,0,0,.72222],8874:[0,.69224,0,0,.88889],8876:[0,.68889,0,0,.61111],8877:[0,.68889,0,0,.61111],8878:[0,.68889,0,0,.72222],8879:[0,.68889,0,0,.72222],8882:[.03517,.54986,0,0,.77778],8883:[.03517,.54986,0,0,.77778],8884:[.13667,.63667,0,0,.77778],8885:[.13667,.63667,0,0,.77778],8888:[0,.54986,0,0,1.11111],8890:[.19444,.43056,0,0,.55556],8891:[.19444,.69224,0,0,.61111],8892:[.19444,.69224,0,0,.61111],8901:[0,.54986,0,0,.27778],8903:[.08167,.58167,0,0,.77778],8905:[.08167,.58167,0,0,.77778],8906:[.08167,.58167,0,0,.77778],8907:[0,.69224,0,0,.77778],8908:[0,.69224,0,0,.77778],8909:[-.03598,.46402,0,0,.77778],8910:[0,.54986,0,0,.76042],8911:[0,.54986,0,0,.76042],8912:[.03517,.54986,0,0,.77778],8913:[.03517,.54986,0,0,.77778],8914:[0,.54986,0,0,.66667],8915:[0,.54986,0,0,.66667],8916:[0,.69224,0,0,.66667],8918:[.0391,.5391,0,0,.77778],8919:[.0391,.5391,0,0,.77778],8920:[.03517,.54986,0,0,1.33334],8921:[.03517,.54986,0,0,1.33334],8922:[.38569,.88569,0,0,.77778],8923:[.38569,.88569,0,0,.77778],8926:[.13667,.63667,0,0,.77778],8927:[.13667,.63667,0,0,.77778],8928:[.30274,.79383,0,0,.77778],8929:[.30274,.79383,0,0,.77778],8934:[.23222,.74111,0,0,.77778],8935:[.23222,.74111,0,0,.77778],8936:[.23222,.74111,0,0,.77778],8937:[.23222,.74111,0,0,.77778],8938:[.20576,.70576,0,0,.77778],8939:[.20576,.70576,0,0,.77778],8940:[.30274,.79383,0,0,.77778],8941:[.30274,.79383,0,0,.77778],8994:[.19444,.69224,0,0,.77778],8995:[.19444,.69224,0,0,.77778],9416:[.15559,.69224,0,0,.90222],9484:[0,.69224,0,0,.5],9488:[0,.69224,0,0,.5],9492:[0,.37788,0,0,.5],9496:[0,.37788,0,0,.5],9585:[.19444,.68889,0,0,.88889],9586:[.19444,.74111,0,0,.88889],9632:[0,.675,0,0,.77778],9633:[0,.675,0,0,.77778],9650:[0,.54986,0,0,.72222],9651:[0,.54986,0,0,.72222],9654:[.03517,.54986,0,0,.77778],9660:[0,.54986,0,0,.72222],9661:[0,.54986,0,0,.72222],9664:[.03517,.54986,0,0,.77778],9674:[.11111,.69224,0,0,.66667],9733:[.19444,.69224,0,0,.94445],10003:[0,.69224,0,0,.83334],10016:[0,.69224,0,0,.83334],10731:[.11111,.69224,0,0,.66667],10846:[.19444,.75583,0,0,.61111],10877:[.13667,.63667,0,0,.77778],10878:[.13667,.63667,0,0,.77778],10885:[.25583,.75583,0,0,.77778],10886:[.25583,.75583,0,0,.77778],10887:[.13597,.63597,0,0,.77778],10888:[.13597,.63597,0,0,.77778],10889:[.26167,.75726,0,0,.77778],10890:[.26167,.75726,0,0,.77778],10891:[.48256,.98256,0,0,.77778],10892:[.48256,.98256,0,0,.77778],10901:[.13667,.63667,0,0,.77778],10902:[.13667,.63667,0,0,.77778],10933:[.25142,.75726,0,0,.77778],10934:[.25142,.75726,0,0,.77778],10935:[.26167,.75726,0,0,.77778],10936:[.26167,.75726,0,0,.77778],10937:[.26167,.75726,0,0,.77778],10938:[.26167,.75726,0,0,.77778],10949:[.25583,.75583,0,0,.77778],10950:[.25583,.75583,0,0,.77778],10955:[.28481,.79383,0,0,.77778],10956:[.28481,.79383,0,0,.77778],57350:[.08167,.58167,0,0,.22222],57351:[.08167,.58167,0,0,.38889],57352:[.08167,.58167,0,0,.77778],57353:[0,.43056,.04028,0,.66667],57356:[.25142,.75726,0,0,.77778],57357:[.25142,.75726,0,0,.77778],57358:[.41951,.91951,0,0,.77778],57359:[.30274,.79383,0,0,.77778],57360:[.30274,.79383,0,0,.77778],57361:[.41951,.91951,0,0,.77778],57366:[.25142,.75726,0,0,.77778],57367:[.25142,.75726,0,0,.77778],57368:[.25142,.75726,0,0,.77778],57369:[.25142,.75726,0,0,.77778],57370:[.13597,.63597,0,0,.77778],57371:[.13597,.63597,0,0,.77778]},"Caligraphic-Regular":{32:[0,0,0,0,.25],65:[0,.68333,0,.19445,.79847],66:[0,.68333,.03041,.13889,.65681],67:[0,.68333,.05834,.13889,.52653],68:[0,.68333,.02778,.08334,.77139],69:[0,.68333,.08944,.11111,.52778],70:[0,.68333,.09931,.11111,.71875],71:[.09722,.68333,.0593,.11111,.59487],72:[0,.68333,.00965,.11111,.84452],73:[0,.68333,.07382,0,.54452],74:[.09722,.68333,.18472,.16667,.67778],75:[0,.68333,.01445,.05556,.76195],76:[0,.68333,0,.13889,.68972],77:[0,.68333,0,.13889,1.2009],78:[0,.68333,.14736,.08334,.82049],79:[0,.68333,.02778,.11111,.79611],80:[0,.68333,.08222,.08334,.69556],81:[.09722,.68333,0,.11111,.81667],82:[0,.68333,0,.08334,.8475],83:[0,.68333,.075,.13889,.60556],84:[0,.68333,.25417,0,.54464],85:[0,.68333,.09931,.08334,.62583],86:[0,.68333,.08222,0,.61278],87:[0,.68333,.08222,.08334,.98778],88:[0,.68333,.14643,.13889,.7133],89:[.09722,.68333,.08222,.08334,.66834],90:[0,.68333,.07944,.13889,.72473],160:[0,0,0,0,.25]},"Fraktur-Regular":{32:[0,0,0,0,.25],33:[0,.69141,0,0,.29574],34:[0,.69141,0,0,.21471],38:[0,.69141,0,0,.73786],39:[0,.69141,0,0,.21201],40:[.24982,.74947,0,0,.38865],41:[.24982,.74947,0,0,.38865],42:[0,.62119,0,0,.27764],43:[.08319,.58283,0,0,.75623],44:[0,.10803,0,0,.27764],45:[.08319,.58283,0,0,.75623],46:[0,.10803,0,0,.27764],47:[.24982,.74947,0,0,.50181],48:[0,.47534,0,0,.50181],49:[0,.47534,0,0,.50181],50:[0,.47534,0,0,.50181],51:[.18906,.47534,0,0,.50181],52:[.18906,.47534,0,0,.50181],53:[.18906,.47534,0,0,.50181],54:[0,.69141,0,0,.50181],55:[.18906,.47534,0,0,.50181],56:[0,.69141,0,0,.50181],57:[.18906,.47534,0,0,.50181],58:[0,.47534,0,0,.21606],59:[.12604,.47534,0,0,.21606],61:[-.13099,.36866,0,0,.75623],63:[0,.69141,0,0,.36245],65:[0,.69141,0,0,.7176],66:[0,.69141,0,0,.88397],67:[0,.69141,0,0,.61254],68:[0,.69141,0,0,.83158],69:[0,.69141,0,0,.66278],70:[.12604,.69141,0,0,.61119],71:[0,.69141,0,0,.78539],72:[.06302,.69141,0,0,.7203],73:[0,.69141,0,0,.55448],74:[.12604,.69141,0,0,.55231],75:[0,.69141,0,0,.66845],76:[0,.69141,0,0,.66602],77:[0,.69141,0,0,1.04953],78:[0,.69141,0,0,.83212],79:[0,.69141,0,0,.82699],80:[.18906,.69141,0,0,.82753],81:[.03781,.69141,0,0,.82699],82:[0,.69141,0,0,.82807],83:[0,.69141,0,0,.82861],84:[0,.69141,0,0,.66899],85:[0,.69141,0,0,.64576],86:[0,.69141,0,0,.83131],87:[0,.69141,0,0,1.04602],88:[0,.69141,0,0,.71922],89:[.18906,.69141,0,0,.83293],90:[.12604,.69141,0,0,.60201],91:[.24982,.74947,0,0,.27764],93:[.24982,.74947,0,0,.27764],94:[0,.69141,0,0,.49965],97:[0,.47534,0,0,.50046],98:[0,.69141,0,0,.51315],99:[0,.47534,0,0,.38946],100:[0,.62119,0,0,.49857],101:[0,.47534,0,0,.40053],102:[.18906,.69141,0,0,.32626],103:[.18906,.47534,0,0,.5037],104:[.18906,.69141,0,0,.52126],105:[0,.69141,0,0,.27899],106:[0,.69141,0,0,.28088],107:[0,.69141,0,0,.38946],108:[0,.69141,0,0,.27953],109:[0,.47534,0,0,.76676],110:[0,.47534,0,0,.52666],111:[0,.47534,0,0,.48885],112:[.18906,.52396,0,0,.50046],113:[.18906,.47534,0,0,.48912],114:[0,.47534,0,0,.38919],115:[0,.47534,0,0,.44266],116:[0,.62119,0,0,.33301],117:[0,.47534,0,0,.5172],118:[0,.52396,0,0,.5118],119:[0,.52396,0,0,.77351],120:[.18906,.47534,0,0,.38865],121:[.18906,.47534,0,0,.49884],122:[.18906,.47534,0,0,.39054],160:[0,0,0,0,.25],8216:[0,.69141,0,0,.21471],8217:[0,.69141,0,0,.21471],58112:[0,.62119,0,0,.49749],58113:[0,.62119,0,0,.4983],58114:[.18906,.69141,0,0,.33328],58115:[.18906,.69141,0,0,.32923],58116:[.18906,.47534,0,0,.50343],58117:[0,.69141,0,0,.33301],58118:[0,.62119,0,0,.33409],58119:[0,.47534,0,0,.50073]},"Main-Bold":{32:[0,0,0,0,.25],33:[0,.69444,0,0,.35],34:[0,.69444,0,0,.60278],35:[.19444,.69444,0,0,.95833],36:[.05556,.75,0,0,.575],37:[.05556,.75,0,0,.95833],38:[0,.69444,0,0,.89444],39:[0,.69444,0,0,.31944],40:[.25,.75,0,0,.44722],41:[.25,.75,0,0,.44722],42:[0,.75,0,0,.575],43:[.13333,.63333,0,0,.89444],44:[.19444,.15556,0,0,.31944],45:[0,.44444,0,0,.38333],46:[0,.15556,0,0,.31944],47:[.25,.75,0,0,.575],48:[0,.64444,0,0,.575],49:[0,.64444,0,0,.575],50:[0,.64444,0,0,.575],51:[0,.64444,0,0,.575],52:[0,.64444,0,0,.575],53:[0,.64444,0,0,.575],54:[0,.64444,0,0,.575],55:[0,.64444,0,0,.575],56:[0,.64444,0,0,.575],57:[0,.64444,0,0,.575],58:[0,.44444,0,0,.31944],59:[.19444,.44444,0,0,.31944],60:[.08556,.58556,0,0,.89444],61:[-.10889,.39111,0,0,.89444],62:[.08556,.58556,0,0,.89444],63:[0,.69444,0,0,.54305],64:[0,.69444,0,0,.89444],65:[0,.68611,0,0,.86944],66:[0,.68611,0,0,.81805],67:[0,.68611,0,0,.83055],68:[0,.68611,0,0,.88194],69:[0,.68611,0,0,.75555],70:[0,.68611,0,0,.72361],71:[0,.68611,0,0,.90416],72:[0,.68611,0,0,.9],73:[0,.68611,0,0,.43611],74:[0,.68611,0,0,.59444],75:[0,.68611,0,0,.90138],76:[0,.68611,0,0,.69166],77:[0,.68611,0,0,1.09166],78:[0,.68611,0,0,.9],79:[0,.68611,0,0,.86388],80:[0,.68611,0,0,.78611],81:[.19444,.68611,0,0,.86388],82:[0,.68611,0,0,.8625],83:[0,.68611,0,0,.63889],84:[0,.68611,0,0,.8],85:[0,.68611,0,0,.88472],86:[0,.68611,.01597,0,.86944],87:[0,.68611,.01597,0,1.18888],88:[0,.68611,0,0,.86944],89:[0,.68611,.02875,0,.86944],90:[0,.68611,0,0,.70277],91:[.25,.75,0,0,.31944],92:[.25,.75,0,0,.575],93:[.25,.75,0,0,.31944],94:[0,.69444,0,0,.575],95:[.31,.13444,.03194,0,.575],97:[0,.44444,0,0,.55902],98:[0,.69444,0,0,.63889],99:[0,.44444,0,0,.51111],100:[0,.69444,0,0,.63889],101:[0,.44444,0,0,.52708],102:[0,.69444,.10903,0,.35139],103:[.19444,.44444,.01597,0,.575],104:[0,.69444,0,0,.63889],105:[0,.69444,0,0,.31944],106:[.19444,.69444,0,0,.35139],107:[0,.69444,0,0,.60694],108:[0,.69444,0,0,.31944],109:[0,.44444,0,0,.95833],110:[0,.44444,0,0,.63889],111:[0,.44444,0,0,.575],112:[.19444,.44444,0,0,.63889],113:[.19444,.44444,0,0,.60694],114:[0,.44444,0,0,.47361],115:[0,.44444,0,0,.45361],116:[0,.63492,0,0,.44722],117:[0,.44444,0,0,.63889],118:[0,.44444,.01597,0,.60694],119:[0,.44444,.01597,0,.83055],120:[0,.44444,0,0,.60694],121:[.19444,.44444,.01597,0,.60694],122:[0,.44444,0,0,.51111],123:[.25,.75,0,0,.575],124:[.25,.75,0,0,.31944],125:[.25,.75,0,0,.575],126:[.35,.34444,0,0,.575],160:[0,0,0,0,.25],163:[0,.69444,0,0,.86853],168:[0,.69444,0,0,.575],172:[0,.44444,0,0,.76666],176:[0,.69444,0,0,.86944],177:[.13333,.63333,0,0,.89444],184:[.17014,0,0,0,.51111],198:[0,.68611,0,0,1.04166],215:[.13333,.63333,0,0,.89444],216:[.04861,.73472,0,0,.89444],223:[0,.69444,0,0,.59722],230:[0,.44444,0,0,.83055],247:[.13333,.63333,0,0,.89444],248:[.09722,.54167,0,0,.575],305:[0,.44444,0,0,.31944],338:[0,.68611,0,0,1.16944],339:[0,.44444,0,0,.89444],567:[.19444,.44444,0,0,.35139],710:[0,.69444,0,0,.575],711:[0,.63194,0,0,.575],713:[0,.59611,0,0,.575],714:[0,.69444,0,0,.575],715:[0,.69444,0,0,.575],728:[0,.69444,0,0,.575],729:[0,.69444,0,0,.31944],730:[0,.69444,0,0,.86944],732:[0,.69444,0,0,.575],733:[0,.69444,0,0,.575],915:[0,.68611,0,0,.69166],916:[0,.68611,0,0,.95833],920:[0,.68611,0,0,.89444],923:[0,.68611,0,0,.80555],926:[0,.68611,0,0,.76666],928:[0,.68611,0,0,.9],931:[0,.68611,0,0,.83055],933:[0,.68611,0,0,.89444],934:[0,.68611,0,0,.83055],936:[0,.68611,0,0,.89444],937:[0,.68611,0,0,.83055],8211:[0,.44444,.03194,0,.575],8212:[0,.44444,.03194,0,1.14999],8216:[0,.69444,0,0,.31944],8217:[0,.69444,0,0,.31944],8220:[0,.69444,0,0,.60278],8221:[0,.69444,0,0,.60278],8224:[.19444,.69444,0,0,.51111],8225:[.19444,.69444,0,0,.51111],8242:[0,.55556,0,0,.34444],8407:[0,.72444,.15486,0,.575],8463:[0,.69444,0,0,.66759],8465:[0,.69444,0,0,.83055],8467:[0,.69444,0,0,.47361],8472:[.19444,.44444,0,0,.74027],8476:[0,.69444,0,0,.83055],8501:[0,.69444,0,0,.70277],8592:[-.10889,.39111,0,0,1.14999],8593:[.19444,.69444,0,0,.575],8594:[-.10889,.39111,0,0,1.14999],8595:[.19444,.69444,0,0,.575],8596:[-.10889,.39111,0,0,1.14999],8597:[.25,.75,0,0,.575],8598:[.19444,.69444,0,0,1.14999],8599:[.19444,.69444,0,0,1.14999],8600:[.19444,.69444,0,0,1.14999],8601:[.19444,.69444,0,0,1.14999],8636:[-.10889,.39111,0,0,1.14999],8637:[-.10889,.39111,0,0,1.14999],8640:[-.10889,.39111,0,0,1.14999],8641:[-.10889,.39111,0,0,1.14999],8656:[-.10889,.39111,0,0,1.14999],8657:[.19444,.69444,0,0,.70277],8658:[-.10889,.39111,0,0,1.14999],8659:[.19444,.69444,0,0,.70277],8660:[-.10889,.39111,0,0,1.14999],8661:[.25,.75,0,0,.70277],8704:[0,.69444,0,0,.63889],8706:[0,.69444,.06389,0,.62847],8707:[0,.69444,0,0,.63889],8709:[.05556,.75,0,0,.575],8711:[0,.68611,0,0,.95833],8712:[.08556,.58556,0,0,.76666],8715:[.08556,.58556,0,0,.76666],8722:[.13333,.63333,0,0,.89444],8723:[.13333,.63333,0,0,.89444],8725:[.25,.75,0,0,.575],8726:[.25,.75,0,0,.575],8727:[-.02778,.47222,0,0,.575],8728:[-.02639,.47361,0,0,.575],8729:[-.02639,.47361,0,0,.575],8730:[.18,.82,0,0,.95833],8733:[0,.44444,0,0,.89444],8734:[0,.44444,0,0,1.14999],8736:[0,.69224,0,0,.72222],8739:[.25,.75,0,0,.31944],8741:[.25,.75,0,0,.575],8743:[0,.55556,0,0,.76666],8744:[0,.55556,0,0,.76666],8745:[0,.55556,0,0,.76666],8746:[0,.55556,0,0,.76666],8747:[.19444,.69444,.12778,0,.56875],8764:[-.10889,.39111,0,0,.89444],8768:[.19444,.69444,0,0,.31944],8771:[.00222,.50222,0,0,.89444],8773:[.027,.638,0,0,.894],8776:[.02444,.52444,0,0,.89444],8781:[.00222,.50222,0,0,.89444],8801:[.00222,.50222,0,0,.89444],8804:[.19667,.69667,0,0,.89444],8805:[.19667,.69667,0,0,.89444],8810:[.08556,.58556,0,0,1.14999],8811:[.08556,.58556,0,0,1.14999],8826:[.08556,.58556,0,0,.89444],8827:[.08556,.58556,0,0,.89444],8834:[.08556,.58556,0,0,.89444],8835:[.08556,.58556,0,0,.89444],8838:[.19667,.69667,0,0,.89444],8839:[.19667,.69667,0,0,.89444],8846:[0,.55556,0,0,.76666],8849:[.19667,.69667,0,0,.89444],8850:[.19667,.69667,0,0,.89444],8851:[0,.55556,0,0,.76666],8852:[0,.55556,0,0,.76666],8853:[.13333,.63333,0,0,.89444],8854:[.13333,.63333,0,0,.89444],8855:[.13333,.63333,0,0,.89444],8856:[.13333,.63333,0,0,.89444],8857:[.13333,.63333,0,0,.89444],8866:[0,.69444,0,0,.70277],8867:[0,.69444,0,0,.70277],8868:[0,.69444,0,0,.89444],8869:[0,.69444,0,0,.89444],8900:[-.02639,.47361,0,0,.575],8901:[-.02639,.47361,0,0,.31944],8902:[-.02778,.47222,0,0,.575],8968:[.25,.75,0,0,.51111],8969:[.25,.75,0,0,.51111],8970:[.25,.75,0,0,.51111],8971:[.25,.75,0,0,.51111],8994:[-.13889,.36111,0,0,1.14999],8995:[-.13889,.36111,0,0,1.14999],9651:[.19444,.69444,0,0,1.02222],9657:[-.02778,.47222,0,0,.575],9661:[.19444,.69444,0,0,1.02222],9667:[-.02778,.47222,0,0,.575],9711:[.19444,.69444,0,0,1.14999],9824:[.12963,.69444,0,0,.89444],9825:[.12963,.69444,0,0,.89444],9826:[.12963,.69444,0,0,.89444],9827:[.12963,.69444,0,0,.89444],9837:[0,.75,0,0,.44722],9838:[.19444,.69444,0,0,.44722],9839:[.19444,.69444,0,0,.44722],10216:[.25,.75,0,0,.44722],10217:[.25,.75,0,0,.44722],10815:[0,.68611,0,0,.9],10927:[.19667,.69667,0,0,.89444],10928:[.19667,.69667,0,0,.89444],57376:[.19444,.69444,0,0,0]},"Main-BoldItalic":{32:[0,0,0,0,.25],33:[0,.69444,.11417,0,.38611],34:[0,.69444,.07939,0,.62055],35:[.19444,.69444,.06833,0,.94444],37:[.05556,.75,.12861,0,.94444],38:[0,.69444,.08528,0,.88555],39:[0,.69444,.12945,0,.35555],40:[.25,.75,.15806,0,.47333],41:[.25,.75,.03306,0,.47333],42:[0,.75,.14333,0,.59111],43:[.10333,.60333,.03306,0,.88555],44:[.19444,.14722,0,0,.35555],45:[0,.44444,.02611,0,.41444],46:[0,.14722,0,0,.35555],47:[.25,.75,.15806,0,.59111],48:[0,.64444,.13167,0,.59111],49:[0,.64444,.13167,0,.59111],50:[0,.64444,.13167,0,.59111],51:[0,.64444,.13167,0,.59111],52:[.19444,.64444,.13167,0,.59111],53:[0,.64444,.13167,0,.59111],54:[0,.64444,.13167,0,.59111],55:[.19444,.64444,.13167,0,.59111],56:[0,.64444,.13167,0,.59111],57:[0,.64444,.13167,0,.59111],58:[0,.44444,.06695,0,.35555],59:[.19444,.44444,.06695,0,.35555],61:[-.10889,.39111,.06833,0,.88555],63:[0,.69444,.11472,0,.59111],64:[0,.69444,.09208,0,.88555],65:[0,.68611,0,0,.86555],66:[0,.68611,.0992,0,.81666],67:[0,.68611,.14208,0,.82666],68:[0,.68611,.09062,0,.87555],69:[0,.68611,.11431,0,.75666],70:[0,.68611,.12903,0,.72722],71:[0,.68611,.07347,0,.89527],72:[0,.68611,.17208,0,.8961],73:[0,.68611,.15681,0,.47166],74:[0,.68611,.145,0,.61055],75:[0,.68611,.14208,0,.89499],76:[0,.68611,0,0,.69777],77:[0,.68611,.17208,0,1.07277],78:[0,.68611,.17208,0,.8961],79:[0,.68611,.09062,0,.85499],80:[0,.68611,.0992,0,.78721],81:[.19444,.68611,.09062,0,.85499],82:[0,.68611,.02559,0,.85944],83:[0,.68611,.11264,0,.64999],84:[0,.68611,.12903,0,.7961],85:[0,.68611,.17208,0,.88083],86:[0,.68611,.18625,0,.86555],87:[0,.68611,.18625,0,1.15999],88:[0,.68611,.15681,0,.86555],89:[0,.68611,.19803,0,.86555],90:[0,.68611,.14208,0,.70888],91:[.25,.75,.1875,0,.35611],93:[.25,.75,.09972,0,.35611],94:[0,.69444,.06709,0,.59111],95:[.31,.13444,.09811,0,.59111],97:[0,.44444,.09426,0,.59111],98:[0,.69444,.07861,0,.53222],99:[0,.44444,.05222,0,.53222],100:[0,.69444,.10861,0,.59111],101:[0,.44444,.085,0,.53222],102:[.19444,.69444,.21778,0,.4],103:[.19444,.44444,.105,0,.53222],104:[0,.69444,.09426,0,.59111],105:[0,.69326,.11387,0,.35555],106:[.19444,.69326,.1672,0,.35555],107:[0,.69444,.11111,0,.53222],108:[0,.69444,.10861,0,.29666],109:[0,.44444,.09426,0,.94444],110:[0,.44444,.09426,0,.64999],111:[0,.44444,.07861,0,.59111],112:[.19444,.44444,.07861,0,.59111],113:[.19444,.44444,.105,0,.53222],114:[0,.44444,.11111,0,.50167],115:[0,.44444,.08167,0,.48694],116:[0,.63492,.09639,0,.385],117:[0,.44444,.09426,0,.62055],118:[0,.44444,.11111,0,.53222],119:[0,.44444,.11111,0,.76777],120:[0,.44444,.12583,0,.56055],121:[.19444,.44444,.105,0,.56166],122:[0,.44444,.13889,0,.49055],126:[.35,.34444,.11472,0,.59111],160:[0,0,0,0,.25],168:[0,.69444,.11473,0,.59111],176:[0,.69444,0,0,.94888],184:[.17014,0,0,0,.53222],198:[0,.68611,.11431,0,1.02277],216:[.04861,.73472,.09062,0,.88555],223:[.19444,.69444,.09736,0,.665],230:[0,.44444,.085,0,.82666],248:[.09722,.54167,.09458,0,.59111],305:[0,.44444,.09426,0,.35555],338:[0,.68611,.11431,0,1.14054],339:[0,.44444,.085,0,.82666],567:[.19444,.44444,.04611,0,.385],710:[0,.69444,.06709,0,.59111],711:[0,.63194,.08271,0,.59111],713:[0,.59444,.10444,0,.59111],714:[0,.69444,.08528,0,.59111],715:[0,.69444,0,0,.59111],728:[0,.69444,.10333,0,.59111],729:[0,.69444,.12945,0,.35555],730:[0,.69444,0,0,.94888],732:[0,.69444,.11472,0,.59111],733:[0,.69444,.11472,0,.59111],915:[0,.68611,.12903,0,.69777],916:[0,.68611,0,0,.94444],920:[0,.68611,.09062,0,.88555],923:[0,.68611,0,0,.80666],926:[0,.68611,.15092,0,.76777],928:[0,.68611,.17208,0,.8961],931:[0,.68611,.11431,0,.82666],933:[0,.68611,.10778,0,.88555],934:[0,.68611,.05632,0,.82666],936:[0,.68611,.10778,0,.88555],937:[0,.68611,.0992,0,.82666],8211:[0,.44444,.09811,0,.59111],8212:[0,.44444,.09811,0,1.18221],8216:[0,.69444,.12945,0,.35555],8217:[0,.69444,.12945,0,.35555],8220:[0,.69444,.16772,0,.62055],8221:[0,.69444,.07939,0,.62055]},"Main-Italic":{32:[0,0,0,0,.25],33:[0,.69444,.12417,0,.30667],34:[0,.69444,.06961,0,.51444],35:[.19444,.69444,.06616,0,.81777],37:[.05556,.75,.13639,0,.81777],38:[0,.69444,.09694,0,.76666],39:[0,.69444,.12417,0,.30667],40:[.25,.75,.16194,0,.40889],41:[.25,.75,.03694,0,.40889],42:[0,.75,.14917,0,.51111],43:[.05667,.56167,.03694,0,.76666],44:[.19444,.10556,0,0,.30667],45:[0,.43056,.02826,0,.35778],46:[0,.10556,0,0,.30667],47:[.25,.75,.16194,0,.51111],48:[0,.64444,.13556,0,.51111],49:[0,.64444,.13556,0,.51111],50:[0,.64444,.13556,0,.51111],51:[0,.64444,.13556,0,.51111],52:[.19444,.64444,.13556,0,.51111],53:[0,.64444,.13556,0,.51111],54:[0,.64444,.13556,0,.51111],55:[.19444,.64444,.13556,0,.51111],56:[0,.64444,.13556,0,.51111],57:[0,.64444,.13556,0,.51111],58:[0,.43056,.0582,0,.30667],59:[.19444,.43056,.0582,0,.30667],61:[-.13313,.36687,.06616,0,.76666],63:[0,.69444,.1225,0,.51111],64:[0,.69444,.09597,0,.76666],65:[0,.68333,0,0,.74333],66:[0,.68333,.10257,0,.70389],67:[0,.68333,.14528,0,.71555],68:[0,.68333,.09403,0,.755],69:[0,.68333,.12028,0,.67833],70:[0,.68333,.13305,0,.65277],71:[0,.68333,.08722,0,.77361],72:[0,.68333,.16389,0,.74333],73:[0,.68333,.15806,0,.38555],74:[0,.68333,.14028,0,.525],75:[0,.68333,.14528,0,.76888],76:[0,.68333,0,0,.62722],77:[0,.68333,.16389,0,.89666],78:[0,.68333,.16389,0,.74333],79:[0,.68333,.09403,0,.76666],80:[0,.68333,.10257,0,.67833],81:[.19444,.68333,.09403,0,.76666],82:[0,.68333,.03868,0,.72944],83:[0,.68333,.11972,0,.56222],84:[0,.68333,.13305,0,.71555],85:[0,.68333,.16389,0,.74333],86:[0,.68333,.18361,0,.74333],87:[0,.68333,.18361,0,.99888],88:[0,.68333,.15806,0,.74333],89:[0,.68333,.19383,0,.74333],90:[0,.68333,.14528,0,.61333],91:[.25,.75,.1875,0,.30667],93:[.25,.75,.10528,0,.30667],94:[0,.69444,.06646,0,.51111],95:[.31,.12056,.09208,0,.51111],97:[0,.43056,.07671,0,.51111],98:[0,.69444,.06312,0,.46],99:[0,.43056,.05653,0,.46],100:[0,.69444,.10333,0,.51111],101:[0,.43056,.07514,0,.46],102:[.19444,.69444,.21194,0,.30667],103:[.19444,.43056,.08847,0,.46],104:[0,.69444,.07671,0,.51111],105:[0,.65536,.1019,0,.30667],106:[.19444,.65536,.14467,0,.30667],107:[0,.69444,.10764,0,.46],108:[0,.69444,.10333,0,.25555],109:[0,.43056,.07671,0,.81777],110:[0,.43056,.07671,0,.56222],111:[0,.43056,.06312,0,.51111],112:[.19444,.43056,.06312,0,.51111],113:[.19444,.43056,.08847,0,.46],114:[0,.43056,.10764,0,.42166],115:[0,.43056,.08208,0,.40889],116:[0,.61508,.09486,0,.33222],117:[0,.43056,.07671,0,.53666],118:[0,.43056,.10764,0,.46],119:[0,.43056,.10764,0,.66444],120:[0,.43056,.12042,0,.46389],121:[.19444,.43056,.08847,0,.48555],122:[0,.43056,.12292,0,.40889],126:[.35,.31786,.11585,0,.51111],160:[0,0,0,0,.25],168:[0,.66786,.10474,0,.51111],176:[0,.69444,0,0,.83129],184:[.17014,0,0,0,.46],198:[0,.68333,.12028,0,.88277],216:[.04861,.73194,.09403,0,.76666],223:[.19444,.69444,.10514,0,.53666],230:[0,.43056,.07514,0,.71555],248:[.09722,.52778,.09194,0,.51111],338:[0,.68333,.12028,0,.98499],339:[0,.43056,.07514,0,.71555],710:[0,.69444,.06646,0,.51111],711:[0,.62847,.08295,0,.51111],713:[0,.56167,.10333,0,.51111],714:[0,.69444,.09694,0,.51111],715:[0,.69444,0,0,.51111],728:[0,.69444,.10806,0,.51111],729:[0,.66786,.11752,0,.30667],730:[0,.69444,0,0,.83129],732:[0,.66786,.11585,0,.51111],733:[0,.69444,.1225,0,.51111],915:[0,.68333,.13305,0,.62722],916:[0,.68333,0,0,.81777],920:[0,.68333,.09403,0,.76666],923:[0,.68333,0,0,.69222],926:[0,.68333,.15294,0,.66444],928:[0,.68333,.16389,0,.74333],931:[0,.68333,.12028,0,.71555],933:[0,.68333,.11111,0,.76666],934:[0,.68333,.05986,0,.71555],936:[0,.68333,.11111,0,.76666],937:[0,.68333,.10257,0,.71555],8211:[0,.43056,.09208,0,.51111],8212:[0,.43056,.09208,0,1.02222],8216:[0,.69444,.12417,0,.30667],8217:[0,.69444,.12417,0,.30667],8220:[0,.69444,.1685,0,.51444],8221:[0,.69444,.06961,0,.51444],8463:[0,.68889,0,0,.54028]},"Main-Regular":{32:[0,0,0,0,.25],33:[0,.69444,0,0,.27778],34:[0,.69444,0,0,.5],35:[.19444,.69444,0,0,.83334],36:[.05556,.75,0,0,.5],37:[.05556,.75,0,0,.83334],38:[0,.69444,0,0,.77778],39:[0,.69444,0,0,.27778],40:[.25,.75,0,0,.38889],41:[.25,.75,0,0,.38889],42:[0,.75,0,0,.5],43:[.08333,.58333,0,0,.77778],44:[.19444,.10556,0,0,.27778],45:[0,.43056,0,0,.33333],46:[0,.10556,0,0,.27778],47:[.25,.75,0,0,.5],48:[0,.64444,0,0,.5],49:[0,.64444,0,0,.5],50:[0,.64444,0,0,.5],51:[0,.64444,0,0,.5],52:[0,.64444,0,0,.5],53:[0,.64444,0,0,.5],54:[0,.64444,0,0,.5],55:[0,.64444,0,0,.5],56:[0,.64444,0,0,.5],57:[0,.64444,0,0,.5],58:[0,.43056,0,0,.27778],59:[.19444,.43056,0,0,.27778],60:[.0391,.5391,0,0,.77778],61:[-.13313,.36687,0,0,.77778],62:[.0391,.5391,0,0,.77778],63:[0,.69444,0,0,.47222],64:[0,.69444,0,0,.77778],65:[0,.68333,0,0,.75],66:[0,.68333,0,0,.70834],67:[0,.68333,0,0,.72222],68:[0,.68333,0,0,.76389],69:[0,.68333,0,0,.68056],70:[0,.68333,0,0,.65278],71:[0,.68333,0,0,.78472],72:[0,.68333,0,0,.75],73:[0,.68333,0,0,.36111],74:[0,.68333,0,0,.51389],75:[0,.68333,0,0,.77778],76:[0,.68333,0,0,.625],77:[0,.68333,0,0,.91667],78:[0,.68333,0,0,.75],79:[0,.68333,0,0,.77778],80:[0,.68333,0,0,.68056],81:[.19444,.68333,0,0,.77778],82:[0,.68333,0,0,.73611],83:[0,.68333,0,0,.55556],84:[0,.68333,0,0,.72222],85:[0,.68333,0,0,.75],86:[0,.68333,.01389,0,.75],87:[0,.68333,.01389,0,1.02778],88:[0,.68333,0,0,.75],89:[0,.68333,.025,0,.75],90:[0,.68333,0,0,.61111],91:[.25,.75,0,0,.27778],92:[.25,.75,0,0,.5],93:[.25,.75,0,0,.27778],94:[0,.69444,0,0,.5],95:[.31,.12056,.02778,0,.5],97:[0,.43056,0,0,.5],98:[0,.69444,0,0,.55556],99:[0,.43056,0,0,.44445],100:[0,.69444,0,0,.55556],101:[0,.43056,0,0,.44445],102:[0,.69444,.07778,0,.30556],103:[.19444,.43056,.01389,0,.5],104:[0,.69444,0,0,.55556],105:[0,.66786,0,0,.27778],106:[.19444,.66786,0,0,.30556],107:[0,.69444,0,0,.52778],108:[0,.69444,0,0,.27778],109:[0,.43056,0,0,.83334],110:[0,.43056,0,0,.55556],111:[0,.43056,0,0,.5],112:[.19444,.43056,0,0,.55556],113:[.19444,.43056,0,0,.52778],114:[0,.43056,0,0,.39167],115:[0,.43056,0,0,.39445],116:[0,.61508,0,0,.38889],117:[0,.43056,0,0,.55556],118:[0,.43056,.01389,0,.52778],119:[0,.43056,.01389,0,.72222],120:[0,.43056,0,0,.52778],121:[.19444,.43056,.01389,0,.52778],122:[0,.43056,0,0,.44445],123:[.25,.75,0,0,.5],124:[.25,.75,0,0,.27778],125:[.25,.75,0,0,.5],126:[.35,.31786,0,0,.5],160:[0,0,0,0,.25],163:[0,.69444,0,0,.76909],167:[.19444,.69444,0,0,.44445],168:[0,.66786,0,0,.5],172:[0,.43056,0,0,.66667],176:[0,.69444,0,0,.75],177:[.08333,.58333,0,0,.77778],182:[.19444,.69444,0,0,.61111],184:[.17014,0,0,0,.44445],198:[0,.68333,0,0,.90278],215:[.08333,.58333,0,0,.77778],216:[.04861,.73194,0,0,.77778],223:[0,.69444,0,0,.5],230:[0,.43056,0,0,.72222],247:[.08333,.58333,0,0,.77778],248:[.09722,.52778,0,0,.5],305:[0,.43056,0,0,.27778],338:[0,.68333,0,0,1.01389],339:[0,.43056,0,0,.77778],567:[.19444,.43056,0,0,.30556],710:[0,.69444,0,0,.5],711:[0,.62847,0,0,.5],713:[0,.56778,0,0,.5],714:[0,.69444,0,0,.5],715:[0,.69444,0,0,.5],728:[0,.69444,0,0,.5],729:[0,.66786,0,0,.27778],730:[0,.69444,0,0,.75],732:[0,.66786,0,0,.5],733:[0,.69444,0,0,.5],915:[0,.68333,0,0,.625],916:[0,.68333,0,0,.83334],920:[0,.68333,0,0,.77778],923:[0,.68333,0,0,.69445],926:[0,.68333,0,0,.66667],928:[0,.68333,0,0,.75],931:[0,.68333,0,0,.72222],933:[0,.68333,0,0,.77778],934:[0,.68333,0,0,.72222],936:[0,.68333,0,0,.77778],937:[0,.68333,0,0,.72222],8211:[0,.43056,.02778,0,.5],8212:[0,.43056,.02778,0,1],8216:[0,.69444,0,0,.27778],8217:[0,.69444,0,0,.27778],8220:[0,.69444,0,0,.5],8221:[0,.69444,0,0,.5],8224:[.19444,.69444,0,0,.44445],8225:[.19444,.69444,0,0,.44445],8230:[0,.123,0,0,1.172],8242:[0,.55556,0,0,.275],8407:[0,.71444,.15382,0,.5],8463:[0,.68889,0,0,.54028],8465:[0,.69444,0,0,.72222],8467:[0,.69444,0,.11111,.41667],8472:[.19444,.43056,0,.11111,.63646],8476:[0,.69444,0,0,.72222],8501:[0,.69444,0,0,.61111],8592:[-.13313,.36687,0,0,1],8593:[.19444,.69444,0,0,.5],8594:[-.13313,.36687,0,0,1],8595:[.19444,.69444,0,0,.5],8596:[-.13313,.36687,0,0,1],8597:[.25,.75,0,0,.5],8598:[.19444,.69444,0,0,1],8599:[.19444,.69444,0,0,1],8600:[.19444,.69444,0,0,1],8601:[.19444,.69444,0,0,1],8614:[.011,.511,0,0,1],8617:[.011,.511,0,0,1.126],8618:[.011,.511,0,0,1.126],8636:[-.13313,.36687,0,0,1],8637:[-.13313,.36687,0,0,1],8640:[-.13313,.36687,0,0,1],8641:[-.13313,.36687,0,0,1],8652:[.011,.671,0,0,1],8656:[-.13313,.36687,0,0,1],8657:[.19444,.69444,0,0,.61111],8658:[-.13313,.36687,0,0,1],8659:[.19444,.69444,0,0,.61111],8660:[-.13313,.36687,0,0,1],8661:[.25,.75,0,0,.61111],8704:[0,.69444,0,0,.55556],8706:[0,.69444,.05556,.08334,.5309],8707:[0,.69444,0,0,.55556],8709:[.05556,.75,0,0,.5],8711:[0,.68333,0,0,.83334],8712:[.0391,.5391,0,0,.66667],8715:[.0391,.5391,0,0,.66667],8722:[.08333,.58333,0,0,.77778],8723:[.08333,.58333,0,0,.77778],8725:[.25,.75,0,0,.5],8726:[.25,.75,0,0,.5],8727:[-.03472,.46528,0,0,.5],8728:[-.05555,.44445,0,0,.5],8729:[-.05555,.44445,0,0,.5],8730:[.2,.8,0,0,.83334],8733:[0,.43056,0,0,.77778],8734:[0,.43056,0,0,1],8736:[0,.69224,0,0,.72222],8739:[.25,.75,0,0,.27778],8741:[.25,.75,0,0,.5],8743:[0,.55556,0,0,.66667],8744:[0,.55556,0,0,.66667],8745:[0,.55556,0,0,.66667],8746:[0,.55556,0,0,.66667],8747:[.19444,.69444,.11111,0,.41667],8764:[-.13313,.36687,0,0,.77778],8768:[.19444,.69444,0,0,.27778],8771:[-.03625,.46375,0,0,.77778],8773:[-.022,.589,0,0,.778],8776:[-.01688,.48312,0,0,.77778],8781:[-.03625,.46375,0,0,.77778],8784:[-.133,.673,0,0,.778],8801:[-.03625,.46375,0,0,.77778],8804:[.13597,.63597,0,0,.77778],8805:[.13597,.63597,0,0,.77778],8810:[.0391,.5391,0,0,1],8811:[.0391,.5391,0,0,1],8826:[.0391,.5391,0,0,.77778],8827:[.0391,.5391,0,0,.77778],8834:[.0391,.5391,0,0,.77778],8835:[.0391,.5391,0,0,.77778],8838:[.13597,.63597,0,0,.77778],8839:[.13597,.63597,0,0,.77778],8846:[0,.55556,0,0,.66667],8849:[.13597,.63597,0,0,.77778],8850:[.13597,.63597,0,0,.77778],8851:[0,.55556,0,0,.66667],8852:[0,.55556,0,0,.66667],8853:[.08333,.58333,0,0,.77778],8854:[.08333,.58333,0,0,.77778],8855:[.08333,.58333,0,0,.77778],8856:[.08333,.58333,0,0,.77778],8857:[.08333,.58333,0,0,.77778],8866:[0,.69444,0,0,.61111],8867:[0,.69444,0,0,.61111],8868:[0,.69444,0,0,.77778],8869:[0,.69444,0,0,.77778],8872:[.249,.75,0,0,.867],8900:[-.05555,.44445,0,0,.5],8901:[-.05555,.44445,0,0,.27778],8902:[-.03472,.46528,0,0,.5],8904:[.005,.505,0,0,.9],8942:[.03,.903,0,0,.278],8943:[-.19,.313,0,0,1.172],8945:[-.1,.823,0,0,1.282],8968:[.25,.75,0,0,.44445],8969:[.25,.75,0,0,.44445],8970:[.25,.75,0,0,.44445],8971:[.25,.75,0,0,.44445],8994:[-.14236,.35764,0,0,1],8995:[-.14236,.35764,0,0,1],9136:[.244,.744,0,0,.412],9137:[.244,.745,0,0,.412],9651:[.19444,.69444,0,0,.88889],9657:[-.03472,.46528,0,0,.5],9661:[.19444,.69444,0,0,.88889],9667:[-.03472,.46528,0,0,.5],9711:[.19444,.69444,0,0,1],9824:[.12963,.69444,0,0,.77778],9825:[.12963,.69444,0,0,.77778],9826:[.12963,.69444,0,0,.77778],9827:[.12963,.69444,0,0,.77778],9837:[0,.75,0,0,.38889],9838:[.19444,.69444,0,0,.38889],9839:[.19444,.69444,0,0,.38889],10216:[.25,.75,0,0,.38889],10217:[.25,.75,0,0,.38889],10222:[.244,.744,0,0,.412],10223:[.244,.745,0,0,.412],10229:[.011,.511,0,0,1.609],10230:[.011,.511,0,0,1.638],10231:[.011,.511,0,0,1.859],10232:[.024,.525,0,0,1.609],10233:[.024,.525,0,0,1.638],10234:[.024,.525,0,0,1.858],10236:[.011,.511,0,0,1.638],10815:[0,.68333,0,0,.75],10927:[.13597,.63597,0,0,.77778],10928:[.13597,.63597,0,0,.77778],57376:[.19444,.69444,0,0,0]},"Math-BoldItalic":{32:[0,0,0,0,.25],48:[0,.44444,0,0,.575],49:[0,.44444,0,0,.575],50:[0,.44444,0,0,.575],51:[.19444,.44444,0,0,.575],52:[.19444,.44444,0,0,.575],53:[.19444,.44444,0,0,.575],54:[0,.64444,0,0,.575],55:[.19444,.44444,0,0,.575],56:[0,.64444,0,0,.575],57:[.19444,.44444,0,0,.575],65:[0,.68611,0,0,.86944],66:[0,.68611,.04835,0,.8664],67:[0,.68611,.06979,0,.81694],68:[0,.68611,.03194,0,.93812],69:[0,.68611,.05451,0,.81007],70:[0,.68611,.15972,0,.68889],71:[0,.68611,0,0,.88673],72:[0,.68611,.08229,0,.98229],73:[0,.68611,.07778,0,.51111],74:[0,.68611,.10069,0,.63125],75:[0,.68611,.06979,0,.97118],76:[0,.68611,0,0,.75555],77:[0,.68611,.11424,0,1.14201],78:[0,.68611,.11424,0,.95034],79:[0,.68611,.03194,0,.83666],80:[0,.68611,.15972,0,.72309],81:[.19444,.68611,0,0,.86861],82:[0,.68611,.00421,0,.87235],83:[0,.68611,.05382,0,.69271],84:[0,.68611,.15972,0,.63663],85:[0,.68611,.11424,0,.80027],86:[0,.68611,.25555,0,.67778],87:[0,.68611,.15972,0,1.09305],88:[0,.68611,.07778,0,.94722],89:[0,.68611,.25555,0,.67458],90:[0,.68611,.06979,0,.77257],97:[0,.44444,0,0,.63287],98:[0,.69444,0,0,.52083],99:[0,.44444,0,0,.51342],100:[0,.69444,0,0,.60972],101:[0,.44444,0,0,.55361],102:[.19444,.69444,.11042,0,.56806],103:[.19444,.44444,.03704,0,.5449],104:[0,.69444,0,0,.66759],105:[0,.69326,0,0,.4048],106:[.19444,.69326,.0622,0,.47083],107:[0,.69444,.01852,0,.6037],108:[0,.69444,.0088,0,.34815],109:[0,.44444,0,0,1.0324],110:[0,.44444,0,0,.71296],111:[0,.44444,0,0,.58472],112:[.19444,.44444,0,0,.60092],113:[.19444,.44444,.03704,0,.54213],114:[0,.44444,.03194,0,.5287],115:[0,.44444,0,0,.53125],116:[0,.63492,0,0,.41528],117:[0,.44444,0,0,.68102],118:[0,.44444,.03704,0,.56666],119:[0,.44444,.02778,0,.83148],120:[0,.44444,0,0,.65903],121:[.19444,.44444,.03704,0,.59028],122:[0,.44444,.04213,0,.55509],160:[0,0,0,0,.25],915:[0,.68611,.15972,0,.65694],916:[0,.68611,0,0,.95833],920:[0,.68611,.03194,0,.86722],923:[0,.68611,0,0,.80555],926:[0,.68611,.07458,0,.84125],928:[0,.68611,.08229,0,.98229],931:[0,.68611,.05451,0,.88507],933:[0,.68611,.15972,0,.67083],934:[0,.68611,0,0,.76666],936:[0,.68611,.11653,0,.71402],937:[0,.68611,.04835,0,.8789],945:[0,.44444,0,0,.76064],946:[.19444,.69444,.03403,0,.65972],947:[.19444,.44444,.06389,0,.59003],948:[0,.69444,.03819,0,.52222],949:[0,.44444,0,0,.52882],950:[.19444,.69444,.06215,0,.50833],951:[.19444,.44444,.03704,0,.6],952:[0,.69444,.03194,0,.5618],953:[0,.44444,0,0,.41204],954:[0,.44444,0,0,.66759],955:[0,.69444,0,0,.67083],956:[.19444,.44444,0,0,.70787],957:[0,.44444,.06898,0,.57685],958:[.19444,.69444,.03021,0,.50833],959:[0,.44444,0,0,.58472],960:[0,.44444,.03704,0,.68241],961:[.19444,.44444,0,0,.6118],962:[.09722,.44444,.07917,0,.42361],963:[0,.44444,.03704,0,.68588],964:[0,.44444,.13472,0,.52083],965:[0,.44444,.03704,0,.63055],966:[.19444,.44444,0,0,.74722],967:[.19444,.44444,0,0,.71805],968:[.19444,.69444,.03704,0,.75833],969:[0,.44444,.03704,0,.71782],977:[0,.69444,0,0,.69155],981:[.19444,.69444,0,0,.7125],982:[0,.44444,.03194,0,.975],1009:[.19444,.44444,0,0,.6118],1013:[0,.44444,0,0,.48333],57649:[0,.44444,0,0,.39352],57911:[.19444,.44444,0,0,.43889]},"Math-Italic":{32:[0,0,0,0,.25],48:[0,.43056,0,0,.5],49:[0,.43056,0,0,.5],50:[0,.43056,0,0,.5],51:[.19444,.43056,0,0,.5],52:[.19444,.43056,0,0,.5],53:[.19444,.43056,0,0,.5],54:[0,.64444,0,0,.5],55:[.19444,.43056,0,0,.5],56:[0,.64444,0,0,.5],57:[.19444,.43056,0,0,.5],65:[0,.68333,0,.13889,.75],66:[0,.68333,.05017,.08334,.75851],67:[0,.68333,.07153,.08334,.71472],68:[0,.68333,.02778,.05556,.82792],69:[0,.68333,.05764,.08334,.7382],70:[0,.68333,.13889,.08334,.64306],71:[0,.68333,0,.08334,.78625],72:[0,.68333,.08125,.05556,.83125],73:[0,.68333,.07847,.11111,.43958],74:[0,.68333,.09618,.16667,.55451],75:[0,.68333,.07153,.05556,.84931],76:[0,.68333,0,.02778,.68056],77:[0,.68333,.10903,.08334,.97014],78:[0,.68333,.10903,.08334,.80347],79:[0,.68333,.02778,.08334,.76278],80:[0,.68333,.13889,.08334,.64201],81:[.19444,.68333,0,.08334,.79056],82:[0,.68333,.00773,.08334,.75929],83:[0,.68333,.05764,.08334,.6132],84:[0,.68333,.13889,.08334,.58438],85:[0,.68333,.10903,.02778,.68278],86:[0,.68333,.22222,0,.58333],87:[0,.68333,.13889,0,.94445],88:[0,.68333,.07847,.08334,.82847],89:[0,.68333,.22222,0,.58056],90:[0,.68333,.07153,.08334,.68264],97:[0,.43056,0,0,.52859],98:[0,.69444,0,0,.42917],99:[0,.43056,0,.05556,.43276],100:[0,.69444,0,.16667,.52049],101:[0,.43056,0,.05556,.46563],102:[.19444,.69444,.10764,.16667,.48959],103:[.19444,.43056,.03588,.02778,.47697],104:[0,.69444,0,0,.57616],105:[0,.65952,0,0,.34451],106:[.19444,.65952,.05724,0,.41181],107:[0,.69444,.03148,0,.5206],108:[0,.69444,.01968,.08334,.29838],109:[0,.43056,0,0,.87801],110:[0,.43056,0,0,.60023],111:[0,.43056,0,.05556,.48472],112:[.19444,.43056,0,.08334,.50313],113:[.19444,.43056,.03588,.08334,.44641],114:[0,.43056,.02778,.05556,.45116],115:[0,.43056,0,.05556,.46875],116:[0,.61508,0,.08334,.36111],117:[0,.43056,0,.02778,.57246],118:[0,.43056,.03588,.02778,.48472],119:[0,.43056,.02691,.08334,.71592],120:[0,.43056,0,.02778,.57153],121:[.19444,.43056,.03588,.05556,.49028],122:[0,.43056,.04398,.05556,.46505],160:[0,0,0,0,.25],915:[0,.68333,.13889,.08334,.61528],916:[0,.68333,0,.16667,.83334],920:[0,.68333,.02778,.08334,.76278],923:[0,.68333,0,.16667,.69445],926:[0,.68333,.07569,.08334,.74236],928:[0,.68333,.08125,.05556,.83125],931:[0,.68333,.05764,.08334,.77986],933:[0,.68333,.13889,.05556,.58333],934:[0,.68333,0,.08334,.66667],936:[0,.68333,.11,.05556,.61222],937:[0,.68333,.05017,.08334,.7724],945:[0,.43056,.0037,.02778,.6397],946:[.19444,.69444,.05278,.08334,.56563],947:[.19444,.43056,.05556,0,.51773],948:[0,.69444,.03785,.05556,.44444],949:[0,.43056,0,.08334,.46632],950:[.19444,.69444,.07378,.08334,.4375],951:[.19444,.43056,.03588,.05556,.49653],952:[0,.69444,.02778,.08334,.46944],953:[0,.43056,0,.05556,.35394],954:[0,.43056,0,0,.57616],955:[0,.69444,0,0,.58334],956:[.19444,.43056,0,.02778,.60255],957:[0,.43056,.06366,.02778,.49398],958:[.19444,.69444,.04601,.11111,.4375],959:[0,.43056,0,.05556,.48472],960:[0,.43056,.03588,0,.57003],961:[.19444,.43056,0,.08334,.51702],962:[.09722,.43056,.07986,.08334,.36285],963:[0,.43056,.03588,0,.57141],964:[0,.43056,.1132,.02778,.43715],965:[0,.43056,.03588,.02778,.54028],966:[.19444,.43056,0,.08334,.65417],967:[.19444,.43056,0,.05556,.62569],968:[.19444,.69444,.03588,.11111,.65139],969:[0,.43056,.03588,0,.62245],977:[0,.69444,0,.08334,.59144],981:[.19444,.69444,0,.08334,.59583],982:[0,.43056,.02778,0,.82813],1009:[.19444,.43056,0,.08334,.51702],1013:[0,.43056,0,.05556,.4059],57649:[0,.43056,0,.02778,.32246],57911:[.19444,.43056,0,.08334,.38403]},"SansSerif-Bold":{32:[0,0,0,0,.25],33:[0,.69444,0,0,.36667],34:[0,.69444,0,0,.55834],35:[.19444,.69444,0,0,.91667],36:[.05556,.75,0,0,.55],37:[.05556,.75,0,0,1.02912],38:[0,.69444,0,0,.83056],39:[0,.69444,0,0,.30556],40:[.25,.75,0,0,.42778],41:[.25,.75,0,0,.42778],42:[0,.75,0,0,.55],43:[.11667,.61667,0,0,.85556],44:[.10556,.13056,0,0,.30556],45:[0,.45833,0,0,.36667],46:[0,.13056,0,0,.30556],47:[.25,.75,0,0,.55],48:[0,.69444,0,0,.55],49:[0,.69444,0,0,.55],50:[0,.69444,0,0,.55],51:[0,.69444,0,0,.55],52:[0,.69444,0,0,.55],53:[0,.69444,0,0,.55],54:[0,.69444,0,0,.55],55:[0,.69444,0,0,.55],56:[0,.69444,0,0,.55],57:[0,.69444,0,0,.55],58:[0,.45833,0,0,.30556],59:[.10556,.45833,0,0,.30556],61:[-.09375,.40625,0,0,.85556],63:[0,.69444,0,0,.51945],64:[0,.69444,0,0,.73334],65:[0,.69444,0,0,.73334],66:[0,.69444,0,0,.73334],67:[0,.69444,0,0,.70278],68:[0,.69444,0,0,.79445],69:[0,.69444,0,0,.64167],70:[0,.69444,0,0,.61111],71:[0,.69444,0,0,.73334],72:[0,.69444,0,0,.79445],73:[0,.69444,0,0,.33056],74:[0,.69444,0,0,.51945],75:[0,.69444,0,0,.76389],76:[0,.69444,0,0,.58056],77:[0,.69444,0,0,.97778],78:[0,.69444,0,0,.79445],79:[0,.69444,0,0,.79445],80:[0,.69444,0,0,.70278],81:[.10556,.69444,0,0,.79445],82:[0,.69444,0,0,.70278],83:[0,.69444,0,0,.61111],84:[0,.69444,0,0,.73334],85:[0,.69444,0,0,.76389],86:[0,.69444,.01528,0,.73334],87:[0,.69444,.01528,0,1.03889],88:[0,.69444,0,0,.73334],89:[0,.69444,.0275,0,.73334],90:[0,.69444,0,0,.67223],91:[.25,.75,0,0,.34306],93:[.25,.75,0,0,.34306],94:[0,.69444,0,0,.55],95:[.35,.10833,.03056,0,.55],97:[0,.45833,0,0,.525],98:[0,.69444,0,0,.56111],99:[0,.45833,0,0,.48889],100:[0,.69444,0,0,.56111],101:[0,.45833,0,0,.51111],102:[0,.69444,.07639,0,.33611],103:[.19444,.45833,.01528,0,.55],104:[0,.69444,0,0,.56111],105:[0,.69444,0,0,.25556],106:[.19444,.69444,0,0,.28611],107:[0,.69444,0,0,.53056],108:[0,.69444,0,0,.25556],109:[0,.45833,0,0,.86667],110:[0,.45833,0,0,.56111],111:[0,.45833,0,0,.55],112:[.19444,.45833,0,0,.56111],113:[.19444,.45833,0,0,.56111],114:[0,.45833,.01528,0,.37222],115:[0,.45833,0,0,.42167],116:[0,.58929,0,0,.40417],117:[0,.45833,0,0,.56111],118:[0,.45833,.01528,0,.5],119:[0,.45833,.01528,0,.74445],120:[0,.45833,0,0,.5],121:[.19444,.45833,.01528,0,.5],122:[0,.45833,0,0,.47639],126:[.35,.34444,0,0,.55],160:[0,0,0,0,.25],168:[0,.69444,0,0,.55],176:[0,.69444,0,0,.73334],180:[0,.69444,0,0,.55],184:[.17014,0,0,0,.48889],305:[0,.45833,0,0,.25556],567:[.19444,.45833,0,0,.28611],710:[0,.69444,0,0,.55],711:[0,.63542,0,0,.55],713:[0,.63778,0,0,.55],728:[0,.69444,0,0,.55],729:[0,.69444,0,0,.30556],730:[0,.69444,0,0,.73334],732:[0,.69444,0,0,.55],733:[0,.69444,0,0,.55],915:[0,.69444,0,0,.58056],916:[0,.69444,0,0,.91667],920:[0,.69444,0,0,.85556],923:[0,.69444,0,0,.67223],926:[0,.69444,0,0,.73334],928:[0,.69444,0,0,.79445],931:[0,.69444,0,0,.79445],933:[0,.69444,0,0,.85556],934:[0,.69444,0,0,.79445],936:[0,.69444,0,0,.85556],937:[0,.69444,0,0,.79445],8211:[0,.45833,.03056,0,.55],8212:[0,.45833,.03056,0,1.10001],8216:[0,.69444,0,0,.30556],8217:[0,.69444,0,0,.30556],8220:[0,.69444,0,0,.55834],8221:[0,.69444,0,0,.55834]},"SansSerif-Italic":{32:[0,0,0,0,.25],33:[0,.69444,.05733,0,.31945],34:[0,.69444,.00316,0,.5],35:[.19444,.69444,.05087,0,.83334],36:[.05556,.75,.11156,0,.5],37:[.05556,.75,.03126,0,.83334],38:[0,.69444,.03058,0,.75834],39:[0,.69444,.07816,0,.27778],40:[.25,.75,.13164,0,.38889],41:[.25,.75,.02536,0,.38889],42:[0,.75,.11775,0,.5],43:[.08333,.58333,.02536,0,.77778],44:[.125,.08333,0,0,.27778],45:[0,.44444,.01946,0,.33333],46:[0,.08333,0,0,.27778],47:[.25,.75,.13164,0,.5],48:[0,.65556,.11156,0,.5],49:[0,.65556,.11156,0,.5],50:[0,.65556,.11156,0,.5],51:[0,.65556,.11156,0,.5],52:[0,.65556,.11156,0,.5],53:[0,.65556,.11156,0,.5],54:[0,.65556,.11156,0,.5],55:[0,.65556,.11156,0,.5],56:[0,.65556,.11156,0,.5],57:[0,.65556,.11156,0,.5],58:[0,.44444,.02502,0,.27778],59:[.125,.44444,.02502,0,.27778],61:[-.13,.37,.05087,0,.77778],63:[0,.69444,.11809,0,.47222],64:[0,.69444,.07555,0,.66667],65:[0,.69444,0,0,.66667],66:[0,.69444,.08293,0,.66667],67:[0,.69444,.11983,0,.63889],68:[0,.69444,.07555,0,.72223],69:[0,.69444,.11983,0,.59722],70:[0,.69444,.13372,0,.56945],71:[0,.69444,.11983,0,.66667],72:[0,.69444,.08094,0,.70834],73:[0,.69444,.13372,0,.27778],74:[0,.69444,.08094,0,.47222],75:[0,.69444,.11983,0,.69445],76:[0,.69444,0,0,.54167],77:[0,.69444,.08094,0,.875],78:[0,.69444,.08094,0,.70834],79:[0,.69444,.07555,0,.73611],80:[0,.69444,.08293,0,.63889],81:[.125,.69444,.07555,0,.73611],82:[0,.69444,.08293,0,.64584],83:[0,.69444,.09205,0,.55556],84:[0,.69444,.13372,0,.68056],85:[0,.69444,.08094,0,.6875],86:[0,.69444,.1615,0,.66667],87:[0,.69444,.1615,0,.94445],88:[0,.69444,.13372,0,.66667],89:[0,.69444,.17261,0,.66667],90:[0,.69444,.11983,0,.61111],91:[.25,.75,.15942,0,.28889],93:[.25,.75,.08719,0,.28889],94:[0,.69444,.0799,0,.5],95:[.35,.09444,.08616,0,.5],97:[0,.44444,.00981,0,.48056],98:[0,.69444,.03057,0,.51667],99:[0,.44444,.08336,0,.44445],100:[0,.69444,.09483,0,.51667],101:[0,.44444,.06778,0,.44445],102:[0,.69444,.21705,0,.30556],103:[.19444,.44444,.10836,0,.5],104:[0,.69444,.01778,0,.51667],105:[0,.67937,.09718,0,.23889],106:[.19444,.67937,.09162,0,.26667],107:[0,.69444,.08336,0,.48889],108:[0,.69444,.09483,0,.23889],109:[0,.44444,.01778,0,.79445],110:[0,.44444,.01778,0,.51667],111:[0,.44444,.06613,0,.5],112:[.19444,.44444,.0389,0,.51667],113:[.19444,.44444,.04169,0,.51667],114:[0,.44444,.10836,0,.34167],115:[0,.44444,.0778,0,.38333],116:[0,.57143,.07225,0,.36111],117:[0,.44444,.04169,0,.51667],118:[0,.44444,.10836,0,.46111],119:[0,.44444,.10836,0,.68334],120:[0,.44444,.09169,0,.46111],121:[.19444,.44444,.10836,0,.46111],122:[0,.44444,.08752,0,.43472],126:[.35,.32659,.08826,0,.5],160:[0,0,0,0,.25],168:[0,.67937,.06385,0,.5],176:[0,.69444,0,0,.73752],184:[.17014,0,0,0,.44445],305:[0,.44444,.04169,0,.23889],567:[.19444,.44444,.04169,0,.26667],710:[0,.69444,.0799,0,.5],711:[0,.63194,.08432,0,.5],713:[0,.60889,.08776,0,.5],714:[0,.69444,.09205,0,.5],715:[0,.69444,0,0,.5],728:[0,.69444,.09483,0,.5],729:[0,.67937,.07774,0,.27778],730:[0,.69444,0,0,.73752],732:[0,.67659,.08826,0,.5],733:[0,.69444,.09205,0,.5],915:[0,.69444,.13372,0,.54167],916:[0,.69444,0,0,.83334],920:[0,.69444,.07555,0,.77778],923:[0,.69444,0,0,.61111],926:[0,.69444,.12816,0,.66667],928:[0,.69444,.08094,0,.70834],931:[0,.69444,.11983,0,.72222],933:[0,.69444,.09031,0,.77778],934:[0,.69444,.04603,0,.72222],936:[0,.69444,.09031,0,.77778],937:[0,.69444,.08293,0,.72222],8211:[0,.44444,.08616,0,.5],8212:[0,.44444,.08616,0,1],8216:[0,.69444,.07816,0,.27778],8217:[0,.69444,.07816,0,.27778],8220:[0,.69444,.14205,0,.5],8221:[0,.69444,.00316,0,.5]},"SansSerif-Regular":{32:[0,0,0,0,.25],33:[0,.69444,0,0,.31945],34:[0,.69444,0,0,.5],35:[.19444,.69444,0,0,.83334],36:[.05556,.75,0,0,.5],37:[.05556,.75,0,0,.83334],38:[0,.69444,0,0,.75834],39:[0,.69444,0,0,.27778],40:[.25,.75,0,0,.38889],41:[.25,.75,0,0,.38889],42:[0,.75,0,0,.5],43:[.08333,.58333,0,0,.77778],44:[.125,.08333,0,0,.27778],45:[0,.44444,0,0,.33333],46:[0,.08333,0,0,.27778],47:[.25,.75,0,0,.5],48:[0,.65556,0,0,.5],49:[0,.65556,0,0,.5],50:[0,.65556,0,0,.5],51:[0,.65556,0,0,.5],52:[0,.65556,0,0,.5],53:[0,.65556,0,0,.5],54:[0,.65556,0,0,.5],55:[0,.65556,0,0,.5],56:[0,.65556,0,0,.5],57:[0,.65556,0,0,.5],58:[0,.44444,0,0,.27778],59:[.125,.44444,0,0,.27778],61:[-.13,.37,0,0,.77778],63:[0,.69444,0,0,.47222],64:[0,.69444,0,0,.66667],65:[0,.69444,0,0,.66667],66:[0,.69444,0,0,.66667],67:[0,.69444,0,0,.63889],68:[0,.69444,0,0,.72223],69:[0,.69444,0,0,.59722],70:[0,.69444,0,0,.56945],71:[0,.69444,0,0,.66667],72:[0,.69444,0,0,.70834],73:[0,.69444,0,0,.27778],74:[0,.69444,0,0,.47222],75:[0,.69444,0,0,.69445],76:[0,.69444,0,0,.54167],77:[0,.69444,0,0,.875],78:[0,.69444,0,0,.70834],79:[0,.69444,0,0,.73611],80:[0,.69444,0,0,.63889],81:[.125,.69444,0,0,.73611],82:[0,.69444,0,0,.64584],83:[0,.69444,0,0,.55556],84:[0,.69444,0,0,.68056],85:[0,.69444,0,0,.6875],86:[0,.69444,.01389,0,.66667],87:[0,.69444,.01389,0,.94445],88:[0,.69444,0,0,.66667],89:[0,.69444,.025,0,.66667],90:[0,.69444,0,0,.61111],91:[.25,.75,0,0,.28889],93:[.25,.75,0,0,.28889],94:[0,.69444,0,0,.5],95:[.35,.09444,.02778,0,.5],97:[0,.44444,0,0,.48056],98:[0,.69444,0,0,.51667],99:[0,.44444,0,0,.44445],100:[0,.69444,0,0,.51667],101:[0,.44444,0,0,.44445],102:[0,.69444,.06944,0,.30556],103:[.19444,.44444,.01389,0,.5],104:[0,.69444,0,0,.51667],105:[0,.67937,0,0,.23889],106:[.19444,.67937,0,0,.26667],107:[0,.69444,0,0,.48889],108:[0,.69444,0,0,.23889],109:[0,.44444,0,0,.79445],110:[0,.44444,0,0,.51667],111:[0,.44444,0,0,.5],112:[.19444,.44444,0,0,.51667],113:[.19444,.44444,0,0,.51667],114:[0,.44444,.01389,0,.34167],115:[0,.44444,0,0,.38333],116:[0,.57143,0,0,.36111],117:[0,.44444,0,0,.51667],118:[0,.44444,.01389,0,.46111],119:[0,.44444,.01389,0,.68334],120:[0,.44444,0,0,.46111],121:[.19444,.44444,.01389,0,.46111],122:[0,.44444,0,0,.43472],126:[.35,.32659,0,0,.5],160:[0,0,0,0,.25],168:[0,.67937,0,0,.5],176:[0,.69444,0,0,.66667],184:[.17014,0,0,0,.44445],305:[0,.44444,0,0,.23889],567:[.19444,.44444,0,0,.26667],710:[0,.69444,0,0,.5],711:[0,.63194,0,0,.5],713:[0,.60889,0,0,.5],714:[0,.69444,0,0,.5],715:[0,.69444,0,0,.5],728:[0,.69444,0,0,.5],729:[0,.67937,0,0,.27778],730:[0,.69444,0,0,.66667],732:[0,.67659,0,0,.5],733:[0,.69444,0,0,.5],915:[0,.69444,0,0,.54167],916:[0,.69444,0,0,.83334],920:[0,.69444,0,0,.77778],923:[0,.69444,0,0,.61111],926:[0,.69444,0,0,.66667],928:[0,.69444,0,0,.70834],931:[0,.69444,0,0,.72222],933:[0,.69444,0,0,.77778],934:[0,.69444,0,0,.72222],936:[0,.69444,0,0,.77778],937:[0,.69444,0,0,.72222],8211:[0,.44444,.02778,0,.5],8212:[0,.44444,.02778,0,1],8216:[0,.69444,0,0,.27778],8217:[0,.69444,0,0,.27778],8220:[0,.69444,0,0,.5],8221:[0,.69444,0,0,.5]},"Script-Regular":{32:[0,0,0,0,.25],65:[0,.7,.22925,0,.80253],66:[0,.7,.04087,0,.90757],67:[0,.7,.1689,0,.66619],68:[0,.7,.09371,0,.77443],69:[0,.7,.18583,0,.56162],70:[0,.7,.13634,0,.89544],71:[0,.7,.17322,0,.60961],72:[0,.7,.29694,0,.96919],73:[0,.7,.19189,0,.80907],74:[.27778,.7,.19189,0,1.05159],75:[0,.7,.31259,0,.91364],76:[0,.7,.19189,0,.87373],77:[0,.7,.15981,0,1.08031],78:[0,.7,.3525,0,.9015],79:[0,.7,.08078,0,.73787],80:[0,.7,.08078,0,1.01262],81:[0,.7,.03305,0,.88282],82:[0,.7,.06259,0,.85],83:[0,.7,.19189,0,.86767],84:[0,.7,.29087,0,.74697],85:[0,.7,.25815,0,.79996],86:[0,.7,.27523,0,.62204],87:[0,.7,.27523,0,.80532],88:[0,.7,.26006,0,.94445],89:[0,.7,.2939,0,.70961],90:[0,.7,.24037,0,.8212],160:[0,0,0,0,.25]},"Size1-Regular":{32:[0,0,0,0,.25],40:[.35001,.85,0,0,.45834],41:[.35001,.85,0,0,.45834],47:[.35001,.85,0,0,.57778],91:[.35001,.85,0,0,.41667],92:[.35001,.85,0,0,.57778],93:[.35001,.85,0,0,.41667],123:[.35001,.85,0,0,.58334],125:[.35001,.85,0,0,.58334],160:[0,0,0,0,.25],710:[0,.72222,0,0,.55556],732:[0,.72222,0,0,.55556],770:[0,.72222,0,0,.55556],771:[0,.72222,0,0,.55556],8214:[-99e-5,.601,0,0,.77778],8593:[1e-5,.6,0,0,.66667],8595:[1e-5,.6,0,0,.66667],8657:[1e-5,.6,0,0,.77778],8659:[1e-5,.6,0,0,.77778],8719:[.25001,.75,0,0,.94445],8720:[.25001,.75,0,0,.94445],8721:[.25001,.75,0,0,1.05556],8730:[.35001,.85,0,0,1],8739:[-.00599,.606,0,0,.33333],8741:[-.00599,.606,0,0,.55556],8747:[.30612,.805,.19445,0,.47222],8748:[.306,.805,.19445,0,.47222],8749:[.306,.805,.19445,0,.47222],8750:[.30612,.805,.19445,0,.47222],8896:[.25001,.75,0,0,.83334],8897:[.25001,.75,0,0,.83334],8898:[.25001,.75,0,0,.83334],8899:[.25001,.75,0,0,.83334],8968:[.35001,.85,0,0,.47222],8969:[.35001,.85,0,0,.47222],8970:[.35001,.85,0,0,.47222],8971:[.35001,.85,0,0,.47222],9168:[-99e-5,.601,0,0,.66667],10216:[.35001,.85,0,0,.47222],10217:[.35001,.85,0,0,.47222],10752:[.25001,.75,0,0,1.11111],10753:[.25001,.75,0,0,1.11111],10754:[.25001,.75,0,0,1.11111],10756:[.25001,.75,0,0,.83334],10758:[.25001,.75,0,0,.83334]},"Size2-Regular":{32:[0,0,0,0,.25],40:[.65002,1.15,0,0,.59722],41:[.65002,1.15,0,0,.59722],47:[.65002,1.15,0,0,.81111],91:[.65002,1.15,0,0,.47222],92:[.65002,1.15,0,0,.81111],93:[.65002,1.15,0,0,.47222],123:[.65002,1.15,0,0,.66667],125:[.65002,1.15,0,0,.66667],160:[0,0,0,0,.25],710:[0,.75,0,0,1],732:[0,.75,0,0,1],770:[0,.75,0,0,1],771:[0,.75,0,0,1],8719:[.55001,1.05,0,0,1.27778],8720:[.55001,1.05,0,0,1.27778],8721:[.55001,1.05,0,0,1.44445],8730:[.65002,1.15,0,0,1],8747:[.86225,1.36,.44445,0,.55556],8748:[.862,1.36,.44445,0,.55556],8749:[.862,1.36,.44445,0,.55556],8750:[.86225,1.36,.44445,0,.55556],8896:[.55001,1.05,0,0,1.11111],8897:[.55001,1.05,0,0,1.11111],8898:[.55001,1.05,0,0,1.11111],8899:[.55001,1.05,0,0,1.11111],8968:[.65002,1.15,0,0,.52778],8969:[.65002,1.15,0,0,.52778],8970:[.65002,1.15,0,0,.52778],8971:[.65002,1.15,0,0,.52778],10216:[.65002,1.15,0,0,.61111],10217:[.65002,1.15,0,0,.61111],10752:[.55001,1.05,0,0,1.51112],10753:[.55001,1.05,0,0,1.51112],10754:[.55001,1.05,0,0,1.51112],10756:[.55001,1.05,0,0,1.11111],10758:[.55001,1.05,0,0,1.11111]},"Size3-Regular":{32:[0,0,0,0,.25],40:[.95003,1.45,0,0,.73611],41:[.95003,1.45,0,0,.73611],47:[.95003,1.45,0,0,1.04445],91:[.95003,1.45,0,0,.52778],92:[.95003,1.45,0,0,1.04445],93:[.95003,1.45,0,0,.52778],123:[.95003,1.45,0,0,.75],125:[.95003,1.45,0,0,.75],160:[0,0,0,0,.25],710:[0,.75,0,0,1.44445],732:[0,.75,0,0,1.44445],770:[0,.75,0,0,1.44445],771:[0,.75,0,0,1.44445],8730:[.95003,1.45,0,0,1],8968:[.95003,1.45,0,0,.58334],8969:[.95003,1.45,0,0,.58334],8970:[.95003,1.45,0,0,.58334],8971:[.95003,1.45,0,0,.58334],10216:[.95003,1.45,0,0,.75],10217:[.95003,1.45,0,0,.75]},"Size4-Regular":{32:[0,0,0,0,.25],40:[1.25003,1.75,0,0,.79167],41:[1.25003,1.75,0,0,.79167],47:[1.25003,1.75,0,0,1.27778],91:[1.25003,1.75,0,0,.58334],92:[1.25003,1.75,0,0,1.27778],93:[1.25003,1.75,0,0,.58334],123:[1.25003,1.75,0,0,.80556],125:[1.25003,1.75,0,0,.80556],160:[0,0,0,0,.25],710:[0,.825,0,0,1.8889],732:[0,.825,0,0,1.8889],770:[0,.825,0,0,1.8889],771:[0,.825,0,0,1.8889],8730:[1.25003,1.75,0,0,1],8968:[1.25003,1.75,0,0,.63889],8969:[1.25003,1.75,0,0,.63889],8970:[1.25003,1.75,0,0,.63889],8971:[1.25003,1.75,0,0,.63889],9115:[.64502,1.155,0,0,.875],9116:[1e-5,.6,0,0,.875],9117:[.64502,1.155,0,0,.875],9118:[.64502,1.155,0,0,.875],9119:[1e-5,.6,0,0,.875],9120:[.64502,1.155,0,0,.875],9121:[.64502,1.155,0,0,.66667],9122:[-99e-5,.601,0,0,.66667],9123:[.64502,1.155,0,0,.66667],9124:[.64502,1.155,0,0,.66667],9125:[-99e-5,.601,0,0,.66667],9126:[.64502,1.155,0,0,.66667],9127:[1e-5,.9,0,0,.88889],9128:[.65002,1.15,0,0,.88889],9129:[.90001,0,0,0,.88889],9130:[0,.3,0,0,.88889],9131:[1e-5,.9,0,0,.88889],9132:[.65002,1.15,0,0,.88889],9133:[.90001,0,0,0,.88889],9143:[.88502,.915,0,0,1.05556],10216:[1.25003,1.75,0,0,.80556],10217:[1.25003,1.75,0,0,.80556],57344:[-.00499,.605,0,0,1.05556],57345:[-.00499,.605,0,0,1.05556],57680:[0,.12,0,0,.45],57681:[0,.12,0,0,.45],57682:[0,.12,0,0,.45],57683:[0,.12,0,0,.45]},"Typewriter-Regular":{32:[0,0,0,0,.525],33:[0,.61111,0,0,.525],34:[0,.61111,0,0,.525],35:[0,.61111,0,0,.525],36:[.08333,.69444,0,0,.525],37:[.08333,.69444,0,0,.525],38:[0,.61111,0,0,.525],39:[0,.61111,0,0,.525],40:[.08333,.69444,0,0,.525],41:[.08333,.69444,0,0,.525],42:[0,.52083,0,0,.525],43:[-.08056,.53055,0,0,.525],44:[.13889,.125,0,0,.525],45:[-.08056,.53055,0,0,.525],46:[0,.125,0,0,.525],47:[.08333,.69444,0,0,.525],48:[0,.61111,0,0,.525],49:[0,.61111,0,0,.525],50:[0,.61111,0,0,.525],51:[0,.61111,0,0,.525],52:[0,.61111,0,0,.525],53:[0,.61111,0,0,.525],54:[0,.61111,0,0,.525],55:[0,.61111,0,0,.525],56:[0,.61111,0,0,.525],57:[0,.61111,0,0,.525],58:[0,.43056,0,0,.525],59:[.13889,.43056,0,0,.525],60:[-.05556,.55556,0,0,.525],61:[-.19549,.41562,0,0,.525],62:[-.05556,.55556,0,0,.525],63:[0,.61111,0,0,.525],64:[0,.61111,0,0,.525],65:[0,.61111,0,0,.525],66:[0,.61111,0,0,.525],67:[0,.61111,0,0,.525],68:[0,.61111,0,0,.525],69:[0,.61111,0,0,.525],70:[0,.61111,0,0,.525],71:[0,.61111,0,0,.525],72:[0,.61111,0,0,.525],73:[0,.61111,0,0,.525],74:[0,.61111,0,0,.525],75:[0,.61111,0,0,.525],76:[0,.61111,0,0,.525],77:[0,.61111,0,0,.525],78:[0,.61111,0,0,.525],79:[0,.61111,0,0,.525],80:[0,.61111,0,0,.525],81:[.13889,.61111,0,0,.525],82:[0,.61111,0,0,.525],83:[0,.61111,0,0,.525],84:[0,.61111,0,0,.525],85:[0,.61111,0,0,.525],86:[0,.61111,0,0,.525],87:[0,.61111,0,0,.525],88:[0,.61111,0,0,.525],89:[0,.61111,0,0,.525],90:[0,.61111,0,0,.525],91:[.08333,.69444,0,0,.525],92:[.08333,.69444,0,0,.525],93:[.08333,.69444,0,0,.525],94:[0,.61111,0,0,.525],95:[.09514,0,0,0,.525],96:[0,.61111,0,0,.525],97:[0,.43056,0,0,.525],98:[0,.61111,0,0,.525],99:[0,.43056,0,0,.525],100:[0,.61111,0,0,.525],101:[0,.43056,0,0,.525],102:[0,.61111,0,0,.525],103:[.22222,.43056,0,0,.525],104:[0,.61111,0,0,.525],105:[0,.61111,0,0,.525],106:[.22222,.61111,0,0,.525],107:[0,.61111,0,0,.525],108:[0,.61111,0,0,.525],109:[0,.43056,0,0,.525],110:[0,.43056,0,0,.525],111:[0,.43056,0,0,.525],112:[.22222,.43056,0,0,.525],113:[.22222,.43056,0,0,.525],114:[0,.43056,0,0,.525],115:[0,.43056,0,0,.525],116:[0,.55358,0,0,.525],117:[0,.43056,0,0,.525],118:[0,.43056,0,0,.525],119:[0,.43056,0,0,.525],120:[0,.43056,0,0,.525],121:[.22222,.43056,0,0,.525],122:[0,.43056,0,0,.525],123:[.08333,.69444,0,0,.525],124:[.08333,.69444,0,0,.525],125:[.08333,.69444,0,0,.525],126:[0,.61111,0,0,.525],127:[0,.61111,0,0,.525],160:[0,0,0,0,.525],176:[0,.61111,0,0,.525],184:[.19445,0,0,0,.525],305:[0,.43056,0,0,.525],567:[.22222,.43056,0,0,.525],711:[0,.56597,0,0,.525],713:[0,.56555,0,0,.525],714:[0,.61111,0,0,.525],715:[0,.61111,0,0,.525],728:[0,.61111,0,0,.525],730:[0,.61111,0,0,.525],770:[0,.61111,0,0,.525],771:[0,.61111,0,0,.525],776:[0,.61111,0,0,.525],915:[0,.61111,0,0,.525],916:[0,.61111,0,0,.525],920:[0,.61111,0,0,.525],923:[0,.61111,0,0,.525],926:[0,.61111,0,0,.525],928:[0,.61111,0,0,.525],931:[0,.61111,0,0,.525],933:[0,.61111,0,0,.525],934:[0,.61111,0,0,.525],936:[0,.61111,0,0,.525],937:[0,.61111,0,0,.525],8216:[0,.61111,0,0,.525],8217:[0,.61111,0,0,.525],8242:[0,.61111,0,0,.525],9251:[.11111,.21944,0,0,.525]}};const J={slant:[.25,.25,.25],space:[0,0,0],stretch:[0,0,0],shrink:[0,0,0],xHeight:[.431,.431,.431],quad:[1,1.171,1.472],extraSpace:[0,0,0],num1:[.677,.732,.925],num2:[.394,.384,.387],num3:[.444,.471,.504],denom1:[.686,.752,1.025],denom2:[.345,.344,.532],sup1:[.413,.503,.504],sup2:[.363,.431,.404],sup3:[.289,.286,.294],sub1:[.15,.143,.2],sub2:[.247,.286,.4],supDrop:[.386,.353,.494],subDrop:[.05,.071,.1],delim1:[2.39,1.7,1.98],delim2:[1.01,1.157,1.42],axisHeight:[.25,.25,.25],defaultRuleThickness:[.04,.049,.049],bigOpSpacing1:[.111,.111,.111],bigOpSpacing2:[.166,.166,.166],bigOpSpacing3:[.2,.2,.2],bigOpSpacing4:[.6,.611,.611],bigOpSpacing5:[.1,.143,.143],sqrtRuleThickness:[.04,.04,.04],ptPerEm:[10,10,10],doubleRuleSep:[.2,.2,.2],arrayRuleWidth:[.04,.04,.04],fboxsep:[.3,.3,.3],fboxrule:[.04,.04,.04]},Q={"\xc5":"A","\xd0":"D","\xde":"o","\xe5":"a","\xf0":"d","\xfe":"o","\u0410":"A","\u0411":"B","\u0412":"B","\u0413":"F","\u0414":"A","\u0415":"E","\u0416":"K","\u0417":"3","\u0418":"N","\u0419":"N","\u041a":"K","\u041b":"N","\u041c":"M","\u041d":"H","\u041e":"O","\u041f":"N","\u0420":"P","\u0421":"C","\u0422":"T","\u0423":"y","\u0424":"O","\u0425":"X","\u0426":"U","\u0427":"h","\u0428":"W","\u0429":"W","\u042a":"B","\u042b":"X","\u042c":"B","\u042d":"3","\u042e":"X","\u042f":"R","\u0430":"a","\u0431":"b","\u0432":"a","\u0433":"r","\u0434":"y","\u0435":"e","\u0436":"m","\u0437":"e","\u0438":"n","\u0439":"n","\u043a":"n","\u043b":"n","\u043c":"m","\u043d":"n","\u043e":"o","\u043f":"n","\u0440":"p","\u0441":"c","\u0442":"o","\u0443":"y","\u0444":"b","\u0445":"x","\u0446":"n","\u0447":"n","\u0448":"w","\u0449":"w","\u044a":"a","\u044b":"m","\u044c":"a","\u044d":"e","\u044e":"m","\u044f":"r"};function ee(e,t,r){if(!K[t])throw new Error("Font metrics not found for font: "+t+".");let n=e.charCodeAt(0),o=K[t][n];if(!o&&e[0]in Q&&(n=Q[e[0]].charCodeAt(0),o=K[t][n]),o||"text"!==r||T(n)&&(o=K[t][77]),o)return{depth:o[0],height:o[1],italic:o[2],skew:o[3],width:o[4]}}const te={};const re={math:{},text:{}};var ne=re;function oe(e,t,r,n,o,s){re[e][o]={font:t,group:r,replace:n},s&&n&&(re[e][n]=re[e][o])}const se="math",ie="text",le="main",ae="ams",ce="accent-token",he="bin",me="close",ue="inner",pe="mathord",de="op-token",ge="open",fe="punct",be="rel",ye="spacing",xe="textord";oe(se,le,be,"\u2261","\\equiv",!0),oe(se,le,be,"\u227a","\\prec",!0),oe(se,le,be,"\u227b","\\succ",!0),oe(se,le,be,"\u223c","\\sim",!0),oe(se,le,be,"\u22a5","\\perp"),oe(se,le,be,"\u2aaf","\\preceq",!0),oe(se,le,be,"\u2ab0","\\succeq",!0),oe(se,le,be,"\u2243","\\simeq",!0),oe(se,le,be,"\u2223","\\mid",!0),oe(se,le,be,"\u226a","\\ll",!0),oe(se,le,be,"\u226b","\\gg",!0),oe(se,le,be,"\u224d","\\asymp",!0),oe(se,le,be,"\u2225","\\parallel"),oe(se,le,be,"\u22c8","\\bowtie",!0),oe(se,le,be,"\u2323","\\smile",!0),oe(se,le,be,"\u2291","\\sqsubseteq",!0),oe(se,le,be,"\u2292","\\sqsupseteq",!0),oe(se,le,be,"\u2250","\\doteq",!0),oe(se,le,be,"\u2322","\\frown",!0),oe(se,le,be,"\u220b","\\ni",!0),oe(se,le,be,"\u221d","\\propto",!0),oe(se,le,be,"\u22a2","\\vdash",!0),oe(se,le,be,"\u22a3","\\dashv",!0),oe(se,le,be,"\u220b","\\owns"),oe(se,le,fe,".","\\ldotp"),oe(se,le,fe,"\u22c5","\\cdotp"),oe(se,le,fe,"\u22c5","\xb7"),oe(ie,le,xe,"\u22c5","\xb7"),oe(se,le,xe,"#","\\#"),oe(ie,le,xe,"#","\\#"),oe(se,le,xe,"&","\\&"),oe(ie,le,xe,"&","\\&"),oe(se,le,xe,"\u2135","\\aleph",!0),oe(se,le,xe,"\u2200","\\forall",!0),oe(se,le,xe,"\u210f","\\hbar",!0),oe(se,le,xe,"\u2203","\\exists",!0),oe(se,le,xe,"\u2207","\\nabla",!0),oe(se,le,xe,"\u266d","\\flat",!0),oe(se,le,xe,"\u2113","\\ell",!0),oe(se,le,xe,"\u266e","\\natural",!0),oe(se,le,xe,"\u2663","\\clubsuit",!0),oe(se,le,xe,"\u2118","\\wp",!0),oe(se,le,xe,"\u266f","\\sharp",!0),oe(se,le,xe,"\u2662","\\diamondsuit",!0),oe(se,le,xe,"\u211c","\\Re",!0),oe(se,le,xe,"\u2661","\\heartsuit",!0),oe(se,le,xe,"\u2111","\\Im",!0),oe(se,le,xe,"\u2660","\\spadesuit",!0),oe(se,le,xe,"\xa7","\\S",!0),oe(ie,le,xe,"\xa7","\\S"),oe(se,le,xe,"\xb6","\\P",!0),oe(ie,le,xe,"\xb6","\\P"),oe(se,le,xe,"\u2020","\\dag"),oe(ie,le,xe,"\u2020","\\dag"),oe(ie,le,xe,"\u2020","\\textdagger"),oe(se,le,xe,"\u2021","\\ddag"),oe(ie,le,xe,"\u2021","\\ddag"),oe(ie,le,xe,"\u2021","\\textdaggerdbl"),oe(se,le,me,"\u23b1","\\rmoustache",!0),oe(se,le,ge,"\u23b0","\\lmoustache",!0),oe(se,le,me,"\u27ef","\\rgroup",!0),oe(se,le,ge,"\u27ee","\\lgroup",!0),oe(se,le,he,"\u2213","\\mp",!0),oe(se,le,he,"\u2296","\\ominus",!0),oe(se,le,he,"\u228e","\\uplus",!0),oe(se,le,he,"\u2293","\\sqcap",!0),oe(se,le,he,"\u2217","\\ast"),oe(se,le,he,"\u2294","\\sqcup",!0),oe(se,le,he,"\u25ef","\\bigcirc",!0),oe(se,le,he,"\u2219","\\bullet",!0),oe(se,le,he,"\u2021","\\ddagger"),oe(se,le,he,"\u2240","\\wr",!0),oe(se,le,he,"\u2a3f","\\amalg"),oe(se,le,he,"&","\\And"),oe(se,le,be,"\u27f5","\\longleftarrow",!0),oe(se,le,be,"\u21d0","\\Leftarrow",!0),oe(se,le,be,"\u27f8","\\Longleftarrow",!0),oe(se,le,be,"\u27f6","\\longrightarrow",!0),oe(se,le,be,"\u21d2","\\Rightarrow",!0),oe(se,le,be,"\u27f9","\\Longrightarrow",!0),oe(se,le,be,"\u2194","\\leftrightarrow",!0),oe(se,le,be,"\u27f7","\\longleftrightarrow",!0),oe(se,le,be,"\u21d4","\\Leftrightarrow",!0),oe(se,le,be,"\u27fa","\\Longleftrightarrow",!0),oe(se,le,be,"\u21a6","\\mapsto",!0),oe(se,le,be,"\u27fc","\\longmapsto",!0),oe(se,le,be,"\u2197","\\nearrow",!0),oe(se,le,be,"\u21a9","\\hookleftarrow",!0),oe(se,le,be,"\u21aa","\\hookrightarrow",!0),oe(se,le,be,"\u2198","\\searrow",!0),oe(se,le,be,"\u21bc","\\leftharpoonup",!0),oe(se,le,be,"\u21c0","\\rightharpoonup",!0),oe(se,le,be,"\u2199","\\swarrow",!0),oe(se,le,be,"\u21bd","\\leftharpoondown",!0),oe(se,le,be,"\u21c1","\\rightharpoondown",!0),oe(se,le,be,"\u2196","\\nwarrow",!0),oe(se,le,be,"\u21cc","\\rightleftharpoons",!0),oe(se,ae,be,"\u226e","\\nless",!0),oe(se,ae,be,"\ue010","\\@nleqslant"),oe(se,ae,be,"\ue011","\\@nleqq"),oe(se,ae,be,"\u2a87","\\lneq",!0),oe(se,ae,be,"\u2268","\\lneqq",!0),oe(se,ae,be,"\ue00c","\\@lvertneqq"),oe(se,ae,be,"\u22e6","\\lnsim",!0),oe(se,ae,be,"\u2a89","\\lnapprox",!0),oe(se,ae,be,"\u2280","\\nprec",!0),oe(se,ae,be,"\u22e0","\\npreceq",!0),oe(se,ae,be,"\u22e8","\\precnsim",!0),oe(se,ae,be,"\u2ab9","\\precnapprox",!0),oe(se,ae,be,"\u2241","\\nsim",!0),oe(se,ae,be,"\ue006","\\@nshortmid"),oe(se,ae,be,"\u2224","\\nmid",!0),oe(se,ae,be,"\u22ac","\\nvdash",!0),oe(se,ae,be,"\u22ad","\\nvDash",!0),oe(se,ae,be,"\u22ea","\\ntriangleleft"),oe(se,ae,be,"\u22ec","\\ntrianglelefteq",!0),oe(se,ae,be,"\u228a","\\subsetneq",!0),oe(se,ae,be,"\ue01a","\\@varsubsetneq"),oe(se,ae,be,"\u2acb","\\subsetneqq",!0),oe(se,ae,be,"\ue017","\\@varsubsetneqq"),oe(se,ae,be,"\u226f","\\ngtr",!0),oe(se,ae,be,"\ue00f","\\@ngeqslant"),oe(se,ae,be,"\ue00e","\\@ngeqq"),oe(se,ae,be,"\u2a88","\\gneq",!0),oe(se,ae,be,"\u2269","\\gneqq",!0),oe(se,ae,be,"\ue00d","\\@gvertneqq"),oe(se,ae,be,"\u22e7","\\gnsim",!0),oe(se,ae,be,"\u2a8a","\\gnapprox",!0),oe(se,ae,be,"\u2281","\\nsucc",!0),oe(se,ae,be,"\u22e1","\\nsucceq",!0),oe(se,ae,be,"\u22e9","\\succnsim",!0),oe(se,ae,be,"\u2aba","\\succnapprox",!0),oe(se,ae,be,"\u2246","\\ncong",!0),oe(se,ae,be,"\ue007","\\@nshortparallel"),oe(se,ae,be,"\u2226","\\nparallel",!0),oe(se,ae,be,"\u22af","\\nVDash",!0),oe(se,ae,be,"\u22eb","\\ntriangleright"),oe(se,ae,be,"\u22ed","\\ntrianglerighteq",!0),oe(se,ae,be,"\ue018","\\@nsupseteqq"),oe(se,ae,be,"\u228b","\\supsetneq",!0),oe(se,ae,be,"\ue01b","\\@varsupsetneq"),oe(se,ae,be,"\u2acc","\\supsetneqq",!0),oe(se,ae,be,"\ue019","\\@varsupsetneqq"),oe(se,ae,be,"\u22ae","\\nVdash",!0),oe(se,ae,be,"\u2ab5","\\precneqq",!0),oe(se,ae,be,"\u2ab6","\\succneqq",!0),oe(se,ae,be,"\ue016","\\@nsubseteqq"),oe(se,ae,he,"\u22b4","\\unlhd"),oe(se,ae,he,"\u22b5","\\unrhd"),oe(se,ae,be,"\u219a","\\nleftarrow",!0),oe(se,ae,be,"\u219b","\\nrightarrow",!0),oe(se,ae,be,"\u21cd","\\nLeftarrow",!0),oe(se,ae,be,"\u21cf","\\nRightarrow",!0),oe(se,ae,be,"\u21ae","\\nleftrightarrow",!0),oe(se,ae,be,"\u21ce","\\nLeftrightarrow",!0),oe(se,ae,be,"\u25b3","\\vartriangle"),oe(se,ae,xe,"\u210f","\\hslash"),oe(se,ae,xe,"\u25bd","\\triangledown"),oe(se,ae,xe,"\u25ca","\\lozenge"),oe(se,ae,xe,"\u24c8","\\circledS"),oe(se,ae,xe,"\xae","\\circledR"),oe(ie,ae,xe,"\xae","\\circledR"),oe(se,ae,xe,"\u2221","\\measuredangle",!0),oe(se,ae,xe,"\u2204","\\nexists"),oe(se,ae,xe,"\u2127","\\mho"),oe(se,ae,xe,"\u2132","\\Finv",!0),oe(se,ae,xe,"\u2141","\\Game",!0),oe(se,ae,xe,"\u2035","\\backprime"),oe(se,ae,xe,"\u25b2","\\blacktriangle"),oe(se,ae,xe,"\u25bc","\\blacktriangledown"),oe(se,ae,xe,"\u25a0","\\blacksquare"),oe(se,ae,xe,"\u29eb","\\blacklozenge"),oe(se,ae,xe,"\u2605","\\bigstar"),oe(se,ae,xe,"\u2222","\\sphericalangle",!0),oe(se,ae,xe,"\u2201","\\complement",!0),oe(se,ae,xe,"\xf0","\\eth",!0),oe(ie,le,xe,"\xf0","\xf0"),oe(se,ae,xe,"\u2571","\\diagup"),oe(se,ae,xe,"\u2572","\\diagdown"),oe(se,ae,xe,"\u25a1","\\square"),oe(se,ae,xe,"\u25a1","\\Box"),oe(se,ae,xe,"\u25ca","\\Diamond"),oe(se,ae,xe,"\xa5","\\yen",!0),oe(ie,ae,xe,"\xa5","\\yen",!0),oe(se,ae,xe,"\u2713","\\checkmark",!0),oe(ie,ae,xe,"\u2713","\\checkmark"),oe(se,ae,xe,"\u2136","\\beth",!0),oe(se,ae,xe,"\u2138","\\daleth",!0),oe(se,ae,xe,"\u2137","\\gimel",!0),oe(se,ae,xe,"\u03dd","\\digamma",!0),oe(se,ae,xe,"\u03f0","\\varkappa"),oe(se,ae,ge,"\u250c","\\@ulcorner",!0),oe(se,ae,me,"\u2510","\\@urcorner",!0),oe(se,ae,ge,"\u2514","\\@llcorner",!0),oe(se,ae,me,"\u2518","\\@lrcorner",!0),oe(se,ae,be,"\u2266","\\leqq",!0),oe(se,ae,be,"\u2a7d","\\leqslant",!0),oe(se,ae,be,"\u2a95","\\eqslantless",!0),oe(se,ae,be,"\u2272","\\lesssim",!0),oe(se,ae,be,"\u2a85","\\lessapprox",!0),oe(se,ae,be,"\u224a","\\approxeq",!0),oe(se,ae,he,"\u22d6","\\lessdot"),oe(se,ae,be,"\u22d8","\\lll",!0),oe(se,ae,be,"\u2276","\\lessgtr",!0),oe(se,ae,be,"\u22da","\\lesseqgtr",!0),oe(se,ae,be,"\u2a8b","\\lesseqqgtr",!0),oe(se,ae,be,"\u2251","\\doteqdot"),oe(se,ae,be,"\u2253","\\risingdotseq",!0),oe(se,ae,be,"\u2252","\\fallingdotseq",!0),oe(se,ae,be,"\u223d","\\backsim",!0),oe(se,ae,be,"\u22cd","\\backsimeq",!0),oe(se,ae,be,"\u2ac5","\\subseteqq",!0),oe(se,ae,be,"\u22d0","\\Subset",!0),oe(se,ae,be,"\u228f","\\sqsubset",!0),oe(se,ae,be,"\u227c","\\preccurlyeq",!0),oe(se,ae,be,"\u22de","\\curlyeqprec",!0),oe(se,ae,be,"\u227e","\\precsim",!0),oe(se,ae,be,"\u2ab7","\\precapprox",!0),oe(se,ae,be,"\u22b2","\\vartriangleleft"),oe(se,ae,be,"\u22b4","\\trianglelefteq"),oe(se,ae,be,"\u22a8","\\vDash",!0),oe(se,ae,be,"\u22aa","\\Vvdash",!0),oe(se,ae,be,"\u2323","\\smallsmile"),oe(se,ae,be,"\u2322","\\smallfrown"),oe(se,ae,be,"\u224f","\\bumpeq",!0),oe(se,ae,be,"\u224e","\\Bumpeq",!0),oe(se,ae,be,"\u2267","\\geqq",!0),oe(se,ae,be,"\u2a7e","\\geqslant",!0),oe(se,ae,be,"\u2a96","\\eqslantgtr",!0),oe(se,ae,be,"\u2273","\\gtrsim",!0),oe(se,ae,be,"\u2a86","\\gtrapprox",!0),oe(se,ae,he,"\u22d7","\\gtrdot"),oe(se,ae,be,"\u22d9","\\ggg",!0),oe(se,ae,be,"\u2277","\\gtrless",!0),oe(se,ae,be,"\u22db","\\gtreqless",!0),oe(se,ae,be,"\u2a8c","\\gtreqqless",!0),oe(se,ae,be,"\u2256","\\eqcirc",!0),oe(se,ae,be,"\u2257","\\circeq",!0),oe(se,ae,be,"\u225c","\\triangleq",!0),oe(se,ae,be,"\u223c","\\thicksim"),oe(se,ae,be,"\u2248","\\thickapprox"),oe(se,ae,be,"\u2ac6","\\supseteqq",!0),oe(se,ae,be,"\u22d1","\\Supset",!0),oe(se,ae,be,"\u2290","\\sqsupset",!0),oe(se,ae,be,"\u227d","\\succcurlyeq",!0),oe(se,ae,be,"\u22df","\\curlyeqsucc",!0),oe(se,ae,be,"\u227f","\\succsim",!0),oe(se,ae,be,"\u2ab8","\\succapprox",!0),oe(se,ae,be,"\u22b3","\\vartriangleright"),oe(se,ae,be,"\u22b5","\\trianglerighteq"),oe(se,ae,be,"\u22a9","\\Vdash",!0),oe(se,ae,be,"\u2223","\\shortmid"),oe(se,ae,be,"\u2225","\\shortparallel"),oe(se,ae,be,"\u226c","\\between",!0),oe(se,ae,be,"\u22d4","\\pitchfork",!0),oe(se,ae,be,"\u221d","\\varpropto"),oe(se,ae,be,"\u25c0","\\blacktriangleleft"),oe(se,ae,be,"\u2234","\\therefore",!0),oe(se,ae,be,"\u220d","\\backepsilon"),oe(se,ae,be,"\u25b6","\\blacktriangleright"),oe(se,ae,be,"\u2235","\\because",!0),oe(se,ae,be,"\u22d8","\\llless"),oe(se,ae,be,"\u22d9","\\gggtr"),oe(se,ae,he,"\u22b2","\\lhd"),oe(se,ae,he,"\u22b3","\\rhd"),oe(se,ae,be,"\u2242","\\eqsim",!0),oe(se,le,be,"\u22c8","\\Join"),oe(se,ae,be,"\u2251","\\Doteq",!0),oe(se,ae,he,"\u2214","\\dotplus",!0),oe(se,ae,he,"\u2216","\\smallsetminus"),oe(se,ae,he,"\u22d2","\\Cap",!0),oe(se,ae,he,"\u22d3","\\Cup",!0),oe(se,ae,he,"\u2a5e","\\doublebarwedge",!0),oe(se,ae,he,"\u229f","\\boxminus",!0),oe(se,ae,he,"\u229e","\\boxplus",!0),oe(se,ae,he,"\u22c7","\\divideontimes",!0),oe(se,ae,he,"\u22c9","\\ltimes",!0),oe(se,ae,he,"\u22ca","\\rtimes",!0),oe(se,ae,he,"\u22cb","\\leftthreetimes",!0),oe(se,ae,he,"\u22cc","\\rightthreetimes",!0),oe(se,ae,he,"\u22cf","\\curlywedge",!0),oe(se,ae,he,"\u22ce","\\curlyvee",!0),oe(se,ae,he,"\u229d","\\circleddash",!0),oe(se,ae,he,"\u229b","\\circledast",!0),oe(se,ae,he,"\u22c5","\\centerdot"),oe(se,ae,he,"\u22ba","\\intercal",!0),oe(se,ae,he,"\u22d2","\\doublecap"),oe(se,ae,he,"\u22d3","\\doublecup"),oe(se,ae,he,"\u22a0","\\boxtimes",!0),oe(se,ae,be,"\u21e2","\\dashrightarrow",!0),oe(se,ae,be,"\u21e0","\\dashleftarrow",!0),oe(se,ae,be,"\u21c7","\\leftleftarrows",!0),oe(se,ae,be,"\u21c6","\\leftrightarrows",!0),oe(se,ae,be,"\u21da","\\Lleftarrow",!0),oe(se,ae,be,"\u219e","\\twoheadleftarrow",!0),oe(se,ae,be,"\u21a2","\\leftarrowtail",!0),oe(se,ae,be,"\u21ab","\\looparrowleft",!0),oe(se,ae,be,"\u21cb","\\leftrightharpoons",!0),oe(se,ae,be,"\u21b6","\\curvearrowleft",!0),oe(se,ae,be,"\u21ba","\\circlearrowleft",!0),oe(se,ae,be,"\u21b0","\\Lsh",!0),oe(se,ae,be,"\u21c8","\\upuparrows",!0),oe(se,ae,be,"\u21bf","\\upharpoonleft",!0),oe(se,ae,be,"\u21c3","\\downharpoonleft",!0),oe(se,le,be,"\u22b6","\\origof",!0),oe(se,le,be,"\u22b7","\\imageof",!0),oe(se,ae,be,"\u22b8","\\multimap",!0),oe(se,ae,be,"\u21ad","\\leftrightsquigarrow",!0),oe(se,ae,be,"\u21c9","\\rightrightarrows",!0),oe(se,ae,be,"\u21c4","\\rightleftarrows",!0),oe(se,ae,be,"\u21a0","\\twoheadrightarrow",!0),oe(se,ae,be,"\u21a3","\\rightarrowtail",!0),oe(se,ae,be,"\u21ac","\\looparrowright",!0),oe(se,ae,be,"\u21b7","\\curvearrowright",!0),oe(se,ae,be,"\u21bb","\\circlearrowright",!0),oe(se,ae,be,"\u21b1","\\Rsh",!0),oe(se,ae,be,"\u21ca","\\downdownarrows",!0),oe(se,ae,be,"\u21be","\\upharpoonright",!0),oe(se,ae,be,"\u21c2","\\downharpoonright",!0),oe(se,ae,be,"\u21dd","\\rightsquigarrow",!0),oe(se,ae,be,"\u21dd","\\leadsto"),oe(se,ae,be,"\u21db","\\Rrightarrow",!0),oe(se,ae,be,"\u21be","\\restriction"),oe(se,le,xe,"\u2018","`"),oe(se,le,xe,"$","\\$"),oe(ie,le,xe,"$","\\$"),oe(ie,le,xe,"$","\\textdollar"),oe(se,le,xe,"%","\\%"),oe(ie,le,xe,"%","\\%"),oe(se,le,xe,"_","\\_"),oe(ie,le,xe,"_","\\_"),oe(ie,le,xe,"_","\\textunderscore"),oe(se,le,xe,"\u2220","\\angle",!0),oe(se,le,xe,"\u221e","\\infty",!0),oe(se,le,xe,"\u2032","\\prime"),oe(se,le,xe,"\u25b3","\\triangle"),oe(se,le,xe,"\u0393","\\Gamma",!0),oe(se,le,xe,"\u0394","\\Delta",!0),oe(se,le,xe,"\u0398","\\Theta",!0),oe(se,le,xe,"\u039b","\\Lambda",!0),oe(se,le,xe,"\u039e","\\Xi",!0),oe(se,le,xe,"\u03a0","\\Pi",!0),oe(se,le,xe,"\u03a3","\\Sigma",!0),oe(se,le,xe,"\u03a5","\\Upsilon",!0),oe(se,le,xe,"\u03a6","\\Phi",!0),oe(se,le,xe,"\u03a8","\\Psi",!0),oe(se,le,xe,"\u03a9","\\Omega",!0),oe(se,le,xe,"A","\u0391"),oe(se,le,xe,"B","\u0392"),oe(se,le,xe,"E","\u0395"),oe(se,le,xe,"Z","\u0396"),oe(se,le,xe,"H","\u0397"),oe(se,le,xe,"I","\u0399"),oe(se,le,xe,"K","\u039a"),oe(se,le,xe,"M","\u039c"),oe(se,le,xe,"N","\u039d"),oe(se,le,xe,"O","\u039f"),oe(se,le,xe,"P","\u03a1"),oe(se,le,xe,"T","\u03a4"),oe(se,le,xe,"X","\u03a7"),oe(se,le,xe,"\xac","\\neg",!0),oe(se,le,xe,"\xac","\\lnot"),oe(se,le,xe,"\u22a4","\\top"),oe(se,le,xe,"\u22a5","\\bot"),oe(se,le,xe,"\u2205","\\emptyset"),oe(se,ae,xe,"\u2205","\\varnothing"),oe(se,le,pe,"\u03b1","\\alpha",!0),oe(se,le,pe,"\u03b2","\\beta",!0),oe(se,le,pe,"\u03b3","\\gamma",!0),oe(se,le,pe,"\u03b4","\\delta",!0),oe(se,le,pe,"\u03f5","\\epsilon",!0),oe(se,le,pe,"\u03b6","\\zeta",!0),oe(se,le,pe,"\u03b7","\\eta",!0),oe(se,le,pe,"\u03b8","\\theta",!0),oe(se,le,pe,"\u03b9","\\iota",!0),oe(se,le,pe,"\u03ba","\\kappa",!0),oe(se,le,pe,"\u03bb","\\lambda",!0),oe(se,le,pe,"\u03bc","\\mu",!0),oe(se,le,pe,"\u03bd","\\nu",!0),oe(se,le,pe,"\u03be","\\xi",!0),oe(se,le,pe,"\u03bf","\\omicron",!0),oe(se,le,pe,"\u03c0","\\pi",!0),oe(se,le,pe,"\u03c1","\\rho",!0),oe(se,le,pe,"\u03c3","\\sigma",!0),oe(se,le,pe,"\u03c4","\\tau",!0),oe(se,le,pe,"\u03c5","\\upsilon",!0),oe(se,le,pe,"\u03d5","\\phi",!0),oe(se,le,pe,"\u03c7","\\chi",!0),oe(se,le,pe,"\u03c8","\\psi",!0),oe(se,le,pe,"\u03c9","\\omega",!0),oe(se,le,pe,"\u03b5","\\varepsilon",!0),oe(se,le,pe,"\u03d1","\\vartheta",!0),oe(se,le,pe,"\u03d6","\\varpi",!0),oe(se,le,pe,"\u03f1","\\varrho",!0),oe(se,le,pe,"\u03c2","\\varsigma",!0),oe(se,le,pe,"\u03c6","\\varphi",!0),oe(se,le,he,"\u2217","*",!0),oe(se,le,he,"+","+"),oe(se,le,he,"\u2212","-",!0),oe(se,le,he,"\u22c5","\\cdot",!0),oe(se,le,he,"\u2218","\\circ",!0),oe(se,le,he,"\xf7","\\div",!0),oe(se,le,he,"\xb1","\\pm",!0),oe(se,le,he,"\xd7","\\times",!0),oe(se,le,he,"\u2229","\\cap",!0),oe(se,le,he,"\u222a","\\cup",!0),oe(se,le,he,"\u2216","\\setminus",!0),oe(se,le,he,"\u2227","\\land"),oe(se,le,he,"\u2228","\\lor"),oe(se,le,he,"\u2227","\\wedge",!0),oe(se,le,he,"\u2228","\\vee",!0),oe(se,le,xe,"\u221a","\\surd"),oe(se,le,ge,"\u27e8","\\langle",!0),oe(se,le,ge,"\u2223","\\lvert"),oe(se,le,ge,"\u2225","\\lVert"),oe(se,le,me,"?","?"),oe(se,le,me,"!","!"),oe(se,le,me,"\u27e9","\\rangle",!0),oe(se,le,me,"\u2223","\\rvert"),oe(se,le,me,"\u2225","\\rVert"),oe(se,le,be,"=","="),oe(se,le,be,":",":"),oe(se,le,be,"\u2248","\\approx",!0),oe(se,le,be,"\u2245","\\cong",!0),oe(se,le,be,"\u2265","\\ge"),oe(se,le,be,"\u2265","\\geq",!0),oe(se,le,be,"\u2190","\\gets"),oe(se,le,be,">","\\gt",!0),oe(se,le,be,"\u2208","\\in",!0),oe(se,le,be,"\ue020","\\@not"),oe(se,le,be,"\u2282","\\subset",!0),oe(se,le,be,"\u2283","\\supset",!0),oe(se,le,be,"\u2286","\\subseteq",!0),oe(se,le,be,"\u2287","\\supseteq",!0),oe(se,ae,be,"\u2288","\\nsubseteq",!0),oe(se,ae,be,"\u2289","\\nsupseteq",!0),oe(se,le,be,"\u22a8","\\models"),oe(se,le,be,"\u2190","\\leftarrow",!0),oe(se,le,be,"\u2264","\\le"),oe(se,le,be,"\u2264","\\leq",!0),oe(se,le,be,"<","\\lt",!0),oe(se,le,be,"\u2192","\\rightarrow",!0),oe(se,le,be,"\u2192","\\to"),oe(se,ae,be,"\u2271","\\ngeq",!0),oe(se,ae,be,"\u2270","\\nleq",!0),oe(se,le,ye,"\xa0","\\ "),oe(se,le,ye,"\xa0","\\space"),oe(se,le,ye,"\xa0","\\nobreakspace"),oe(ie,le,ye,"\xa0","\\ "),oe(ie,le,ye,"\xa0"," "),oe(ie,le,ye,"\xa0","\\space"),oe(ie,le,ye,"\xa0","\\nobreakspace"),oe(se,le,ye,"","\\nobreak"),oe(se,le,ye,"","\\allowbreak"),oe(se,le,fe,",",","),oe(se,le,fe,";",";"),oe(se,ae,he,"\u22bc","\\barwedge",!0),oe(se,ae,he,"\u22bb","\\veebar",!0),oe(se,le,he,"\u2299","\\odot",!0),oe(se,le,he,"\u2295","\\oplus",!0),oe(se,le,he,"\u2297","\\otimes",!0),oe(se,le,xe,"\u2202","\\partial",!0),oe(se,le,he,"\u2298","\\oslash",!0),oe(se,ae,he,"\u229a","\\circledcirc",!0),oe(se,ae,he,"\u22a1","\\boxdot",!0),oe(se,le,he,"\u25b3","\\bigtriangleup"),oe(se,le,he,"\u25bd","\\bigtriangledown"),oe(se,le,he,"\u2020","\\dagger"),oe(se,le,he,"\u22c4","\\diamond"),oe(se,le,he,"\u22c6","\\star"),oe(se,le,he,"\u25c3","\\triangleleft"),oe(se,le,he,"\u25b9","\\triangleright"),oe(se,le,ge,"{","\\{"),oe(ie,le,xe,"{","\\{"),oe(ie,le,xe,"{","\\textbraceleft"),oe(se,le,me,"}","\\}"),oe(ie,le,xe,"}","\\}"),oe(ie,le,xe,"}","\\textbraceright"),oe(se,le,ge,"{","\\lbrace"),oe(se,le,me,"}","\\rbrace"),oe(se,le,ge,"[","\\lbrack",!0),oe(ie,le,xe,"[","\\lbrack",!0),oe(se,le,me,"]","\\rbrack",!0),oe(ie,le,xe,"]","\\rbrack",!0),oe(se,le,ge,"(","\\lparen",!0),oe(se,le,me,")","\\rparen",!0),oe(ie,le,xe,"<","\\textless",!0),oe(ie,le,xe,">","\\textgreater",!0),oe(se,le,ge,"\u230a","\\lfloor",!0),oe(se,le,me,"\u230b","\\rfloor",!0),oe(se,le,ge,"\u2308","\\lceil",!0),oe(se,le,me,"\u2309","\\rceil",!0),oe(se,le,xe,"\\","\\backslash"),oe(se,le,xe,"\u2223","|"),oe(se,le,xe,"\u2223","\\vert"),oe(ie,le,xe,"|","\\textbar",!0),oe(se,le,xe,"\u2225","\\|"),oe(se,le,xe,"\u2225","\\Vert"),oe(ie,le,xe,"\u2225","\\textbardbl"),oe(ie,le,xe,"~","\\textasciitilde"),oe(ie,le,xe,"\\","\\textbackslash"),oe(ie,le,xe,"^","\\textasciicircum"),oe(se,le,be,"\u2191","\\uparrow",!0),oe(se,le,be,"\u21d1","\\Uparrow",!0),oe(se,le,be,"\u2193","\\downarrow",!0),oe(se,le,be,"\u21d3","\\Downarrow",!0),oe(se,le,be,"\u2195","\\updownarrow",!0),oe(se,le,be,"\u21d5","\\Updownarrow",!0),oe(se,le,de,"\u2210","\\coprod"),oe(se,le,de,"\u22c1","\\bigvee"),oe(se,le,de,"\u22c0","\\bigwedge"),oe(se,le,de,"\u2a04","\\biguplus"),oe(se,le,de,"\u22c2","\\bigcap"),oe(se,le,de,"\u22c3","\\bigcup"),oe(se,le,de,"\u222b","\\int"),oe(se,le,de,"\u222b","\\intop"),oe(se,le,de,"\u222c","\\iint"),oe(se,le,de,"\u222d","\\iiint"),oe(se,le,de,"\u220f","\\prod"),oe(se,le,de,"\u2211","\\sum"),oe(se,le,de,"\u2a02","\\bigotimes"),oe(se,le,de,"\u2a01","\\bigoplus"),oe(se,le,de,"\u2a00","\\bigodot"),oe(se,le,de,"\u222e","\\oint"),oe(se,le,de,"\u222f","\\oiint"),oe(se,le,de,"\u2230","\\oiiint"),oe(se,le,de,"\u2a06","\\bigsqcup"),oe(se,le,de,"\u222b","\\smallint"),oe(ie,le,ue,"\u2026","\\textellipsis"),oe(se,le,ue,"\u2026","\\mathellipsis"),oe(ie,le,ue,"\u2026","\\ldots",!0),oe(se,le,ue,"\u2026","\\ldots",!0),oe(se,le,ue,"\u22ef","\\@cdots",!0),oe(se,le,ue,"\u22f1","\\ddots",!0),oe(se,le,xe,"\u22ee","\\varvdots"),oe(ie,le,xe,"\u22ee","\\varvdots"),oe(se,le,ce,"\u02ca","\\acute"),oe(se,le,ce,"\u02cb","\\grave"),oe(se,le,ce,"\xa8","\\ddot"),oe(se,le,ce,"~","\\tilde"),oe(se,le,ce,"\u02c9","\\bar"),oe(se,le,ce,"\u02d8","\\breve"),oe(se,le,ce,"\u02c7","\\check"),oe(se,le,ce,"^","\\hat"),oe(se,le,ce,"\u20d7","\\vec"),oe(se,le,ce,"\u02d9","\\dot"),oe(se,le,ce,"\u02da","\\mathring"),oe(se,le,pe,"\ue131","\\@imath"),oe(se,le,pe,"\ue237","\\@jmath"),oe(se,le,xe,"\u0131","\u0131"),oe(se,le,xe,"\u0237","\u0237"),oe(ie,le,xe,"\u0131","\\i",!0),oe(ie,le,xe,"\u0237","\\j",!0),oe(ie,le,xe,"\xdf","\\ss",!0),oe(ie,le,xe,"\xe6","\\ae",!0),oe(ie,le,xe,"\u0153","\\oe",!0),oe(ie,le,xe,"\xf8","\\o",!0),oe(ie,le,xe,"\xc6","\\AE",!0),oe(ie,le,xe,"\u0152","\\OE",!0),oe(ie,le,xe,"\xd8","\\O",!0),oe(ie,le,ce,"\u02ca","\\'"),oe(ie,le,ce,"\u02cb","\\`"),oe(ie,le,ce,"\u02c6","\\^"),oe(ie,le,ce,"\u02dc","\\~"),oe(ie,le,ce,"\u02c9","\\="),oe(ie,le,ce,"\u02d8","\\u"),oe(ie,le,ce,"\u02d9","\\."),oe(ie,le,ce,"\xb8","\\c"),oe(ie,le,ce,"\u02da","\\r"),oe(ie,le,ce,"\u02c7","\\v"),oe(ie,le,ce,"\xa8",'\\"'),oe(ie,le,ce,"\u02dd","\\H"),oe(ie,le,ce,"\u25ef","\\textcircled");const we={"--":!0,"---":!0,"``":!0,"''":!0};oe(ie,le,xe,"\u2013","--",!0),oe(ie,le,xe,"\u2013","\\textendash"),oe(ie,le,xe,"\u2014","---",!0),oe(ie,le,xe,"\u2014","\\textemdash"),oe(ie,le,xe,"\u2018","`",!0),oe(ie,le,xe,"\u2018","\\textquoteleft"),oe(ie,le,xe,"\u2019","'",!0),oe(ie,le,xe,"\u2019","\\textquoteright"),oe(ie,le,xe,"\u201c","``",!0),oe(ie,le,xe,"\u201c","\\textquotedblleft"),oe(ie,le,xe,"\u201d","''",!0),oe(ie,le,xe,"\u201d","\\textquotedblright"),oe(se,le,xe,"\xb0","\\degree",!0),oe(ie,le,xe,"\xb0","\\degree"),oe(ie,le,xe,"\xb0","\\textdegree",!0),oe(se,le,xe,"\xa3","\\pounds"),oe(se,le,xe,"\xa3","\\mathsterling",!0),oe(ie,le,xe,"\xa3","\\pounds"),oe(ie,le,xe,"\xa3","\\textsterling",!0),oe(se,ae,xe,"\u2720","\\maltese"),oe(ie,ae,xe,"\u2720","\\maltese");const ve='0123456789/@."';for(let e=0;e<14;e++){const t=ve.charAt(e);oe(se,le,xe,t,t)}const ke='0123456789!@*()-=+";:?/.,';for(let e=0;e<25;e++){const t=ke.charAt(e);oe(ie,le,xe,t,t)}const ze="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";for(let e=0;e<52;e++){const t=ze.charAt(e);oe(se,le,pe,t,t),oe(ie,le,xe,t,t)}let Se;oe(se,ae,xe,"C","\u2102"),oe(ie,ae,xe,"C","\u2102"),oe(se,ae,xe,"H","\u210d"),oe(ie,ae,xe,"H","\u210d"),oe(se,ae,xe,"N","\u2115"),oe(ie,ae,xe,"N","\u2115"),oe(se,ae,xe,"P","\u2119"),oe(ie,ae,xe,"P","\u2119"),oe(se,ae,xe,"Q","\u211a"),oe(ie,ae,xe,"Q","\u211a"),oe(se,ae,xe,"R","\u211d"),oe(ie,ae,xe,"R","\u211d"),oe(se,ae,xe,"Z","\u2124"),oe(ie,ae,xe,"Z","\u2124"),oe(se,le,pe,"h","\u210e"),oe(ie,le,pe,"h","\u210e");for(let e=0;e<52;e++){const t=ze.charAt(e);Se=String.fromCharCode(55349,56320+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56372+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56424+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56580+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56684+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56736+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56788+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56840+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56944+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),e<26&&(Se=String.fromCharCode(55349,56632+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,56476+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se))}Se=String.fromCharCode(55349,56668),oe(se,le,pe,"k",Se),oe(ie,le,xe,"k",Se);for(let e=0;e<10;e++){const t=e.toString();Se=String.fromCharCode(55349,57294+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,57314+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,57324+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se),Se=String.fromCharCode(55349,57334+e),oe(se,le,pe,t,Se),oe(ie,le,xe,t,Se)}const Me="\xd0\xde\xfe";for(let e=0;e<3;e++){const t=Me.charAt(e);oe(se,le,pe,t,t),oe(ie,le,xe,t,t)}const Ae={mathClass:"mathbf",textClass:"textbf",font:"Main-Bold"},Te={mathClass:"mathnormal",textClass:"textit",font:"Math-Italic"},Ce={mathClass:"boldsymbol",textClass:"boldsymbol",font:"Main-BoldItalic"},Be={mathClass:"",textClass:"",font:""},qe={mathClass:"mathfrak",textClass:"textfrak",font:"Fraktur-Regular"},Ie={mathClass:"mathbb",textClass:"textbb",font:"AMS-Regular"},Re={mathClass:"mathboldfrak",textClass:"textboldfrak",font:"Fraktur-Regular"},Oe={mathClass:"mathsf",textClass:"textsf",font:"SansSerif-Regular"},Ee={mathClass:"mathboldsf",textClass:"textboldsf",font:"SansSerif-Bold"},He={mathClass:"mathitsf",textClass:"textitsf",font:"SansSerif-Italic"},Ne={mathClass:"mathtt",textClass:"texttt",font:"Typewriter-Regular"},De=[Ae,Ae,Te,Te,Ce,Ce,{mathClass:"mathscr",textClass:"textscr",font:"Script-Regular"},Be,Be,Be,qe,qe,Ie,Ie,Re,Re,Oe,Oe,Ee,Ee,He,He,Be,Be,Ne,Ne],Le=[Ae,Be,Oe,Ee,Ne];function Fe(e){const t=e.strict,r=e.errorCode,o=e.errorMsg,s=e.token,i=e.report;let l=t;if("function"==typeof t)if(i)l=t(r,o,s);else try{l=t(r,o,s)}catch(e){l="error"}switch(l){case!0:case"error":if(i)throw new n("LaTeX-incompatible input and strict mode is set to 'error': "+o+" ["+r+"]",s);return!0;case!1:case"ignore":if(!i)return!1;break;default:if("undefined"!=typeof console&&console.warn("LaTeX-incompatible input and strict mode is set to 'warn': "+o+" ["+r+"]"),!i)return!1}}const Pe=function(e,t,r){if(ne[r][e]){const t=ne[r][e].replace;t&&(e=t)}return{value:e,metrics:ee(e,t,r)}},Ve=function(e,t,r,n,o){const s=Pe(e,t,r),i=s.metrics;let l;if(e=s.value,i){let t=i.italic;("text"===r||n&&"mathit"===n.font)&&(t=0),l=new W(e,i.height,i.depth,t,i.skew,i.width,o)}else Fe({strict:n.strict,errorCode:"symbolNotInFont",errorMsg:"No character metrics for '"+e+"' in style '"+t+"' and mode '"+r+"'",report:!0}),l=new W(e,0,0,0,0,0,o);l.maxFontSize=n.sizeMultiplier,n.style.isTight()&&l.classes.push("mtight");const a=n.getColor();return a&&(l.style.color=a),l},Ge=function(e,t,r,n){return void 0===n&&(n=[]),"boldsymbol"===r.font&&Pe(e,"Main-Bold",t).metrics?Ve(e,"Main-Bold",t,r,n.concat(["mathbf"])):"\\"===e||"main"===ne[t][e].font?Ve(e,"Main-Regular",t,r,n):Ve(e,"AMS-Regular",t,r,n.concat(["amsrm"]))},je=function(e,t){const r="mathord"===e.type?"mathord":"textord",o=e.mode,s=e.text,i=["mord"],l=t.font,a=t.fontFamily,c=t.fontWeight,h=t.fontShape,m="math"===o||"text"===o&&!!l,u=m?l:a;let p="",d="";if(55349===s.charCodeAt(0)){const e=(e=>{const t=1024*(e.charCodeAt(0)-55296)+(e.charCodeAt(1)-56320)+65536;if(119808<=t&&t<120484){const e=Math.floor((t-119808)/26);return De[e]}if(120782<=t&&t<=120831){const e=Math.floor((t-120782)/10);return Le[e]}if(120485===t||120486===t)return De[0];if(120486<t&&t<120782)return Be;throw new n("Unsupported character: "+e)})(s);p=e.font,d=e[o+"Class"]}if(p)return Ve(s,p,o,t,i.concat(d));if(u){let e,n;if("boldsymbol"===u){const t=function(e,t,r){return"textord"!==r&&Pe(e,"Math-BoldItalic",t).metrics?{fontName:"Math-BoldItalic",fontClass:"boldsymbol"}:{fontName:"Main-Bold",fontClass:"mathbf"}}(s,o,r);e=t.fontName,n=[t.fontClass]}else m?(e=tt[l].fontName,n=[l]):(e=et(a,c,h),n=[a,c,h]);if(Pe(s,e,o).metrics)return Ve(s,e,o,t,i.concat(n));if(Object.prototype.hasOwnProperty.call(we,s)&&"Typewriter"===e.slice(0,10)){const r=[];for(let l=0;l<s.length;l++)r.push(Ve(s[l],e,o,t,i.concat(n)));return Ze(r)}}if("mathord"===r)return Ve(s,"Math-Italic",o,t,i.concat(["mathnormal"]));if("textord"===r){const e=ne[o][s]&&ne[o][s].font;if("ams"===e){const e=et("amsrm",c,h);return Ve(s,e,o,t,i.concat("amsrm",c,h))}if("main"!==e&&e){const r=et(e,c,h);return Ve(s,r,o,t,i.concat(r,c,h))}{const e=et("textrm",c,h);return Ve(s,e,o,t,i.concat(c,h))}}throw new Error("unexpected type: "+r+" in makeOrd")},Ue=(e,t)=>{if(D(e.classes)!==D(t.classes)||e.skew!==t.skew||e.maxFontSize!==t.maxFontSize||0!==e.italic&&e.hasClass("mathnormal"))return!1;if(1===e.classes.length){const t=e.classes[0];if("mbin"===t||"mord"===t)return!1}for(const r of Object.keys(e.style))if(e.style[r]!==t.style[r])return!1;for(const r of Object.keys(t.style))if(e.style[r]!==t.style[r])return!1;return!0},Ye=e=>{for(let t=0;t<e.length-1;t++){const r=e[t],n=e[t+1];r instanceof W&&n instanceof W&&Ue(r,n)&&(r.text+=n.text,r.height=Math.max(r.height,n.height),r.depth=Math.max(r.depth,n.depth),r.italic=n.italic,e.splice(t+1,1),t--)}return e},Xe=function(e){let t=0,r=0,n=0;for(let o=0;o<e.children.length;o++){const s=e.children[o];s.height>t&&(t=s.height),s.depth>r&&(r=s.depth),s.maxFontSize>n&&(n=s.maxFontSize)}e.height=t,e.depth=r,e.maxFontSize=n},We=function(e,t,r,n){const o=new j(e,t,r,n);return Xe(o),o},_e=(e,t,r,n)=>new j(e,t,r,n),$e=function(e,t,r){const n=We([e],[],t);return n.height=Math.max(r||t.fontMetrics().defaultRuleThickness,t.minRuleThickness),n.style.borderBottomWidth=N(n.height),n.maxFontSize=1,n},Ze=function(e){const t=new I(e);return Xe(t),t},Ke=function(e,t){return e instanceof I?We([],[e],t):e},Je=function(e,t){const r=function(e){if("individualShift"===e.positionType){const t=e.children,r=[t[0]],n=-t[0].shift-t[0].elem.depth;let o=n;for(let e=1;e<t.length;e++){const n=-t[e].shift-o-t[e].elem.depth,s=n-(t[e-1].elem.height+t[e-1].elem.depth);o+=n,r.push({type:"kern",size:s}),r.push(t[e])}return{children:r,depth:n}}let t;if("top"===e.positionType){let r=e.positionData;for(let t=0;t<e.children.length;t++){const n=e.children[t];r-="kern"===n.type?n.size:n.elem.height+n.elem.depth}t=r}else if("bottom"===e.positionType)t=-e.positionData;else{const r=e.children[0];if("elem"!==r.type)throw new Error('First child must have type "elem".');if("shift"===e.positionType)t=-r.elem.depth-e.positionData;else{if("firstBaseline"!==e.positionType)throw new Error("Invalid positionType "+e.positionType+".");t=-r.elem.depth}}return{children:e.children,depth:t}}(e),n=r.children,o=r.depth;let s=0;for(let e=0;e<n.length;e++){const t=n[e];if("elem"===t.type){const e=t.elem;s=Math.max(s,e.maxFontSize,e.height)}}s+=2;const i=We(["pstrut"],[]);i.style.height=N(s);const l=[];let a=o,c=o,h=o;for(let e=0;e<n.length;e++){const t=n[e];if("kern"===t.type)h+=t.size;else{const e=t.elem,r=t.wrapperClasses||[],n=t.wrapperStyle||{},o=We(r,[i,e],void 0,n);o.style.top=N(-s-h-e.depth),t.marginLeft&&(o.style.marginLeft=t.marginLeft),t.marginRight&&(o.style.marginRight=t.marginRight),l.push(o),h+=e.height+e.depth}a=Math.min(a,h),c=Math.max(c,h)}const m=We(["vlist"],l);let u;if(m.style.height=N(c),a<0){const e=We([],[]),t=We(["vlist"],[e]);t.style.height=N(-a);const r=We(["vlist-s"],[new W("\u200b")]);u=[We(["vlist-r"],[m,r]),We(["vlist-r"],[t])]}else u=[We(["vlist-r"],[m])];const p=We(["vlist-t"],u);return 2===u.length&&p.classes.push("vlist-t2"),p.height=c,p.depth=-a,p},Qe=(e,t)=>{const r=We(["mspace"],[],t),n=H(e,t);return r.style.marginRight=N(n),r},et=(e,t,r)=>{let n,o;switch(e){case"amsrm":n="AMS";break;case"textrm":n="Main";break;case"textsf":n="SansSerif";break;case"texttt":n="Typewriter";break;default:n=e}return o="textbf"===t&&"textit"===r?"BoldItalic":"textbf"===t?"Bold":"textit"===r?"Italic":"Regular",n+"-"+o},tt={mathbf:{variant:"bold",fontName:"Main-Bold"},mathrm:{variant:"normal",fontName:"Main-Regular"},textit:{variant:"italic",fontName:"Main-Italic"},mathit:{variant:"italic",fontName:"Main-Italic"},mathnormal:{variant:"italic",fontName:"Math-Italic"},mathsfit:{variant:"sans-serif-italic",fontName:"SansSerif-Italic"},mathbb:{variant:"double-struck",fontName:"AMS-Regular"},mathcal:{variant:"script",fontName:"Caligraphic-Regular"},mathfrak:{variant:"fraktur",fontName:"Fraktur-Regular"},mathscr:{variant:"script",fontName:"Script-Regular"},mathsf:{variant:"sans-serif",fontName:"SansSerif-Regular"},mathtt:{variant:"monospace",fontName:"Typewriter-Regular"}},rt={vec:["vec",.471,.714],oiintSize1:["oiintSize1",.957,.499],oiintSize2:["oiintSize2",1.472,.659],oiiintSize1:["oiiintSize1",1.304,.499],oiiintSize2:["oiiintSize2",1.98,.659]},nt=function(e,t){const r=rt[e],n=r[0],o=r[1],s=r[2],i=new $(n),l=new _([i],{width:N(o),height:N(s),style:"width:"+N(o),viewBox:"0 0 "+1e3*o+" "+1e3*s,preserveAspectRatio:"xMinYMin"}),a=_e(["katex-overlay"],[l],t);return a.height=s,a.style.height=N(s),a.style.width=N(o),a},ot={number:3,unit:"mu"},st={number:4,unit:"mu"},it={number:5,unit:"mu"},lt={mord:{mop:ot,mbin:st,mrel:it,minner:ot},mop:{mord:ot,mop:ot,mrel:it,minner:ot},mbin:{mord:st,mop:st,mopen:st,minner:st},mrel:{mord:it,mop:it,mopen:it,minner:it},mopen:{},mclose:{mop:ot,mbin:st,mrel:it,minner:ot},mpunct:{mord:ot,mop:ot,mrel:it,mopen:ot,mclose:ot,mpunct:ot,minner:ot},minner:{mord:ot,mop:ot,mbin:st,mrel:it,mopen:ot,mpunct:ot,minner:ot}},at={mord:{mop:ot},mop:{mord:ot,mop:ot},mbin:{},mrel:{},mopen:{},mclose:{mop:ot},mpunct:{},minner:{mop:ot}},ct={},ht={},mt={};function ut(e){const t=e.type,r=e.names,n=e.htmlBuilder,o=e.mathmlBuilder;for(let t=0;t<r.length;++t)ct[r[t]]=e;t&&(n&&(ht[t]=n),o&&(mt[t]=o))}function pt(e){let t=e.type,r=e.htmlBuilder,n=e.mathmlBuilder;r&&(ht[t]=r),n&&(mt[t]=n)}const dt=function(e){return"ordgroup"===e.type&&1===e.body.length?e.body[0]:e},gt=function(e){return"ordgroup"===e.type?e.body:[e]},ft=new Set(["leftmost","mbin","mopen","mrel","mop","mpunct"]),bt=new Set(["rightmost","mrel","mclose","mpunct"]),yt={display:S.DISPLAY,text:S.TEXT,script:S.SCRIPT,scriptscript:S.SCRIPTSCRIPT},xt={mord:"mord",mop:"mop",mbin:"mbin",mrel:"mrel",mopen:"mopen",mclose:"mclose",mpunct:"mpunct",minner:"minner"},wt=function(e,t,r,n){void 0===n&&(n=[null,null]);const o=[];for(let r=0;r<e.length;r++){const n=At(e[r],t);if(n instanceof I){const e=n.children;o.push(...e)}else o.push(n)}if(Ye(o),!r)return o;let s=t;if(1===e.length){const r=e[0];"sizing"===r.type?s=t.havingSize(r.size):"styling"===r.type&&(s=t.havingStyle(yt[r.style]))}const i=We([n[0]||"leftmost"],[],t),l=We([n[1]||"rightmost"],[],t),a="root"===r;return vt(o,(e,t)=>{const r=t.classes[0],n=e.classes[0];"mbin"===r&&bt.has(n)?t.classes[0]="mord":"mbin"===n&&ft.has(r)&&(e.classes[0]="mord")},{node:i},l,a),vt(o,(e,t)=>{var r,n;const o=St(t),i=St(e),l=o&&i?e.hasClass("mtight")?null==(r=at[o])?void 0:r[i]:null==(n=lt[o])?void 0:n[i]:null;if(l)return Qe(l,s)},{node:i},l,a),o},vt=function(e,t,r,n,o){n&&e.push(n);let s=0;for(;s<e.length;s++){const n=e[s],i=kt(n);if(i){vt(i.children,t,r,null,o);continue}const l=!n.hasClass("mspace");if(l){const o=t(n,r.node);o&&(r.insertAfter?r.insertAfter(o):(e.unshift(o),s++))}l?r.node=n:o&&n.hasClass("katex-newline")&&(r.node=We(["leftmost"])),r.insertAfter=(t=>r=>{e.splice(t+1,0,r),s++})(s)}n&&e.pop()},kt=function(e){return e instanceof I||e instanceof U||e instanceof j&&e.hasClass("enclosing")?e:null},zt=function(e,t){const r=kt(e);if(r){const e=r.children;if(e.length){if("right"===t)return zt(e[e.length-1],"right");if("left"===t)return zt(e[0],"left")}}return e},St=function(e,t){if(!e)return null;t&&(e=zt(e,t));const r=e.classes[0];return xt[r]||null},Mt=function(e,t){const r=["nulldelimiter"].concat(e.baseSizingClasses());return We(t.concat(r))},At=function(e,t,r){if(!e)return We();if(ht[e.type]){let n=ht[e.type](e,t);if(r&&t.size!==r.size){n=We(t.sizingClasses(r),[n],t);const e=t.sizeMultiplier/r.sizeMultiplier;n.height*=e,n.depth*=e}return n}throw new n("Got group of unknown type: '"+e.type+"'")};function Tt(e,t){const r=We(["katex-base"],e,t),n=We(["katex-strut"]);return n.style.height=N(r.height+r.depth),r.depth&&(n.style.verticalAlign=N(-r.depth)),r.children.unshift(n),r}function Ct(e,t){let r=null;1===e.length&&"tag"===e[0].type&&(r=e[0].tag,e=e[0].body);const n=wt(e,t,"root");let o;2===n.length&&n[1].hasClass("katex-tag")&&(o=n.pop());const s=[];let i,l=[];for(let e=0;e<n.length;e++)if(l.push(n[e]),n[e].hasClass("mbin")||n[e].hasClass("mrel")||n[e].hasClass("allowbreak")){let r=!1;for(;e<n.length-1&&n[e+1].hasClass("mspace")&&!n[e+1].hasClass("katex-newline");)e++,l.push(n[e]),n[e].hasClass("nobreak")&&(r=!0);r||(s.push(Tt(l,t)),l=[])}else n[e].hasClass("katex-newline")&&(l.pop(),l.length>0&&(s.push(Tt(l,t)),l=[]),s.push(n[e]));l.length>0&&s.push(Tt(l,t)),r?(i=Tt(wt(r,t,!0),t),i.classes=["katex-tag"],s.push(i)):o&&s.push(o);const a=We(["katex-html"],s);if(a.setAttribute("aria-hidden","true"),i){const e=i.children[0];e.style.height=N(a.height+a.depth),a.depth&&(e.style.verticalAlign=N(-a.depth))}return a}function Bt(e){return new I(e)}class qt{constructor(e,t,r){this.type=void 0,this.attributes=void 0,this.children=void 0,this.classes=void 0,this.type=e,this.attributes={},this.children=t||[],this.classes=r||[]}setAttribute(e,t){this.attributes[e]=t}getAttribute(e){return this.attributes[e]}toNode(){const e=document.createElementNS("http://www.w3.org/1998/Math/MathML",this.type);for(const t of Object.entries(this.attributes)){const r=t[0],n=t[1];e.setAttribute(r,n)}this.classes.length>0&&(e.className=D(this.classes));for(let t=0;t<this.children.length;t++)if(this.children[t]instanceof It&&this.children[t+1]instanceof It){let r=this.children[t].toText()+this.children[++t].toText();for(;this.children[t+1]instanceof It;)r+=this.children[++t].toText();e.appendChild(new It(r).toNode())}else e.appendChild(this.children[t].toNode());return e}toMarkup(){let e="<"+this.type;for(const t of Object.entries(this.attributes)){const r=t[0],n=t[1];e+=" "+r+'="',e+=a(n),e+='"'}this.classes.length>0&&(e+=' class ="'+a(D(this.classes))+'"'),e+=">";for(let t=0;t<this.children.length;t++)e+=this.children[t].toMarkup();return e+="</"+this.type+">",e}toText(){return this.children.map(e=>e.toText()).join("")}}class It{constructor(e){this.text=void 0,this.text=e}toNode(){return document.createTextNode(this.text)}toMarkup(){return a(this.toText())}toText(){return this.text}}class Rt{constructor(e){this.width=void 0,this.character=void 0,this.width=e,this.character=e>=.05555&&e<=.05556?"\u200a":e>=.1666&&e<=.1667?"\u2009":e>=.2222&&e<=.2223?"\u2005":e>=.2777&&e<=.2778?"\u2005\u200a":e>=-.05556&&e<=-.05555?"\u200a\u2063":e>=-.1667&&e<=-.1666?"\u2009\u2063":e>=-.2223&&e<=-.2222?"\u205f\u2063":e>=-.2778&&e<=-.2777?"\u2005\u2063":null}toNode(){if(this.character)return document.createTextNode(this.character);{const e=document.createElementNS("http://www.w3.org/1998/Math/MathML","mspace");return e.setAttribute("width",N(this.width)),e}}toMarkup(){return this.character?"<mtext>"+this.character+"</mtext>":'<mspace width="'+N(this.width)+'"/>'}toText(){return this.character?this.character:" "}}const Ot=new Set(["\\imath","\\jmath"]),Et=new Set(["mrow","mtable"]),Ht=function(e,t,r){var n,o;return ne[t][e]&&ne[t][e].replace&&55349!==e.charCodeAt(0)&&(!Object.prototype.hasOwnProperty.call(we,e)||"tt"!==(null==r||null==(n=r.fontFamily)?void 0:n.slice(4,6))&&"tt"!==(null==r||null==(o=r.font)?void 0:o.slice(4,6)))&&(e=ne[t][e].replace),new It(e)},Nt=function(e){return 1===e.length?e[0]:new qt("mrow",e)},Dt={mathit:"italic",boldsymbol:e=>"textord"===e.type?"bold":"bold-italic",mathbf:"bold",mathbb:"double-struck",mathsfit:"sans-serif-italic",mathfrak:"fraktur",mathscr:"script",mathcal:"script",mathsf:"sans-serif",mathtt:"monospace"},Lt=(e,t)=>{if("text"===e.mode){if("texttt"===t.fontFamily)return"monospace";if("textsf"===t.fontFamily)return"textit"===t.fontShape&&"textbf"===t.fontWeight?"sans-serif-bold-italic":"textit"===t.fontShape?"sans-serif-italic":"textbf"===t.fontWeight?"bold-sans-serif":"sans-serif";if("textit"===t.fontShape&&"textbf"===t.fontWeight)return"bold-italic";if("textit"===t.fontShape)return"italic";if("textbf"===t.fontWeight)return"bold"}const r=t.font;if(!r||"mathnormal"===r)return null;const n=e.mode,o=Dt[r];if(o)return"function"==typeof o?o(e):o;let s=e.text;if(Ot.has(s))return null;if(ne[n][s]){const e=ne[n][s].replace;e&&(s=e)}return ee(s,tt[r].fontName,n)?tt[r].variant:null};function Ft(e){if(!e)return!1;if("mi"===e.type&&1===e.children.length){const t=e.children[0];return t instanceof It&&"."===t.text}if("mo"===e.type&&1===e.children.length&&"true"===e.getAttribute("separator")&&"0em"===e.getAttribute("lspace")&&"0em"===e.getAttribute("rspace")){const t=e.children[0];return t instanceof It&&","===t.text}return!1}const Pt=function(e,t,r){if(1===e.length){const n=Gt(e[0],t);return r&&n instanceof qt&&"mo"===n.type&&(n.setAttribute("lspace","0em"),n.setAttribute("rspace","0em")),[n]}const n=[];let o;for(let r=0;r<e.length;r++){const s=Gt(e[r],t);if(s instanceof qt&&o instanceof qt){if("mtext"===s.type&&"mtext"===o.type&&s.getAttribute("mathvariant")===o.getAttribute("mathvariant")){o.children.push(...s.children);continue}if("mn"===s.type&&"mn"===o.type){o.children.push(...s.children);continue}if(Ft(s)&&"mn"===o.type){o.children.push(...s.children);continue}if("mn"===s.type&&Ft(o))s.children=[...o.children,...s.children],n.pop();else if(("msup"===s.type||"msub"===s.type)&&s.children.length>=1&&("mn"===o.type||Ft(o))){const e=s.children[0];e instanceof qt&&"mn"===e.type&&(e.children=[...o.children,...e.children],n.pop())}else if("mi"===o.type&&1===o.children.length){const e=o.children[0];if(e instanceof It&&"\u0338"===e.text&&("mo"===s.type||"mi"===s.type||"mn"===s.type)){const e=s.children[0];e instanceof It&&e.text.length>0&&(e.text=e.text.slice(0,1)+"\u0338"+e.text.slice(1),n.pop())}}}n.push(s),o=s}return n},Vt=function(e,t,r){return Nt(Pt(e,t,r))},Gt=function(e,t){if(!e)return new qt("mrow");if(mt[e.type])return mt[e.type](e,t);throw new n("Got group of unknown type: '"+e.type+"'")};function jt(e,t,r,n,o){const s=Pt(e,r);let i;i=1===s.length&&s[0]instanceof qt&&Et.has(s[0].type)?s[0]:new qt("mrow",s);const l=new qt("annotation",[new It(t)]);l.setAttribute("encoding","application/x-tex");const a=new qt("semantics",[i,l]),c=new qt("math",[a]);c.setAttribute("xmlns","http://www.w3.org/1998/Math/MathML"),n&&c.setAttribute("display","block");return We([o?"katex":"katex-mathml"],[c])}const Ut=[[1,1,1],[2,1,1],[3,1,1],[4,2,1],[5,2,1],[6,3,1],[7,4,2],[8,6,3],[9,7,6],[10,8,7],[11,10,9]],Yt=[.5,.6,.7,.8,.9,1,1.2,1.44,1.728,2.074,2.488],Xt=function(e,t){return t.size<2?e:Ut[e-1][t.size-1]};class Wt{constructor(e){this.style=void 0,this.color=void 0,this.size=void 0,this.textSize=void 0,this.phantom=void 0,this.font=void 0,this.fontFamily=void 0,this.fontWeight=void 0,this.fontShape=void 0,this.sizeMultiplier=void 0,this.maxSize=void 0,this.minRuleThickness=void 0,this._fontMetrics=void 0,this.strict=void 0,this.style=e.style,this.color=e.color,this.size=e.size||Wt.BASESIZE,this.textSize=e.textSize||this.size,this.phantom=!!e.phantom,this.font=e.font||"",this.fontFamily=e.fontFamily||"",this.fontWeight=e.fontWeight||"",this.fontShape=e.fontShape||"",this.sizeMultiplier=Yt[this.size-1],this.maxSize=e.maxSize,this.minRuleThickness=e.minRuleThickness,this.strict=e.strict,this._fontMetrics=void 0}extend(e){const t={style:this.style,size:this.size,textSize:this.textSize,color:this.color,phantom:this.phantom,font:this.font,fontFamily:this.fontFamily,fontWeight:this.fontWeight,fontShape:this.fontShape,maxSize:this.maxSize,minRuleThickness:this.minRuleThickness,strict:this.strict};return Object.assign(t,e),new Wt(t)}havingStyle(e){return this.style===e?this:this.extend({style:e,size:Xt(this.textSize,e)})}havingCrampedStyle(){return this.havingStyle(this.style.cramp())}havingSize(e){return this.size===e&&this.textSize===e?this:this.extend({style:this.style.text(),size:e,textSize:e,sizeMultiplier:Yt[e-1]})}havingBaseStyle(e){e=e||this.style.text();const t=Xt(Wt.BASESIZE,e);return this.size===t&&this.textSize===Wt.BASESIZE&&this.style===e?this:this.extend({style:e,size:t})}havingBaseSizing(){let e;switch(this.style.id){case 4:case 5:e=3;break;case 6:case 7:e=1;break;default:e=6}return this.extend({style:this.style.text(),size:e})}withColor(e){return this.extend({color:e})}withPhantom(){return this.extend({phantom:!0})}withFont(e){return this.extend({font:e})}withTextFontFamily(e){return this.extend({fontFamily:e,font:""})}withTextFontWeight(e){return this.extend({fontWeight:e,font:""})}withTextFontShape(e){return this.extend({fontShape:e,font:""})}sizingClasses(e){return e.size!==this.size?["katex-sizing","reset-size"+e.size,"size"+this.size]:[]}baseSizingClasses(){return this.size!==Wt.BASESIZE?["katex-sizing","reset-size"+this.size,"size"+Wt.BASESIZE]:[]}fontMetrics(){return this._fontMetrics||(this._fontMetrics=function(e){let t;if(t=e>=5?0:e>=3?1:2,!te[t]){const e=te[t]={cssEmPerMu:J.quad[t]/18};for(const r of Object.keys(J))e[r]=J[r][t]}return te[t]}(this.size)),this._fontMetrics}getColor(){return this.phantom?"transparent":this.color}}Wt.BASESIZE=6;var _t=Wt;const $t=e=>new _t({style:e.displayMode?S.DISPLAY:S.TEXT,maxSize:e.maxSize,minRuleThickness:e.minRuleThickness,strict:e.strict}),Zt=function(e,t){if(t.displayMode){const r=["katex-display"];t.leqno&&r.push("leqno"),t.fleqn&&r.push("fleqn"),e=We(r,[e])}return e},Kt=function(e,t,r){const n=$t(r);let o;if("mathml"===r.output)return jt(e,t,n,r.displayMode,!0);if("html"===r.output){const t=Ct(e,n);o=We(["katex"],[t])}else{const s=jt(e,t,n,r.displayMode,!1),i=Ct(e,n);o=We(["katex"],[s,i])}return Zt(o,r)};const Jt={widehat:"^",widecheck:"\u02c7",widetilde:"~",utilde:"~",overleftarrow:"\u2190",underleftarrow:"\u2190",xleftarrow:"\u2190",overrightarrow:"\u2192",underrightarrow:"\u2192",xrightarrow:"\u2192",underbrace:"\u23df",overbrace:"\u23de",underbracket:"\u23b5",overbracket:"\u23b4",overgroup:"\u23e0",undergroup:"\u23e1",overleftrightarrow:"\u2194",underleftrightarrow:"\u2194",xleftrightarrow:"\u2194",Overrightarrow:"\u21d2",xRightarrow:"\u21d2",overleftharpoon:"\u21bc",xleftharpoonup:"\u21bc",overrightharpoon:"\u21c0",xrightharpoonup:"\u21c0",xLeftarrow:"\u21d0",xLeftrightarrow:"\u21d4",xhookleftarrow:"\u21a9",xhookrightarrow:"\u21aa",xmapsto:"\u21a6",xrightharpoondown:"\u21c1",xleftharpoondown:"\u21bd",xrightleftharpoons:"\u21cc",xleftrightharpoons:"\u21cb",xtwoheadleftarrow:"\u219e",xtwoheadrightarrow:"\u21a0",xlongequal:"=",xtofrom:"\u21c4",xrightleftarrows:"\u21c4",xrightequilibrium:"\u21cc",xleftequilibrium:"\u21cb","\\cdrightarrow":"\u2192","\\cdleftarrow":"\u2190","\\cdlongequal":"="},Qt=function(e){const t=new qt("mo",[new It(Jt[e.replace(/^\\/,"")])]);return t.setAttribute("stretchy","true"),t},er={overrightarrow:[["rightarrow"],.888,522,"xMaxYMin"],overleftarrow:[["leftarrow"],.888,522,"xMinYMin"],underrightarrow:[["rightarrow"],.888,522,"xMaxYMin"],underleftarrow:[["leftarrow"],.888,522,"xMinYMin"],xrightarrow:[["rightarrow"],1.469,522,"xMaxYMin"],"\\cdrightarrow":[["rightarrow"],3,522,"xMaxYMin"],xleftarrow:[["leftarrow"],1.469,522,"xMinYMin"],"\\cdleftarrow":[["leftarrow"],3,522,"xMinYMin"],Overrightarrow:[["doublerightarrow"],.888,560,"xMaxYMin"],xRightarrow:[["doublerightarrow"],1.526,560,"xMaxYMin"],xLeftarrow:[["doubleleftarrow"],1.526,560,"xMinYMin"],overleftharpoon:[["leftharpoon"],.888,522,"xMinYMin"],xleftharpoonup:[["leftharpoon"],.888,522,"xMinYMin"],xleftharpoondown:[["leftharpoondown"],.888,522,"xMinYMin"],overrightharpoon:[["rightharpoon"],.888,522,"xMaxYMin"],xrightharpoonup:[["rightharpoon"],.888,522,"xMaxYMin"],xrightharpoondown:[["rightharpoondown"],.888,522,"xMaxYMin"],xlongequal:[["longequal"],.888,334,"xMinYMin"],"\\cdlongequal":[["longequal"],3,334,"xMinYMin"],xtwoheadleftarrow:[["twoheadleftarrow"],.888,334,"xMinYMin"],xtwoheadrightarrow:[["twoheadrightarrow"],.888,334,"xMaxYMin"],overleftrightarrow:[["leftarrow","rightarrow"],.888,522],overbrace:[["leftbrace","midbrace","rightbrace"],1.6,548],underbrace:[["leftbraceunder","midbraceunder","rightbraceunder"],1.6,548],underleftrightarrow:[["leftarrow","rightarrow"],.888,522],xleftrightarrow:[["leftarrow","rightarrow"],1.75,522],xLeftrightarrow:[["doubleleftarrow","doublerightarrow"],1.75,560],xrightleftharpoons:[["leftharpoondownplus","rightharpoonplus"],1.75,716],xleftrightharpoons:[["leftharpoonplus","rightharpoondownplus"],1.75,716],xhookleftarrow:[["leftarrow","righthook"],1.08,522],xhookrightarrow:[["lefthook","rightarrow"],1.08,522],overlinesegment:[["leftlinesegment","rightlinesegment"],.888,522],underlinesegment:[["leftlinesegment","rightlinesegment"],.888,522],overbracket:[["leftbracketover","rightbracketover"],1.6,440],underbracket:[["leftbracketunder","rightbracketunder"],1.6,410],overgroup:[["leftgroup","rightgroup"],.888,342],undergroup:[["leftgroupunder","rightgroupunder"],.888,342],xmapsto:[["leftmapsto","rightarrow"],1.5,522],xtofrom:[["leftToFrom","rightToFrom"],1.75,528],xrightleftarrows:[["baraboveleftarrow","rightarrowabovebar"],1.75,901],xrightequilibrium:[["baraboveshortleftharpoon","rightharpoonaboveshortbar"],1.75,716],xleftequilibrium:[["shortbaraboveleftharpoon","shortrightharpoonabovebar"],1.75,716]},tr=new Set(["widehat","widecheck","widetilde","utilde"]),rr=function(e,t){const r=function(){let r=4e5;const n=e.label.slice(1);if(tr.has(n)&&"base"in e){const o="ordgroup"===e.base.type?e.base.body.length:1;let s,i,l;if(o>5)"widehat"===n||"widecheck"===n?(s=420,r=2364,l=.42,i=n+"4"):(s=312,r=2340,l=.34,i="tilde4");else{const e=[1,1,2,2,3,3][o];"widehat"===n||"widecheck"===n?(r=[0,1062,2364,2364,2364][e],s=[0,239,300,360,420][e],l=[0,.24,.3,.3,.36,.42][e],i=n+e):(r=[0,600,1033,2339,2340][e],s=[0,260,286,306,312][e],l=[0,.26,.286,.3,.306,.34][e],i="tilde"+e)}const a=new $(i),c=new _([a],{width:"100%",height:N(l),viewBox:"0 0 "+r+" "+s,preserveAspectRatio:"none"});return{span:_e([],[c],t),minWidth:0,height:l}}{const e=[],o=er[n];if(!o)throw new Error('No SVG data for "'+n+'".');const s=o[0],i=o[1],l=o[2],a=l/1e3,c=s.length;let h,m;if(1===c){if(4!==o.length)throw new Error('Expected 4-tuple for single-path SVG data "'+n+'".');h=["hide-tail"],m=[o[3]]}else if(2===c)h=["halfarrow-left","halfarrow-right"],m=["xMinYMin","xMaxYMin"];else{if(3!==c)throw new Error("Correct katexImagesData or update code here to support\n                    "+c+" children.");h=["brace-left","brace-center","brace-right"],m=["xMinYMin","xMidYMin","xMaxYMin"]}for(let n=0;n<c;n++){const o=new $(s[n]),u=new _([o],{width:"400em",height:N(a),viewBox:"0 0 "+r+" "+l,preserveAspectRatio:m[n]+" slice"}),p=_e([h[n]],[u],t);if(1===c)return{span:p,minWidth:i,height:a};p.style.height=N(a),e.push(p)}return{span:We(["katex-stretchy"],e,t),minWidth:i,height:a}}}(),n=r.span,o=r.minWidth,s=r.height;return n.height=s,n.style.height=N(s),o>0&&(n.style.minWidth=N(o)),n},nr=new Set(["bin","close","inner","open","punct","rel"]),or=new Set(["accent-token","mathord","op-token","spacing","textord"]);function sr(e,t){if(!e||e.type!==t)throw new Error("Expected node of type "+t+", but got "+(e?"node of type "+e.type:String(e)));return e}function ir(e){const t=lr(e);if(!t)throw new Error("Expected node of symbol group type, but got "+(e?"node of type "+e.type:String(e)));return t}function lr(e){return"atom"===e.type||or.has(e.type)?e:null}function ar(e,t,r){let o="";for(const s of e.body)if("textord"===s.type)o+=s.text;else{if(!r||"spacing"!==s.type||" "!==s.text)throw new n(t,e);o+=" "}return o}const cr=e=>{return e instanceof W?e:((t=e)instanceof j||t instanceof U||t instanceof I)&&1===e.children.length?cr(e.children[0]):void 0;var t},hr=(e,t)=>{let r,n,o;e&&"supsub"===e.type?(n=sr(e.base,"accent"),r=n.base,e.base=r,o=function(e){if(e instanceof j)return e;throw new Error("Expected span<HtmlDomNode> but got "+String(e)+".")}(At(e,t)),e.base=n):(n=sr(e,"accent"),r=n.base);const s=At(r,t.havingCrampedStyle());let i=0;var l,a;n.isShifty&&m(r)&&(i=null!=(l=null==(a=cr(s))?void 0:a.skew)?l:0);const c="\\c"===n.label;let h,u=c?s.height+s.depth:Math.min(s.height,t.fontMetrics().xHeight);if(n.isStretchy)h=rr(n,t),h=Je({positionType:"firstBaseline",children:[{type:"elem",elem:s},{type:"elem",elem:h,wrapperClasses:["svg-align"],wrapperStyle:i>0?{width:"calc(100% - "+N(2*i)+")",marginLeft:N(2*i)}:void 0}]});else{let e,r;"\\vec"===n.label?(e=nt("vec",t),r=rt.vec[1]):(e=je({type:"textord",mode:n.mode,text:n.label},t),e=function(e){if(e instanceof W)return e;throw new Error("Expected symbolNode but got "+String(e)+".")}(e),e.italic=0,r=e.width,c&&(u+=e.depth)),h=We(["accent-body"],[e]);const o="\\textcircled"===n.label;o&&(h.classes.push("accent-full"),u=s.height);let l=i;o||(l-=r/2),h.style.left=N(l),"\\textcircled"===n.label&&(h.style.top=".2em"),h=Je({positionType:"firstBaseline",children:[{type:"elem",elem:s},{type:"kern",size:-u},{type:"elem",elem:h}]})}const p=We(["mord","katex-accent"],[h],t);return o?(o.children[0]=p,o.height=Math.max(p.height,o.height),o.classes[0]="mord",o):p},mr=new RegExp(["\\acute","\\grave","\\ddot","\\tilde","\\bar","\\breve","\\check","\\hat","\\vec","\\dot","\\mathring"].map(e=>"\\"+e).join("|"));ut({type:"accent",names:["\\acute","\\grave","\\ddot","\\tilde","\\bar","\\breve","\\check","\\hat","\\vec","\\dot","\\mathring","\\widecheck","\\widehat","\\widetilde","\\overrightarrow","\\overleftarrow","\\Overrightarrow","\\overleftrightarrow","\\overgroup","\\overlinesegment","\\overleftharpoon","\\overrightharpoon"],numArgs:1,handler:(e,t)=>{const r=dt(t[0]),n=!mr.test(e.funcName),o=!n||"\\widehat"===e.funcName||"\\widetilde"===e.funcName||"\\widecheck"===e.funcName;return{type:"accent",mode:e.parser.mode,label:e.funcName,isStretchy:n,isShifty:o,base:r}},htmlBuilder:hr,mathmlBuilder:(e,t)=>{const r=e.isStretchy?Qt(e.label):new qt("mo",[Ht(e.label,e.mode)]),n=new qt("mover",[Gt(e.base,t),r]);return n.setAttribute("accent","true"),n}}),ut({type:"accent",names:["\\'","\\`","\\^","\\~","\\=","\\u","\\.",'\\"',"\\c","\\r","\\H","\\v","\\textcircled"],numArgs:1,allowedInText:!0,allowedInMath:!0,argTypes:["primitive"],handler:(e,t)=>{const r=t[0];let n=e.parser.mode;return"math"===n&&(Fe({strict:e.parser.settings.strict,errorCode:"mathVsTextAccents",errorMsg:"LaTeX's accent "+e.funcName+" works only in text mode",report:!0}),n="text"),{type:"accent",mode:n,label:e.funcName,isStretchy:!1,isShifty:!0,base:r}}}),ut({type:"accentUnder",names:["\\underleftarrow","\\underrightarrow","\\underleftrightarrow","\\undergroup","\\underlinesegment","\\utilde"],numArgs:1,handler:(e,t)=>{let r=e.parser,n=e.funcName;const o=t[0];return{type:"accentUnder",mode:r.mode,label:n,base:o}},htmlBuilder:(e,t)=>{const r=At(e.base,t),n=rr(e,t),o="\\utilde"===e.label?.12:0,s=Je({positionType:"top",positionData:r.height,children:[{type:"elem",elem:n,wrapperClasses:["svg-align"]},{type:"kern",size:o},{type:"elem",elem:r}]});return We(["mord","accentunder"],[s],t)},mathmlBuilder:(e,t)=>{const r=Qt(e.label),n=new qt("munder",[Gt(e.base,t),r]);return n.setAttribute("accentunder","true"),n}});const ur=e=>{const t=new qt("mpadded",e?[e]:[]);return t.setAttribute("width","+0.6em"),t.setAttribute("lspace","0.3em"),t};ut({type:"xArrow",names:["\\xleftarrow","\\xrightarrow","\\xLeftarrow","\\xRightarrow","\\xleftrightarrow","\\xLeftrightarrow","\\xhookleftarrow","\\xhookrightarrow","\\xmapsto","\\xrightharpoondown","\\xrightharpoonup","\\xleftharpoondown","\\xleftharpoonup","\\xrightleftharpoons","\\xleftrightharpoons","\\xlongequal","\\xtwoheadrightarrow","\\xtwoheadleftarrow","\\xtofrom","\\xrightleftarrows","\\xrightequilibrium","\\xleftequilibrium","\\\\cdrightarrow","\\\\cdleftarrow","\\\\cdlongequal"],numArgs:1,numOptionalArgs:1,handler(e,t,r){let n=e.parser,o=e.funcName;return{type:"xArrow",mode:n.mode,label:o,body:t[0],below:r[0]}},htmlBuilder(e,t){const r=t.style;let n=t.havingStyle(r.sup());const o=Ke(At(e.body,n,t),t),s="\\x"===e.label.slice(0,2)?"x":"cd";let i;o.classes.push(s+"-arrow-pad"),e.below&&(n=t.havingStyle(r.sub()),i=Ke(At(e.below,n,t),t),i.classes.push(s+"-arrow-pad"));const l=rr(e,t),a=-t.fontMetrics().axisHeight+.5*l.height;let c,h=-t.fontMetrics().axisHeight-.5*l.height-.111;if((o.depth>.25||"\\xleftequilibrium"===e.label)&&(h-=o.depth),i){const e=-t.fontMetrics().axisHeight+i.height+.5*l.height+.111;c=Je({positionType:"individualShift",children:[{type:"elem",elem:o,shift:h},{type:"elem",elem:l,shift:a,wrapperClasses:["svg-align"]},{type:"elem",elem:i,shift:e}]})}else c=Je({positionType:"individualShift",children:[{type:"elem",elem:o,shift:h},{type:"elem",elem:l,shift:a,wrapperClasses:["svg-align"]}]});return We(["mrel","x-arrow"],[c],t)},mathmlBuilder(e,t){const r=Qt(e.label);let n;if(r.setAttribute("minsize","x"===e.label.charAt(0)?"1.75em":"3.0em"),e.body){const o=ur(Gt(e.body,t));if(e.below){const s=ur(Gt(e.below,t));n=new qt("munderover",[r,s,o])}else n=new qt("mover",[r,o])}else if(e.below){const o=ur(Gt(e.below,t));n=new qt("munder",[r,o])}else n=ur(),n=new qt("mover",[r,n]);return n}}),ut({type:"mclass",names:["\\mathord","\\mathbin","\\mathrel","\\mathopen","\\mathclose","\\mathpunct","\\mathinner"],numArgs:1,primitive:!0,handler(e,t){let r=e.parser,n=e.funcName;const o=t[0];return{type:"mclass",mode:r.mode,mclass:"m"+n.slice(5),body:gt(o),isCharacterBox:m(o)}},htmlBuilder:function(e,t){const r=wt(e.body,t,!0);return We([e.mclass],r,t)},mathmlBuilder:function(e,t){let r;const n=Pt(e.body,t);return"minner"===e.mclass?r=new qt("mpadded",n):"mord"===e.mclass?e.isCharacterBox?(r=n[0],r.type="mi"):r=new qt("mi",n):(e.isCharacterBox?(r=n[0],r.type="mo"):r=new qt("mo",n),"mbin"===e.mclass?(r.attributes.lspace="0.22em",r.attributes.rspace="0.22em"):"mpunct"===e.mclass?(r.attributes.lspace="0em",r.attributes.rspace="0.17em"):"mopen"!==e.mclass&&"mclose"!==e.mclass||(r.attributes.lspace="0em",r.attributes.rspace="0em")),r}});const pr=e=>{const t="ordgroup"===e.type&&e.body.length?e.body[0]:e;return"atom"!==t.type||"bin"!==t.family&&"rel"!==t.family?"mord":"m"+t.family};ut({type:"mclass",names:["\\@binrel"],numArgs:2,handler(e,t){return{type:"mclass",mode:e.parser.mode,mclass:pr(t[0]),body:gt(t[1]),isCharacterBox:m(t[1])}}}),ut({type:"mclass",names:["\\stackrel","\\overset","\\underset"],numArgs:2,handler(e,t){let r=e.parser,n=e.funcName;const o=t[1],s=t[0];let i;i="\\stackrel"!==n?pr(o):"mrel";const l={type:"op",mode:o.mode,limits:!0,alwaysHandleSupSub:!0,parentIsSupSub:!1,symbol:!1,suppressBaseShift:"\\stackrel"!==n,body:gt(o)},a="\\underset"===n?{type:"supsub",mode:s.mode,base:l,sub:s}:{type:"supsub",mode:s.mode,base:l,sup:s};return{type:"mclass",mode:r.mode,mclass:i,body:[a],isCharacterBox:m(a)}}}),ut({type:"pmb",names:["\\pmb"],numArgs:1,allowedInText:!0,handler(e,t){return{type:"pmb",mode:e.parser.mode,mclass:pr(t[0]),body:gt(t[0])}},htmlBuilder(e,t){const r=wt(e.body,t,!0),n=We([e.mclass],r,t);return n.style.textShadow="0.02em 0.01em 0.04px",n},mathmlBuilder(e,t){const r=Pt(e.body,t),n=new qt("mstyle",r);return n.setAttribute("style","text-shadow: 0.02em 0.01em 0.04px"),n}});const dr={">":"\\\\cdrightarrow","<":"\\\\cdleftarrow","=":"\\\\cdlongequal",A:"\\uparrow",V:"\\downarrow","|":"\\Vert",".":"no arrow"},gr=()=>({type:"styling",body:[],mode:"math",style:"display",resetFont:!0}),fr=e=>"textord"===e.type&&"@"===e.text,br=(e,t)=>("mathord"===e.type||"atom"===e.type)&&e.text===t;function yr(e,t,r){const n=dr[e];switch(n){case"\\\\cdrightarrow":case"\\\\cdleftarrow":return r.callFunction(n,[t[0]],[t[1]]);case"\\uparrow":case"\\downarrow":{const e={type:"atom",text:n,mode:"math",family:"rel"},o={type:"ordgroup",mode:"math",body:[r.callFunction("\\\\cdleft",[t[0]],[]),r.callFunction("\\Big",[e],[]),r.callFunction("\\\\cdright",[t[1]],[])]};return r.callFunction("\\\\cdparent",[o],[])}case"\\\\cdlongequal":return r.callFunction("\\\\cdlongequal",[],[]);case"\\Vert":{const e={type:"textord",text:"\\Vert",mode:"math"};return r.callFunction("\\Big",[e],[])}default:return{type:"textord",text:" ",mode:"math"}}}ut({type:"cdlabel",names:["\\\\cdleft","\\\\cdright"],numArgs:1,handler(e,t){let r=e.parser,n=e.funcName;return{type:"cdlabel",mode:r.mode,side:n.slice(4),label:t[0]}},htmlBuilder(e,t){const r=t.havingStyle(t.style.sup()),n=Ke(At(e.label,r,t),t);return n.classes.push("cd-label-"+e.side),n.style.bottom=N(.8-n.depth),n.height=0,n.depth=0,n},mathmlBuilder(e,t){let r=new qt("mrow",[Gt(e.label,t)]);return r=new qt("mpadded",[r]),r.setAttribute("width","0"),"left"===e.side&&r.setAttribute("lspace","-1width"),r.setAttribute("voffset","0.7em"),r=new qt("mstyle",[r]),r.setAttribute("displaystyle","false"),r.setAttribute("scriptlevel","1"),r}}),ut({type:"cdlabelparent",names:["\\\\cdparent"],numArgs:1,handler(e,t){return{type:"cdlabelparent",mode:e.parser.mode,fragment:t[0]}},htmlBuilder(e,t){const r=Ke(At(e.fragment,t),t);return r.classes.push("cd-vert-arrow"),r},mathmlBuilder(e,t){return new qt("mrow",[Gt(e.fragment,t)])}}),ut({type:"textord",names:["\\@char"],numArgs:1,allowedInText:!0,handler(e,t){let r=e.parser;const o=ar(sr(t[0],"ordgroup"),"\\@char has non-numeric argument");let s,i=parseInt(o);if(isNaN(i))throw new n("\\@char has non-numeric argument "+o);if(i<0||i>1114111)throw new n("\\@char with invalid code point "+o);return i<=65535?s=String.fromCharCode(i):(i-=65536,s=String.fromCharCode(55296+(i>>10),56320+(1023&i))),{type:"textord",mode:r.mode,text:s}}});ut({type:"color",names:["\\textcolor"],numArgs:2,allowedInText:!0,argTypes:["color","original"],handler(e,t){let r=e.parser;const n=sr(t[0],"color-token").color,o=t[1];return{type:"color",mode:r.mode,color:n,body:gt(o)}},htmlBuilder:(e,t)=>{const r=wt(e.body,t.withColor(e.color),!1);return Ze(r)},mathmlBuilder:(e,t)=>{const r=Pt(e.body,t.withColor(e.color)),n=new qt("mstyle",r);return n.setAttribute("mathcolor",e.color),n}}),ut({type:"color",names:["\\color"],numArgs:1,allowedInText:!0,argTypes:["color"],handler(e,t){let r=e.parser,n=e.breakOnTokenText;const o=sr(t[0],"color-token").color;r.gullet.macros.set("\\current@color",o);const s=r.parseExpression(!0,n);return{type:"color",mode:r.mode,color:o,body:s}}}),ut({type:"cr",names:["\\\\"],numArgs:0,numOptionalArgs:0,allowedInText:!0,handler(e){let t=e.parser;const r="["===t.gullet.future().text?t.parseSizeGroup(!0):null,n=!t.settings.displayMode||!Fe({strict:t.settings.strict,errorCode:"newLineInDisplayMode",errorMsg:"In LaTeX, \\\\ or \\newline does nothing in display mode",report:!1});return{type:"cr",mode:t.mode,newLine:n,size:r&&sr(r,"size").value}},htmlBuilder(e,t){const r=We(["mspace"],[],t);return e.newLine&&(r.classes.push("katex-newline"),e.size&&(r.style.marginTop=N(H(e.size,t)))),r},mathmlBuilder(e,t){const r=new qt("mspace");return e.newLine&&(r.setAttribute("linebreak","newline"),e.size&&r.setAttribute("height",N(H(e.size,t)))),r}});const xr={"\\global":"\\global","\\long":"\\\\globallong","\\\\globallong":"\\\\globallong","\\def":"\\gdef","\\gdef":"\\gdef","\\edef":"\\xdef","\\xdef":"\\xdef","\\let":"\\\\globallet","\\futurelet":"\\\\globalfuture"},wr=e=>{const t=e.text;if(/^(?:[\\{}$&#^_]|EOF)$/.test(t))throw new n("Expected a control sequence",e);return t},vr=(e,t,r,n)=>{let o=e.gullet.macros.get(r.text);null==o&&(r.noexpand=!0,o={tokens:[r],numArgs:0,unexpandable:!e.gullet.isExpandable(r.text)}),e.gullet.macros.set(t,o,n)};ut({type:"internal",names:["\\global","\\long","\\\\globallong"],numArgs:0,allowedInText:!0,handler(e){let t=e.parser,r=e.funcName;t.consumeSpaces();const o=t.fetch();if(xr[o.text])return"\\global"!==r&&"\\\\globallong"!==r||(o.text=xr[o.text]),sr(t.parseFunction(),"internal");throw new n("Invalid token after macro prefix",o)}}),ut({type:"internal",names:["\\def","\\gdef","\\edef","\\xdef"],numArgs:0,allowedInText:!0,primitive:!0,handler(e){let t=e.parser,r=e.funcName,o=t.gullet.popToken();const s=o.text;if(/^(?:[\\{}$&#^_]|EOF)$/.test(s))throw new n("Expected a control sequence",o);let i,l=0;const a=[[]];for(;"{"!==t.gullet.future().text;)if(o=t.gullet.popToken(),"#"===o.text){if("{"===t.gullet.future().text){i=t.gullet.future(),a[l].push("{");break}if(o=t.gullet.popToken(),!/^[1-9]$/.test(o.text))throw new n('Invalid argument number "'+o.text+'"');if(parseInt(o.text)!==l+1)throw new n('Argument number "'+o.text+'" out of order');l++,a.push([])}else{if("EOF"===o.text)throw new n("Expected a macro definition");a[l].push(o.text)}let c=t.gullet.consumeArg().tokens;return i&&c.unshift(i),"\\edef"!==r&&"\\xdef"!==r||(c=t.gullet.expandTokens(c),c.reverse()),t.gullet.macros.set(s,{tokens:c,numArgs:l,delimiters:a},r===xr[r]),{type:"internal",mode:t.mode}}}),ut({type:"internal",names:["\\let","\\\\globallet"],numArgs:0,allowedInText:!0,primitive:!0,handler(e){let t=e.parser,r=e.funcName;const n=wr(t.gullet.popToken());t.gullet.consumeSpaces();const o=(e=>{let t=e.gullet.popToken();return"="===t.text&&(t=e.gullet.popToken()," "===t.text&&(t=e.gullet.popToken())),t})(t);return vr(t,n,o,"\\\\globallet"===r),{type:"internal",mode:t.mode}}}),ut({type:"internal",names:["\\futurelet","\\\\globalfuture"],numArgs:0,allowedInText:!0,primitive:!0,handler(e){let t=e.parser,r=e.funcName;const n=wr(t.gullet.popToken()),o=t.gullet.popToken(),s=t.gullet.popToken();return vr(t,n,s,"\\\\globalfuture"===r),t.gullet.pushToken(s),t.gullet.pushToken(o),{type:"internal",mode:t.mode}}});const kr=function(e,t,r){const n=ee(ne.math[e]&&ne.math[e].replace||e,t,r);if(!n)throw new Error("Unsupported symbol "+e+" and font size "+t+".");return n},zr=function(e,t,r,n){const o=r.havingBaseStyle(t),s=We(n.concat(o.sizingClasses(r)),[e],r),i=o.sizeMultiplier/r.sizeMultiplier;return s.height*=i,s.depth*=i,s.maxFontSize=o.sizeMultiplier,s},Sr=function(e,t,r){const n=t.havingBaseStyle(r),o=(1-t.sizeMultiplier/n.sizeMultiplier)*t.fontMetrics().axisHeight;e.classes.push("delimcenter"),e.style.top=N(o),e.height-=o,e.depth+=o},Mr=function(e,t,r,n,o,s){const i=function(e,t,r,n){return Ve(e,"Size"+t+"-Regular",r,n)}(e,t,o,n),l=zr(We(["delimsizing","size"+t],[i],n),S.TEXT,n,s);return r&&Sr(l,n,S.TEXT),l},Ar=function(e,t,r,n){let o;o="Size1-Regular"===t?"delim-size1":"delim-size4";return{type:"elem",elem:We(["delimsizinginner",o],[We([],[Ve(e,t,r,n)])])}},Tr=function(e,t,r){const n=K["Size4-Regular"][e.charCodeAt(0)]?K["Size4-Regular"][e.charCodeAt(0)][4]:K["Size1-Regular"][e.charCodeAt(0)][4],o=new $("inner",function(e,t){switch(e){case"\u239c":return C("M291 0 H417 V"+t+" H291z");case"\u2223":return C("M145 0 H188 V"+t+" H145z");case"\u2225":return C("M145 0 H188 V"+t+" H145z")+C("M367 0 H410 V"+t+" H367z");case"\u239f":return C("M457 0 H583 V"+t+" H457z");case"\u23a2":return C("M319 0 H403 V"+t+" H319z");case"\u23a5":return C("M263 0 H347 V"+t+" H263z");case"\u23aa":return C("M384 0 H504 V"+t+" H384z");case"\u23d0":return C("M312 0 H355 V"+t+" H312z");case"\u2016":return C("M257 0 H300 V"+t+" H257z")+C("M478 0 H521 V"+t+" H478z");default:return""}}(e,Math.round(1e3*t))),s=new _([o],{width:N(n),height:N(t),style:"width:"+N(n),viewBox:"0 0 "+1e3*n+" "+Math.round(1e3*t),preserveAspectRatio:"xMinYMin"}),i=_e([],[s],r);return i.height=t,i.style.height=N(t),i.style.width=N(n),{type:"elem",elem:i}},Cr={type:"kern",size:-.008},Br=new Set(["|","\\lvert","\\rvert","\\vert"]),qr=new Set(["\\|","\\lVert","\\rVert","\\Vert"]),Ir=function(e,t,r,n,o,s){let i,l,a,c,h="",m=0;i=a=c=e,l=null;let u="Size1-Regular";"\\uparrow"===e?a=c="\u23d0":"\\Uparrow"===e?a=c="\u2016":"\\downarrow"===e?i=a="\u23d0":"\\Downarrow"===e?i=a="\u2016":"\\updownarrow"===e?(i="\\uparrow",a="\u23d0",c="\\downarrow"):"\\Updownarrow"===e?(i="\\Uparrow",a="\u2016",c="\\Downarrow"):Br.has(e)?(a="\u2223",h="vert",m=333):qr.has(e)?(a="\u2225",h="doublevert",m=556):"["===e||"\\lbrack"===e?(i="\u23a1",a="\u23a2",c="\u23a3",u="Size4-Regular",h="lbrack",m=667):"]"===e||"\\rbrack"===e?(i="\u23a4",a="\u23a5",c="\u23a6",u="Size4-Regular",h="rbrack",m=667):"\\lfloor"===e||"\u230a"===e?(a=i="\u23a2",c="\u23a3",u="Size4-Regular",h="lfloor",m=667):"\\lceil"===e||"\u2308"===e?(i="\u23a1",a=c="\u23a2",u="Size4-Regular",h="lceil",m=667):"\\rfloor"===e||"\u230b"===e?(a=i="\u23a5",c="\u23a6",u="Size4-Regular",h="rfloor",m=667):"\\rceil"===e||"\u2309"===e?(i="\u23a4",a=c="\u23a5",u="Size4-Regular",h="rceil",m=667):"("===e||"\\lparen"===e?(i="\u239b",a="\u239c",c="\u239d",u="Size4-Regular",h="lparen",m=875):")"===e||"\\rparen"===e?(i="\u239e",a="\u239f",c="\u23a0",u="Size4-Regular",h="rparen",m=875):"\\{"===e||"\\lbrace"===e?(i="\u23a7",l="\u23a8",c="\u23a9",a="\u23aa",u="Size4-Regular"):"\\}"===e||"\\rbrace"===e?(i="\u23ab",l="\u23ac",c="\u23ad",a="\u23aa",u="Size4-Regular"):"\\lgroup"===e||"\u27ee"===e?(i="\u23a7",c="\u23a9",a="\u23aa",u="Size4-Regular"):"\\rgroup"===e||"\u27ef"===e?(i="\u23ab",c="\u23ad",a="\u23aa",u="Size4-Regular"):"\\lmoustache"===e||"\u23b0"===e?(i="\u23a7",c="\u23ad",a="\u23aa",u="Size4-Regular"):"\\rmoustache"!==e&&"\u23b1"!==e||(i="\u23ab",c="\u23a9",a="\u23aa",u="Size4-Regular");const p=kr(i,u,o),d=p.height+p.depth,g=kr(a,u,o),f=g.height+g.depth,b=kr(c,u,o),y=b.height+b.depth;let x=0,w=1;if(null!==l){const e=kr(l,u,o);x=e.height+e.depth,w=2}const v=d+y+x,k=v+Math.max(0,Math.ceil((t-v)/(w*f)))*w*f;let z=n.fontMetrics().axisHeight;r&&(z*=n.sizeMultiplier);const M=k/2-z,A=[];if(h.length>0){const e=k-d-y,t=Math.round(1e3*k),r=function(e,t){switch(e){case"lbrack":return"M403 1759 V84 H666 V0 H319 V1759 v"+t+" v1759 v84 h347 v-84\nH403z M403 1759 V0 H319 V1759 v"+t+" v1759 v84 h84z";case"rbrack":return"M347 1759 V0 H0 V84 H263 V1759 v"+t+" v1759 H0 v84 H347z\nM347 1759 V0 H263 V1759 v"+t+" v1759 h84z";case"vert":return"M145 15 v585 v"+t+" v585 c2.667,10,9.667,15,21,15\nc10,0,16.667,-5,20,-15 v-585 v"+-t+" v-585 c-2.667,-10,-9.667,-15,-21,-15\nc-10,0,-16.667,5,-20,15z M188 15 H145 v585 v"+t+" v585 h43z";case"doublevert":return"M145 15 v585 v"+t+" v585 c2.667,10,9.667,15,21,15\nc10,0,16.667,-5,20,-15 v-585 v"+-t+" v-585 c-2.667,-10,-9.667,-15,-21,-15\nc-10,0,-16.667,5,-20,15z M188 15 H145 v585 v"+t+" v585 h43z\nM367 15 v585 v"+t+" v585 c2.667,10,9.667,15,21,15\nc10,0,16.667,-5,20,-15 v-585 v"+-t+" v-585 c-2.667,-10,-9.667,-15,-21,-15\nc-10,0,-16.667,5,-20,15z M410 15 H367 v585 v"+t+" v585 h43z";case"lfloor":return"M319 602 V0 H403 V602 v"+t+" v1715 h263 v84 H319z\nMM319 602 V0 H403 V602 v"+t+" v1715 H319z";case"rfloor":return"M319 602 V0 H403 V602 v"+t+" v1799 H0 v-84 H319z\nMM319 602 V0 H403 V602 v"+t+" v1715 H319z";case"lceil":return"M403 1759 V84 H666 V0 H319 V1759 v"+t+" v602 h84z\nM403 1759 V0 H319 V1759 v"+t+" v602 h84z";case"rceil":return"M347 1759 V0 H0 V84 H263 V1759 v"+t+" v602 h84z\nM347 1759 V0 h-84 V1759 v"+t+" v602 h84z";case"lparen":return"M863,9c0,-2,-2,-5,-6,-9c0,0,-17,0,-17,0c-12.7,0,-19.3,0.3,-20,1\nc-5.3,5.3,-10.3,11,-15,17c-242.7,294.7,-395.3,682,-458,1162c-21.3,163.3,-33.3,349,\n-36,557 l0,"+(t+84)+"c0.2,6,0,26,0,60c2,159.3,10,310.7,24,454c53.3,528,210,\n949.7,470,1265c4.7,6,9.7,11.7,15,17c0.7,0.7,7,1,19,1c0,0,18,0,18,0c4,-4,6,-7,6,-9\nc0,-2.7,-3.3,-8.7,-10,-18c-135.3,-192.7,-235.5,-414.3,-300.5,-665c-65,-250.7,-102.5,\n-544.7,-112.5,-882c-2,-104,-3,-167,-3,-189\nl0,-"+(t+92)+"c0,-162.7,5.7,-314,17,-454c20.7,-272,63.7,-513,129,-723c65.3,\n-210,155.3,-396.3,270,-559c6.7,-9.3,10,-15.3,10,-18z";case"rparen":return"M76,0c-16.7,0,-25,3,-25,9c0,2,2,6.3,6,13c21.3,28.7,42.3,60.3,\n63,95c96.7,156.7,172.8,332.5,228.5,527.5c55.7,195,92.8,416.5,111.5,664.5\nc11.3,139.3,17,290.7,17,454c0,28,1.7,43,3.3,45l0,"+(t+9)+"\nc-3,4,-3.3,16.7,-3.3,38c0,162,-5.7,313.7,-17,455c-18.7,248,-55.8,469.3,-111.5,664\nc-55.7,194.7,-131.8,370.3,-228.5,527c-20.7,34.7,-41.7,66.3,-63,95c-2,3.3,-4,7,-6,11\nc0,7.3,5.7,11,17,11c0,0,11,0,11,0c9.3,0,14.3,-0.3,15,-1c5.3,-5.3,10.3,-11,15,-17\nc242.7,-294.7,395.3,-681.7,458,-1161c21.3,-164.7,33.3,-350.7,36,-558\nl0,-"+(t+144)+"c-2,-159.3,-10,-310.7,-24,-454c-53.3,-528,-210,-949.7,\n-470,-1265c-4.7,-6,-9.7,-11.7,-15,-17c-0.7,-0.7,-6.7,-1,-18,-1z";default:throw new Error("Unknown stretchy delimiter.")}}(h,Math.round(1e3*e)),o=new $(h,r),s=N(m/1e3),i=N(t/1e3),l=new _([o],{width:s,height:i,viewBox:"0 0 "+m+" "+t}),a=_e([],[l],n);a.height=t/1e3,a.style.width=s,a.style.height=i,A.push({type:"elem",elem:a})}else{if(A.push(Ar(c,u,o,n)),A.push(Cr),null===l){const e=k-d-y+.016;A.push(Tr(a,e,n))}else{const e=(k-d-y-x)/2+.016;A.push(Tr(a,e,n)),A.push(Cr),A.push(Ar(l,u,o,n)),A.push(Cr),A.push(Tr(a,e,n))}A.push(Cr),A.push(Ar(i,u,o,n))}const T=n.havingBaseStyle(S.TEXT),C=Je({positionType:"bottom",positionData:M,children:A});return zr(We(["delimsizing","mult"],[C],T),S.TEXT,n,s)},Rr=.08,Or=function(e,t,r,n,o){const s=function(e,t,r){t*=1e3;let n="";switch(e){case"sqrtMain":n=function(e,t){return"M95,"+(622+e+t)+"\nc-2.7,0,-7.17,-2.7,-13.5,-8c-5.8,-5.3,-9.5,-10,-9.5,-14\nc0,-2,0.3,-3.3,1,-4c1.3,-2.7,23.83,-20.7,67.5,-54\nc44.2,-33.3,65.8,-50.3,66.5,-51c1.3,-1.3,3,-2,5,-2c4.7,0,8.7,3.3,12,10\ns173,378,173,378c0.7,0,35.3,-71,104,-213c68.7,-142,137.5,-285,206.5,-429\nc69,-144,104.5,-217.7,106.5,-221\nl"+e/2.075+" -"+e+"\nc5.3,-9.3,12,-14,20,-14\nH400000v"+(40+e)+"H845.2724\ns-225.272,467,-225.272,467s-235,486,-235,486c-2.7,4.7,-9,7,-19,7\nc-6,0,-10,-1,-12,-3s-194,-422,-194,-422s-65,47,-65,47z\nM"+(834+e)+" "+t+"h400000v"+(40+e)+"h-400000z"}(t,B);break;case"sqrtSize1":n=function(e,t){return"M263,"+(601+e+t)+"c0.7,0,18,39.7,52,119\nc34,79.3,68.167,158.7,102.5,238c34.3,79.3,51.8,119.3,52.5,120\nc340,-704.7,510.7,-1060.3,512,-1067\nl"+e/2.084+" -"+e+"\nc4.7,-7.3,11,-11,19,-11\nH40000v"+(40+e)+"H1012.3\ns-271.3,567,-271.3,567c-38.7,80.7,-84,175,-136,283c-52,108,-89.167,185.3,-111.5,232\nc-22.3,46.7,-33.8,70.3,-34.5,71c-4.7,4.7,-12.3,7,-23,7s-12,-1,-12,-1\ns-109,-253,-109,-253c-72.7,-168,-109.3,-252,-110,-252c-10.7,8,-22,16.7,-34,26\nc-22,17.3,-33.3,26,-34,26s-26,-26,-26,-26s76,-59,76,-59s76,-60,76,-60z\nM"+(1001+e)+" "+t+"h400000v"+(40+e)+"h-400000z"}(t,B);break;case"sqrtSize2":n=function(e,t){return"M983 "+(10+e+t)+"\nl"+e/3.13+" -"+e+"\nc4,-6.7,10,-10,18,-10 H400000v"+(40+e)+"\nH1013.1s-83.4,268,-264.1,840c-180.7,572,-277,876.3,-289,913c-4.7,4.7,-12.7,7,-24,7\ns-12,0,-12,0c-1.3,-3.3,-3.7,-11.7,-7,-25c-35.3,-125.3,-106.7,-373.3,-214,-744\nc-10,12,-21,25,-33,39s-32,39,-32,39c-6,-5.3,-15,-14,-27,-26s25,-30,25,-30\nc26.7,-32.7,52,-63,76,-91s52,-60,52,-60s208,722,208,722\nc56,-175.3,126.3,-397.3,211,-666c84.7,-268.7,153.8,-488.2,207.5,-658.5\nc53.7,-170.3,84.5,-266.8,92.5,-289.5z\nM"+(1001+e)+" "+t+"h400000v"+(40+e)+"h-400000z"}(t,B);break;case"sqrtSize3":n=function(e,t){return"M424,"+(2398+e+t)+"\nc-1.3,-0.7,-38.5,-172,-111.5,-514c-73,-342,-109.8,-513.3,-110.5,-514\nc0,-2,-10.7,14.3,-32,49c-4.7,7.3,-9.8,15.7,-15.5,25c-5.7,9.3,-9.8,16,-12.5,20\ns-5,7,-5,7c-4,-3.3,-8.3,-7.7,-13,-13s-13,-13,-13,-13s76,-122,76,-122s77,-121,77,-121\ns209,968,209,968c0,-2,84.7,-361.7,254,-1079c169.3,-717.3,254.7,-1077.7,256,-1081\nl"+e/4.223+" -"+e+"c4,-6.7,10,-10,18,-10 H400000\nv"+(40+e)+"H1014.6\ns-87.3,378.7,-272.6,1166c-185.3,787.3,-279.3,1182.3,-282,1185\nc-2,6,-10,9,-24,9\nc-8,0,-12,-0.7,-12,-2z M"+(1001+e)+" "+t+"\nh400000v"+(40+e)+"h-400000z"}(t,B);break;case"sqrtSize4":n=function(e,t){return"M473,"+(2713+e+t)+"\nc339.3,-1799.3,509.3,-2700,510,-2702 l"+e/5.298+" -"+e+"\nc3.3,-7.3,9.3,-11,18,-11 H400000v"+(40+e)+"H1017.7\ns-90.5,478,-276.2,1466c-185.7,988,-279.5,1483,-281.5,1485c-2,6,-10,9,-24,9\nc-8,0,-12,-0.7,-12,-2c0,-1.3,-5.3,-32,-16,-92c-50.7,-293.3,-119.7,-693.3,-207,-1200\nc0,-1.3,-5.3,8.7,-16,30c-10.7,21.3,-21.3,42.7,-32,64s-16,33,-16,33s-26,-26,-26,-26\ns76,-153,76,-153s77,-151,77,-151c0.7,0.7,35.7,202,105,604c67.3,400.7,102,602.7,104,\n606zM"+(1001+e)+" "+t+"h400000v"+(40+e)+"H1017.7z"}(t,B);break;case"sqrtTall":n=function(e,t,r){return"M702 "+(e+t)+"H400000"+(40+e)+"\nH742v"+(r-54-t-e)+"l-4 4-4 4c-.667.7 -2 1.5-4 2.5s-4.167 1.833-6.5 2.5-5.5 1-9.5 1\nh-12l-28-84c-16.667-52-96.667 -294.333-240-727l-212 -643 -85 170\nc-4-3.333-8.333-7.667-13 -13l-13-13l77-155 77-156c66 199.333 139 419.667\n219 661 l218 661zM702 "+t+"H400000v"+(40+e)+"H742z"}(t,B,r)}return n}(e,n,r),i=new $(e,s),l=new _([i],{width:"400em",height:N(t),viewBox:"0 0 400000 "+r,preserveAspectRatio:"xMinYMin slice"});return _e(["hide-tail"],[l],o)},Er=new Set(["(","\\lparen",")","\\rparen","[","\\lbrack","]","\\rbrack","\\{","\\lbrace","\\}","\\rbrace","\\lfloor","\\rfloor","\u230a","\u230b","\\lceil","\\rceil","\u2308","\u2309","\\surd"]),Hr=new Set(["\\uparrow","\\downarrow","\\updownarrow","\\Uparrow","\\Downarrow","\\Updownarrow","|","\\|","\\vert","\\Vert","\\lvert","\\rvert","\\lVert","\\rVert","\\lgroup","\\rgroup","\u27ee","\u27ef","\\lmoustache","\\rmoustache","\u23b0","\u23b1"]),Nr=new Set(["<",">","\\langle","\\rangle","/","\\backslash","\\lt","\\gt"]),Dr=[0,1.2,1.8,2.4,3],Lr=function(e,t,r,o,s){if("<"===e||"\\lt"===e||"\u27e8"===e?e="\\langle":">"!==e&&"\\gt"!==e&&"\u27e9"!==e||(e="\\rangle"),Er.has(e)||Nr.has(e))return Mr(e,t,!1,r,o,s);if(Hr.has(e))return Ir(e,Dr[t],!1,r,o,s);throw new n("Illegal delimiter: '"+e+"'")},Fr=[{type:"small",style:S.SCRIPTSCRIPT},{type:"small",style:S.SCRIPT},{type:"small",style:S.TEXT},{type:"large",size:1},{type:"large",size:2},{type:"large",size:3},{type:"large",size:4}],Pr=[{type:"small",style:S.SCRIPTSCRIPT},{type:"small",style:S.SCRIPT},{type:"small",style:S.TEXT},{type:"stack"}],Vr=[{type:"small",style:S.SCRIPTSCRIPT},{type:"small",style:S.SCRIPT},{type:"small",style:S.TEXT},{type:"large",size:1},{type:"large",size:2},{type:"large",size:3},{type:"large",size:4},{type:"stack"}],Gr=function(e){if("small"===e.type)return"Main-Regular";if("large"===e.type)return"Size"+e.size+"-Regular";if("stack"===e.type)return"Size4-Regular";{const t=e.type;throw new Error("Add support for delim type '"+t+"' here.")}},jr=function(e,t,r,n){for(let o=Math.min(2,3-n.style.size);o<r.length;o++){const s=r[o];if("stack"===s.type)break;const i=kr(e,Gr(s),"math");let l=i.height+i.depth;if("small"===s.type){l*=n.havingBaseStyle(s.style).sizeMultiplier}if(l>t)return s}return r[r.length-1]},Ur=function(e,t,r,n,o,s){let i;"<"===e||"\\lt"===e||"\u27e8"===e?e="\\langle":">"!==e&&"\\gt"!==e&&"\u27e9"!==e||(e="\\rangle"),i=Nr.has(e)?Fr:Er.has(e)?Vr:Pr;const l=jr(e,t,i,n);return"small"===l.type?function(e,t,r,n,o,s){const i=Ve(e,"Main-Regular",o,n),l=zr(i,t,n,s);return r&&Sr(l,n,t),l}(e,l.style,r,n,o,s):"large"===l.type?Mr(e,l.size,r,n,o,s):Ir(e,t,r,n,o,s)},Yr=function(e,t,r,n,o,s){const i=n.fontMetrics().axisHeight*n.sizeMultiplier,l=5/n.fontMetrics().ptPerEm,a=Math.max(t-i,r+i),c=Math.max(a/500*901,2*a-l);return Ur(e,c,!0,n,o,s)},Xr={"\\bigl":{mclass:"mopen",size:1},"\\Bigl":{mclass:"mopen",size:2},"\\biggl":{mclass:"mopen",size:3},"\\Biggl":{mclass:"mopen",size:4},"\\bigr":{mclass:"mclose",size:1},"\\Bigr":{mclass:"mclose",size:2},"\\biggr":{mclass:"mclose",size:3},"\\Biggr":{mclass:"mclose",size:4},"\\bigm":{mclass:"mrel",size:1},"\\Bigm":{mclass:"mrel",size:2},"\\biggm":{mclass:"mrel",size:3},"\\Biggm":{mclass:"mrel",size:4},"\\big":{mclass:"mord",size:1},"\\Big":{mclass:"mord",size:2},"\\bigg":{mclass:"mord",size:3},"\\Bigg":{mclass:"mord",size:4}},Wr=new Set(["(","\\lparen",")","\\rparen","[","\\lbrack","]","\\rbrack","\\{","\\lbrace","\\}","\\rbrace","\\lfloor","\\rfloor","\u230a","\u230b","\\lceil","\\rceil","\u2308","\u2309","<",">","\\langle","\u27e8","\\rangle","\u27e9","\\lt","\\gt","\\lvert","\\rvert","\\lVert","\\rVert","\\lgroup","\\rgroup","\u27ee","\u27ef","\\lmoustache","\\rmoustache","\u23b0","\u23b1","/","\\backslash","|","\\vert","\\|","\\Vert","\\uparrow","\\Uparrow","\\downarrow","\\Downarrow","\\updownarrow","\\Updownarrow","."]);function _r(e){return"isMiddle"in e}function $r(e,t){const r=lr(e);if(r&&Wr.has(r.text))return r;throw new n(r?"Invalid delimiter '"+r.text+"' after '"+t.funcName+"'":"Invalid delimiter type '"+e.type+"'",e)}function Zr(e){if(!e.body)throw new Error("Bug: The leftright ParseNode wasn't fully parsed.")}ut({type:"delimsizing",names:["\\bigl","\\Bigl","\\biggl","\\Biggl","\\bigr","\\Bigr","\\biggr","\\Biggr","\\bigm","\\Bigm","\\biggm","\\Biggm","\\big","\\Big","\\bigg","\\Bigg"],numArgs:1,argTypes:["primitive"],handler:(e,t)=>{const r=$r(dt(t[0]),e);return{type:"delimsizing",mode:e.parser.mode,size:Xr[e.funcName].size,mclass:Xr[e.funcName].mclass,delim:r.text}},htmlBuilder:(e,t)=>"."===e.delim?We([e.mclass]):Lr(e.delim,e.size,t,e.mode,[e.mclass]),mathmlBuilder:e=>{const t=[];"."!==e.delim&&t.push(Ht(e.delim,e.mode));const r=new qt("mo",t);"mopen"===e.mclass||"mclose"===e.mclass?r.setAttribute("fence","true"):r.setAttribute("fence","false"),r.setAttribute("stretchy","true");const n=N(Dr[e.size]);return r.setAttribute("minsize",n),r.setAttribute("maxsize",n),r}}),ut({type:"leftright-right",names:["\\right"],numArgs:1,primitive:!0,handler:(e,t)=>{const r=e.parser.gullet.macros.get("\\current@color");if(r&&"string"!=typeof r)throw new n("\\current@color set to non-string in \\right");return{type:"leftright-right",mode:e.parser.mode,delim:$r(t[0],e).text,color:r}}}),ut({type:"leftright",names:["\\left"],numArgs:1,primitive:!0,handler:(e,t)=>{const r=$r(t[0],e),n=e.parser;++n.leftrightDepth;const o=n.parseExpression(!1);--n.leftrightDepth,n.expect("\\right",!1);const s=sr(n.parseFunction(),"leftright-right");return{type:"leftright",mode:n.mode,body:o,left:r.text,right:s.delim,rightColor:s.color}},htmlBuilder:(e,t)=>{Zr(e);const r=wt(e.body,t,!0,["mopen","mclose"]);let n,o,s=0,i=0,l=!1;for(let e=0;e<r.length;e++){_r(r[e])?l=!0:(s=Math.max(r[e].height,s),i=Math.max(r[e].depth,i))}if(s*=t.sizeMultiplier,i*=t.sizeMultiplier,n="."===e.left?Mt(t,["mopen"]):Yr(e.left,s,i,t,e.mode,["mopen"]),r.unshift(n),l)for(let t=1;t<r.length;t++){const n=r[t];if(_r(n)){const o=n.isMiddle;r[t]=Yr(o.delim,s,i,o.options,e.mode,[])}}if("."===e.right)o=Mt(t,["mclose"]);else{const r=e.rightColor?t.withColor(e.rightColor):t;o=Yr(e.right,s,i,r,e.mode,["mclose"])}return r.push(o),We(["minner"],r,t)},mathmlBuilder:(e,t)=>{Zr(e);const r=Pt(e.body,t);if("."!==e.left){const t=new qt("mo",[Ht(e.left,e.mode)]);t.setAttribute("fence","true"),r.unshift(t)}if("."!==e.right){const t=new qt("mo",[Ht(e.right,e.mode)]);t.setAttribute("fence","true"),e.rightColor&&t.setAttribute("mathcolor",e.rightColor),r.push(t)}return Nt(r)}}),ut({type:"middle",names:["\\middle"],numArgs:1,primitive:!0,handler:(e,t)=>{const r=$r(t[0],e);if(!e.parser.leftrightDepth)throw new n("\\middle without preceding \\left",r);return{type:"middle",mode:e.parser.mode,delim:r.text}},htmlBuilder:(e,t)=>{let r;return"."===e.delim?r=Mt(t,[]):(r=Lr(e.delim,1,t,e.mode,[]),r.isMiddle={delim:e.delim,options:t}),r},mathmlBuilder:(e,t)=>{const r="\\vert"===e.delim||"|"===e.delim?Ht("|","text"):Ht(e.delim,e.mode),n=new qt("mo",[r]);return n.setAttribute("fence","true"),n.setAttribute("lspace","0.05em"),n.setAttribute("rspace","0.05em"),n}});ut({type:"enclose",names:["\\colorbox"],numArgs:2,allowedInText:!0,argTypes:["color","hbox"],handler(e,t,r){let n=e.parser,o=e.funcName;const s=sr(t[0],"color-token").color,i=t[1];return{type:"enclose",mode:n.mode,label:o,backgroundColor:s,body:i}},htmlBuilder:(e,t)=>{const r=Ke(At(e.body,t),t),n=e.label.slice(1);let o,s,i=t.sizeMultiplier;const l=m(e.body);if("sout"===n)o=We(["katex-stretchy","katex-sout"]),o.height=t.fontMetrics().defaultRuleThickness/i,s=-.5*t.fontMetrics().xHeight;else if("phase"===n){const e=H({number:.6,unit:"pt"},t),n=H({number:.35,unit:"ex"},t);i/=t.havingBaseSizing().sizeMultiplier;const l=r.height+r.depth+e+n;r.style.paddingLeft=N(l/2+e);const c=Math.floor(1e3*l*i),h="M400000 "+(a=c)+" H0 L"+a/2+" 0 l65 45 L145 "+(a-80)+" H400000z",m=new _([new $("phase",h)],{width:"400em",height:N(c/1e3),viewBox:"0 0 400000 "+c,preserveAspectRatio:"xMinYMin slice"});o=_e(["hide-tail"],[m],t),o.style.height=N(l),s=r.depth+e+n}else{let i,a;/cancel/.test(n)?l||r.classes.push("cancel-pad"):"angl"===n?r.classes.push("anglpad"):r.classes.push("boxpad");let c=0;/box/.test(n)?(c=Math.max(t.fontMetrics().fboxrule,t.minRuleThickness),i=t.fontMetrics().fboxsep+("colorbox"===n?0:c),a=i):"angl"===n?(c=Math.max(t.fontMetrics().defaultRuleThickness,t.minRuleThickness),i=4*c,a=Math.max(0,.25-r.depth)):(i=l?.2:0,a=i),o=function(e,t,r,n,o){let s;const i=e.height+e.depth+r+n;if(/fbox|color|angl/.test(t)){if(s=We(["katex-stretchy",t],[],o),"fbox"===t){const e=o.color&&o.getColor();e&&(s.style.borderColor=e)}}else{const e=[];/^[bx]cancel$/.test(t)&&e.push(new Z({x1:"0",y1:"0",x2:"100%",y2:"100%","stroke-width":"0.046em"})),/^x?cancel$/.test(t)&&e.push(new Z({x1:"0",y1:"100%",x2:"100%",y2:"0","stroke-width":"0.046em"}));const r=new _(e,{width:"100%",height:N(i)});s=_e([],[r],o)}return s.height=i,s.style.height=N(i),s}(r,n,i,a,t),/fbox|boxed|fcolorbox/.test(n)?(o.style.borderStyle="solid",o.style.borderWidth=N(c)):"angl"===n&&.049!==c&&(o.style.borderTopWidth=N(c),o.style.borderRightWidth=N(c)),s=r.depth+a,e.backgroundColor&&(o.style.backgroundColor=e.backgroundColor,e.borderColor&&(o.style.borderColor=e.borderColor))}var a;let c;if(e.backgroundColor)c=Je({positionType:"individualShift",children:[{type:"elem",elem:o,shift:s},{type:"elem",elem:r,shift:0}]});else{const e=/cancel|phase/.test(n)?["svg-align"]:[];c=Je({positionType:"individualShift",children:[{type:"elem",elem:r,shift:0},{type:"elem",elem:o,shift:s,wrapperClasses:e}]})}return/cancel/.test(n)&&(c.height=r.height,c.depth=r.depth),/cancel/.test(n)&&!l?We(["mord","cancel-lap"],[c],t):We(["mord"],[c],t)},mathmlBuilder:(e,t)=>{let r;const n=new qt(e.label.includes("colorbox")?"mpadded":"menclose",[Gt(e.body,t)]);switch(e.label){case"\\cancel":n.setAttribute("notation","updiagonalstrike");break;case"\\bcancel":n.setAttribute("notation","downdiagonalstrike");break;case"\\phase":n.setAttribute("notation","phasorangle");break;case"\\sout":n.setAttribute("notation","horizontalstrike");break;case"\\fbox":n.setAttribute("notation","box");break;case"\\angl":n.setAttribute("notation","actuarial");break;case"\\fcolorbox":case"\\colorbox":if(r=t.fontMetrics().fboxsep*t.fontMetrics().ptPerEm,n.setAttribute("width","+"+2*r+"pt"),n.setAttribute("height","+"+2*r+"pt"),n.setAttribute("lspace",r+"pt"),n.setAttribute("voffset",r+"pt"),"\\fcolorbox"===e.label){const r=Math.max(t.fontMetrics().fboxrule,t.minRuleThickness);n.setAttribute("style","border: "+N(r)+" solid "+e.borderColor)}break;case"\\xcancel":n.setAttribute("notation","updiagonalstrike downdiagonalstrike")}return e.backgroundColor&&n.setAttribute("mathbackground",e.backgroundColor),n}}),ut({type:"enclose",names:["\\fcolorbox"],numArgs:3,allowedInText:!0,argTypes:["color","color","hbox"],handler(e,t,r){let n=e.parser,o=e.funcName;const s=sr(t[0],"color-token").color,i=sr(t[1],"color-token").color,l=t[2];return{type:"enclose",mode:n.mode,label:o,backgroundColor:i,borderColor:s,body:l}}}),ut({type:"enclose",names:["\\fbox"],numArgs:1,argTypes:["hbox"],allowedInText:!0,handler(e,t){return{type:"enclose",mode:e.parser.mode,label:"\\fbox",body:t[0]}}}),ut({type:"enclose",names:["\\cancel","\\bcancel","\\xcancel","\\phase"],numArgs:1,handler(e,t){let r=e.parser,n=e.funcName;const o=t[0];return{type:"enclose",mode:r.mode,label:n,body:o}}}),ut({type:"enclose",names:["\\sout"],numArgs:1,allowedInText:!0,handler(e,t){let r=e.parser,n=e.funcName;"math"===r.mode&&Fe({strict:r.settings.strict,errorCode:"mathVsSout",errorMsg:"LaTeX's \\sout works only in text mode",report:!0});const o=t[0];return{type:"enclose",mode:r.mode,label:n,body:o}}}),ut({type:"enclose",names:["\\angl"],numArgs:1,argTypes:["hbox"],allowedInText:!1,handler(e,t){return{type:"enclose",mode:e.parser.mode,label:"\\angl",body:t[0]}}});const Kr={};function Jr(e){let t=e.type,r=e.names,n=e.props,o=e.handler,s=e.htmlBuilder,i=e.mathmlBuilder;const l={type:t,numArgs:n.numArgs||0,allowedInText:!1,numOptionalArgs:0,handler:o};for(let e=0;e<r.length;++e)Kr[r[e]]=l;s&&(ht[t]=s),i&&(mt[t]=i)}const Qr={};function en(e,t){Qr[e]=t}class tn{constructor(e,t,r){this.lexer=void 0,this.start=void 0,this.end=void 0,this.lexer=e,this.start=t,this.end=r}static range(e,t){return t?e&&e.loc&&t.loc&&e.loc.lexer===t.loc.lexer?new tn(e.loc.lexer,e.loc.start,t.loc.end):null:e&&e.loc}}class rn{constructor(e,t){this.text=void 0,this.loc=void 0,this.noexpand=void 0,this.treatAsRelax=void 0,this.text=e,this.loc=t}range(e,t){return new rn(t,tn.range(this,e))}}function nn(e){const t=[];e.consumeSpaces();let r=e.fetch().text;for("\\relax"===r&&(e.consume(),e.consumeSpaces(),r=e.fetch().text);"\\hline"===r||"\\hdashline"===r;)e.consume(),t.push("\\hdashline"===r),e.consumeSpaces(),r=e.fetch().text;return t}const on=e=>{if(!e.parser.settings.displayMode)throw new n("{"+e.envName+"} can be used only in display mode.")},sn=new Set(["gather","gather*"]);function ln(e){if(!e.includes("ed"))return!e.includes("*")}function an(e,t,r){let o=t.hskipBeforeAndAfter,s=t.addJot,i=t.cols,l=t.arraystretch,a=t.colSeparationType,c=t.autoTag,h=t.singleRow,m=t.emptySingleRow,u=t.maxNumCols,p=t.leqno;if(e.gullet.beginGroup(),h||e.gullet.macros.set("\\cr","\\\\\\relax"),!l){const t=e.gullet.expandMacroAsText("\\arraystretch");if(null==t)l=1;else if(l=parseFloat(t),!l||l<0)throw new n("Invalid \\arraystretch: "+t)}e.gullet.beginGroup();let d=[];const g=[d],f=[],b=[],y=null!=c?[]:void 0;function x(){c&&e.gullet.macros.set("\\@eqnsw","1",!0)}function w(){y&&(e.gullet.macros.get("\\df@tag")?(y.push(e.subparse([new rn("\\df@tag")])),e.gullet.macros.set("\\df@tag",void 0,!0)):y.push(Boolean(c)&&"1"===e.gullet.macros.get("\\@eqnsw")))}for(x(),b.push(nn(e));;){const t=e.parseExpression(!1,h?"\\end":"\\\\");e.gullet.endGroup(),e.gullet.beginGroup();let o={type:"ordgroup",mode:e.mode,body:t};r&&(o={type:"styling",mode:e.mode,style:r,resetFont:!0,body:[o]}),d.push(o);const s=e.fetch().text;if("&"===s){if(u&&d.length===u){if(h||a)throw new n("Too many tab characters: &",e.nextToken);Fe({strict:e.settings.strict,errorCode:"textEnv",errorMsg:"Too few columns specified in the {array} column argument.",report:!0})}e.consume()}else{if("\\end"===s){w(),1!==d.length||"styling"!==o.type||1!==o.body.length||"ordgroup"!==o.body[0].type||0!==o.body[0].body.length||!(g.length>1)&&m||Array.isArray(null==y?void 0:y[y.length-1])||c&&!0===(null==y?void 0:y[y.length-1])||g.pop(),b.length<g.length+1&&b.push([]);break}if("\\\\"!==s)throw new n("Expected & or \\\\ or \\cr or \\end",e.nextToken);{let t;e.consume()," "!==e.gullet.future().text&&(t=e.parseSizeGroup(!0)),f.push(t?t.value:null),w(),b.push(nn(e)),d=[],g.push(d),x()}}}return e.gullet.endGroup(),e.gullet.endGroup(),{type:"array",mode:e.mode,addJot:s,arraystretch:l,body:g,cols:i,rowGaps:f,hskipBeforeAndAfter:o,hLinesBeforeRow:b,colSeparationType:a,tags:y,leqno:p}}function cn(e){return"d"===e.slice(0,1)?"display":"text"}const hn=function(e,t){let r,o;const s=e.body.length,i=e.hLinesBeforeRow;let l=0;const a=new Array(s),c=[],h=Math.max(t.fontMetrics().arrayRuleWidth,t.minRuleThickness),m=1/t.fontMetrics().ptPerEm;let u=5*m;if(e.colSeparationType&&"small"===e.colSeparationType){u=t.havingStyle(S.SCRIPT).sizeMultiplier/t.sizeMultiplier*.2778}const p="CD"===e.colSeparationType?H({number:3,unit:"ex"},t):12*m,d=3*m,g=e.arraystretch*p,f=.7*g,b=.3*g;let y=0;function x(e){for(let t=0;t<e.length;++t)t>0&&(y+=.25),c.push({pos:y,isDashed:e[t]})}for(x(i[0]),r=0;r<e.body.length;++r){const n=e.body[r];let s=f,c=b;l<n.length&&(l=n.length);const h={cells:new Array(n.length),height:0,depth:0,pos:0};for(o=0;o<n.length;++o){const e=At(n[o],t);c<e.depth&&(c=e.depth),s<e.height&&(s=e.height),h.cells[o]=e}const m=e.rowGaps[r];let u=0;m&&(u=H(m,t),u>0&&(u+=b,c<u&&(c=u),u=0)),e.addJot&&r<e.body.length-1&&(c+=d),h.height=s,h.depth=c,y+=s,h.pos=y,y+=c+u,a[r]=h,x(i[r+1])}const w=y/2+t.fontMetrics().axisHeight,v=e.cols||[],k=[];let z,M;const A=[];if(e.tags&&e.tags.some(e=>e))for(r=0;r<s;++r){const n=a[r],o=n.pos-w,s=e.tags[r];let i;i=!0===s?We(["eqn-num"],[],t):We([],!1===s?[]:wt(s,t,!0),t),i.depth=n.depth,i.height=n.height,A.push({type:"elem",elem:i,shift:o})}for(o=0,M=0;o<l||M<v.length;++o,++M){var T;let i,c=v[M],m=!0;for(;"separator"===(null==(C=c)?void 0:C.type);){var C;if(m||(z=We(["arraycolsep"],[]),z.style.width=N(t.fontMetrics().doubleRuleSep),k.push(z)),"|"!==c.separator&&":"!==c.separator)throw new n("Invalid separator type: "+c.separator);{const e="|"===c.separator?"solid":"dashed",r=We(["vertical-separator"],[],t);r.style.height=N(y),r.style.borderRightWidth=N(h),r.style.borderRightStyle=e,r.style.margin="0 "+N(-h/2);const n=y-w;n&&(r.style.verticalAlign=N(-n)),k.push(r)}M++,c=v[M],m=!1}if(o>=l)continue;var B,q;if(o>0||e.hskipBeforeAndAfter)i=null!=(B=null==(q=c)?void 0:q.pregap)?B:u,0!==i&&(z=We(["arraycolsep"],[]),z.style.width=N(i),k.push(z));const p=[];for(r=0;r<s;++r){const e=a[r],t=e.cells[o];if(!t)continue;const n=e.pos-w;t.depth=e.depth,t.height=e.height,p.push({type:"elem",elem:t,shift:n})}const d=Je({positionType:"individualShift",children:p}),g=We(["col-align-"+((null==(T=c)?void 0:T.align)||"c")],[d]);var I,R;if(k.push(g),o<l-1||e.hskipBeforeAndAfter)i=null!=(I=null==(R=c)?void 0:R.postgap)?I:u,0!==i&&(z=We(["arraycolsep"],[]),z.style.width=N(i),k.push(z))}let O=We(["mtable"],k);if(c.length>0){const e=$e("katex-hline",t,h),r=$e("katex-hdashline",t,h),n=[{type:"elem",elem:O,shift:0}];for(;c.length>0;){const t=c.pop(),o=t.pos-w;t.isDashed?n.push({type:"elem",elem:r,shift:o}):n.push({type:"elem",elem:e,shift:o})}O=Je({positionType:"individualShift",children:n})}if(0===A.length)return We(["mord"],[O],t);{const e=Je({positionType:"individualShift",children:A}),r=We(["katex-tag"],[e],t);return Ze([O,r])}},mn={c:"center ",l:"left ",r:"right "},un=function(e,t){const r=[],n=new qt("mtd",[],["mtr-glue"]),o=new qt("mtd",[],["mml-eqn-num"]);for(let s=0;s<e.body.length;s++){const i=e.body[s],l=[];for(let e=0;e<i.length;e++)l.push(new qt("mtd",[Gt(i[e],t)]));e.tags&&e.tags[s]&&(l.unshift(n),l.push(n),e.leqno?l.unshift(o):l.push(o)),r.push(new qt("mtr",l))}let s=new qt("mtable",r);const i=.5===e.arraystretch?.1:.16+e.arraystretch-1+(e.addJot?.09:0);s.setAttribute("rowspacing",N(i));let l="",a="";if(e.cols&&e.cols.length>0){const t=e.cols;let r="",n=!1,o=0,i=t.length;"separator"===t[0].type&&(l+="top ",o=1),"separator"===t[t.length-1].type&&(l+="bottom ",i-=1);for(let e=o;e<i;e++){const o=t[e];"align"===o.type?(a+=mn[o.align],n&&(r+="none "),n=!0):"separator"===o.type&&n&&(r+="|"===o.separator?"solid ":"dashed ",n=!1)}s.setAttribute("columnalign",a.trim()),/[sd]/.test(r)&&s.setAttribute("columnlines",r.trim())}if("align"===e.colSeparationType){const t=e.cols||[];let r="";for(let e=1;e<t.length;e++)r+=e%2?"0em ":"1em ";s.setAttribute("columnspacing",r.trim())}else"alignat"===e.colSeparationType||"gather"===e.colSeparationType?s.setAttribute("columnspacing","0em"):"small"===e.colSeparationType?s.setAttribute("columnspacing","0.2778em"):"CD"===e.colSeparationType?s.setAttribute("columnspacing","0.5em"):s.setAttribute("columnspacing","1em");let c="";const h=e.hLinesBeforeRow;l+=h[0].length>0?"left ":"",l+=h[h.length-1].length>0?"right ":"";for(let e=1;e<h.length-1;e++)c+=0===h[e].length?"none ":h[e][0]?"dashed ":"solid ";return/[sd]/.test(c)&&s.setAttribute("rowlines",c.trim()),""!==l&&(s=new qt("menclose",[s]),s.setAttribute("notation",l.trim())),e.arraystretch&&e.arraystretch<1&&(s=new qt("mstyle",[s]),s.setAttribute("scriptlevel","1")),s},pn=function(e,t){e.envName.includes("ed")||on(e);const r=[],o="split"===e.envName,s=an(e.parser,{cols:r,addJot:!0,autoTag:o?void 0:ln(e.envName),emptySingleRow:!0,colSeparationType:e.envName.includes("at")?"alignat":"align",maxNumCols:o?2:void 0,leqno:e.parser.settings.leqno},"display");let i=0,l=0;const a={type:"ordgroup",mode:e.mode,body:[]};if(t[0]&&"ordgroup"===t[0].type){const e="Number of columns should be a positive integer",r=ar(t[0],e);if(!/^[0-9]+$/.test(r)||Number(r)<1)throw new n(e,t[0]);i=Number(r),l=2*i}const c=!l;s.body.forEach(function(e){for(let t=1;t<e.length;t+=2){const r=sr(e[t],"styling");sr(r.body[0],"ordgroup").body.unshift(a)}if(c)l<e.length&&(l=e.length);else{const t=e.length/2;if(i<t)throw new n("Too many math in a row: expected "+i+", but got "+t,e[0])}});for(let e=0;e<l;++e){let t="r",n=0;e%2==1?t="l":e>0&&c&&(n=1),r[e]={type:"align",align:t,pregap:n,postgap:0}}return s.colSeparationType=c?"align":"alignat",s};Jr({type:"array",names:["array","darray"],props:{numArgs:1},handler(e,t){const r=(lr(t[0])?[t[0]]:sr(t[0],"ordgroup").body).map(function(e){const t=ir(e).text;if("lcr".includes(t))return{type:"align",align:t};if("|"===t)return{type:"separator",separator:"|"};if(":"===t)return{type:"separator",separator:":"};throw new n("Unknown column alignment: "+t,e)}),o={cols:r,hskipBeforeAndAfter:!0,maxNumCols:r.length};return an(e.parser,o,cn(e.envName))},htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["matrix","pmatrix","bmatrix","Bmatrix","vmatrix","Vmatrix","matrix*","pmatrix*","bmatrix*","Bmatrix*","vmatrix*","Vmatrix*"],props:{numArgs:0},handler(e){const t={matrix:null,pmatrix:["(",")"],bmatrix:["[","]"],Bmatrix:["\\{","\\}"],vmatrix:["|","|"],Vmatrix:["\\Vert","\\Vert"]}[e.envName.replace("*","")];let r="c";const o={hskipBeforeAndAfter:!1,cols:[{type:"align",align:r}]};if("*"===e.envName.charAt(e.envName.length-1)){const t=e.parser;if(t.consumeSpaces(),"["===t.fetch().text){if(t.consume(),t.consumeSpaces(),r=t.fetch().text,!"lcr".includes(r))throw new n("Expected l or c or r",t.nextToken);t.consume(),t.consumeSpaces(),t.expect("]"),t.consume(),o.cols=[{type:"align",align:r}]}}const s=an(e.parser,o,cn(e.envName)),i=Math.max(0,...s.body.map(e=>e.length));return s.cols=new Array(i).fill({type:"align",align:r}),t?{type:"leftright",mode:e.mode,body:[s],left:t[0],right:t[1],rightColor:void 0}:s},htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["smallmatrix"],props:{numArgs:0},handler(e){const t=an(e.parser,{arraystretch:.5},"script");return t.colSeparationType="small",t},htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["subarray"],props:{numArgs:1},handler(e,t){const r=(lr(t[0])?[t[0]]:sr(t[0],"ordgroup").body).map(function(e){const t=ir(e).text;if("lc".includes(t))return{type:"align",align:t};throw new n("Unknown column alignment: "+t,e)});if(r.length>1)throw new n("{subarray} can contain only one column");const o={cols:r,hskipBeforeAndAfter:!1,arraystretch:.5},s=an(e.parser,o,"script");if(s.body.length>0&&s.body[0].length>1)throw new n("{subarray} can contain only one column");return s},htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["cases","dcases","rcases","drcases"],props:{numArgs:0},handler(e){const t=an(e.parser,{arraystretch:1.2,cols:[{type:"align",align:"l",pregap:0,postgap:1},{type:"align",align:"l",pregap:0,postgap:0}]},cn(e.envName));return{type:"leftright",mode:e.mode,body:[t],left:e.envName.includes("r")?".":"\\{",right:e.envName.includes("r")?"\\}":".",rightColor:void 0}},htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["align","align*","aligned","split"],props:{numArgs:0},handler:pn,htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["gathered","gather","gather*"],props:{numArgs:0},handler(e){sn.has(e.envName)&&on(e);const t={cols:[{type:"align",align:"c"}],addJot:!0,colSeparationType:"gather",autoTag:ln(e.envName),emptySingleRow:!0,leqno:e.parser.settings.leqno};return an(e.parser,t,"display")},htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["alignat","alignat*","alignedat"],props:{numArgs:1},handler:pn,htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["equation","equation*"],props:{numArgs:0},handler(e){on(e);const t={autoTag:ln(e.envName),emptySingleRow:!0,singleRow:!0,maxNumCols:1,leqno:e.parser.settings.leqno};return an(e.parser,t,"display")},htmlBuilder:hn,mathmlBuilder:un}),Jr({type:"array",names:["CD"],props:{numArgs:0},handler(e){return on(e),function(e){const t=[];for(e.gullet.beginGroup(),e.gullet.macros.set("\\cr","\\\\\\relax"),e.gullet.beginGroup();;){t.push(e.parseExpression(!1,"\\\\")),e.gullet.endGroup(),e.gullet.beginGroup();const r=e.fetch().text;if("&"!==r&&"\\\\"!==r){if("\\end"===r){0===t[t.length-1].length&&t.pop();break}throw new n("Expected \\\\ or \\cr or \\end",e.nextToken)}e.consume()}let r=[];const o=[r];for(let s=0;s<t.length;s++){const i=t[s];let l=gr();for(let t=0;t<i.length;t++)if(fr(i[t])){r.push(l),t+=1;const o=ir(i[t]).text,s=new Array(2);if(s[0]={type:"ordgroup",mode:"math",body:[]},s[1]={type:"ordgroup",mode:"math",body:[]},"=|.".includes(o));else{if(!"<>AV".includes(o))throw new n('Expected one of "<>AV=|." after @',i[t]);for(let e=0;e<2;e++){let r=!0;for(let l=t+1;l<i.length;l++){if(br(i[l],o)){r=!1,t=l;break}if(fr(i[l]))throw new n("Missing a "+o+" character to complete a CD arrow.",i[l]);s[e].body.push(i[l])}if(r)throw new n("Missing a "+o+" character to complete a CD arrow.",i[t])}}const a={type:"styling",body:[yr(o,s,e)],mode:"math",style:"display",resetFont:!0};r.push(a),l=gr()}else l.body.push(i[t]);s%2==0?r.push(l):r.shift(),r=[],o.push(r)}return e.gullet.endGroup(),e.gullet.endGroup(),{type:"array",mode:"math",body:o,arraystretch:1,addJot:!0,rowGaps:[null],cols:new Array(o[0].length).fill({type:"align",align:"c",pregap:.25,postgap:.25}),colSeparationType:"CD",hLinesBeforeRow:new Array(o.length+1).fill([])}}(e.parser)},htmlBuilder:hn,mathmlBuilder:un}),en("\\nonumber","\\gdef\\@eqnsw{0}"),en("\\notag","\\nonumber"),ut({type:"text",names:["\\hline","\\hdashline"],numArgs:0,allowedInText:!0,allowedInMath:!0,handler(e,t){throw new n(e.funcName+" valid only within array environment")}});var dn=Kr;ut({type:"environment",names:["\\begin","\\end"],numArgs:1,argTypes:["text"],handler(e,t){let r=e.parser,o=e.funcName;const s=t[0];if("ordgroup"!==s.type)throw new n("Invalid environment name",s);const i=ar(s,"Environment name should contain only text characters and spaces",!0);if("\\begin"===o){if(!Object.prototype.hasOwnProperty.call(dn,i))throw new n("No such environment: "+i,s);const e=dn[i],t=r.parseArguments("\\begin{"+i+"}",e),o=t.args,l=t.optArgs,a={mode:r.mode,envName:i,parser:r},c=e.handler(a,o,l);r.expect("\\end",!1);const h=r.nextToken,m=sr(r.parseFunction(),"environment");if(m.name!==i)throw new n("Mismatch: \\begin{"+i+"} matched by \\end{"+m.name+"}",h);return c}return{type:"environment",mode:r.mode,name:i,nameGroup:s}}});const gn={"\\Bbb":"\\mathbb","\\bold":"\\mathbf","\\frak":"\\mathfrak"};ut({type:"font",names:["\\mathrm","\\mathit","\\mathbf","\\mathnormal","\\mathsfit","\\mathbb","\\mathcal","\\mathfrak","\\mathscr","\\mathsf","\\mathtt","\\Bbb","\\bold","\\frak"],numArgs:1,allowedInArgument:!0,handler:(e,t)=>{let r=e.parser,n=e.funcName;const o=dt(t[0]),s=n in gn?gn[n]:n;return{type:"font",mode:r.mode,font:s.slice(1),body:o}},htmlBuilder:(e,t)=>{const r=e.font,n=t.withFont(r);return At(e.body,n)},mathmlBuilder:(e,t)=>{const r=e.font,n=t.withFont(r);return Gt(e.body,n)}}),ut({type:"mclass",names:["\\boldsymbol","\\bm"],numArgs:1,handler:(e,t)=>{let r=e.parser;const n=t[0];return{type:"mclass",mode:r.mode,mclass:pr(n),body:[{type:"font",mode:r.mode,font:"boldsymbol",body:n}],isCharacterBox:m(n)}}}),ut({type:"font",names:["\\rm","\\sf","\\tt","\\bf","\\it","\\cal"],numArgs:0,allowedInText:!0,handler:(e,t)=>{let r=e.parser,n=e.funcName,o=e.breakOnTokenText;const s=r.mode,i=r.parseExpression(!0,o);return{type:"font",mode:s,font:"math"+n.slice(1),body:{type:"ordgroup",mode:r.mode,body:i}}}});const fn=(e,t)=>{if(!t)return e;return{type:"styling",mode:e.mode,style:t,body:[e]}};ut({type:"genfrac",names:["\\cfrac","\\dfrac","\\frac","\\tfrac","\\dbinom","\\binom","\\tbinom","\\\\atopfrac","\\\\bracefrac","\\\\brackfrac"],numArgs:2,allowedInArgument:!0,handler:(e,t)=>{let r=e.parser,n=e.funcName;const o=t[0],s=t[1];let i,l=null,a=null;switch(n){case"\\cfrac":case"\\dfrac":case"\\frac":case"\\tfrac":i=!0;break;case"\\\\atopfrac":i=!1;break;case"\\dbinom":case"\\binom":case"\\tbinom":i=!1,l="(",a=")";break;case"\\\\bracefrac":i=!1,l="\\{",a="\\}";break;case"\\\\brackfrac":i=!1,l="[",a="]";break;default:throw new Error("Unrecognized genfrac command")}const c="\\cfrac"===n;let h=null;return c||n.startsWith("\\d")?h="display":n.startsWith("\\t")&&(h="text"),fn({type:"genfrac",mode:r.mode,numer:o,denom:s,continued:c,hasBarLine:i,leftDelim:l,rightDelim:a,barSize:null},h)},htmlBuilder:(e,t)=>{const r=t.style,n=r.fracNum(),o=r.fracDen();let s;s=t.havingStyle(n);const i=At(e.numer,s,t);if(e.continued){const e=8.5/t.fontMetrics().ptPerEm,r=3.5/t.fontMetrics().ptPerEm;i.height=i.height<e?e:i.height,i.depth=i.depth<r?r:i.depth}s=t.havingStyle(o);const l=At(e.denom,s,t);let a,c,h,m,u,p,d,g,f,b;if(e.hasBarLine?(e.barSize?(c=H(e.barSize,t),a=$e("frac-line",t,c)):a=$e("frac-line",t),c=a.height,h=a.height):(a=null,c=0,h=t.fontMetrics().defaultRuleThickness),r.size===S.DISPLAY.size?(m=t.fontMetrics().num1,u=c>0?3*h:7*h,p=t.fontMetrics().denom1):(c>0?(m=t.fontMetrics().num2,u=h):(m=t.fontMetrics().num3,u=3*h),p=t.fontMetrics().denom2),a){const e=t.fontMetrics().axisHeight;m-i.depth-(e+.5*c)<u&&(m+=u-(m-i.depth-(e+.5*c))),e-.5*c-(l.height-p)<u&&(p+=u-(e-.5*c-(l.height-p)));d=Je({positionType:"individualShift",children:[{type:"elem",elem:l,shift:p},{type:"elem",elem:a,shift:-(e-.5*c)},{type:"elem",elem:i,shift:-m}]})}else{const e=m-i.depth-(l.height-p);e<u&&(m+=.5*(u-e),p+=.5*(u-e)),d=Je({positionType:"individualShift",children:[{type:"elem",elem:l,shift:p},{type:"elem",elem:i,shift:-m}]})}return s=t.havingStyle(r),d.height*=s.sizeMultiplier/t.sizeMultiplier,d.depth*=s.sizeMultiplier/t.sizeMultiplier,g=r.size===S.DISPLAY.size?t.fontMetrics().delim1:r.size===S.SCRIPTSCRIPT.size?t.havingStyle(S.SCRIPT).fontMetrics().delim2:t.fontMetrics().delim2,f=null==e.leftDelim?Mt(t,["mopen"]):Ur(e.leftDelim,g,!0,t.havingStyle(r),e.mode,["mopen"]),b=e.continued?We([]):null==e.rightDelim?Mt(t,["mclose"]):Ur(e.rightDelim,g,!0,t.havingStyle(r),e.mode,["mclose"]),We(["mord"].concat(s.sizingClasses(t)),[f,We(["mfrac"],[d]),b],t)},mathmlBuilder:(e,t)=>{const r=new qt("mfrac",[Gt(e.numer,t),Gt(e.denom,t)]);if(e.hasBarLine){if(e.barSize){const n=H(e.barSize,t);r.setAttribute("linethickness",N(n))}}else r.setAttribute("linethickness","0px");if(null!=e.leftDelim||null!=e.rightDelim){const t=[];if(null!=e.leftDelim){const r=new qt("mo",[new It(e.leftDelim.replace("\\",""))]);r.setAttribute("fence","true"),t.push(r)}if(t.push(r),null!=e.rightDelim){const r=new qt("mo",[new It(e.rightDelim.replace("\\",""))]);r.setAttribute("fence","true"),t.push(r)}return Nt(t)}return r}}),ut({type:"infix",names:["\\over","\\choose","\\atop","\\brace","\\brack"],numArgs:0,infix:!0,handler(e){let t,r=e.parser,n=e.funcName,o=e.token;switch(n){case"\\over":t="\\frac";break;case"\\choose":t="\\binom";break;case"\\atop":t="\\\\atopfrac";break;case"\\brace":t="\\\\bracefrac";break;case"\\brack":t="\\\\brackfrac";break;default:throw new Error("Unrecognized infix genfrac command")}return{type:"infix",mode:r.mode,replaceWith:t,token:o}}});const bn=["display","text","script","scriptscript"],yn=function(e){let t=null;return e.length>0&&(t=e,t="."===t?null:t),t};ut({type:"genfrac",names:["\\genfrac"],numArgs:6,allowedInArgument:!0,argTypes:["math","math","size","text","math","math"],handler(e,t){let r=e.parser;const n=t[4],o=t[5],s=dt(t[0]),i="atom"===s.type&&"open"===s.family?yn(s.text):null,l=dt(t[1]),a="atom"===l.type&&"close"===l.family?yn(l.text):null,c=sr(t[2],"size");let h,m=null;c.isBlank?h=!0:(m=c.value,h=m.number>0);let u=null,p=t[3];if("ordgroup"===p.type){if(p.body.length>0){const e=sr(p.body[0],"textord");u=bn[Number(e.text)]}}else p=sr(p,"textord"),u=bn[Number(p.text)];return fn({type:"genfrac",mode:r.mode,numer:n,denom:o,continued:!1,hasBarLine:h,barSize:m,leftDelim:i,rightDelim:a},u)}}),ut({type:"infix",names:["\\above"],numArgs:1,argTypes:["size"],infix:!0,handler(e,t){let r=e.parser,n=(e.funcName,e.token);return{type:"infix",mode:r.mode,replaceWith:"\\\\abovefrac",size:sr(t[0],"size").value,token:n}}}),ut({type:"genfrac",names:["\\\\abovefrac"],numArgs:3,argTypes:["math","size","math"],handler:(e,t)=>{let r=e.parser;e.funcName;const n=t[0],o=sr(t[1],"infix").size;if(!o)throw new Error("\\\\abovefrac expected size, but got "+String(o));const s=t[2],i=o.number>0;return{type:"genfrac",mode:r.mode,numer:n,denom:s,continued:!1,hasBarLine:i,barSize:o,leftDelim:null,rightDelim:null}}});const xn=(e,t)=>{const r=t.style;let n,o;"supsub"===e.type?(n=e.sup?At(e.sup,t.havingStyle(r.sup()),t):At(e.sub,t.havingStyle(r.sub()),t),o=sr(e.base,"horizBrace")):o=sr(e,"horizBrace");const s=At(o.base,t.havingBaseStyle(S.DISPLAY)),i=rr(o,t);let l;if(l=o.isOver?Je({positionType:"firstBaseline",children:[{type:"elem",elem:s},{type:"kern",size:.1},{type:"elem",elem:i,wrapperClasses:["svg-align"]}]}):Je({positionType:"bottom",positionData:s.depth+.1+i.height,children:[{type:"elem",elem:i,wrapperClasses:["svg-align"]},{type:"kern",size:.1},{type:"elem",elem:s}]}),n){const e=We(["minner",o.isOver?"mover":"munder"],[l],t);l=o.isOver?Je({positionType:"firstBaseline",children:[{type:"elem",elem:e},{type:"kern",size:.2},{type:"elem",elem:n}]}):Je({positionType:"bottom",positionData:e.depth+.2+n.height+n.depth,children:[{type:"elem",elem:n},{type:"kern",size:.2},{type:"elem",elem:e}]})}return We(["minner",o.isOver?"mover":"munder"],[l],t)};ut({type:"horizBrace",names:["\\overbrace","\\underbrace","\\overbracket","\\underbracket"],numArgs:1,handler(e,t){let r=e.parser,n=e.funcName;return{type:"horizBrace",mode:r.mode,label:n,isOver:n.includes("\\over"),base:t[0]}},htmlBuilder:xn,mathmlBuilder:(e,t)=>{const r=Qt(e.label);return new qt(e.isOver?"mover":"munder",[Gt(e.base,t),r])}}),ut({type:"href",names:["\\href"],numArgs:2,argTypes:["url","original"],allowedInText:!0,handler:(e,t)=>{let r=e.parser;const n=t[1],o=sr(t[0],"url").url;return r.settings.isTrusted({command:"\\href",url:o})?{type:"href",mode:r.mode,href:o,body:gt(n)}:r.formatUnsupportedCmd("\\href")},htmlBuilder:(e,t)=>{const r=wt(e.body,t,!1);return function(e,t,r,n){const o=new U(e,t,r,n);return Xe(o),o}(e.href,[],r,t)},mathmlBuilder:(e,t)=>{let r=Vt(e.body,t);return r instanceof qt||(r=new qt("mrow",[r])),r.setAttribute("href",e.href),r}}),ut({type:"href",names:["\\url"],numArgs:1,argTypes:["url"],allowedInText:!0,handler:(e,t)=>{let r=e.parser;const n=sr(t[0],"url").url;if(!r.settings.isTrusted({command:"\\url",url:n}))return r.formatUnsupportedCmd("\\url");const o=[];for(let e=0;e<n.length;e++){let t=n[e];"~"===t&&(t="\\textasciitilde"),o.push({type:"textord",mode:"text",text:t})}const s={type:"text",mode:r.mode,font:"\\texttt",body:o};return{type:"href",mode:r.mode,href:n,body:gt(s)}}}),ut({type:"hbox",names:["\\hbox"],numArgs:1,argTypes:["text"],allowedInText:!0,primitive:!0,handler(e,t){return{type:"hbox",mode:e.parser.mode,body:gt(t[0])}},htmlBuilder(e,t){const r=wt(e.body,t.withFont(""),!1);return Ze(r)},mathmlBuilder(e,t){return new qt("mrow",Pt(e.body,t.withFont("")))}}),ut({type:"html",names:["\\htmlClass","\\htmlId","\\htmlStyle","\\htmlData"],numArgs:2,argTypes:["raw","original"],allowedInText:!0,handler:(e,t)=>{let r=e.parser,o=e.funcName;e.token;const s=sr(t[0],"raw").string,i=t[1];let l;r.settings.strict&&Fe({strict:r.settings.strict,errorCode:"htmlExtension",errorMsg:"HTML extension is disabled on strict mode",report:!0});const a={};switch(o){case"\\htmlClass":a.class=s,l={command:"\\htmlClass",class:s};break;case"\\htmlId":a.id=s,l={command:"\\htmlId",id:s};break;case"\\htmlStyle":a.style=s,l={command:"\\htmlStyle",style:s};break;case"\\htmlData":{const e="{,}",t=[];let r="";for(let n=0;n<s.length;n++)s.startsWith(e,n)?(r+=",",n+=e.length-1):","===s[n]?(t.push(r),r=""):r+=s[n];t.push(r);for(let e=0;e<t.length;e++){const r=t[e],o=r.indexOf("=");if(o<0)throw new n("\\htmlData key/value '"+r+"' missing equals sign");const s=r.slice(0,o),i=r.slice(o+1);a["data-"+s.trim()]=i}l={command:"\\htmlData",attributes:a};break}default:throw new Error("Unrecognized html command")}return r.settings.isTrusted(l)?{type:"html",mode:r.mode,attributes:a,body:gt(i)}:r.formatUnsupportedCmd(o)},htmlBuilder:(e,t)=>{const r=wt(e.body,t,!1),n=["enclosing"];e.attributes.class&&n.push(...e.attributes.class.trim().split(/\s+/));const o=We(n,r,t);for(const t of Object.entries(e.attributes)){const e=t[0],r=t[1];"class"!==e&&o.setAttribute(e,r)}return o},mathmlBuilder:(e,t)=>Vt(e.body,t)}),ut({type:"htmlmathml",names:["\\html@mathml"],numArgs:2,allowedInArgument:!0,allowedInText:!0,handler:(e,t)=>({type:"htmlmathml",mode:e.parser.mode,html:gt(t[0]),mathml:gt(t[1])}),htmlBuilder:(e,t)=>{const r=wt(e.html,t,!1);return Ze(r)},mathmlBuilder:(e,t)=>Vt(e.mathml,t)});const wn=function(e){if(/^[-+]? *(\d+(\.\d*)?|\.\d+)$/.test(e))return{number:+e,unit:"bp"};{const t=/([-+]?) *(\d+(?:\.\d*)?|\.\d+) *([a-z]{2})/.exec(e);if(!t)throw new n("Invalid size: '"+e+"' in \\includegraphics");const r={number:+(t[1]+t[2]),unit:t[3]};if(!E(r))throw new n("Invalid unit: '"+r.unit+"' in \\includegraphics.");return r}};ut({type:"includegraphics",names:["\\includegraphics"],numArgs:1,numOptionalArgs:1,argTypes:["raw","url"],allowedInText:!1,handler:(e,t,r)=>{let o=e.parser,s={number:0,unit:"em"},i={number:.9,unit:"em"},l={number:0,unit:"em"},a="";if(r[0]){const e=sr(r[0],"raw").string.split(",");for(let t=0;t<e.length;t++){const r=e[t].split("=");if(2===r.length){const e=r[1].trim();switch(r[0].trim()){case"alt":a=e;break;case"width":s=wn(e);break;case"height":i=wn(e);break;case"totalheight":l=wn(e);break;default:throw new n("Invalid key: '"+r[0]+"' in \\includegraphics.")}}}}const c=sr(t[0],"url").url;return""===a&&(a=c,a=a.replace(/^.*[\\/]/,""),a=a.substring(0,a.lastIndexOf("."))),o.settings.isTrusted({command:"\\includegraphics",url:c})?{type:"includegraphics",mode:o.mode,alt:a,width:s,height:i,totalheight:l,src:c}:o.formatUnsupportedCmd("\\includegraphics")},htmlBuilder:(e,t)=>{const r=H(e.height,t);let n=0;e.totalheight.number>0&&(n=H(e.totalheight,t)-r);let o=0;e.width.number>0&&(o=H(e.width,t));const s={height:N(r+n)};o>0&&(s.width=N(o)),n>0&&(s.verticalAlign=N(-n));const i=new Y(e.src,e.alt,s);return i.height=r,i.depth=n,i},mathmlBuilder:(e,t)=>{const r=new qt("mglyph",[]);r.setAttribute("alt",e.alt);const n=H(e.height,t);let o=0;if(e.totalheight.number>0&&(o=H(e.totalheight,t)-n,r.setAttribute("valign",N(-o))),r.setAttribute("height",N(n+o)),e.width.number>0){const n=H(e.width,t);r.setAttribute("width",N(n))}return r.setAttribute("src",e.src),r}}),ut({type:"kern",names:["\\kern","\\mkern","\\hskip","\\mskip"],numArgs:1,argTypes:["size"],primitive:!0,allowedInText:!0,handler(e,t){let r=e.parser,n=e.funcName;const o=sr(t[0],"size");if(r.settings.strict){const e="m"===n[1],t="mu"===o.value.unit;e?(t||Fe({strict:r.settings.strict,errorCode:"mathVsTextUnits",errorMsg:"LaTeX's "+n+" supports only mu units, not "+o.value.unit+" units",report:!0}),"math"!==r.mode&&Fe({strict:r.settings.strict,errorCode:"mathVsTextUnits",errorMsg:"LaTeX's "+n+" works only in math mode",report:!0})):t&&Fe({strict:r.settings.strict,errorCode:"mathVsTextUnits",errorMsg:"LaTeX's "+n+" doesn't support mu units",report:!0})}return{type:"kern",mode:r.mode,dimension:o.value}},htmlBuilder(e,t){return Qe(e.dimension,t)},mathmlBuilder(e,t){const r=H(e.dimension,t);return new Rt(r)}}),ut({type:"lap",names:["\\mathllap","\\mathrlap","\\mathclap"],numArgs:1,allowedInText:!0,handler:(e,t)=>{let r=e.parser,n=e.funcName;const o=t[0];return{type:"lap",mode:r.mode,alignment:n.slice(5),body:o}},htmlBuilder:(e,t)=>{let r;"clap"===e.alignment?(r=We([],[At(e.body,t)]),r=We(["katex-inner"],[r],t)):r=We(["katex-inner"],[At(e.body,t)]);const n=We(["katex-fix"],[]);let o=We([e.alignment],[r,n],t);const s=We(["katex-strut"]);return s.style.height=N(o.height+o.depth),o.depth&&(s.style.verticalAlign=N(-o.depth)),o.children.unshift(s),o=We(["katex-thinbox"],[o],t),We(["mord","katex-vbox"],[o],t)},mathmlBuilder:(e,t)=>{const r=new qt("mpadded",[Gt(e.body,t)]);if("rlap"!==e.alignment){const t="llap"===e.alignment?"-1":"-0.5";r.setAttribute("lspace",t+"width")}return r.setAttribute("width","0px"),r}}),ut({type:"styling",names:["\\(","$"],numArgs:0,allowedInText:!0,allowedInMath:!1,handler(e,t){let r=e.funcName,n=e.parser;const o=n.mode;n.switchMode("math");const s="\\("===r?"\\)":"$",i=n.parseExpression(!1,s);return n.expect(s),n.switchMode(o),{type:"styling",mode:n.mode,style:"text",resetFont:!0,body:i}}}),ut({type:"text",names:["\\)","\\]"],numArgs:0,allowedInText:!0,allowedInMath:!1,handler(e,t){throw new n("Mismatched "+e.funcName)}});const vn=(e,t)=>{switch(t.style.size){case S.DISPLAY.size:return e.display;case S.TEXT.size:return e.text;case S.SCRIPT.size:return e.script;case S.SCRIPTSCRIPT.size:return e.scriptscript;default:return e.text}};ut({type:"mathchoice",names:["\\mathchoice"],numArgs:4,primitive:!0,handler:(e,t)=>({type:"mathchoice",mode:e.parser.mode,display:gt(t[0]),text:gt(t[1]),script:gt(t[2]),scriptscript:gt(t[3])}),htmlBuilder:(e,t)=>{const r=vn(e,t),n=wt(r,t,!1);return Ze(n)},mathmlBuilder:(e,t)=>{const r=vn(e,t);return Vt(r,t)}});const kn=(e,t,r,n,o,s,i)=>{e=We([],[e]);const l=r&&m(r);let a,c,h;if(t){const e=At(t,n.havingStyle(o.sup()),n);c={elem:e,kern:Math.max(n.fontMetrics().bigOpSpacing1,n.fontMetrics().bigOpSpacing3-e.depth)}}if(r){const e=At(r,n.havingStyle(o.sub()),n);a={elem:e,kern:Math.max(n.fontMetrics().bigOpSpacing2,n.fontMetrics().bigOpSpacing4-e.height)}}if(c&&a){const t=n.fontMetrics().bigOpSpacing5+a.elem.height+a.elem.depth+a.kern+e.depth+i;h=Je({positionType:"bottom",positionData:t,children:[{type:"kern",size:n.fontMetrics().bigOpSpacing5},{type:"elem",elem:a.elem,marginLeft:N(-s)},{type:"kern",size:a.kern},{type:"elem",elem:e},{type:"kern",size:c.kern},{type:"elem",elem:c.elem,marginLeft:N(s)},{type:"kern",size:n.fontMetrics().bigOpSpacing5}]})}else if(a){const t=e.height-i;h=Je({positionType:"top",positionData:t,children:[{type:"kern",size:n.fontMetrics().bigOpSpacing5},{type:"elem",elem:a.elem,marginLeft:N(-s)},{type:"kern",size:a.kern},{type:"elem",elem:e}]})}else{if(!c)return e;{const t=e.depth+i;h=Je({positionType:"bottom",positionData:t,children:[{type:"elem",elem:e},{type:"kern",size:c.kern},{type:"elem",elem:c.elem,marginLeft:N(s)},{type:"kern",size:n.fontMetrics().bigOpSpacing5}]})}}const u=[h];if(a&&0!==s&&!l){const e=We(["mspace"],[],n);e.style.marginRight=N(s),u.unshift(e)}return We(["mop","op-limits"],u,n)},zn=new Set(["\\smallint"]),Sn=(e,t)=>{let r,n,o,s=!1;"supsub"===e.type?(r=e.sup,n=e.sub,o=sr(e.base,"op"),s=!0):o=sr(e,"op");const i=t.style;let l,a,c=!1;if(i.size===S.DISPLAY.size&&o.symbol&&!zn.has(o.name)&&(c=!0),o.symbol){const e=c?"Size2-Regular":"Size1-Regular";let r="";if("\\oiint"!==o.name&&"\\oiiint"!==o.name||(r=o.name.slice(1),o.name="oiint"===r?"\\iint":"\\iiint"),l=Ve(o.name,e,"math",t,["mop","op-symbol",c?"large-op":"small-op"]),a=l.italic,r.length>0){const e=nt(r+"Size"+(c?"2":"1"),t);l=Je({positionType:"individualShift",children:[{type:"elem",elem:l,shift:0},{type:"elem",elem:e,shift:c?.08:0}]}),o.name="\\"+r,l.classes.unshift("mop"),l.italic=a}}else if(o.body){const e=wt(o.body,t,!0);1===e.length&&e[0]instanceof W?(l=e[0],l.classes[0]="mop"):l=We(["mop"],e,t)}else{const e=[];for(let r=1;r<o.name.length;r++)e.push(Ge(o.name[r],o.mode,t));l=We(["mop"],e,t)}let h=0,m=0;var u;(l instanceof W||"\\oiint"===o.name||"\\oiiint"===o.name)&&!o.suppressBaseShift&&(h=(l.height-l.depth)/2-t.fontMetrics().axisHeight,m=null!=(u=l.italic)?u:0);return s?kn(l,r,n,t,i,m,h):(h&&(l.style.position="relative",l.style.top=N(h)),l)},Mn={"\u220f":"\\prod","\u2210":"\\coprod","\u2211":"\\sum","\u22c0":"\\bigwedge","\u22c1":"\\bigvee","\u22c2":"\\bigcap","\u22c3":"\\bigcup","\u2a00":"\\bigodot","\u2a01":"\\bigoplus","\u2a02":"\\bigotimes","\u2a04":"\\biguplus","\u2a06":"\\bigsqcup"};ut({type:"op",names:["\\coprod","\\bigvee","\\bigwedge","\\biguplus","\\bigcap","\\bigcup","\\intop","\\prod","\\sum","\\bigotimes","\\bigoplus","\\bigodot","\\bigsqcup","\\smallint","\u220f","\u2210","\u2211","\u22c0","\u22c1","\u22c2","\u22c3","\u2a00","\u2a01","\u2a02","\u2a04","\u2a06"],numArgs:0,handler:(e,t)=>{let r=e.parser,n=e.funcName;return 1===n.length&&(n=Mn[n]),{type:"op",mode:r.mode,limits:!0,parentIsSupSub:!1,symbol:!0,name:n}},htmlBuilder:Sn,mathmlBuilder:(e,t)=>{let r;if(e.symbol)r=new qt("mo",[Ht(e.name,e.mode)]),zn.has(e.name)&&r.setAttribute("largeop","false");else if(e.body)r=new qt("mo",Pt(e.body,t));else{r=new qt("mi",[new It(e.name.slice(1))]);const t=new qt("mo",[Ht("\u2061","text")]);r=e.parentIsSupSub?new qt("mrow",[r,t]):Bt([r,t])}return r}}),ut({type:"op",names:["\\mathop"],numArgs:1,primitive:!0,handler:(e,t)=>{let r=e.parser;const n=t[0];return{type:"op",mode:r.mode,limits:!1,parentIsSupSub:!1,symbol:!1,body:gt(n)}}});const An={"\u222b":"\\int","\u222c":"\\iint","\u222d":"\\iiint","\u222e":"\\oint","\u222f":"\\oiint","\u2230":"\\oiiint"};ut({type:"op",names:["\\arcsin","\\arccos","\\arctan","\\arctg","\\arcctg","\\arg","\\ch","\\cos","\\cosec","\\cosh","\\cot","\\cotg","\\coth","\\csc","\\ctg","\\cth","\\deg","\\dim","\\exp","\\hom","\\ker","\\lg","\\ln","\\log","\\sec","\\sin","\\sinh","\\sh","\\tan","\\tanh","\\tg","\\th"],numArgs:0,handler(e){let t=e.parser,r=e.funcName;return{type:"op",mode:t.mode,limits:!1,parentIsSupSub:!1,symbol:!1,name:r}}}),ut({type:"op",names:["\\det","\\gcd","\\inf","\\lim","\\max","\\min","\\Pr","\\sup"],numArgs:0,handler(e){let t=e.parser,r=e.funcName;return{type:"op",mode:t.mode,limits:!0,parentIsSupSub:!1,symbol:!1,name:r}}}),ut({type:"op",names:["\\int","\\iint","\\iiint","\\oint","\\oiint","\\oiiint","\u222b","\u222c","\u222d","\u222e","\u222f","\u2230"],numArgs:0,allowedInArgument:!0,handler(e){let t=e.parser,r=e.funcName;return 1===r.length&&(r=An[r]),{type:"op",mode:t.mode,limits:!1,parentIsSupSub:!1,symbol:!0,name:r}}});const Tn=(e,t)=>{let r,n,o,s,i=!1;if("supsub"===e.type?(r=e.sup,n=e.sub,o=sr(e.base,"operatorname"),i=!0):o=sr(e,"operatorname"),o.body.length>0){const e=o.body.map(e=>{const t="text"in e?e.text:void 0;return"string"==typeof t?{type:"textord",mode:e.mode,text:t}:e}),r=wt(e,t.withFont("mathrm"),!0);for(let e=0;e<r.length;e++){const t=r[e];t instanceof W&&(t.text=t.text.replace(/\u2212/,"-").replace(/\u2217/,"*"))}s=We(["mop"],r,t)}else s=We(["mop"],[],t);return i?kn(s,r,n,t,t.style,0,0):s};ut({type:"operatorname",names:["\\operatorname@","\\operatornamewithlimits"],numArgs:1,handler:(e,t)=>{let r=e.parser,n=e.funcName;const o=t[0];return{type:"operatorname",mode:r.mode,body:gt(o),alwaysHandleSupSub:"\\operatornamewithlimits"===n,limits:!1,parentIsSupSub:!1}},htmlBuilder:Tn,mathmlBuilder:(e,t)=>{let r=Pt(e.body,t.withFont("mathrm")),n=!0;for(let e=0;e<r.length;e++){const t=r[e];if(t instanceof Rt);else if(t instanceof qt)switch(t.type){case"mi":case"mn":case"mspace":case"mtext":break;case"mo":{const e=t.children[0];1===t.children.length&&e instanceof It?e.text=e.text.replace(/\u2212/,"-").replace(/\u2217/,"*"):n=!1;break}default:n=!1}else n=!1}if(n){const e=r.map(e=>e.toText()).join("");r=[new It(e)]}const o=new qt("mi",r);o.setAttribute("mathvariant","normal");const s=new qt("mo",[Ht("\u2061","text")]);return e.parentIsSupSub?new qt("mrow",[o,s]):Bt([o,s])}}),en("\\operatorname","\\@ifstar\\operatornamewithlimits\\operatorname@"),pt({type:"ordgroup",htmlBuilder(e,t){return e.semisimple?Ze(wt(e.body,t,!1)):We(["mord"],wt(e.body,t,!0),t)},mathmlBuilder(e,t){return Vt(e.body,t,!0)}}),ut({type:"overline",names:["\\overline"],numArgs:1,handler(e,t){let r=e.parser;const n=t[0];return{type:"overline",mode:r.mode,body:n}},htmlBuilder(e,t){const r=At(e.body,t.havingCrampedStyle()),n=$e("overline-line",t),o=t.fontMetrics().defaultRuleThickness,s=Je({positionType:"firstBaseline",children:[{type:"elem",elem:r},{type:"kern",size:3*o},{type:"elem",elem:n},{type:"kern",size:o}]});return We(["mord","katex-overline"],[s],t)},mathmlBuilder(e,t){const r=new qt("mo",[new It("\u203e")]);r.setAttribute("stretchy","true");const n=new qt("mover",[Gt(e.body,t),r]);return n.setAttribute("accent","true"),n}}),ut({type:"phantom",names:["\\phantom"],numArgs:1,allowedInText:!0,handler:(e,t)=>{let r=e.parser;const n=t[0];return{type:"phantom",mode:r.mode,body:gt(n)}},htmlBuilder:(e,t)=>{const r=wt(e.body,t.withPhantom(),!1);return Ze(r)},mathmlBuilder:(e,t)=>{const r=Pt(e.body,t);return new qt("mphantom",r)}}),en("\\hphantom","\\smash{\\phantom{#1}}"),ut({type:"vphantom",names:["\\vphantom"],numArgs:1,allowedInText:!0,handler:(e,t)=>{let r=e.parser;const n=t[0];return{type:"vphantom",mode:r.mode,body:n}},htmlBuilder:(e,t)=>{const r=We(["katex-inner"],[At(e.body,t.withPhantom())]),n=We(["katex-fix"],[]);return We(["mord","rlap"],[r,n],t)},mathmlBuilder:(e,t)=>{const r=Pt(gt(e.body),t),n=new qt("mphantom",r),o=new qt("mpadded",[n]);return o.setAttribute("width","0px"),o}}),ut({type:"raisebox",names:["\\raisebox"],numArgs:2,argTypes:["size","hbox"],allowedInText:!0,handler(e,t){let r=e.parser;const n=sr(t[0],"size").value,o=t[1];return{type:"raisebox",mode:r.mode,dy:n,body:o}},htmlBuilder(e,t){const r=At(e.body,t),n=H(e.dy,t);return Je({positionType:"shift",positionData:-n,children:[{type:"elem",elem:r}]})},mathmlBuilder(e,t){const r=new qt("mpadded",[Gt(e.body,t)]),n=e.dy.number+e.dy.unit;return r.setAttribute("voffset",n),r}});const Cn=(e,t)=>({type:"reflectbox",mode:e.parser.mode,body:t[0]});function Bn(e,t,r){const n=wt(e,t,!1),o=t.sizeMultiplier/r.sizeMultiplier;for(let e=0;e<n.length;e++){const s=n[e].classes.indexOf("katex-sizing");s<0?Array.prototype.push.apply(n[e].classes,t.sizingClasses(r)):n[e].classes[s+1]==="reset-size"+t.size&&(n[e].classes[s+1]="reset-size"+r.size),n[e].height*=o,n[e].depth*=o}return Ze(n)}ut({type:"reflectbox",names:["\\reflectbox"],numArgs:1,argTypes:["hbox"],allowedInText:!0,handler:Cn,htmlBuilder(e,t){return We(["mord","reflectbox"],[At(e.body,t)],t)},mathmlBuilder(e,t){return Gt(e.body,t)}}),ut({type:"reflectbox",names:["\\mathreflectbox"],numArgs:1,argTypes:["math"],handler:Cn}),ut({type:"internal",names:["\\relax"],numArgs:0,allowedInText:!0,allowedInArgument:!0,handler(e){return{type:"internal",mode:e.parser.mode}}}),ut({type:"rule",names:["\\rule"],numArgs:2,numOptionalArgs:1,allowedInText:!0,allowedInMath:!0,argTypes:["size","size","size"],handler(e,t,r){let n=e.parser;const o=r[0],s=sr(t[0],"size"),i=sr(t[1],"size");return{type:"rule",mode:n.mode,shift:o&&sr(o,"size").value,width:s.value,height:i.value}},htmlBuilder(e,t){const r=We(["mord","katex-rule"],[],t),n=H(e.width,t),o=H(e.height,t),s=e.shift?H(e.shift,t):0;return r.style.borderRightWidth=N(n),r.style.borderTopWidth=N(o),r.style.bottom=N(s),r.width=n,r.height=o+s,r.depth=-s,r.maxFontSize=1.125*o*t.sizeMultiplier,r},mathmlBuilder(e,t){const r=H(e.width,t),n=H(e.height,t),o=e.shift?H(e.shift,t):0,s=t.color&&t.getColor()||"black",i=new qt("mspace");i.setAttribute("mathbackground",s),i.setAttribute("width",N(r)),i.setAttribute("height",N(n));const l=new qt("mpadded",[i]);return o>=0?l.setAttribute("height",N(o)):(l.setAttribute("height",N(o)),l.setAttribute("depth",N(-o))),l.setAttribute("voffset",N(o)),l}});const qn=["\\tiny","\\sixptsize","\\scriptsize","\\footnotesize","\\small","\\normalsize","\\large","\\Large","\\LARGE","\\huge","\\Huge"];ut({type:"sizing",names:qn,numArgs:0,allowedInText:!0,handler:(e,t)=>{let r=e.breakOnTokenText,n=e.funcName,o=e.parser;const s=o.parseExpression(!1,r);return{type:"sizing",mode:o.mode,size:qn.indexOf(n)+1,body:s}},htmlBuilder:(e,t)=>{const r=t.havingSize(e.size);return Bn(e.body,r,t)},mathmlBuilder:(e,t)=>{const r=t.havingSize(e.size),n=Pt(e.body,r),o=new qt("mstyle",n);return o.setAttribute("mathsize",N(r.sizeMultiplier)),o}}),ut({type:"smash",names:["\\smash"],numArgs:1,numOptionalArgs:1,allowedInText:!0,handler:(e,t,r)=>{let n=e.parser,o=!1,s=!1;const i=r[0]&&sr(r[0],"ordgroup");if(i){let e;for(let t=0;t<i.body.length;++t){if(e=ir(i.body[t]).text,"t"===e)o=!0;else{if("b"!==e){o=!1,s=!1;break}s=!0}}}else o=!0,s=!0;const l=t[0];return{type:"smash",mode:n.mode,body:l,smashHeight:o,smashDepth:s}},htmlBuilder:(e,t)=>{const r=We([],[At(e.body,t)]);if(!e.smashHeight&&!e.smashDepth)return r;if(e.smashHeight&&(r.height=0),e.smashDepth&&(r.depth=0),e.smashHeight&&e.smashDepth)return We(["mord","katex-smash"],[r],t);if(r.children)for(let t=0;t<r.children.length;t++)e.smashHeight&&(r.children[t].height=0),e.smashDepth&&(r.children[t].depth=0);const n=Je({positionType:"firstBaseline",children:[{type:"elem",elem:r}]});return We(["mord"],[n],t)},mathmlBuilder:(e,t)=>{const r=new qt("mpadded",[Gt(e.body,t)]);return e.smashHeight&&r.setAttribute("height","0px"),e.smashDepth&&r.setAttribute("depth","0px"),r}}),ut({type:"sqrt",names:["\\sqrt"],numArgs:1,numOptionalArgs:1,handler(e,t,r){let n=e.parser;const o=r[0],s=t[0];return{type:"sqrt",mode:n.mode,body:s,index:o}},htmlBuilder(e,t){let r=At(e.body,t.havingCrampedStyle());0===r.height&&(r.height=t.fontMetrics().xHeight),r=Ke(r,t);const n=t.fontMetrics().defaultRuleThickness;let o=n;t.style.id<S.TEXT.id&&(o=t.fontMetrics().xHeight);let s=n+o/4;const i=function(e,t){const r=t.havingBaseSizing(),n=jr("\\surd",e*r.sizeMultiplier,Vr,r);let o=r.sizeMultiplier;const s=Math.max(0,t.minRuleThickness-t.fontMetrics().sqrtRuleThickness);let i,l,a,c,h;return"small"===n.type?(c=1e3+1e3*s+80,e<1?o=1:e<1.4&&(o=.7),l=(1+s+Rr)/o,a=(1+s)/o,i=Or("sqrtMain",l,c,s,t),i.style.minWidth="0.853em",h=.833/o):"large"===n.type?(c=1080*Dr[n.size],a=(Dr[n.size]+s)/o,l=(Dr[n.size]+s+Rr)/o,i=Or("sqrtSize"+n.size,l,c,s,t),i.style.minWidth="1.02em",h=1/o):(l=e+s+Rr,a=e+s,c=Math.floor(1e3*e+s)+80,i=Or("sqrtTall",l,c,s,t),i.style.minWidth="0.742em",h=1.056),i.height=a,i.style.height=N(l),{span:i,advanceWidth:h,ruleWidth:(t.fontMetrics().sqrtRuleThickness+s)*o}}(r.height+r.depth+s+n,t),l=i.span,a=i.ruleWidth,c=i.advanceWidth,h=l.height-a;h>r.height+r.depth+s&&(s=(s+h-r.height-r.depth)/2);const m=l.height-r.height-s-a;r.style.paddingLeft=N(c);const u=Je({positionType:"firstBaseline",children:[{type:"elem",elem:r,wrapperClasses:["svg-align"]},{type:"kern",size:-(r.height+m)},{type:"elem",elem:l},{type:"kern",size:a}]});if(e.index){const r=t.havingStyle(S.SCRIPTSCRIPT),n=At(e.index,r,t),o=.6*(u.height-u.depth),s=Je({positionType:"shift",positionData:-o,children:[{type:"elem",elem:n}]}),i=We(["katex-root"],[s]);return We(["mord","sqrt"],[i,u],t)}return We(["mord","sqrt"],[u],t)},mathmlBuilder(e,t){const r=e.body,n=e.index;return n?new qt("mroot",[Gt(r,t),Gt(n,t)]):new qt("msqrt",[Gt(r,t)])}});const In={display:S.DISPLAY,text:S.TEXT,script:S.SCRIPT,scriptscript:S.SCRIPTSCRIPT};ut({type:"styling",names:["\\displaystyle","\\textstyle","\\scriptstyle","\\scriptscriptstyle"],numArgs:0,allowedInText:!0,primitive:!0,handler(e,t){let r=e.breakOnTokenText,n=e.funcName,o=e.parser;const s=o.parseExpression(!0,r),i=n.slice(1,n.length-5);if(!(i in In))throw new Error("Unknown style: "+i);return{type:"styling",mode:o.mode,style:i,body:s}},htmlBuilder(e,t){const r=In[e.style];let n=t.havingStyle(r);return e.resetFont&&(n=n.withFont("")),Bn(e.body,n,t)},mathmlBuilder(e,t){const r=In[e.style];let n=t.havingStyle(r);e.resetFont&&(n=n.withFont(""));const o=Pt(e.body,n),s=new qt("mstyle",o),i={display:["0","true"],text:["0","false"],script:["1","false"],scriptscript:["2","false"]}[e.style];return s.setAttribute("scriptlevel",i[0]),s.setAttribute("displaystyle",i[1]),s}});pt({type:"supsub",htmlBuilder(e,t){const r=function(e,t){const r=e.base;if(r)return"op"===r.type?r.limits&&(t.style.size===S.DISPLAY.size||r.alwaysHandleSupSub)?Sn:null:"operatorname"===r.type?r.alwaysHandleSupSub&&(t.style.size===S.DISPLAY.size||r.limits)?Tn:null:"accent"===r.type?m(r.base)?hr:null:"horizBrace"===r.type&&!e.sub===r.isOver?xn:null;return null}(e,t);if(r)return r(e,t);const n=e.base,o=e.sup,s=e.sub,i=At(n,t);let l,a;const c=t.fontMetrics();let h=0,u=0;const p=n&&m(n);if(o){const e=t.havingStyle(t.style.sup());l=At(o,e,t),p||(h=i.height-e.fontMetrics().supDrop*e.sizeMultiplier/t.sizeMultiplier)}if(s){const e=t.havingStyle(t.style.sub());a=At(s,e,t),p||(u=i.depth+e.fontMetrics().subDrop*e.sizeMultiplier/t.sizeMultiplier)}let d;d=t.style===S.DISPLAY?c.sup1:t.style.cramped?c.sup3:c.sup2;const g=t.sizeMultiplier,f=N(.5/c.ptPerEm/g);let b,y=null;if(a){const t=e.base&&"op"===e.base.type&&e.base.name&&("\\oiint"===e.base.name||"\\oiiint"===e.base.name);var x;if(i instanceof W||t)y=N(-(null!=(x=i.italic)?x:0))}if(l&&a){h=Math.max(h,d,l.depth+.25*c.xHeight),u=Math.max(u,c.sub2);const e=4*c.defaultRuleThickness;if(h-l.depth-(a.height-u)<e){u=e-(h-l.depth)+a.height;const t=.8*c.xHeight-(h-l.depth);t>0&&(h+=t,u-=t)}b=Je({positionType:"individualShift",children:[{type:"elem",elem:a,shift:u,marginRight:f,marginLeft:y},{type:"elem",elem:l,shift:-h,marginRight:f}]})}else if(a){u=Math.max(u,c.sub1,a.height-.8*c.xHeight);b=Je({positionType:"shift",positionData:u,children:[{type:"elem",elem:a,marginLeft:y,marginRight:f}]})}else{if(!l)throw new Error("supsub must have either sup or sub.");h=Math.max(h,d,l.depth+.25*c.xHeight),b=Je({positionType:"shift",positionData:-h,children:[{type:"elem",elem:l,marginRight:f}]})}const w=St(i,"right")||"mord";return We([w],[i,We(["msupsub"],[b])],t)},mathmlBuilder(e,t){let r,n,o=!1;e.base&&"horizBrace"===e.base.type&&(n=!!e.sup,n===e.base.isOver&&(o=!0,r=e.base.isOver)),!e.base||"op"!==e.base.type&&"operatorname"!==e.base.type||(e.base.parentIsSupSub=!0);const s=[Gt(e.base,t)];let i;if(e.sub&&s.push(Gt(e.sub,t)),e.sup&&s.push(Gt(e.sup,t)),o)i=r?"mover":"munder";else if(e.sub)if(e.sup){const r=e.base;i=r&&"op"===r.type&&r.limits&&t.style===S.DISPLAY||r&&"operatorname"===r.type&&r.alwaysHandleSupSub&&(t.style===S.DISPLAY||r.limits)?"munderover":"msubsup"}else{const r=e.base;i=r&&"op"===r.type&&r.limits&&(t.style===S.DISPLAY||r.alwaysHandleSupSub)||r&&"operatorname"===r.type&&r.alwaysHandleSupSub&&(r.limits||t.style===S.DISPLAY)?"munder":"msub"}else{const r=e.base;i=r&&"op"===r.type&&r.limits&&(t.style===S.DISPLAY||r.alwaysHandleSupSub)||r&&"operatorname"===r.type&&r.alwaysHandleSupSub&&(r.limits||t.style===S.DISPLAY)?"mover":"msup"}return new qt(i,s)}}),pt({type:"atom",htmlBuilder(e,t){return Ge(e.text,e.mode,t,["m"+e.family])},mathmlBuilder(e,t){const r=new qt("mo",[Ht(e.text,e.mode)]);if("bin"===e.family){const n=Lt(e,t);"bold-italic"===n&&r.setAttribute("mathvariant",n)}else"punct"===e.family?r.setAttribute("separator","true"):"open"!==e.family&&"close"!==e.family||r.setAttribute("stretchy","false");return r}});const Rn={mi:"italic",mn:"normal",mtext:"normal"};pt({type:"mathord",htmlBuilder(e,t){return je(e,t)},mathmlBuilder(e,t){const r=new qt("mi",[Ht(e.text,e.mode,t)]),n=Lt(e,t)||"italic";return n!==Rn[r.type]&&r.setAttribute("mathvariant",n),r}}),pt({type:"textord",htmlBuilder(e,t){return je(e,t)},mathmlBuilder(e,t){const r=Ht(e.text,e.mode,t),n=Lt(e,t)||"normal";let o;return o="text"===e.mode?new qt("mtext",[r]):/[0-9]/.test(e.text)?new qt("mn",[r]):"\\prime"===e.text?new qt("mo",[r]):new qt("mi",[r]),n!==Rn[o.type]&&o.setAttribute("mathvariant",n),o}});const On=new Map([["\\nobreak","nobreak"],["\\allowbreak","allowbreak"]]),En=new Map([[" ",{}],["\\ ",{}],["~",{className:"nobreak"}],["\\space",{}],["\\nobreakspace",{className:"nobreak"}]]);pt({type:"spacing",htmlBuilder(e,t){const r=En.get(e.text),o=On.get(e.text);if(r){const n=r.className||"";if("text"===e.mode){const r=je(e,t);return r.classes.push(n),r}return We(["mspace",n],[Ge(e.text,e.mode,t)],t)}if(o)return We(["mspace",o],[],t);throw new n('Unknown type of space "'+e.text+'"')},mathmlBuilder(e,t){let r;if(!En.has(e.text)){if(On.has(e.text))return new qt("mspace");throw new n('Unknown type of space "'+e.text+'"')}return r=new qt("mtext",[new It("\xa0")]),r}});const Hn=()=>{const e=new qt("mtd",[]);return e.setAttribute("width","50%"),e};pt({type:"tag",mathmlBuilder(e,t){const r=new qt("mtable",[new qt("mtr",[Hn(),new qt("mtd",[Vt(e.body,t)]),Hn(),new qt("mtd",[Vt(e.tag,t)])])]);return r.setAttribute("width","100%"),r}});const Nn={"\\text":void 0,"\\textrm":"textrm","\\textsf":"textsf","\\texttt":"texttt","\\textnormal":"textrm"},Dn={"\\textbf":"textbf","\\textmd":"textmd"},Ln={"\\textit":"textit","\\textup":"textup"},Fn=(e,t)=>{const r=e.font;return r?Nn[r]?t.withTextFontFamily(Nn[r]):Dn[r]?t.withTextFontWeight(Dn[r]):"\\emph"===r?"textit"===t.fontShape?t.withTextFontShape("textup"):t.withTextFontShape("textit"):t.withTextFontShape(Ln[r]):t};ut({type:"text",names:["\\text","\\textrm","\\textsf","\\texttt","\\textnormal","\\textbf","\\textmd","\\textit","\\textup","\\emph"],numArgs:1,argTypes:["text"],allowedInArgument:!0,allowedInText:!0,handler(e,t){let r=e.parser,n=e.funcName;const o=t[0];return{type:"text",mode:r.mode,body:gt(o),font:n}},htmlBuilder(e,t){const r=Fn(e,t),n=wt(e.body,r,!0);return We(["mord","text"],n,r)},mathmlBuilder(e,t){const r=Fn(e,t);return Vt(e.body,r)}}),ut({type:"underline",names:["\\underline"],numArgs:1,allowedInText:!0,handler(e,t){return{type:"underline",mode:e.parser.mode,body:t[0]}},htmlBuilder(e,t){const r=At(e.body,t),n=$e("underline-line",t),o=t.fontMetrics().defaultRuleThickness,s=Je({positionType:"top",positionData:r.height,children:[{type:"kern",size:o},{type:"elem",elem:n},{type:"kern",size:3*o},{type:"elem",elem:r}]});return We(["mord","katex-underline"],[s],t)},mathmlBuilder(e,t){const r=new qt("mo",[new It("\u203e")]);r.setAttribute("stretchy","true");const n=new qt("munder",[Gt(e.body,t),r]);return n.setAttribute("accentunder","true"),n}}),ut({type:"vcenter",names:["\\vcenter"],numArgs:1,argTypes:["original"],allowedInText:!1,handler(e,t){return{type:"vcenter",mode:e.parser.mode,body:t[0]}},htmlBuilder(e,t){const r=At(e.body,t),n=t.fontMetrics().axisHeight,o=.5*(r.height-n-(r.depth+n));return Je({positionType:"shift",positionData:o,children:[{type:"elem",elem:r}]})},mathmlBuilder(e,t){const r=new qt("mpadded",[Gt(e.body,t)],["vcenter"]);return new qt("mrow",[r])}}),ut({type:"verb",names:["\\verb"],numArgs:0,allowedInText:!0,handler(e,t,r){throw new n("\\verb ended by end of line instead of matching delimiter")},htmlBuilder(e,t){const r=Pn(e),n=[],o=t.havingStyle(t.style.text());for(let t=0;t<r.length;t++){let s=r[t];"~"===s&&(s="\\textasciitilde"),n.push(Ve(s,"Typewriter-Regular",e.mode,o,["mord","texttt"]))}return We(["mord","text"].concat(o.sizingClasses(t)),Ye(n),o)},mathmlBuilder(e,t){const r=new It(Pn(e)),n=new qt("mtext",[r]);return n.setAttribute("mathvariant","monospace"),n}});const Pn=e=>e.body.replace(/ /g,e.star?"\u2423":"\xa0");var Vn=ct;const Gn="[ \r\n\t]",jn="(\\\\[a-zA-Z@]+)"+Gn+"*",Un="[\u0300-\u036f]",Yn=new RegExp(Un+"+$"),Xn="("+Gn+"+)|\\\\(\n|[ \r\t]+\n?)[ \r\t]*|([!-\\[\\]-\u2027\u202a-\ud7ff\uf900-\uffff]"+Un+"*|[\ud800-\udbff][\udc00-\udfff]"+Un+"*|\\\\verb\\*([^]).*?\\4|\\\\verb([^*a-zA-Z]).*?\\5|"+jn+"|\\\\[^\ud800-\udfff])";class Wn{constructor(e,t){this.input=void 0,this.settings=void 0,this.tokenRegex=void 0,this.catcodes=void 0,this.input=e,this.settings=t,this.tokenRegex=new RegExp(Xn,"g"),this.catcodes={"%":14,"~":13}}setCatcode(e,t){this.catcodes[e]=t}lex(){const e=this.input,t=this.tokenRegex.lastIndex;if(t===e.length)return new rn("EOF",new tn(this,t,t));const r=this.tokenRegex.exec(e);if(null===r||r.index!==t)throw new n("Unexpected character: '"+e[t]+"'",new rn(e[t],new tn(this,t,t+1)));const o=r[6]||r[3]||(r[2]?"\\ ":" ");if(14===this.catcodes[o]){const t=e.indexOf("\n",this.tokenRegex.lastIndex);return-1===t?(this.tokenRegex.lastIndex=e.length,Fe({strict:this.settings.strict,errorCode:"commentAtEnd",errorMsg:"% comment has no terminating newline; LaTeX would fail because of commenting the end of math mode (e.g. $)",report:!0})):this.tokenRegex.lastIndex=t+1,this.lex()}return new rn(o,new tn(this,t,this.tokenRegex.lastIndex))}}class _n{constructor(e,t){void 0===e&&(e={}),void 0===t&&(t={}),this.current=void 0,this.builtins=void 0,this.undefStack=void 0,this.current=t,this.builtins=e,this.undefStack=[]}beginGroup(){this.undefStack.push({})}endGroup(){if(0===this.undefStack.length)throw new n("Unbalanced namespace destruction: attempt to pop global namespace; please report this as a bug");const e=this.undefStack.pop();for(const t of Object.keys(e))void 0===e[t]?delete this.current[t]:this.current[t]=e[t]}endGroups(){for(;this.undefStack.length>0;)this.endGroup()}has(e){return Object.prototype.hasOwnProperty.call(this.current,e)||Object.prototype.hasOwnProperty.call(this.builtins,e)}get(e){return Object.prototype.hasOwnProperty.call(this.current,e)?this.current[e]:Object.prototype.hasOwnProperty.call(this.builtins,e)?this.builtins[e]:void 0}set(e,t,r){if(void 0===r&&(r=!1),r){for(let t=0;t<this.undefStack.length;t++)delete this.undefStack[t][e];this.undefStack.length>0&&(this.undefStack[this.undefStack.length-1][e]=t)}else{const t=this.undefStack[this.undefStack.length-1];t&&!Object.prototype.hasOwnProperty.call(t,e)&&(t[e]=Object.prototype.hasOwnProperty.call(this.current,e)?this.current[e]:void 0)}null==t?delete this.current[e]:this.current[e]=t}}var $n=Qr;en("\\noexpand",function(e){const t=e.popToken();return e.isExpandable(t.text)&&(t.noexpand=!0,t.treatAsRelax=!0),{tokens:[t],numArgs:0}}),en("\\expandafter",function(e){const t=e.popToken();return e.expandOnce(!0),{tokens:[t],numArgs:0}}),en("\\@firstoftwo",function(e){return{tokens:e.consumeArgs(2)[0],numArgs:0}}),en("\\@secondoftwo",function(e){return{tokens:e.consumeArgs(2)[1],numArgs:0}}),en("\\@ifnextchar",function(e){const t=e.consumeArgs(3);e.consumeSpaces();const r=e.future();return 1===t[0].length&&t[0][0].text===r.text?{tokens:t[1],numArgs:0}:{tokens:t[2],numArgs:0}}),en("\\@ifstar","\\@ifnextchar *{\\@firstoftwo{#1}}"),en("\\TextOrMath",function(e){const t=e.consumeArgs(2);return"text"===e.mode?{tokens:t[0],numArgs:0}:{tokens:t[1],numArgs:0}});const Zn={0:0,1:1,2:2,3:3,4:4,5:5,6:6,7:7,8:8,9:9,a:10,A:10,b:11,B:11,c:12,C:12,d:13,D:13,e:14,E:14,f:15,F:15};en("\\char",function(e){let t,r=e.popToken(),o=0;if("'"===r.text)t=8,r=e.popToken();else if('"'===r.text)t=16,r=e.popToken();else if("`"===r.text)if(r=e.popToken(),"\\"===r.text[0])o=r.text.charCodeAt(1);else{if("EOF"===r.text)throw new n("\\char` missing argument");o=r.text.charCodeAt(0)}else t=10;if(t){if(o=Zn[r.text],null==o||o>=t)throw new n("Invalid base-"+t+" digit "+r.text);let s;for(;null!=(s=Zn[e.future().text])&&s<t;)o*=t,o+=s,e.popToken()}return"\\@char{"+o+"}"});const Kn=(e,t,r,o)=>{let s=e.consumeArg().tokens;if(1!==s.length)throw new n("\\newcommand's first argument must be a macro name");const i=s[0].text,l=e.isDefined(i);if(l&&!t)throw new n("\\newcommand{"+i+"} attempting to redefine "+i+"; use \\renewcommand");if(!l&&!r)throw new n("\\renewcommand{"+i+"} when command "+i+" does not yet exist; use \\newcommand");let a=0;if(s=e.consumeArg().tokens,1===s.length&&"["===s[0].text){let t="",r=e.expandNextToken();for(;"]"!==r.text&&"EOF"!==r.text;)t+=r.text,r=e.expandNextToken();if(!t.match(/^\s*[0-9]+\s*$/))throw new n("Invalid number of arguments: "+t);a=parseInt(t),s=e.consumeArg().tokens}return l&&o||e.macros.set(i,{tokens:s,numArgs:a}),""};en("\\newcommand",e=>Kn(e,!1,!0,!1)),en("\\renewcommand",e=>Kn(e,!0,!1,!1)),en("\\providecommand",e=>Kn(e,!0,!0,!0)),en("\\message",e=>{const t=e.consumeArgs(1)[0];return console.log(t.reverse().map(e=>e.text).join("")),""}),en("\\errmessage",e=>{const t=e.consumeArgs(1)[0];return console.error(t.reverse().map(e=>e.text).join("")),""}),en("\\show",e=>{const t=e.popToken(),r=t.text;return console.log(t,e.macros.get(r),Vn[r],ne.math[r],ne.text[r]),""}),en("\\bgroup","{"),en("\\egroup","}"),en("~","\\nobreakspace"),en("\\lq","`"),en("\\rq","'"),en("\\aa","\\r a"),en("\\AA","\\r A"),en("\\textcopyright","\\html@mathml{\\textcircled{c}}{\\char`\xa9}"),en("\\copyright","\\TextOrMath{\\textcopyright}{\\text{\\textcopyright}}"),en("\\textregistered","\\html@mathml{\\textcircled{\\scriptsize R}}{\\char`\xae}"),en("\u212c","\\mathscr{B}"),en("\u2130","\\mathscr{E}"),en("\u2131","\\mathscr{F}"),en("\u210b","\\mathscr{H}"),en("\u2110","\\mathscr{I}"),en("\u2112","\\mathscr{L}"),en("\u2133","\\mathscr{M}"),en("\u211b","\\mathscr{R}"),en("\u212d","\\mathfrak{C}"),en("\u210c","\\mathfrak{H}"),en("\u2128","\\mathfrak{Z}"),en("\\Bbbk","\\Bbb{k}"),en("\\llap","\\mathllap{\\textrm{#1}}"),en("\\rlap","\\mathrlap{\\textrm{#1}}"),en("\\clap","\\mathclap{\\textrm{#1}}"),en("\\mathstrut","\\vphantom{(}"),en("\\underbar","\\underline{\\text{#1}}"),en("\\not",'\\html@mathml{\\mathrel{\\mathrlap\\@not}\\nobreak}{\\char"338}'),en("\\neq","\\html@mathml{\\mathrel{\\not=}}{\\mathrel{\\char`\u2260}}"),en("\\ne","\\neq"),en("\u2260","\\neq"),en("\\notin","\\html@mathml{\\mathrel{{\\in}\\mathllap{/\\mskip1mu}}}{\\mathrel{\\char`\u2209}}"),en("\u2209","\\notin"),en("\u2258","\\html@mathml{\\mathrel{=\\kern{-1em}\\raisebox{0.4em}{$\\scriptsize\\frown$}}}{\\mathrel{\\char`\u2258}}"),en("\u2259","\\html@mathml{\\stackrel{\\tiny\\wedge}{=}}{\\mathrel{\\char`\u2258}}"),en("\u225a","\\html@mathml{\\stackrel{\\tiny\\vee}{=}}{\\mathrel{\\char`\u225a}}"),en("\u225b","\\html@mathml{\\stackrel{\\scriptsize\\star}{=}}{\\mathrel{\\char`\u225b}}"),en("\u225d","\\html@mathml{\\stackrel{\\tiny\\mathrm{def}}{=}}{\\mathrel{\\char`\u225d}}"),en("\u225e","\\html@mathml{\\stackrel{\\tiny\\mathrm{m}}{=}}{\\mathrel{\\char`\u225e}}"),en("\u225f","\\html@mathml{\\stackrel{\\tiny?}{=}}{\\mathrel{\\char`\u225f}}"),en("\u27c2","\\perp"),en("\u203c","\\mathclose{!\\mkern-0.8mu!}"),en("\u220c","\\notni"),en("\u231c","\\ulcorner"),en("\u231d","\\urcorner"),en("\u231e","\\llcorner"),en("\u231f","\\lrcorner"),en("\xa9","\\copyright"),en("\xae","\\textregistered"),en("\\ulcorner",'\\html@mathml{\\@ulcorner}{\\mathop{\\char"231c}}'),en("\\urcorner",'\\html@mathml{\\@urcorner}{\\mathop{\\char"231d}}'),en("\\llcorner",'\\html@mathml{\\@llcorner}{\\mathop{\\char"231e}}'),en("\\lrcorner",'\\html@mathml{\\@lrcorner}{\\mathop{\\char"231f}}'),en("\\vdots","{\\varvdots\\rule{0pt}{15pt}}"),en("\u22ee","\\vdots"),en("\\varGamma","\\mathit{\\Gamma}"),en("\\varDelta","\\mathit{\\Delta}"),en("\\varTheta","\\mathit{\\Theta}"),en("\\varLambda","\\mathit{\\Lambda}"),en("\\varXi","\\mathit{\\Xi}"),en("\\varPi","\\mathit{\\Pi}"),en("\\varSigma","\\mathit{\\Sigma}"),en("\\varUpsilon","\\mathit{\\Upsilon}"),en("\\varPhi","\\mathit{\\Phi}"),en("\\varPsi","\\mathit{\\Psi}"),en("\\varOmega","\\mathit{\\Omega}"),en("\\substack","\\begin{subarray}{c}#1\\end{subarray}"),en("\\colon","\\nobreak\\mskip2mu\\mathpunct{}\\mathchoice{\\mkern-3mu}{\\mkern-3mu}{}{}{:}\\mskip6mu\\relax"),en("\\boxed","\\fbox{$\\displaystyle{#1}$}"),en("\\iff","\\DOTSB\\;\\Longleftrightarrow\\;"),en("\\implies","\\DOTSB\\;\\Longrightarrow\\;"),en("\\impliedby","\\DOTSB\\;\\Longleftarrow\\;"),en("\\dddot","{\\overset{\\raisebox{-0.1ex}{\\normalsize ...}}{#1}}"),en("\\ddddot","{\\overset{\\raisebox{-0.1ex}{\\normalsize ....}}{#1}}");const Jn={",":"\\dotsc","\\not":"\\dotsb","+":"\\dotsb","=":"\\dotsb","<":"\\dotsb",">":"\\dotsb","-":"\\dotsb","*":"\\dotsb",":":"\\dotsb","\\DOTSB":"\\dotsb","\\coprod":"\\dotsb","\\bigvee":"\\dotsb","\\bigwedge":"\\dotsb","\\biguplus":"\\dotsb","\\bigcap":"\\dotsb","\\bigcup":"\\dotsb","\\prod":"\\dotsb","\\sum":"\\dotsb","\\bigotimes":"\\dotsb","\\bigoplus":"\\dotsb","\\bigodot":"\\dotsb","\\bigsqcup":"\\dotsb","\\And":"\\dotsb","\\longrightarrow":"\\dotsb","\\Longrightarrow":"\\dotsb","\\longleftarrow":"\\dotsb","\\Longleftarrow":"\\dotsb","\\longleftrightarrow":"\\dotsb","\\Longleftrightarrow":"\\dotsb","\\mapsto":"\\dotsb","\\longmapsto":"\\dotsb","\\hookrightarrow":"\\dotsb","\\doteq":"\\dotsb","\\mathbin":"\\dotsb","\\mathrel":"\\dotsb","\\relbar":"\\dotsb","\\Relbar":"\\dotsb","\\xrightarrow":"\\dotsb","\\xleftarrow":"\\dotsb","\\DOTSI":"\\dotsi","\\int":"\\dotsi","\\oint":"\\dotsi","\\iint":"\\dotsi","\\iiint":"\\dotsi","\\iiiint":"\\dotsi","\\idotsint":"\\dotsi","\\DOTSX":"\\dotsx"},Qn=new Set(["bin","rel"]);en("\\dots",function(e){let t="\\dotso";const r=e.expandAfterFuture().text;return r in Jn?t=Jn[r]:("\\not"===r.slice(0,4)||r in ne.math&&Qn.has(ne.math[r].group))&&(t="\\dotsb"),t});const eo={")":!0,"]":!0,"\\rbrack":!0,"\\}":!0,"\\rbrace":!0,"\\rangle":!0,"\\rceil":!0,"\\rfloor":!0,"\\rgroup":!0,"\\rmoustache":!0,"\\right":!0,"\\bigr":!0,"\\biggr":!0,"\\Bigr":!0,"\\Biggr":!0,$:!0,";":!0,".":!0,",":!0};en("\\dotso",function(e){return e.future().text in eo?"\\ldots\\,":"\\ldots"}),en("\\dotsc",function(e){const t=e.future().text;return t in eo&&","!==t?"\\ldots\\,":"\\ldots"}),en("\\cdots",function(e){return e.future().text in eo?"\\@cdots\\,":"\\@cdots"}),en("\\dotsb","\\cdots"),en("\\dotsm","\\cdots"),en("\\dotsi","\\!\\cdots"),en("\\dotsx","\\ldots\\,"),en("\\DOTSI","\\relax"),en("\\DOTSB","\\relax"),en("\\DOTSX","\\relax"),en("\\tmspace","\\TextOrMath{\\kern#1#3}{\\mskip#1#2}\\relax"),en("\\,","\\tmspace+{3mu}{.1667em}"),en("\\thinspace","\\,"),en("\\>","\\mskip{4mu}"),en("\\:","\\tmspace+{4mu}{.2222em}"),en("\\medspace","\\:"),en("\\;","\\tmspace+{5mu}{.2777em}"),en("\\thickspace","\\;"),en("\\!","\\tmspace-{3mu}{.1667em}"),en("\\negthinspace","\\!"),en("\\negmedspace","\\tmspace-{4mu}{.2222em}"),en("\\negthickspace","\\tmspace-{5mu}{.277em}"),en("\\enspace","\\kern.5em "),en("\\enskip","\\hskip.5em\\relax"),en("\\quad","\\hskip1em\\relax"),en("\\qquad","\\hskip2em\\relax"),en("\\tag","\\@ifstar\\tag@literal\\tag@paren"),en("\\tag@paren","\\tag@literal{({#1})}"),en("\\tag@literal",e=>{if(e.macros.get("\\df@tag"))throw new n("Multiple \\tag");return"\\gdef\\df@tag{\\text{#1}}"}),en("\\bmod","\\mathchoice{\\mskip1mu}{\\mskip1mu}{\\mskip5mu}{\\mskip5mu}\\mathbin{\\rm mod}\\mathchoice{\\mskip1mu}{\\mskip1mu}{\\mskip5mu}{\\mskip5mu}"),en("\\pod","\\allowbreak\\mathchoice{\\mkern18mu}{\\mkern8mu}{\\mkern8mu}{\\mkern8mu}(#1)"),en("\\pmod","\\pod{{\\rm mod}\\mkern6mu#1}"),en("\\mod","\\allowbreak\\mathchoice{\\mkern18mu}{\\mkern12mu}{\\mkern12mu}{\\mkern12mu}{\\rm mod}\\,\\,#1"),en("\\newline","\\\\\\relax"),en("\\TeX","\\textrm{\\html@mathml{T\\kern-.1667em\\raisebox{-.5ex}{E}\\kern-.125emX}{TeX}}");const to=N(K["Main-Regular"]["T".charCodeAt(0)][1]-.7*K["Main-Regular"]["A".charCodeAt(0)][1]);en("\\LaTeX","\\textrm{\\html@mathml{L\\kern-.36em\\raisebox{"+to+"}{\\scriptstyle A}\\kern-.15em\\TeX}{LaTeX}}"),en("\\KaTeX","\\textrm{\\html@mathml{K\\kern-.17em\\raisebox{"+to+"}{\\scriptstyle A}\\kern-.15em\\TeX}{KaTeX}}"),en("\\hspace","\\@ifstar\\@hspacer\\@hspace"),en("\\@hspace","\\hskip #1\\relax"),en("\\@hspacer","\\rule{0pt}{0pt}\\hskip #1\\relax"),en("\\ordinarycolon",":"),en("\\vcentcolon","\\mathrel{\\mathop\\ordinarycolon}"),en("\\dblcolon",'\\html@mathml{\\mathrel{\\vcentcolon\\mathrel{\\mkern-.9mu}\\vcentcolon}}{\\mathop{\\char"2237}}'),en("\\coloneqq",'\\html@mathml{\\mathrel{\\vcentcolon\\mathrel{\\mkern-1.2mu}=}}{\\mathop{\\char"2254}}'),en("\\Coloneqq",'\\html@mathml{\\mathrel{\\dblcolon\\mathrel{\\mkern-1.2mu}=}}{\\mathop{\\char"2237\\char"3d}}'),en("\\coloneq",'\\html@mathml{\\mathrel{\\vcentcolon\\mathrel{\\mkern-1.2mu}\\mathrel{-}}}{\\mathop{\\char"3a\\char"2212}}'),en("\\Coloneq",'\\html@mathml{\\mathrel{\\dblcolon\\mathrel{\\mkern-1.2mu}\\mathrel{-}}}{\\mathop{\\char"2237\\char"2212}}'),en("\\eqqcolon",'\\html@mathml{\\mathrel{=\\mathrel{\\mkern-1.2mu}\\vcentcolon}}{\\mathop{\\char"2255}}'),en("\\Eqqcolon",'\\html@mathml{\\mathrel{=\\mathrel{\\mkern-1.2mu}\\dblcolon}}{\\mathop{\\char"3d\\char"2237}}'),en("\\eqcolon",'\\html@mathml{\\mathrel{\\mathrel{-}\\mathrel{\\mkern-1.2mu}\\vcentcolon}}{\\mathop{\\char"2239}}'),en("\\Eqcolon",'\\html@mathml{\\mathrel{\\mathrel{-}\\mathrel{\\mkern-1.2mu}\\dblcolon}}{\\mathop{\\char"2212\\char"2237}}'),en("\\colonapprox",'\\html@mathml{\\mathrel{\\vcentcolon\\mathrel{\\mkern-1.2mu}\\approx}}{\\mathop{\\char"3a\\char"2248}}'),en("\\Colonapprox",'\\html@mathml{\\mathrel{\\dblcolon\\mathrel{\\mkern-1.2mu}\\approx}}{\\mathop{\\char"2237\\char"2248}}'),en("\\colonsim",'\\html@mathml{\\mathrel{\\vcentcolon\\mathrel{\\mkern-1.2mu}\\sim}}{\\mathop{\\char"3a\\char"223c}}'),en("\\Colonsim",'\\html@mathml{\\mathrel{\\dblcolon\\mathrel{\\mkern-1.2mu}\\sim}}{\\mathop{\\char"2237\\char"223c}}'),en("\u2237","\\dblcolon"),en("\u2239","\\eqcolon"),en("\u2254","\\coloneqq"),en("\u2255","\\eqqcolon"),en("\u2a74","\\Coloneqq"),en("\\ratio","\\vcentcolon"),en("\\coloncolon","\\dblcolon"),en("\\colonequals","\\coloneqq"),en("\\coloncolonequals","\\Coloneqq"),en("\\equalscolon","\\eqqcolon"),en("\\equalscoloncolon","\\Eqqcolon"),en("\\colonminus","\\coloneq"),en("\\coloncolonminus","\\Coloneq"),en("\\minuscolon","\\eqcolon"),en("\\minuscoloncolon","\\Eqcolon"),en("\\coloncolonapprox","\\Colonapprox"),en("\\coloncolonsim","\\Colonsim"),en("\\simcolon","\\mathrel{\\sim\\mathrel{\\mkern-1.2mu}\\vcentcolon}"),en("\\simcoloncolon","\\mathrel{\\sim\\mathrel{\\mkern-1.2mu}\\dblcolon}"),en("\\approxcolon","\\mathrel{\\approx\\mathrel{\\mkern-1.2mu}\\vcentcolon}"),en("\\approxcoloncolon","\\mathrel{\\approx\\mathrel{\\mkern-1.2mu}\\dblcolon}"),en("\\notni","\\html@mathml{\\not\\ni}{\\mathrel{\\char`\u220c}}"),en("\\limsup","\\DOTSB\\operatorname*{lim\\,sup}"),en("\\liminf","\\DOTSB\\operatorname*{lim\\,inf}"),en("\\injlim","\\DOTSB\\operatorname*{inj\\,lim}"),en("\\projlim","\\DOTSB\\operatorname*{proj\\,lim}"),en("\\varlimsup","\\DOTSB\\operatorname*{\\overline{lim}}"),en("\\varliminf","\\DOTSB\\operatorname*{\\underline{lim}}"),en("\\varinjlim","\\DOTSB\\operatorname*{\\underrightarrow{lim}}"),en("\\varprojlim","\\DOTSB\\operatorname*{\\underleftarrow{lim}}"),en("\\gvertneqq","\\html@mathml{\\@gvertneqq}{\u2269}"),en("\\lvertneqq","\\html@mathml{\\@lvertneqq}{\u2268}"),en("\\ngeqq","\\html@mathml{\\@ngeqq}{\u2271}"),en("\\ngeqslant","\\html@mathml{\\@ngeqslant}{\u2271}"),en("\\nleqq","\\html@mathml{\\@nleqq}{\u2270}"),en("\\nleqslant","\\html@mathml{\\@nleqslant}{\u2270}"),en("\\nshortmid","\\html@mathml{\\@nshortmid}{\u2224}"),en("\\nshortparallel","\\html@mathml{\\@nshortparallel}{\u2226}"),en("\\nsubseteqq","\\html@mathml{\\@nsubseteqq}{\u2288}"),en("\\nsupseteqq","\\html@mathml{\\@nsupseteqq}{\u2289}"),en("\\varsubsetneq","\\html@mathml{\\@varsubsetneq}{\u228a}"),en("\\varsubsetneqq","\\html@mathml{\\@varsubsetneqq}{\u2acb}"),en("\\varsupsetneq","\\html@mathml{\\@varsupsetneq}{\u228b}"),en("\\varsupsetneqq","\\html@mathml{\\@varsupsetneqq}{\u2acc}"),en("\\imath","\\html@mathml{\\@imath}{\u0131}"),en("\\jmath","\\html@mathml{\\@jmath}{\u0237}"),en("\\llbracket","\\html@mathml{\\mathopen{[\\mkern-3.2mu[}}{\\mathopen{\\char`\u27e6}}"),en("\\rrbracket","\\html@mathml{\\mathclose{]\\mkern-3.2mu]}}{\\mathclose{\\char`\u27e7}}"),en("\u27e6","\\llbracket"),en("\u27e7","\\rrbracket"),en("\\lBrace","\\html@mathml{\\mathopen{\\{\\mkern-3.2mu[}}{\\mathopen{\\char`\u2983}}"),en("\\rBrace","\\html@mathml{\\mathclose{]\\mkern-3.2mu\\}}}{\\mathclose{\\char`\u2984}}"),en("\u21a4","\\mapsfrom"),en("\\mapsfrom","\\html@mathml{\\mathrel{\\mathreflectbox{\\mapsto}}}{\\mathrel{\\char`\u21a4}}"),en("\u2983","\\lBrace"),en("\u2984","\\rBrace"),en("\\minuso","\\mathbin{\\html@mathml{{\\mathrlap{\\mathchoice{\\kern{0.145em}}{\\kern{0.145em}}{\\kern{0.1015em}}{\\kern{0.0725em}}\\circ}{-}}}{\\char`\u29b5}}"),en("\u29b5","\\minuso"),en("\\darr","\\downarrow"),en("\\dArr","\\Downarrow"),en("\\Darr","\\Downarrow"),en("\\lang","\\langle"),en("\\rang","\\rangle"),en("\\uarr","\\uparrow"),en("\\uArr","\\Uparrow"),en("\\Uarr","\\Uparrow"),en("\\N","\\mathbb{N}"),en("\\R","\\mathbb{R}"),en("\\Z","\\mathbb{Z}"),en("\\alef","\\aleph"),en("\\alefsym","\\aleph"),en("\\Alpha","\\mathrm{A}"),en("\\Beta","\\mathrm{B}"),en("\\bull","\\bullet"),en("\\Chi","\\mathrm{X}"),en("\\clubs","\\clubsuit"),en("\\cnums","\\mathbb{C}"),en("\\Complex","\\mathbb{C}"),en("\\Dagger","\\ddagger"),en("\\diamonds","\\diamondsuit"),en("\\empty","\\emptyset"),en("\\Epsilon","\\mathrm{E}"),en("\\Eta","\\mathrm{H}"),en("\\exist","\\exists"),en("\\harr","\\leftrightarrow"),en("\\hArr","\\Leftrightarrow"),en("\\Harr","\\Leftrightarrow"),en("\\hearts","\\heartsuit"),en("\\image","\\Im"),en("\\infin","\\infty"),en("\\Iota","\\mathrm{I}"),en("\\isin","\\in"),en("\\Kappa","\\mathrm{K}"),en("\\larr","\\leftarrow"),en("\\lArr","\\Leftarrow"),en("\\Larr","\\Leftarrow"),en("\\lrarr","\\leftrightarrow"),en("\\lrArr","\\Leftrightarrow"),en("\\Lrarr","\\Leftrightarrow"),en("\\Mu","\\mathrm{M}"),en("\\natnums","\\mathbb{N}"),en("\\Nu","\\mathrm{N}"),en("\\Omicron","\\mathrm{O}"),en("\\plusmn","\\pm"),en("\\rarr","\\rightarrow"),en("\\rArr","\\Rightarrow"),en("\\Rarr","\\Rightarrow"),en("\\real","\\Re"),en("\\reals","\\mathbb{R}"),en("\\Reals","\\mathbb{R}"),en("\\Rho","\\mathrm{P}"),en("\\sdot","\\cdot"),en("\\sect","\\S"),en("\\spades","\\spadesuit"),en("\\sub","\\subset"),en("\\sube","\\subseteq"),en("\\supe","\\supseteq"),en("\\Tau","\\mathrm{T}"),en("\\thetasym","\\vartheta"),en("\\weierp","\\wp"),en("\\Zeta","\\mathrm{Z}"),en("\\argmin","\\DOTSB\\operatorname*{arg\\,min}"),en("\\argmax","\\DOTSB\\operatorname*{arg\\,max}"),en("\\plim","\\DOTSB\\mathop{\\operatorname{plim}}\\limits"),en("\\bra","\\mathinner{\\langle{#1}|}"),en("\\ket","\\mathinner{|{#1}\\rangle}"),en("\\braket","\\mathinner{\\langle{#1}\\rangle}"),en("\\Bra","\\left\\langle#1\\right|"),en("\\Ket","\\left|#1\\right\\rangle");const ro=e=>t=>{const r=t.consumeArg().tokens,n=t.consumeArg().tokens,o=t.consumeArg().tokens,s=t.consumeArg().tokens,i=t.macros.get("|"),l=t.macros.get("\\|");t.macros.beginGroup();const a=t=>r=>{e&&(r.macros.set("|",i),o.length&&r.macros.set("\\|",l));let s=t;if(!t&&o.length){"|"===r.future().text&&(r.popToken(),s=!0)}return{tokens:s?o:n,numArgs:0}};t.macros.set("|",a(!1)),o.length&&t.macros.set("\\|",a(!0));const c=t.consumeArg().tokens,h=t.expandTokens([...s,...c,...r]);return t.macros.endGroup(),{tokens:h.reverse(),numArgs:0}};en("\\bra@ket",ro(!1)),en("\\bra@set",ro(!0)),en("\\Braket","\\bra@ket{\\left\\langle}{\\,\\middle\\vert\\,}{\\,\\middle\\vert\\,}{\\right\\rangle}"),en("\\Set","\\bra@set{\\left\\{\\:}{\\;\\middle\\vert\\;}{\\;\\middle\\Vert\\;}{\\:\\right\\}}"),en("\\set","\\bra@set{\\{\\,}{\\mid}{}{\\,\\}}"),en("\\angln","{\\angl n}"),en("\\blue","\\textcolor{##6495ed}{#1}"),en("\\orange","\\textcolor{##ffa500}{#1}"),en("\\pink","\\textcolor{##ff00af}{#1}"),en("\\red","\\textcolor{##df0030}{#1}"),en("\\green","\\textcolor{##28ae7b}{#1}"),en("\\gray","\\textcolor{gray}{#1}"),en("\\purple","\\textcolor{##9d38bd}{#1}"),en("\\blueA","\\textcolor{##ccfaff}{#1}"),en("\\blueB","\\textcolor{##80f6ff}{#1}"),en("\\blueC","\\textcolor{##63d9ea}{#1}"),en("\\blueD","\\textcolor{##11accd}{#1}"),en("\\blueE","\\textcolor{##0c7f99}{#1}"),en("\\tealA","\\textcolor{##94fff5}{#1}"),en("\\tealB","\\textcolor{##26edd5}{#1}"),en("\\tealC","\\textcolor{##01d1c1}{#1}"),en("\\tealD","\\textcolor{##01a995}{#1}"),en("\\tealE","\\textcolor{##208170}{#1}"),en("\\greenA","\\textcolor{##b6ffb0}{#1}"),en("\\greenB","\\textcolor{##8af281}{#1}"),en("\\greenC","\\textcolor{##74cf70}{#1}"),en("\\greenD","\\textcolor{##1fab54}{#1}"),en("\\greenE","\\textcolor{##0d923f}{#1}"),en("\\goldA","\\textcolor{##ffd0a9}{#1}"),en("\\goldB","\\textcolor{##ffbb71}{#1}"),en("\\goldC","\\textcolor{##ff9c39}{#1}"),en("\\goldD","\\textcolor{##e07d10}{#1}"),en("\\goldE","\\textcolor{##a75a05}{#1}"),en("\\redA","\\textcolor{##fca9a9}{#1}"),en("\\redB","\\textcolor{##ff8482}{#1}"),en("\\redC","\\textcolor{##f9685d}{#1}"),en("\\redD","\\textcolor{##e84d39}{#1}"),en("\\redE","\\textcolor{##bc2612}{#1}"),en("\\maroonA","\\textcolor{##ffbde0}{#1}"),en("\\maroonB","\\textcolor{##ff92c6}{#1}"),en("\\maroonC","\\textcolor{##ed5fa6}{#1}"),en("\\maroonD","\\textcolor{##ca337c}{#1}"),en("\\maroonE","\\textcolor{##9e034e}{#1}"),en("\\purpleA","\\textcolor{##ddd7ff}{#1}"),en("\\purpleB","\\textcolor{##c6b9fc}{#1}"),en("\\purpleC","\\textcolor{##aa87ff}{#1}"),en("\\purpleD","\\textcolor{##7854ab}{#1}"),en("\\purpleE","\\textcolor{##543b78}{#1}"),en("\\mintA","\\textcolor{##f5f9e8}{#1}"),en("\\mintB","\\textcolor{##edf2df}{#1}"),en("\\mintC","\\textcolor{##e0e5cc}{#1}"),en("\\grayA","\\textcolor{##f6f7f7}{#1}"),en("\\grayB","\\textcolor{##f0f1f2}{#1}"),en("\\grayC","\\textcolor{##e3e5e6}{#1}"),en("\\grayD","\\textcolor{##d6d8da}{#1}"),en("\\grayE","\\textcolor{##babec2}{#1}"),en("\\grayF","\\textcolor{##888d93}{#1}"),en("\\grayG","\\textcolor{##626569}{#1}"),en("\\grayH","\\textcolor{##3b3e40}{#1}"),en("\\grayI","\\textcolor{##21242c}{#1}"),en("\\kaBlue","\\textcolor{##314453}{#1}"),en("\\kaGreen","\\textcolor{##71B307}{#1}");const no={"^":!0,_:!0,"\\limits":!0,"\\nolimits":!0};class oo{constructor(e,t,r){this.settings=void 0,this.expansionCount=void 0,this.lexer=void 0,this.macros=void 0,this.stack=void 0,this.mode=void 0,this.settings=t,this.expansionCount=0,this.feed(e),this.macros=new _n($n,t.macros),this.mode=r,this.stack=[]}feed(e){this.lexer=new Wn(e,this.settings)}switchMode(e){this.mode=e}beginGroup(){this.macros.beginGroup()}endGroup(){this.macros.endGroup()}endGroups(){this.macros.endGroups()}future(){return 0===this.stack.length&&this.pushToken(this.lexer.lex()),this.stack[this.stack.length-1]}popToken(){return this.future(),this.stack.pop()}pushToken(e){this.stack.push(e)}pushTokens(e){this.stack.push(...e)}scanArgument(e){let t,r,n;if(e){if(this.consumeSpaces(),"["!==this.future().text)return null;t=this.popToken();var o=this.consumeArg(["]"]);n=o.tokens,r=o.end}else{var s=this.consumeArg();n=s.tokens,t=s.start,r=s.end}return this.pushToken(new rn("EOF",r.loc)),this.pushTokens(n),new rn("",tn.range(t,r))}consumeSpaces(){for(;;){if(" "!==this.future().text)break;this.stack.pop()}}consumeArg(e){const t=[],r=e&&e.length>0;r||this.consumeSpaces();const o=this.future();let s,i=0,l=0;do{if(s=this.popToken(),t.push(s),"{"===s.text)++i;else if("}"===s.text){if(--i,-1===i)throw new n("Extra }",s)}else if("EOF"===s.text)throw new n("Unexpected end of input in a macro argument, expected '"+(e&&r?e[l]:"}")+"'",s);if(e&&r)if((0===i||1===i&&"{"===e[l])&&s.text===e[l]){if(++l,l===e.length){t.splice(-l,l);break}}else l=0}while(0!==i||r);return"{"===o.text&&"}"===t[t.length-1].text&&(t.pop(),t.shift()),t.reverse(),{tokens:t,start:o,end:s}}consumeArgs(e,t){if(t){if(t.length!==e+1)throw new n("The length of delimiters doesn't match the number of args!");const r=t[0];for(let e=0;e<r.length;e++){const t=this.popToken();if(r[e]!==t.text)throw new n("Use of the macro doesn't match its definition",t)}}const r=[];for(let n=0;n<e;n++)r.push(this.consumeArg(t&&t[n+1]).tokens);return r}countExpansion(e){if(this.expansionCount+=e,this.expansionCount>this.settings.maxExpand)throw new n("Too many expansions: infinite loop or need to increase maxExpand setting")}expandOnce(e){const t=this.popToken(),r=t.text,o=t.noexpand?null:this._getExpansion(r);if(null==o||e&&o.unexpandable){if(e&&null==o&&"\\"===r[0]&&!this.isDefined(r))throw new n("Undefined control sequence: "+r);return this.pushToken(t),!1}this.countExpansion(1);let s=o.tokens;const i=this.consumeArgs(o.numArgs,o.delimiters);if(o.numArgs){s=s.slice();for(let e=s.length-1;e>=0;--e){let t=s[e];if("#"===t.text){if(0===e)throw new n("Incomplete placeholder at end of macro body",t);if(t=s[--e],"#"===t.text)s.splice(e+1,1);else{if(!/^[1-9]$/.test(t.text))throw new n("Not a valid argument number",t);s.splice(e,2,...i[+t.text-1])}}}}return this.pushTokens(s),s.length}expandAfterFuture(){return this.expandOnce(),this.future()}expandNextToken(){for(;;)if(!1===this.expandOnce()){const e=this.stack.pop();return e.treatAsRelax&&(e.text="\\relax"),e}}expandMacro(e){return this.macros.has(e)?this.expandTokens([new rn(e)]):void 0}expandTokens(e){const t=[],r=this.stack.length;for(this.pushTokens(e);this.stack.length>r;)if(!1===this.expandOnce(!0)){const e=this.stack.pop();e.treatAsRelax&&(e.noexpand=!1,e.treatAsRelax=!1),t.push(e)}return this.countExpansion(t.length),t}expandMacroAsText(e){const t=this.expandMacro(e);return t?t.map(e=>e.text).join(""):t}_getExpansion(e){const t=this.macros.get(e);if(null==t)return t;if(1===e.length){const t=this.lexer.catcodes[e];if(null!=t&&13!==t)return}const r="function"==typeof t?t(this):t;if("string"==typeof r){let e=0;if(r.includes("#")){const t=r.replace(/##/g,"");for(;t.includes("#"+(e+1));)++e}const t=new Wn(r,this.settings),n=[];let o=t.lex();for(;"EOF"!==o.text;)n.push(o),o=t.lex();n.reverse();return{tokens:n,numArgs:e}}return r}isDefined(e){return this.macros.has(e)||Object.prototype.hasOwnProperty.call(Vn,e)||Object.prototype.hasOwnProperty.call(ne.math,e)||Object.prototype.hasOwnProperty.call(ne.text,e)||Object.prototype.hasOwnProperty.call(no,e)}isExpandable(e){const t=this.macros.get(e);return null!=t?"string"==typeof t||"function"==typeof t||!t.unexpandable:Object.prototype.hasOwnProperty.call(Vn,e)&&!Vn[e].primitive}}const so=/^[\u208a\u208b\u208c\u208d\u208e\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089\u2090\u2091\u2095\u1d62\u2c7c\u2096\u2097\u2098\u2099\u2092\u209a\u1d63\u209b\u209c\u1d64\u1d65\u2093\u1d66\u1d67\u1d68\u1d69\u1d6a]/,io=Object.freeze({"\u208a":"+","\u208b":"-","\u208c":"=","\u208d":"(","\u208e":")","\u2080":"0","\u2081":"1","\u2082":"2","\u2083":"3","\u2084":"4","\u2085":"5","\u2086":"6","\u2087":"7","\u2088":"8","\u2089":"9","\u2090":"a","\u2091":"e","\u2095":"h","\u1d62":"i","\u2c7c":"j","\u2096":"k","\u2097":"l","\u2098":"m","\u2099":"n","\u2092":"o","\u209a":"p","\u1d63":"r","\u209b":"s","\u209c":"t","\u1d64":"u","\u1d65":"v","\u2093":"x","\u1d66":"\u03b2","\u1d67":"\u03b3","\u1d68":"\u03c1","\u1d69":"\u03d5","\u1d6a":"\u03c7","\u207a":"+","\u207b":"-","\u207c":"=","\u207d":"(","\u207e":")","\u2070":"0","\xb9":"1","\xb2":"2","\xb3":"3","\u2074":"4","\u2075":"5","\u2076":"6","\u2077":"7","\u2078":"8","\u2079":"9","\u1d2c":"A","\u1d2e":"B","\u1d30":"D","\u1d31":"E","\u1d33":"G","\u1d34":"H","\u1d35":"I","\u1d36":"J","\u1d37":"K","\u1d38":"L","\u1d39":"M","\u1d3a":"N","\u1d3c":"O","\u1d3e":"P","\u1d3f":"R","\u1d40":"T","\u1d41":"U","\u2c7d":"V","\u1d42":"W","\u1d43":"a","\u1d47":"b","\u1d9c":"c","\u1d48":"d","\u1d49":"e","\u1da0":"f","\u1d4d":"g","\u02b0":"h","\u2071":"i","\u02b2":"j","\u1d4f":"k","\u02e1":"l","\u1d50":"m","\u207f":"n","\u1d52":"o","\u1d56":"p","\u02b3":"r","\u02e2":"s","\u1d57":"t","\u1d58":"u","\u1d5b":"v","\u02b7":"w","\u02e3":"x","\u02b8":"y","\u1dbb":"z","\u1d5d":"\u03b2","\u1d5e":"\u03b3","\u1d5f":"\u03b4","\u1d60":"\u03d5","\u1d61":"\u03c7","\u1dbf":"\u03b8"}),lo={"\u0301":{text:"\\'",math:"\\acute"},"\u0300":{text:"\\`",math:"\\grave"},"\u0308":{text:'\\"',math:"\\ddot"},"\u0303":{text:"\\~",math:"\\tilde"},"\u0304":{text:"\\=",math:"\\bar"},"\u0306":{text:"\\u",math:"\\breve"},"\u030c":{text:"\\v",math:"\\check"},"\u0302":{text:"\\^",math:"\\hat"},"\u0307":{text:"\\.",math:"\\dot"},"\u030a":{text:"\\r",math:"\\mathring"},"\u030b":{text:"\\H"},"\u0327":{text:"\\c"}},ao={"\xe1":"a\u0301","\xe0":"a\u0300","\xe4":"a\u0308","\u01df":"a\u0308\u0304","\xe3":"a\u0303","\u0101":"a\u0304","\u0103":"a\u0306","\u1eaf":"a\u0306\u0301","\u1eb1":"a\u0306\u0300","\u1eb5":"a\u0306\u0303","\u01ce":"a\u030c","\xe2":"a\u0302","\u1ea5":"a\u0302\u0301","\u1ea7":"a\u0302\u0300","\u1eab":"a\u0302\u0303","\u0227":"a\u0307","\u01e1":"a\u0307\u0304","\xe5":"a\u030a","\u01fb":"a\u030a\u0301","\u1e03":"b\u0307","\u0107":"c\u0301","\u1e09":"c\u0327\u0301","\u010d":"c\u030c","\u0109":"c\u0302","\u010b":"c\u0307","\xe7":"c\u0327","\u010f":"d\u030c","\u1e0b":"d\u0307","\u1e11":"d\u0327","\xe9":"e\u0301","\xe8":"e\u0300","\xeb":"e\u0308","\u1ebd":"e\u0303","\u0113":"e\u0304","\u1e17":"e\u0304\u0301","\u1e15":"e\u0304\u0300","\u0115":"e\u0306","\u1e1d":"e\u0327\u0306","\u011b":"e\u030c","\xea":"e\u0302","\u1ebf":"e\u0302\u0301","\u1ec1":"e\u0302\u0300","\u1ec5":"e\u0302\u0303","\u0117":"e\u0307","\u0229":"e\u0327","\u1e1f":"f\u0307","\u01f5":"g\u0301","\u1e21":"g\u0304","\u011f":"g\u0306","\u01e7":"g\u030c","\u011d":"g\u0302","\u0121":"g\u0307","\u0123":"g\u0327","\u1e27":"h\u0308","\u021f":"h\u030c","\u0125":"h\u0302","\u1e23":"h\u0307","\u1e29":"h\u0327","\xed":"i\u0301","\xec":"i\u0300","\xef":"i\u0308","\u1e2f":"i\u0308\u0301","\u0129":"i\u0303","\u012b":"i\u0304","\u012d":"i\u0306","\u01d0":"i\u030c","\xee":"i\u0302","\u01f0":"j\u030c","\u0135":"j\u0302","\u1e31":"k\u0301","\u01e9":"k\u030c","\u0137":"k\u0327","\u013a":"l\u0301","\u013e":"l\u030c","\u013c":"l\u0327","\u1e3f":"m\u0301","\u1e41":"m\u0307","\u0144":"n\u0301","\u01f9":"n\u0300","\xf1":"n\u0303","\u0148":"n\u030c","\u1e45":"n\u0307","\u0146":"n\u0327","\xf3":"o\u0301","\xf2":"o\u0300","\xf6":"o\u0308","\u022b":"o\u0308\u0304","\xf5":"o\u0303","\u1e4d":"o\u0303\u0301","\u1e4f":"o\u0303\u0308","\u022d":"o\u0303\u0304","\u014d":"o\u0304","\u1e53":"o\u0304\u0301","\u1e51":"o\u0304\u0300","\u014f":"o\u0306","\u01d2":"o\u030c","\xf4":"o\u0302","\u1ed1":"o\u0302\u0301","\u1ed3":"o\u0302\u0300","\u1ed7":"o\u0302\u0303","\u022f":"o\u0307","\u0231":"o\u0307\u0304","\u0151":"o\u030b","\u1e55":"p\u0301","\u1e57":"p\u0307","\u0155":"r\u0301","\u0159":"r\u030c","\u1e59":"r\u0307","\u0157":"r\u0327","\u015b":"s\u0301","\u1e65":"s\u0301\u0307","\u0161":"s\u030c","\u1e67":"s\u030c\u0307","\u015d":"s\u0302","\u1e61":"s\u0307","\u015f":"s\u0327","\u1e97":"t\u0308","\u0165":"t\u030c","\u1e6b":"t\u0307","\u0163":"t\u0327","\xfa":"u\u0301","\xf9":"u\u0300","\xfc":"u\u0308","\u01d8":"u\u0308\u0301","\u01dc":"u\u0308\u0300","\u01d6":"u\u0308\u0304","\u01da":"u\u0308\u030c","\u0169":"u\u0303","\u1e79":"u\u0303\u0301","\u016b":"u\u0304","\u1e7b":"u\u0304\u0308","\u016d":"u\u0306","\u01d4":"u\u030c","\xfb":"u\u0302","\u016f":"u\u030a","\u0171":"u\u030b","\u1e7d":"v\u0303","\u1e83":"w\u0301","\u1e81":"w\u0300","\u1e85":"w\u0308","\u0175":"w\u0302","\u1e87":"w\u0307","\u1e98":"w\u030a","\u1e8d":"x\u0308","\u1e8b":"x\u0307","\xfd":"y\u0301","\u1ef3":"y\u0300","\xff":"y\u0308","\u1ef9":"y\u0303","\u0233":"y\u0304","\u0177":"y\u0302","\u1e8f":"y\u0307","\u1e99":"y\u030a","\u017a":"z\u0301","\u017e":"z\u030c","\u1e91":"z\u0302","\u017c":"z\u0307","\xc1":"A\u0301","\xc0":"A\u0300","\xc4":"A\u0308","\u01de":"A\u0308\u0304","\xc3":"A\u0303","\u0100":"A\u0304","\u0102":"A\u0306","\u1eae":"A\u0306\u0301","\u1eb0":"A\u0306\u0300","\u1eb4":"A\u0306\u0303","\u01cd":"A\u030c","\xc2":"A\u0302","\u1ea4":"A\u0302\u0301","\u1ea6":"A\u0302\u0300","\u1eaa":"A\u0302\u0303","\u0226":"A\u0307","\u01e0":"A\u0307\u0304","\xc5":"A\u030a","\u01fa":"A\u030a\u0301","\u1e02":"B\u0307","\u0106":"C\u0301","\u1e08":"C\u0327\u0301","\u010c":"C\u030c","\u0108":"C\u0302","\u010a":"C\u0307","\xc7":"C\u0327","\u010e":"D\u030c","\u1e0a":"D\u0307","\u1e10":"D\u0327","\xc9":"E\u0301","\xc8":"E\u0300","\xcb":"E\u0308","\u1ebc":"E\u0303","\u0112":"E\u0304","\u1e16":"E\u0304\u0301","\u1e14":"E\u0304\u0300","\u0114":"E\u0306","\u1e1c":"E\u0327\u0306","\u011a":"E\u030c","\xca":"E\u0302","\u1ebe":"E\u0302\u0301","\u1ec0":"E\u0302\u0300","\u1ec4":"E\u0302\u0303","\u0116":"E\u0307","\u0228":"E\u0327","\u1e1e":"F\u0307","\u01f4":"G\u0301","\u1e20":"G\u0304","\u011e":"G\u0306","\u01e6":"G\u030c","\u011c":"G\u0302","\u0120":"G\u0307","\u0122":"G\u0327","\u1e26":"H\u0308","\u021e":"H\u030c","\u0124":"H\u0302","\u1e22":"H\u0307","\u1e28":"H\u0327","\xcd":"I\u0301","\xcc":"I\u0300","\xcf":"I\u0308","\u1e2e":"I\u0308\u0301","\u0128":"I\u0303","\u012a":"I\u0304","\u012c":"I\u0306","\u01cf":"I\u030c","\xce":"I\u0302","\u0130":"I\u0307","\u0134":"J\u0302","\u1e30":"K\u0301","\u01e8":"K\u030c","\u0136":"K\u0327","\u0139":"L\u0301","\u013d":"L\u030c","\u013b":"L\u0327","\u1e3e":"M\u0301","\u1e40":"M\u0307","\u0143":"N\u0301","\u01f8":"N\u0300","\xd1":"N\u0303","\u0147":"N\u030c","\u1e44":"N\u0307","\u0145":"N\u0327","\xd3":"O\u0301","\xd2":"O\u0300","\xd6":"O\u0308","\u022a":"O\u0308\u0304","\xd5":"O\u0303","\u1e4c":"O\u0303\u0301","\u1e4e":"O\u0303\u0308","\u022c":"O\u0303\u0304","\u014c":"O\u0304","\u1e52":"O\u0304\u0301","\u1e50":"O\u0304\u0300","\u014e":"O\u0306","\u01d1":"O\u030c","\xd4":"O\u0302","\u1ed0":"O\u0302\u0301","\u1ed2":"O\u0302\u0300","\u1ed6":"O\u0302\u0303","\u022e":"O\u0307","\u0230":"O\u0307\u0304","\u0150":"O\u030b","\u1e54":"P\u0301","\u1e56":"P\u0307","\u0154":"R\u0301","\u0158":"R\u030c","\u1e58":"R\u0307","\u0156":"R\u0327","\u015a":"S\u0301","\u1e64":"S\u0301\u0307","\u0160":"S\u030c","\u1e66":"S\u030c\u0307","\u015c":"S\u0302","\u1e60":"S\u0307","\u015e":"S\u0327","\u0164":"T\u030c","\u1e6a":"T\u0307","\u0162":"T\u0327","\xda":"U\u0301","\xd9":"U\u0300","\xdc":"U\u0308","\u01d7":"U\u0308\u0301","\u01db":"U\u0308\u0300","\u01d5":"U\u0308\u0304","\u01d9":"U\u0308\u030c","\u0168":"U\u0303","\u1e78":"U\u0303\u0301","\u016a":"U\u0304","\u1e7a":"U\u0304\u0308","\u016c":"U\u0306","\u01d3":"U\u030c","\xdb":"U\u0302","\u016e":"U\u030a","\u0170":"U\u030b","\u1e7c":"V\u0303","\u1e82":"W\u0301","\u1e80":"W\u0300","\u1e84":"W\u0308","\u0174":"W\u0302","\u1e86":"W\u0307","\u1e8c":"X\u0308","\u1e8a":"X\u0307","\xdd":"Y\u0301","\u1ef2":"Y\u0300","\u0178":"Y\u0308","\u1ef8":"Y\u0303","\u0232":"Y\u0304","\u0176":"Y\u0302","\u1e8e":"Y\u0307","\u0179":"Z\u0301","\u017d":"Z\u030c","\u1e90":"Z\u0302","\u017b":"Z\u0307","\u03ac":"\u03b1\u0301","\u1f70":"\u03b1\u0300","\u1fb1":"\u03b1\u0304","\u1fb0":"\u03b1\u0306","\u03ad":"\u03b5\u0301","\u1f72":"\u03b5\u0300","\u03ae":"\u03b7\u0301","\u1f74":"\u03b7\u0300","\u03af":"\u03b9\u0301","\u1f76":"\u03b9\u0300","\u03ca":"\u03b9\u0308","\u0390":"\u03b9\u0308\u0301","\u1fd2":"\u03b9\u0308\u0300","\u1fd1":"\u03b9\u0304","\u1fd0":"\u03b9\u0306","\u03cc":"\u03bf\u0301","\u1f78":"\u03bf\u0300","\u03cd":"\u03c5\u0301","\u1f7a":"\u03c5\u0300","\u03cb":"\u03c5\u0308","\u03b0":"\u03c5\u0308\u0301","\u1fe2":"\u03c5\u0308\u0300","\u1fe1":"\u03c5\u0304","\u1fe0":"\u03c5\u0306","\u03ce":"\u03c9\u0301","\u1f7c":"\u03c9\u0300","\u038e":"\u03a5\u0301","\u1fea":"\u03a5\u0300","\u03ab":"\u03a5\u0308","\u1fe9":"\u03a5\u0304","\u1fe8":"\u03a5\u0306","\u038f":"\u03a9\u0301","\u1ffa":"\u03a9\u0300"};class co{constructor(e,t){this.mode=void 0,this.gullet=void 0,this.settings=void 0,this.leftrightDepth=void 0,this.nextToken=void 0,this.mode="math",this.gullet=new oo(e,t,this.mode),this.settings=t,this.leftrightDepth=0,this.nextToken=null}expect(e,t){if(void 0===t&&(t=!0),this.fetch().text!==e)throw new n("Expected '"+e+"', got '"+this.fetch().text+"'",this.fetch());t&&this.consume()}consume(){this.nextToken=null}fetch(){return null==this.nextToken&&(this.nextToken=this.gullet.expandNextToken()),this.nextToken}switchMode(e){this.mode=e,this.gullet.switchMode(e)}parse(){this.settings.globalGroup||this.gullet.beginGroup(),this.settings.colorIsTextColor&&this.gullet.macros.set("\\color","\\textcolor");try{const e=this.parseExpression(!1);return this.expect("EOF"),this.settings.globalGroup||this.gullet.endGroup(),e}finally{this.gullet.endGroups()}}subparse(e){const t=this.nextToken;this.consume(),this.gullet.pushToken(new rn("}")),this.gullet.pushTokens(e);const r=this.parseExpression(!1);return this.expect("}"),this.nextToken=t,r}parseExpression(e,t){const r=[];for(;;){"math"===this.mode&&this.consumeSpaces();const n=this.fetch();if(co.endOfExpression.has(n.text))break;if(t&&n.text===t)break;if(e&&Vn[n.text]&&Vn[n.text].infix)break;const o=this.parseAtom(t);if(!o)break;"internal"!==o.type&&r.push(o)}return"text"===this.mode&&this.formLigatures(r),this.handleInfixNodes(r)}handleInfixNodes(e){let t,r=-1;for(let o=0;o<e.length;o++){const s=e[o];if("infix"===s.type){if(-1!==r)throw new n("only one infix operator per group",s.token);r=o,t=s.replaceWith}}if(-1!==r&&t){let n,o;const s=e.slice(0,r),i=e.slice(r+1);let l;return n=1===s.length&&"ordgroup"===s[0].type?s[0]:{type:"ordgroup",mode:this.mode,body:s},o=1===i.length&&"ordgroup"===i[0].type?i[0]:{type:"ordgroup",mode:this.mode,body:i},l="\\\\abovefrac"===t?this.callFunction(t,[n,e[r],o],[]):this.callFunction(t,[n,o],[]),[l]}return e}handleSupSubscript(e){const t=this.fetch(),r=t.text;let o;this.consume(),this.consumeSpaces();do{var s;o=this.parseGroup(e)}while("internal"===(null==(s=o)?void 0:s.type));if(!o)throw new n("Expected group after '"+r+"'",t);return o}formatUnsupportedCmd(e){const t=[];for(let r=0;r<e.length;r++)t.push({type:"textord",mode:"text",text:e[r]});const r={type:"text",mode:this.mode,body:t};return{type:"color",mode:this.mode,color:this.settings.errorColor,body:[r]}}parseAtom(e){const t=this.parseGroup("atom",e);if("internal"===(null==t?void 0:t.type))return t;if("text"===this.mode)return t;let r,o;for(;;){this.consumeSpaces();const e=this.fetch();if("\\limits"===e.text||"\\nolimits"===e.text){if(t&&"op"===t.type)t.limits="\\limits"===e.text,t.alwaysHandleSupSub=!0;else{if(!t||"operatorname"!==t.type)throw new n("Limit controls must follow a math operator",e);t.alwaysHandleSupSub&&(t.limits="\\limits"===e.text)}this.consume()}else if("^"===e.text){if(r)throw new n("Double superscript",e);r=this.handleSupSubscript("superscript")}else if("_"===e.text){if(o)throw new n("Double subscript",e);o=this.handleSupSubscript("subscript")}else if("'"===e.text){if(r)throw new n("Double superscript",e);const t={type:"textord",mode:this.mode,text:"\\prime"},o=[t];for(this.consume();"'"===this.fetch().text;)o.push(t),this.consume();"^"===this.fetch().text&&o.push(this.handleSupSubscript("superscript")),r={type:"ordgroup",mode:this.mode,body:o}}else{if(!io[e.text])break;{const t=so.test(e.text),n=[];for(n.push(new rn(io[e.text])),this.consume();;){const e=this.fetch().text;if(!io[e])break;if(so.test(e)!==t)break;n.unshift(new rn(io[e])),this.consume()}const s=this.subparse(n);t?o={type:"ordgroup",mode:"math",body:s}:r={type:"ordgroup",mode:"math",body:s}}}}return r&&o?{type:"supsub",mode:this.mode,base:t,sup:r,sub:o}:r?{type:"supsub",mode:this.mode,base:t,sup:r}:o?{type:"supsub",mode:this.mode,base:t,sub:o}:t}parseFunction(e,t){const r=this.fetch(),o=r.text,s=Vn[o];if(!s)return null;if(this.consume(),t&&"atom"!==t&&!s.allowedInArgument)throw new n("Got function '"+o+"' with no arguments"+(t?" as "+t:""),r);if("text"===this.mode&&!s.allowedInText)throw new n("Can't use function '"+o+"' in text mode",r);if("math"===this.mode&&!1===s.allowedInMath)throw new n("Can't use function '"+o+"' in math mode",r);const i=this.parseArguments(o,s),l=i.args,a=i.optArgs;return this.callFunction(o,l,a,r,e)}callFunction(e,t,r,o,s){const i={funcName:e,parser:this,token:o,breakOnTokenText:s},l=Vn[e];if(l&&l.handler)return l.handler(i,t,r);throw new n("No function handler for "+e)}parseArguments(e,t){var r;const o=null!=(r=t.numOptionalArgs)?r:0,s=t.numArgs+o;if(0===s)return{args:[],optArgs:[]};const i=[],l=[];for(let r=0;r<s;r++){var a;let s=null==(a=t.argTypes)?void 0:a[r];const c=r<o;("primitive"in t&&t.primitive&&null==s||"sqrt"===t.type&&1===r&&null==l[0])&&(s="primitive");const h=this.parseGroupOfType("argument to '"+e+"'",s,c);if(c)l.push(h);else{if(null==h)throw new n("Null argument, please report this as a bug");i.push(h)}}return{args:i,optArgs:l}}parseGroupOfType(e,t,r){switch(t){case"color":return this.parseColorGroup(r);case"size":return this.parseSizeGroup(r);case"url":return this.parseUrlGroup(r);case"math":case"text":return this.parseArgumentGroup(r,t);case"hbox":{const e=this.parseArgumentGroup(r,"text");return null!=e?{type:"styling",mode:e.mode,body:[e],style:"text",resetFont:!0}:null}case"raw":{this.gullet.consumeSpaces();const e=this.gullet.lexer.catcodes["%"];this.gullet.lexer.setCatcode("%",12);const t=this.parseStringGroup(r);return this.gullet.lexer.setCatcode("%",e),null!=t?{type:"raw",mode:"text",string:t.text}:null}case"primitive":{if(r)throw new n("A primitive argument cannot be optional");const t=this.parseGroup(e);if(null==t)throw new n("Expected group as "+e,this.fetch());return t}case"original":case void 0:return this.parseArgumentGroup(r);default:throw new n("Unknown group type as "+e,this.fetch())}}consumeSpaces(){for(;" "===this.fetch().text;)this.consume()}parseStringGroup(e){const t=this.gullet.scanArgument(e);if(null==t)return null;let r,n="";for(;"EOF"!==(r=this.fetch()).text;)n+=r.text,this.consume();return this.consume(),t.text=n,t}parseRegexGroup(e,t){const r=this.fetch();let o,s=r,i="";for(;"EOF"!==(o=this.fetch()).text&&e.test(i+o.text);)s=o,i+=s.text,this.consume();if(""===i)throw new n("Invalid "+t+": '"+r.text+"'",r);return r.range(s,i)}parseColorGroup(e){const t=this.parseStringGroup(e);if(null==t)return null;const r=/^(#[a-f0-9]{3,4}|#[a-f0-9]{6}|#[a-f0-9]{8}|[a-f0-9]{6}|[a-z]+)$/i.exec(t.text);if(!r)throw new n("Invalid color: '"+t.text+"'",t);let o=r[0];return/^[0-9a-f]{6}$/i.test(o)&&(o="#"+o),{type:"color-token",mode:this.mode,color:o}}parseSizeGroup(e){let t,r=!1;if(this.gullet.consumeSpaces(),t=e||"{"===this.gullet.future().text?this.parseStringGroup(e):this.parseRegexGroup(/^[-+]? *(?:$|\d+|\d+\.\d*|\.\d*) *[a-z]{0,2} *$/,"size"),!t)return null;e||0!==t.text.length||(t.text="0pt",r=!0);const o=/([-+]?) *(\d+(?:\.\d*)?|\.\d+) *([a-z]{2})/.exec(t.text);if(!o)throw new n("Invalid size: '"+t.text+"'",t);const s={number:+(o[1]+o[2]),unit:o[3]};if(!E(s))throw new n("Invalid unit: '"+s.unit+"'",t);return{type:"size",mode:this.mode,value:s,isBlank:r}}parseUrlGroup(e){const t=this.gullet.lexer.catcodes["%"],r=this.gullet.lexer.catcodes["~"];this.gullet.lexer.setCatcode("%",13),this.gullet.lexer.setCatcode("~",12);const n=this.parseStringGroup(e);if(this.gullet.lexer.setCatcode("%",t),this.gullet.lexer.setCatcode("~",r),null==n)return null;const o=n.text.replace(/\\([#$%&~_^{}])/g,"$1");return{type:"url",mode:this.mode,url:o}}parseArgumentGroup(e,t){const r=this.gullet.scanArgument(e);if(null==r)return null;const n=this.mode;t&&this.switchMode(t),this.gullet.beginGroup();const o=this.parseExpression(!1,"EOF");this.expect("EOF"),this.gullet.endGroup();const s={type:"ordgroup",mode:this.mode,loc:r.loc,body:o};return t&&this.switchMode(n),s}parseGroup(e,t){const r=this.fetch(),o=r.text;let s;if("{"===o||"\\begingroup"===o){this.consume();const e="{"===o?"}":"\\endgroup";this.gullet.beginGroup();const t=this.parseExpression(!1,e),n=this.fetch();this.expect(e),this.gullet.endGroup(),s={type:"ordgroup",mode:this.mode,loc:tn.range(r,n),body:t,semisimple:"\\begingroup"===o||void 0}}else if(s=this.parseFunction(t,e)||this.parseSymbol(),null==s&&"\\"===o[0]&&!Object.prototype.hasOwnProperty.call(no,o)){if(this.settings.throwOnError)throw new n("Undefined control sequence: "+o,r);s=this.formatUnsupportedCmd(o),this.consume()}return s}formLigatures(e){let t=e.length-1;for(let r=0;r<t;++r){const n=e[r];if("textord"!==n.type)continue;const o=n.text,s=e[r+1];if(s&&"textord"===s.type){if("-"===o&&"-"===s.text){const o=e[r+2];r+1<t&&o&&"textord"===o.type&&"-"===o.text?(e.splice(r,3,{type:"textord",mode:"text",loc:tn.range(n,o),text:"---"}),t-=2):(e.splice(r,2,{type:"textord",mode:"text",loc:tn.range(n,s),text:"--"}),t-=1)}"'"!==o&&"`"!==o||s.text!==o||(e.splice(r,2,{type:"textord",mode:"text",loc:tn.range(n,s),text:o+o}),t-=1)}}}parseSymbol(){const e=this.fetch();let t=e.text;if(/^\\verb[^a-zA-Z]/.test(t)){this.consume();let e=t.slice(5);const r="*"===e.charAt(0);if(r&&(e=e.slice(1)),e.length<2||e.charAt(0)!==e.slice(-1))throw new n("\\verb assertion failed --\n                    please report what input caused this bug");return e=e.slice(1,-1),{type:"verb",mode:"text",body:e,star:r}}Object.prototype.hasOwnProperty.call(ao,t[0])&&!ne[this.mode][t[0]]&&(this.settings.strict&&"math"===this.mode&&Fe({strict:this.settings.strict,errorCode:"unicodeTextInMathMode",errorMsg:'Accented Unicode text character "'+t[0]+'" used in math mode',report:!0,token:e}),t=ao[t[0]]+t.slice(1));const r=Yn.exec(t);let o;if(r&&(t=t.substring(0,r.index),"i"===t?t="\u0131":"j"===t&&(t="\u0237")),ne[this.mode][t]){this.settings.strict&&"math"===this.mode&&Me.includes(t)&&Fe({strict:this.settings.strict,errorCode:"unicodeTextInMathMode",errorMsg:'Latin-1/Unicode text character "'+t[0]+'" used in math mode',report:!0,token:e});const r=ne[this.mode][t].group,n=tn.range(e);let i;s=r,i=nr.has(s)?{type:"atom",mode:this.mode,family:r,loc:n,text:t}:{type:r,mode:this.mode,loc:n,text:t},o=i}else{if(!(t.charCodeAt(0)>=128))return null;this.settings.strict&&(T(t.charCodeAt(0))?"math"===this.mode&&Fe({strict:this.settings.strict,errorCode:"unicodeTextInMathMode",errorMsg:'Unicode text character "'+t[0]+'" used in math mode',report:!0,token:e}):Fe({strict:this.settings.strict,errorCode:"unknownSymbol",errorMsg:'Unrecognized Unicode character "'+t[0]+'" ('+t.charCodeAt(0)+")",report:!0,token:e})),o={type:"textord",mode:"text",loc:tn.range(e),text:t}}var s;if(this.consume(),r)for(let t=0;t<r[0].length;t++){const s=r[0][t];if(!lo[s])throw new n("Unknown accent ' "+s+"'",e);const i=lo[s][this.mode]||lo[s].text;if(!i)throw new n("Accent "+s+" unsupported in "+this.mode+" mode",e);o={type:"accent",mode:this.mode,loc:tn.range(e),label:i,isStretchy:!1,isShifty:!0,base:o}}return o}}co.endOfExpression=new Set(["}","\\endgroup","\\end","\\right","&"]);var ho=function(e,t){if(!("string"==typeof e||e instanceof String))throw new TypeError("KaTeX can only parse string typed expression");const r=new co(e,t);delete r.gullet.macros.current["\\df@tag"];let o=r.parse();if(delete r.gullet.macros.current["\\current@color"],delete r.gullet.macros.current["\\color"],r.gullet.macros.get("\\df@tag")){if(!t.displayMode)throw new n("\\tag works only in display equations");o=[{type:"tag",mode:"text",body:o,tag:r.subparse([new rn("\\df@tag")])}]}return o};let mo=function(e,t,r){t.textContent="";const n=po(e,r).toNode();t.appendChild(n)};"undefined"!=typeof document&&"CSS1Compat"!==document.compatMode&&("undefined"!=typeof console&&console.warn("Warning: KaTeX doesn't work in quirks mode. Make sure your website has a suitable doctype."),mo=function(){throw new n("KaTeX doesn't work in quirks mode.")});const uo=function(e,t,r){if(r.throwOnError||!(e instanceof n))throw e;const o=We(["katex-error"],[new W(t)]);return o.setAttribute("title",e.toString()),o.setAttribute("style","color:"+r.errorColor),o},po=function(e,t){const r=new g(t);try{const t=ho(e,r);return Kt(t,e,r)}catch(t){return uo(t,e,r)}};var go={version:"0.19.1",render:mo,renderToString:function(e,t){return po(e,t).toMarkup()},ParseError:n,SETTINGS_SCHEMA:u,__parse:function(e,t){const r=new g(t);return ho(e,r)},__renderToDomTree:po,__renderToHTMLTree:function(e,t){const r=new g(t);try{return function(e,t){const r=Ct(e,$t(t)),n=We(["katex"],[r]);return Zt(n,t)}(ho(e,r),r)}catch(t){return uo(t,e,r)}},__setFontMetrics:function(e,t){K[e]=t},__defineSymbol:oe,__defineFunction:ut,__defineMacro:en,__domTree:{Span:j,Anchor:U,SymbolNode:W,SvgNode:_,PathNode:$,LineNode:Z}};return t=t.default}()});
;/* SPDX-License-Identifier: GPL-3.0-only. Loaded inside the offline editor script. */
const Ink27=(()=>{
 const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const cap=32768;
 function inline(s){
  let m=/^\\\(([^\n]+?)\\\)/.exec(s);
  if(!m && s[0]==='$'&&s[1]!=='$'&&s[1]&&!/\s/.test(s[1])){
   for(let i=1;i<Math.min(s.length,cap+2);i++){if(s[i]==='\n'||s.charCodeAt(i)===96)break;if(s[i]==='\\'){i++;continue}
    if(s[i]==='$'){if(!/\s/.test(s[i-1])&&!/[\d$]/.test(s[i+1]||''))m=[s.slice(0,i+1),s.slice(1,i)];break}}
  }return m&&m[1].length<=cap?m:null
 }
 const pattern=/(?:\$[^\s$]|\\\(|\\\[|\$\$|\|[^\n]+\|\s*\n\s*\|?\s*:?-{2,}|^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|[>]\s|~~~|\x60{3})|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:)/m;
 function markup(block,latex){const tag=block?'div':'span';return '<'+tag+' data-formula="'+(block?'block':'inline')+'" data-latex="'+esc(latex)+'">'+esc(latex)+'</'+tag+'>'}
 function install(marked){
  marked.use({extensions:[{name:'inkBlockFormula',level:'block',start:s=>{const i=s.search(/(?:^|\n) {0,3}(?:\$\$|\\\[)/);return i<0?undefined:i},tokenizer(s){
   let m=/^ {0,3}(?:\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\])[ \t]*(?:\n|$)/.exec(s);
   if(m){let x=(m[1]??m[2]).trim();if(x&&x.length<=cap)return {type:'inkBlockFormula',raw:m[0],text:x}}
  },renderer:t=>markup(true,t.text)+'\n'}, {name:'inkInlineFormula',level:'inline',start:s=>{const i=s.search(/\$|\\\(/);return i<0?undefined:i},tokenizer(s){const m=inline(s);if(m)return {type:'inkInlineFormula',raw:m[0],text:m[1]}},renderer:t=>markup(false,t.text)}]})
 }
 function nativeNodes(Node){return [false,true].map(block=>Node.create({
  name:block?'blockMath':'inlineMath',inline:!block,group:block?'block':'inline',atom:true,selectable:true,
  addAttributes(){return {latex:{default:'',parseHTML:el=>el.getAttribute('data-latex')??el.textContent,renderHTML:a=>({'data-latex':a.latex})}}},
  parseHTML(){return [{tag:(block?'div':'span')+'[data-formula="'+(block?'block':'inline')+'"]',getAttrs:el=>el.getAttribute('data-latex')?.length<=cap?{}:false}]},
  renderHTML({node}){return [block?'div':'span',{'data-formula':block?'block':'inline','data-latex':node.attrs.latex},node.attrs.latex]},
  renderText({node}){return Ink28.latexText(node)},addNodeView(){return spec=>Ink28.mathView(spec,block)}
 }))}
 function markdownRules(td){td.addRule('inkGfmTable',{filter:n=>n.nodeName==='TABLE'&&n.rows?.length>0&&Array.from(n.rows[0].cells).every(c=>c.tagName==='TH')&&Array.from(n.rows).every(r=>r.cells.length===n.rows[0].cells.length&&Array.from(r.cells).every(c=>c.rowSpan===1&&c.colSpan===1&&!c.querySelector('table,pre,ol,ul,section,div[data-formula]'))),replacement:(_,n)=>{const rows=Array.from(n.rows);const cells=r=>Array.from(r.cells,c=>td.turndown(c.innerHTML).trim().replace(/(?<!\\)\|/g,'\\|').replace(/\n+/g,'<br>'));const align=Array.from(rows[0].cells,c=>({'left':':---','right':'---:','center':':---:'}[c.style.textAlign||c.getAttribute('align')]||'---'));return '\n\n'+[cells(rows[0]),align,...rows.slice(1).map(cells)].map(r=>'| '+r.join(' | ')+' |').join('\n')+'\n\n'}});td.addRule('inkSizedTable',{filter:n=>n.nodeName==='TABLE'&&(n.hasAttribute('data-ink-scale')||n.querySelector('tr[data-ink-row-height]')),replacement:(_,n)=>'\n\n'+n.outerHTML+'\n\n'});td.addRule('inkFormula',{filter:n=>n.hasAttribute?.('data-formula'),replacement:(_,n)=>n.dataset.formula==='block'?'\n\n$$\n'+n.dataset.latex+'\n$$\n\n':'$'+n.dataset.latex+'$'})}
 function transformRich(holder){const it=document.createTreeWalker(holder,NodeFilter.SHOW_TEXT),list=[];while(it.nextNode())list.push(it.currentNode);
  for(const t of list){if(t.parentElement?.closest('pre,code,[data-formula]'))continue;let s=t.nodeValue;
   const bm=/^\s*(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])\s*$/.exec(s);
   if(bm&&t.parentElement?.matches('p,div')&&t.parentElement.childNodes.length===1){const b=document.createElement('div');b.dataset.formula='block';b.dataset.latex=(bm[1]??bm[2]).trim();b.textContent=b.dataset.latex;t.parentElement.replaceWith(b);continue}
   let f=document.createDocumentFragment(),last=0;
   for(let i=0;i<s.length;i++){if(s[i]!=='$'&&s[i]!=='\\')continue;if(i>0&&s[i-1]==='\\')continue;let m=inline(s.slice(i));if(!m)continue;f.append(s.slice(last,i));const ch=document.createElement('span');ch.dataset.formula='inline';ch.dataset.latex=m[1];ch.textContent=m[1];f.append(ch);last=i+m[0].length;i=last-1}if(last){f.append(s.slice(last));t.replaceWith(f)}
  }
 }
 // Recover links from an HTML clipboard only for a matching label, in source order.
 // Replace opaque label markers after Markdown tokenization, never interpolate a URL as Markdown syntax.
 function linkedSource(text,root){let at=0;const refs=new Map();const uid='INKLINK'+crypto.randomUUID().replaceAll('-','');
  for(const a of root.querySelectorAll('a[href]')){const name=a.textContent,url=a.getAttribute('href');if(!name?.trim()||name.includes('\n')||!/^https?:\/\//i.test(url))continue;
   const ix=text.indexOf(name,at);if(ix<0)continue;if(text.slice(ix+name.length).startsWith('](')){at=ix+name.length;continue}const k=uid+'X'+refs.size+'Z';text=text.slice(0,ix)+k+text.slice(ix+name.length);refs.set(k,{url,name,title:a.title});at=ix+k.length
  }return {text,restore:html=>{for(const [k,a] of refs){const anchor= '<a href="'+esc(a.url)+'"'+(a.title?' title="'+esc(a.title)+'"':'')+'>'+esc(a.name)+'</a>'; const h=document.createElement('template');h.innerHTML=html;const it=document.createTreeWalker(h.content,NodeFilter.SHOW_TEXT),nodes=[];while(it.nextNode())if(it.currentNode.data.includes(k))nodes.push(it.currentNode);for(const n of nodes){if(n.parentElement.closest('pre,code,a,[data-formula]'))n.replaceWith(document.createTextNode(n.data.replaceAll(k,a.name)));else{let [l,r]=n.data.split(k);const elem=document.createElement('template');elem.innerHTML=anchor;n.replaceWith(l,elem.content,r)}}html=h.innerHTML}return html}}
 }
 const shift=new WeakMap();
 function key(view,e){if(e.key==='v'||e.key==='V'){if(e.shiftKey&&(e.ctrlKey||e.metaKey))shift.set(view,performance.now());else shift.delete(view)}return false}
 function paste(view,event,slice,marked,clean,parse){
  const data=event.clipboardData;if(!data||data.files.length||view.state.selection.$from.parent.type.spec.code||view.state.storedMarks?.some(m=>m.type.spec.code)||view.state.selection.$from.marks().some(m=>m.type.spec.code))return false;
  let text=data.getData('text/plain').replace(/\r\n?/g,'\n'),html=data.getData('text/html');if(text.length>1500000||html.length>5000000)return false;
  const root=document.createElement('div');if(html)root.innerHTML=clean(html);
  if(!text&&html){const tmp=root.cloneNode(true);for(const b of tmp.querySelectorAll('br'))b.replaceWith('\n');for(const b of tmp.querySelectorAll('p,div,tr,li'))b.append('\n');text=tmp.textContent.trimEnd()}
  const forced=view.input?.shiftKey||performance.now()-(shift.get(view)??-Infinity)<900;shift.delete(view);
  if(forced){if(!text)return false;const s=view.state.schema,content=text.split('\n').map(l=>s.nodes.paragraph.create(null,l?s.text(l):null)); const doc=s.nodes.doc.create(null,content);view.dispatch(view.state.tr.replaceSelection(slice.constructor.maxOpen(doc.content)).setMeta('paste',true).setMeta('uiEvent','paste').setMeta('closeHistory$',true).scrollIntoView());event.preventDefault();return true}
  const structured=root.querySelector('table,ul,ol,pre,blockquote,li,h1,h2,h3,h4,h5,h6,[data-formula]'), pipes=/^\s*\|?[ \t]*:?-{2,}:?[ \t]*\|(?:[ \t]*:?-{2,}:?[ \t]*\|?)+\s*$/m;
  let raw;if(structured&&!pipes.test(text)){if(!pattern.test(text)&&!root.querySelector('[data-formula]'))return false;transformRich(root);raw=root.innerHTML}
  else {if(!pattern.test(text)&&!pipes.test(text))return false;const src=linkedSource(text,root);raw=src.restore(marked.parse(src.text,{async:false,gfm:true,breaks:true}))}
  const node=view.state.schema.nodeFromJSON(parse(clean(raw)));if(!node.content.size)return false;
  const open=node.firstChild.type.name==='paragraph'&&node.lastChild.type.name==='paragraph'?slice.constructor.maxOpen(node.content):new slice.constructor(node.content,0,0);
  view.dispatch(view.state.tr.replaceSelection(open).setMeta('paste',true).setMeta('uiEvent','paste').setMeta('closeHistory$',true).scrollIntoView());event.preventDefault();return true
 }
 return {install,nativeNodes,markdownRules,paste,key,forcePlain:v=>v.input?.shiftKey||performance.now()-(shift.get(v)??-Infinity)<900}
})();

;/* Enhance only the public-link form; publishing remains bound to the existing trusted confirmation. */
const Ink27Share=(()=>{
 const paths={eye:'<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.6"/>',off:'<path d="m3 3 18 18M10 6q7-2 12 6l-3 4M6 7l-4 5q5 8 15 5"/>',globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',key:'<circle cx="16" cy="8" r="5"/><path d="m12 12-9 9v-5l6-6"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v1"/>'};
 const svg=n=>'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" role="presentation" aria-hidden="true">'+paths[n]+'</svg>';
 return function(panel){if(!panel||panel.dataset.c27||document.body.classList.contains('ink-mobile'))return;panel.dataset.c27='1';const q=id=>panel.querySelector('#share-'+id),hint=panel.querySelector('.share-hint');hint?.insertAdjacentHTML('afterbegin',svg('info'));if(!q('server'))return;
  for(const [key,glyph] of [['server','globe'],['secret','key']]){const input=q(key),holder=document.createElement('span');holder.className='c27-field';input.replaceWith(holder);holder.innerHTML=svg(glyph);holder.append(input);if(key==='secret'){const eye=document.createElement('button');eye.type='button';eye.className='c27-eye';
   function mask(on){input.type=on?'text':'password';eye.innerHTML=svg(on?'off':'eye');eye.setAttribute('aria-label',on?'隐藏密钥':'显示密钥');eye.setAttribute('aria-pressed',String(on))}
   mask(false);eye.onclick=e=>{if(e.isTrusted)mask(input.type==='password')};holder.append(eye);new MutationObserver(()=>{if(panel.hidden)mask(false)}).observe(panel,{attributes:true,attributeFilter:['hidden']})}}
  const form=panel.querySelector('.share-service'),prefs=form.querySelector('.share-credentials'),actions=form.querySelector('.share-credentials-actions');
  if(prefs&&actions){const line=document.createElement('div');line.className='c27-prefs';prefs.replaceWith(line);line.append(prefs,actions);const msg=q('credential-state');if(msg){msg.classList.add('c27-state');prefs.append(msg)}}
 }
})();

;function InkPaste27(ed,html,text,plain){const v=ed.view,d=new DataTransfer();if(html&&!plain)d.setData("text/html",html);if(text)d.setData("text/plain",text);if(plain)Ink27.key(v,{key:"v",shiftKey:true,ctrlKey:true});return !v.dom.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:d}))};
;// SPDX-License-Identifier: GPL-3.0-only
// Identity records are canonical vault metadata, not credentials or sync-engine cache.
(()=>{
'use strict';
const idOK=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[48][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const pathOK=p=>typeof p==='string'&&p.length>0&&p.length<=100&&p.split('/').every(v=>v&&v===v.trim()&&v!=='.'&&v!=='..'&&!/[\\\x00-\x1f\x7f]/.test(v));
const bad=()=>{throw Error('文件夹身份或目标发生冲突，原有资料已保留。')};
function clean(data){
 if(data===undefined)return [];
 if(!Array.isArray(data)||data.length>50000)bad();
 const paths=new Set(),keys=new Set();
 return data.map(r=>{
  if(!r||!pathOK(r.path)||paths.has(r.path)||Object.keys(r).some(k=>!['path','id','origin'].includes(k))||('id' in r)===('origin' in r)||('id' in r?!idOK(r.id):!pathOK(r.origin)))bad();
  const key=r.id?'i:'+r.id:'o:'+r.origin;if(keys.has(key))bad();paths.add(r.path);keys.add(key);
  return r.id?{path:r.path,id:r.id}:{path:r.path,origin:r.origin}
 })
}
function scoped(rows,paths){const valid=new Set(paths),ret=clean(rows);if(ret.some(r=>!valid.has(r.path)))bad();return ret}
function entries(m){return clean(m.folderIdentities)}
function assign(m,rows){m.folderIdentities=clean(rows)}
function entry(m,p){if(!pathOK(p))bad();return entries(m).find(r=>r.path===p)||{path:p,origin:p}}
function create(m,p){if(!pathOK(p))bad();const all=entries(m);if(all.some(r=>r.path===p))bad();const v={path:p,id:crypto.randomUUID()};assign(m,[...all,v]);return v.id}
function bind(m,p,id){if(!pathOK(p)||!idOK(id))bad();const all=entries(m),old=all.find(r=>r.path===p);if(old?.id&&old.id!==id||all.some(r=>r.id===id&&r.path!==p))bad();assign(m,[...all.filter(r=>r.path!==p),{path:p,id}])}
function move(m,paths,rewrite){
 const from=new Set(paths),all=entries(m),curr=new Map(all.map(r=>[r.path,r])),ret=all.filter(r=>!from.has(r.path));
 for(const p of from){const target=rewrite(p);if(m.folders.includes(target)&&!from.has(target))bad();ret.push({...curr.get(p)||{origin:p},path:target})}
 assign(m,ret)
}
function take(m,paths){
 const chosen=new Set(paths),all=entries(m),rows=paths.map(p=>all.find(r=>r.path===p)||{path:p,origin:p});clean(rows);
 assign(m,all.filter(r=>!chosen.has(r.path)));return rows
}
function restore(m,paths,rows){
 const live=entries(m),c=clean(rows===undefined?paths.map(path=>({path,origin:path})):rows);
 if(c.length!==paths.length||c.some(r=>!paths.includes(r.path)))bad();
 for(const r of c)if(m.folders.includes(r.path)){
  const old=entry(m,r.path);if((r.id||null)!==(old.id||null)||(r.origin||null)!==(old.origin||null))throw Error('同名文件夹属于另一次创建。请先为在用的文件夹改名，再恢复；两份内容均保留。')
 }
 assign(m,[...live.filter(r=>!paths.includes(r.path)),...c])
}
function remapTrash(groups,rewrite){const updates=(groups||[]).filter(g=>g.folderIdentities).map(g=>[g,clean(clean(g.folderIdentities).map(r=>({...r,path:rewrite(r.path)})))]);for(const [g,rows] of updates)g.folderIdentities=rows}
globalThis.InkstoneFolderIDs=Object.freeze({clean,scoped,entry,create,bind,move,take,restore,remapTrash,idOK,pathOK});
})();
// SPDX-License-Identifier: GPL-3.0-only
// Shared by both renderers. All network traffic goes through the native bridge.
(()=>{
'use strict'
const SIZE=2*1024*1024, utf=new TextEncoder()
const hex=a=>Array.from(new Uint8Array(a),n=>n.toString(16).padStart(2,'0')).join('')
const digest=a=>crypto.subtle.digest('SHA-256',typeof a==='string'?utf.encode(a):a).then(hex)
const encode=b=>{let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(s)}
const decode=x=>Uint8Array.from(atob(x),c=>c.charCodeAt(0))
const uuid=async s=>{
 const h=await digest(s)
 return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
}
const keyOf=(v,id)=>uuid('inkstone/item/'+v+'/'+id)
const json=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
const fail=m=>{throw Error(m)}
const project=n=>{
 const {id,title,folder,tags,star,doc,created,updated}=n
 if(!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)||typeof title!=='string'||typeof folder!=='string'||
 !Array.isArray(tags)||tags.some(t=>typeof t!=='string')||!Number.isSafeInteger(created)||!Number.isSafeInteger(updated)||doc?.type!=='doc')fail('笔记格式异常，已保留本机内容。')
 return {id,title,folder,tags:[...tags],star:!!star,doc:InkMerge32.cloneNode(doc),created,updated,schemaVersion:2,...InkLineage35.fields(n)}
}
const fingerprint=n=>digest(json({...project(n),updated:0}))
function mapDoc(n,fn){
 const walk=x=>{
  const out=fn(x)
  if(out!==x)return out
  if(x.content)x.content=x.content.map(walk)
  return x
 }
 n.doc=walk(n.doc)
 return n
}
function assets(n){
 const m=new Map()
 mapDoc(n,x=>{if(x.type==='image'||x.type==='attachment'){
  if(!x.attrs?.assetId)fail('附件尚未写入本机原件库。')
  m.set(x.attrs.assetId,{attrs:x.attrs,image:x.type==='image'})
 }return x})
 return m
}
const marker=(rev,i)=>'〔原件下载中 · '+rev.slice(0,12)+' · '+(i+1)+'〕'
function inflate(n,row){
 if(!row?.pending?.length)return n
 const pending=new Map(row.pending.map(p=>[p.label,p.node]))
 return mapDoc(n,x=>{
  const label=x.type==='paragraph'&&x.content?.length===1&&x.content[0].text
  if(!pending.has(label))return x
  const original=pending.get(label);pending.delete(label)
  return structuredClone(original)
 })
}
function database(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('inkstone-unified-1',1)
  request.onupgradeneeded=()=>request.result.createObjectStore('queue')
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>resolve(request.result)
 })
}
async function store(key,value){
 const db=await database()
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('queue',value===undefined?'readonly':'readwrite',{durability:'strict'})
  const s=tx.objectStore('queue'),q=value===undefined?s.get(key):value===null?s.delete(key):s.put(value,key)
  tx.oncomplete=()=>resolve(q.result)
  tx.onabort=()=>reject(tx.error||Error('无法保存同步进度。'))
 })}finally{db.close()}
}
const bakName=/^(?:inc-[0-9a-f]{64}|ink-[0-9]{8}-[0-9]{6}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/
const backupCatalogKey=(local,vault,d)=>digest(json(['inkstone/backup-receipts/v1',local,vault,d.Provider,d.Endpoint,d.Prefix||'',d.Region||'']))
function retainedBackups(rows,now){
 const DAY=86400000,day=t=>Math.floor(t/DAY),week=t=>Math.floor((day(t)+3)/7),month=t=>{const d=new Date(t);return d.getUTCFullYear()*12+d.getUTCMonth()}
 const limit=[[day,7],[week,4],[month,12]],used=limit.map(()=>new Set()),kept=[],ids=new Set()
 const sorted=[...rows].filter(r=>r&&bakName.test(r.id)&&Number.isSafeInteger(r.time)&&r.time>0).sort((a,b)=>b.time-a.time||b.id.localeCompare(a.id))
 for(const r of sorted){
  if(ids.has(r.id))continue;ids.add(r.id)
  let keep=!kept.length||r.time>now
  for(let i=0;i<limit.length;i++){const [period,cap]=limit[i],slot=period(r.time),age=period(now)-slot;if(age>=0&&age<cap&&!used[i].has(slot)){keep=true;used[i].add(slot)}}
  if(keep)kept.push(r)
 }
 return kept
}
function nextBackupDelay(unit,now){
 if(unit!=='month')return Number(unit)*3600000
 const d=new Date(now),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1)
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));return Math.max(1,+d-now)
}
async function recordGeneration(local,vault,d,id){
 if(!bakName.test(id))fail('未收到有效的独立备份编号。')
 const index=await backupCatalogKey(local,vault,d),db=await database()
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('queue','readwrite',{durability:'strict'}),tab=tx.objectStore('queue'),r=tab.get(index)
  let result
  r.onsuccess=()=>{const rows=Array.isArray(r.result)?r.result:[];const found=rows.some(x=>x.id===id);if(!found)rows.unshift({id,time:Date.now()});rows.splice(8192);tab.put(rows,index);result=retainedBackups(rows,Date.now()).length}
  tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error('恢复点记录未保存；原备份仍保留。'))
 })}finally{db.close()}
}
const cfgTypes=new Set(['webdav','s3','hub','sftp','github','gitea','forgejo','onedrive','googledrive','dropbox','folder','saf'])
function cleanProfile(d,portable){
 const bad=()=>fail('连接位置无效。请勿在地址中包含账号、口令、查询签名或片段。')
 if(!d||!cfgTypes.has(d.provider)||typeof d.endpoint!=='string'||d.endpoint.length>1536||typeof d.vault!=='string')return bad()
 if(d.vault&&!/^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/.test(d.vault))return bad()
 const out={provider:d.provider,endpoint:'',vault:d.vault.toLowerCase(),prefix:'',region:''}
 if(['folder','saf'].includes(d.provider))return out // Always reselect this device's OS-granted folder.
 if(['onedrive','googledrive','dropbox'].includes(d.provider)){
  if(d.endpoint&&!/^[a-z][a-z0-9-]{2,47}$/.test(d.endpoint))return bad()
  if(!portable){out.endpoint=d.endpoint;if(d.provider==='googledrive'&&d.prefix){if(!/^[A-Za-z0-9_-]{8,100}$/.test(d.prefix))return bad();out.prefix=d.prefix}}
  return out
 }
 if(!d.endpoint)return out
 let u;try{u=new URL(d.endpoint)}catch{return bad()}
 if(u.protocol!==(d.provider==='sftp'?'sftp:':'https:')||!u.hostname||u.username||u.password||u.search||u.hash||/[\\\s?#]/.test(d.endpoint))return bad()
 out.endpoint=portable?u.protocol+'//'+u.host:u.href
 if(!portable&&d.provider==='s3'){
  if(d.region&&!/^[A-Za-z0-9-]{1,48}$/.test(d.region)||d.prefix&&!/^[a-z0-9][a-z0-9/-]{0,199}$/.test(d.prefix))return bad()
  out.region=d.region||'';out.prefix=d.prefix||''
 }
 return out
}
async function readProfiles(local){if(!local)fail('未找到当前本地库。');const rows=await store(await digest(json(['inkstone/profiles/v1',local])));return Array.isArray(rows)?rows:[]}
async function mutateProfiles(local,fn){
 if(!local)fail('未找到当前本地库。')
 const idx=await digest(json(['inkstone/profiles/v1',local])),db=await database();try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('queue','readwrite',{durability:'strict'}),tab=tx.objectStore('queue'),r=tab.get(idx);let error
  r.onsuccess=()=>{try{const next=fn(Array.isArray(r.result)?r.result:[]);tab.put(next,idx)}catch(e){error=e;tx.abort()}}
  tx.oncomplete=()=>resolve();tx.onabort=()=>reject(error||tx.error||Error('连接位置未保存。'))
 })}finally{db.close()}
}

// Only buffers fetched AND hash-checked from a confirmed remote object are managed
// here. Canonical assets, the editor's IndexedDB and upload sources are never opened.
const MB=1024*1024
async function staging(s,op,sha,bytes){
 if(!s?.scope||!/^[0-9a-f]{64}$/.test(s.scope))fail('未找到当前库的下载缓存。')
 if(!['put','remove','trim','size','limit'].includes(op)||['put','remove'].includes(op)&&!/^[0-9a-f]{64}$/.test(sha))fail('下载缓存标识异常。')
 if(op==='put'&&(!(bytes instanceof Uint8Array)||bytes.length>SIZE||await digest(bytes)!==sha))fail('暂存原件块校验失败。')
 const db=await database(),tag=s.scope+':chunk-index/v1',limit=(s.linkPolicy?.cacheMiB||128)*MB
 try{return await new Promise((ok,no)=>{
   const tx=db.transaction('queue',op==='size'?'readonly':'readwrite',{durability:'strict'}),tab=tx.objectStore('queue'),idx=tab.get(tag);let result
   const edit=rows=>{const entries=Object.entries(rows).filter(([k,v])=>/^[0-9a-f]{64}$/.test(k)&&Array.isArray(v)&&Number.isSafeInteger(v[0])&&v[0]>=0&&v[0]<=SIZE&&Number.isSafeInteger(v[1]))
     const index=Object.fromEntries(entries);let total=entries.reduce((n,[,v])=>n+v[0],0)
     const drop=k=>{if(!Object.hasOwn(index,k))return;total-=index[k][0];delete index[k];tab.delete(s.scope+':'+k)}
     if(op==='put'){if(index[sha])total-=index[sha][0];index[sha]=[bytes.length,Date.now()];total+=bytes.length;tab.put(bytes,s.scope+':'+sha)}
     if(op==='remove'){drop(sha);tab.delete(s.scope+':'+sha)}
     if(op==='trim'||op==='put'||op==='limit'){
       const keep=new Set(s.activePartKeys||[]);if(sha)keep.add(sha);
       for(const [k] of Object.entries(index).sort((a,b)=>a[1][1]-b[1][1])){
         if(op!=='trim'&&total<=limit)break
         if(!keep.has(k))drop(k)
       }
     }
     result=total;if(op!=='size')tab.put(index,tag)
   }
   idx.onsuccess=()=>{if(idx.result){edit(idx.result);return}
     // Upgrade only this scope's reserved transient part slots, never enumerate another store.
     const old={},prefix=s.scope+':',rq=tab.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'))
     rq.onsuccess=()=>{const c=rq.result;if(!c){edit(old);return}const k=String(c.key).slice(prefix.length),v=c.value
       if(/^[a-f0-9]{64}$/.test(k)&&v instanceof Uint8Array&&v.byteLength<=SIZE)old[k]=[v.byteLength,0];c.continue()}
   }
   tx.oncomplete=()=>ok(result);tx.onabort=()=>no(tx.error||Error('下载缓存尚未保存。'))
 })}finally{db.close()}
}


// Ephemeral thumbnails are independent of original data. Never decode SVG, PDFs,
// huge bitmaps or externally linked images; regenerate from bounded local PNG/JPEG.
function rasterDims(x){
 if(!(x instanceof Uint8Array)||x.length<24)return null
 if([137,80,78,71,13,10,26,10].every((b,i)=>x[i]===b)&&String.fromCharCode(...x.slice(12,16))==='IHDR'){
   const d=new DataView(x.buffer,x.byteOffset,x.byteLength);return [d.getUint32(16),d.getUint32(20),'image/png']
 }
 if(x[0]!==255||x[1]!==216)return null
 let i=2;while(i+9<=Math.min(x.length,131072)){
   if(x[i++]!==255)return null;while(x[i]===255)i++;const m=x[i++];if(m===0xda||m===0xd9)return null
   const len=(x[i]<<8)|x[i+1];if(len<2||i+len>x.length)return null
   if([0xc0,0xc1,0xc2].includes(m)&&len>=8)return [(x[i+5]<<8)|x[i+6],(x[i+3]<<8)|x[i+4],'image/jpeg']
   i+=len
 }return null
}
const thumbsAllowed=s=>!s.linkPolicy||['wifi','wired','unmetered','offline'].includes(s.linkPolicy.link)||s.linkPolicy.mobileText&&s.linkPolicy.mobileThumbs
async function makeSmallPreview(bytes){
 if(bytes.byteLength>8*MB||typeof createImageBitmap!=='function')return null
 const dims=rasterDims(bytes);if(!dims||dims[0]<1||dims[1]<1||dims[0]*dims[1]>12000000||Math.max(dims[0],dims[1])>8192)return null
 const scale=Math.min(1,224/dims[0],152/dims[1]),w=Math.max(1,Math.round(dims[0]*scale)),h=Math.max(1,Math.round(dims[1]*scale))
 const bmp=await createImageBitmap(new Blob([bytes],{type:dims[2]}),{resizeWidth:w,resizeHeight:h,resizeQuality:'high'})
 try{const cv=document.createElement('canvas');cv.width=w;cv.height=h;const g=cv.getContext('2d',{alpha:false});g.fillStyle='#fff';g.fillRect(0,0,w,h);g.drawImage(bmp,0,0,w,h)
 const blob=await new Promise(ok=>cv.toBlob(ok,'image/jpeg',0.63));if(!blob||blob.size>32768)return null
 const v=new Uint8Array(await blob.arrayBuffer()),d=rasterDims(v);if(!d||d[2]!=='image/jpeg'||d[0]>224||d[1]>152)return null;return v
 }finally{bmp.close()}
}
async function maybeSendPreview(s,f,ref,bytes){
 if(f.Preview||!ref.image||!bytes||!thumbsAllowed(s)||s.previewTried?.has(f.ID)||!s.budget)return
 s.previewTried||=new Set();s.previewTried.add(f.ID)
 try{const v=await makeSmallPreview(bytes);if(!v)return
 const part={sha256:await digest(v),size:v.length},opts={Ref:part,...(apiMobile(s)?{MobileThumbnail:true}:{})}
 if((await s.sendPreview('has',opts)).Missing){s.budget--;await s.sendPreview('put',{...opts,Data:encode(v)})}
 f.Preview=part
 }catch{/* A convenience image must never prevent syncing the verified original. */}
}
const apiMobile=s=>!!s.linkPolicy
async function loadPreview(s,f){
 const t=f.Preview;if(!t||!thumbsAllowed(s)||!s.previewBudget||s.previewURLs?.has(f.ID)||s.previewFailed?.has(f.ID)||!Number.isSafeInteger(t.size)||t.size<4||t.size>32768||!/^[0-9a-f]{64}$/.test(t.sha256))return
 s.previewBudget--;s.previewURLs||=new Map();s.previewFailed||=new Set()
 try{const k=s.scope+':'+t.sha256;let v=await store(k)
 if(!(v instanceof Uint8Array)||v.length!==t.size||await digest(v)!==t.sha256){
   v=decode((await s.sendPreview('get',{Ref:t,...(apiMobile(s)?{MobileThumbnail:true}:{})})).Data)
   if(v.length!==t.size||await digest(v)!==t.sha256)return
   const d=rasterDims(v);if(!d||d[2]!=='image/jpeg'||d[0]<1||d[1]<1||d[0]>224||d[1]>152)return
   await staging(s,'put',t.sha256,v)
 }
 const d=rasterDims(v);if(!d||d[2]!=='image/jpeg'||d[0]>224||d[1]>152)return
 if(s.previewURLs.size>=16){const [k,u]=s.previewURLs.entries().next().value;URL.revokeObjectURL(u);s.previewURLs.delete(k)}
 s.previewURLs.set(f.ID,URL.createObjectURL(new Blob([v],{type:'image/jpeg'})))
 }catch(e){if(e.kind!=='temporary'&&e.kind!=='network-policy')s.previewFailed.add(f.ID)}
}
function freePreviews(s){for(const u of s?.previewURLs?.values()||[])URL.revokeObjectURL(u);s?.previewURLs?.clear()}


// Transfer decisions only defer immutable objects: they never alter references, heads, or originals.
const mobileMedia=(s,dir,id,size)=>{
 const p=s.linkPolicy;if(!p)return true;
 const link=p.link,cell=!['wifi','wired','unmetered','offline'].includes(link)
 if(cell&&(!p.mobileText||(size>=1048576&&!p.mobileOriginals)))return false
 if(dir==='upload')return true
 if(p.mode==='wifi'&&!['wifi','wired'].includes(link))return false
 const explicit=s.pins?.has(id)||s.requests?.has(id)
 if(p.mode==='manual')return !!explicit
 if(p.mode==='smart'&&cell&&size>=1048576&&!explicit)return false
 return true
}
const mediaName=(f,attrs)=>String(attrs?.name||attrs?.filename||attrs?.fileName||attrs?.alt||(String(f.ID).split('.').slice(1).join('.')||'附件').toUpperCase()+' 原件').slice(0,100)


function connect(api){
 let session,view,busy=false,timer,errors=0,status='未连接',warnings=[],again=false
 let badge,cloudSheet,oldButton,holdPending=false,rememberedHold=false,holdLocal='',holdError=false
 const controller31=InkSession31.make({api,current:()=>session,busy:()=>busy,count:()=>InkAsync31.rows(session,warnings).length,clearItems:()=>{warnings=[]},stopTimer:()=>clearTimeout(timer),inhibit:v=>{checkedLocal=v},stop:()=>stop(),report:m=>report(m),paint:()=>paint(),resetErrors:()=>{errors=0},call:(...v)=>call(...v),round:()=>round(),unhold:()=>holdSync(false),focus:()=>{const f=view?.settings;f?.scrollIntoView({block:'nearest'});f?.querySelector('input:not([type=hidden]),button')?.focus()}});
 const providerNames={webdav:'WebDAV',s3:'S3 / R2',hub:'砚记同步服务',folder:'同步文件夹',saf:'Android 文档目录',sftp:'SFTP',github:'GitHub 私有库',gitea:'Gitea',forgejo:'Forgejo',peer:'局域网直连',onedrive:'OneDrive',googledrive:'Google Drive',dropbox:'Dropbox'}
 const syncCloudModel33=()=>InkCloud33.state(session,controller31.model(),busy,rememberedHold,holdPending,holdError,providerNames[session?.cfg.Provider]);
 const statusFor=()=>syncCloudModel33().label;
 function dismissCloud(){cloudSheet?.remove();cloudSheet=null;badge?.setAttribute('aria-expanded','false')}
 async function holdSync(want){
  if(holdPending)return;const s=session,local=api.vault();if(!local||s&&s.cfg.Local!==local)return
  holdPending=true
  try{
   if(want&&s){s.userHold=true;s.paused=true;clearTimeout(timer);await store(s.scope+':user-hold',true);paint();s.restoreJob=!!s.background||s.restoreJob;await disable(s)}
   if(api.tree||api.pick){
    const r=await api.send({Local:local,Op:want?'persistent-pause':'persistent-unpause',Confirm:true})
    if(!r||r.Error||(want?r.Paused!==true:r.Resumed!==true))fail('设备尚未确认切换，请重新核对。')
   }
   if(api.vault()!==local||s&&session!==s)return
   rememberedHold=want;holdLocal=want?local:'';holdError=false
   if(s){
    await store(s.scope+':user-hold',want||null);s.userHold=want;s.paused=want
    if(!want){if(s.restoreJob){s.restoreJob=false;await toggle()}schedule(30)}
   }else if(!want){checkedLocal='';lastRetry=0;maybeReconnect()}
   report(want?'已暂停同步；本机仍可以编辑。':'已继续，正在重新核对远端。')
  }catch(e){if(want&&api.vault()===local){holdError=true;holdLocal=local;rememberedHold=true}throw e}finally{holdPending=false;paint();cloudPaint()}
 }
 function cloudPaint(){
  if(!session||session.cfg.Local!==api.vault())document.getElementById('ink-sync-readonly-hint')?.remove()
  let actual='';try{actual=api.vault()||''}catch{};if(holdLocal&&actual!==holdLocal){rememberedHold=false;holdError=false;holdLocal=''};const s=session,bar=document.querySelector('#status-bar')
  if(!bar||!s&&!rememberedHold){dismissCloud();badge?.remove();badge=null;if(oldButton){oldButton.style.display=oldButton.dataset.beforeInkDisplay||'';delete oldButton.dataset.beforeInkDisplay;oldButton=null}return}
  if(!badge?.isConnected){
   oldButton=bar.querySelector('#status-sync');if(oldButton){oldButton.dataset.beforeInkDisplay=oldButton.style.display||'';oldButton.style.display='none'}
   badge=document.createElement('button');badge.type='button';badge.className='ink-unified-cloud';badge.setAttribute('aria-haspopup','dialog');badge.style.cssText='color:var(--accent,var(--brand-ink,currentColor));display:inline-flex;align-items:center;gap:4px;white-space:nowrap;border:0;background:transparent;min-height:28px;padding:2px 5px'
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','15');svg.setAttribute('height','15');svg.setAttribute('aria-hidden','true');const line=document.createElementNS(svg.namespaceURI,'path');line.setAttribute('d','M6 18a5 5 0 0 1-.6-9.96A7 7 0 0 1 19 8.7a4.7 4.7 0 0 1-.4 9.3H6Z');line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','1.7');line.setAttribute('stroke-linejoin','round');svg.append(line);badge.append(svg,document.createElement('span'))
   if(oldButton)oldButton.before(badge);else bar.append(badge)
   badge.onclick=e=>{if(!e.isTrusted)return;if(cloudSheet){dismissCloud();return}openCloud()};badge.setAttribute('aria-expanded','false')
  }
  const label=statusFor();badge.dataset.quiet33=String(!!s?.quiet33);badge.lastChild.textContent=label;badge.setAttribute('aria-label','同步状态：'+label);badge.title=label
  if(cloudSheet?.isConnected)cloudUpdate()
 }
 function openCloud(){dismissCloud();cloudSheet=el('section');cloudSheet.className='ink-unified-cloud-detail cloud33';cloudSheet.setAttribute('role','dialog');cloudSheet.setAttribute('aria-label','当前同步状态');cloudSheet.draw33=InkCloud33.make(cloudSheet,async cmd=>{try{if(cmd==='hold'||cmd==='resume')await holdSync(cmd==='hold');else if(session&&!session.userHold)await controller31.run()}catch(e){report(e.message)}finally{cloudPaint()}},dismissCloud);document.body.append(cloudSheet);badge.setAttribute('aria-expanded','true');cloudUpdate();placeCloud()}
 function placeCloud(){if(!cloudSheet||!badge)return;const box=badge.getBoundingClientRect(),w=cloudSheet.offsetWidth,h=cloudSheet.offsetHeight,v=window.visualViewport,x=v?.offsetLeft||0,y=v?.offsetTop||0,W=v?.width||innerWidth,H=v?.height||innerHeight;const clamp=(n,lo,hi)=>Math.min(Math.max(n,lo),Math.max(lo,hi));cloudSheet.style.left=clamp(box.right-w,x+12,x+W-12-w)+'px';cloudSheet.style.top=clamp(box.top-h-6>=y+12?box.top-h-6:box.bottom+6,y+12,y+H-12-h)+'px'}
 window.addEventListener('resize',placeCloud);window.visualViewport?.addEventListener('resize',placeCloud)
 function cloudUpdate(){cloudSheet?.draw33?.(syncCloudModel33())}
 document.addEventListener('pointerdown',e=>{if(cloudSheet&&!cloudSheet.contains(e.target)&&!badge?.contains(e.target))dismissCloud()},{capture:true})
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&cloudSheet){dismissCloud();badge?.focus({preventScroll:true})}})


 let strip=null
 const thumbStrip=()=>{const s=session,host=document.querySelector('#status-bar');if(!s||!host||!api.current){strip?.remove();strip=null;return}
   const id=api.current(),r=Object.values(s.rows||{}).find(x=>x.id===id),rows=(r?.pending||[]).map(p=>({a:p.node?.attrs?.assetId,label:p.node?.attrs?.name||'图片预览'})).filter(x=>s.previewURLs?.has(x.a))
   if(!rows.length){strip?.remove();strip=null;return}
   if(!strip||!strip.isConnected){strip=el('aside');strip.className='ink-sync-thumbnails';strip.setAttribute('aria-label','原件待下载 · 图片预览');strip.style.cssText='padding:4px 10px;display:flex;align-items:center;gap:7px;overflow-x:auto;max-width:100%;min-width:0;box-sizing:border-box';host.before(strip)}
   const key=rows.slice(0,8).map(x=>s.previewURLs.get(x.a)).join('|');if(strip.dataset.urls===key)return;strip.dataset.urls=key;strip.replaceChildren()
   strip.append(el('small','附件预览'));for(const x of rows.slice(0,8)){const im=el('img');im.alt=x.label;im.src=s.previewURLs.get(x.a);im.style.cssText='height:38px;max-width:70px;object-fit:contain;border-radius:5px';strip.append(im)}
 }
 const report=m=>{if(session?.quiet33&&!session.problem31){cloudPaint();return}status=m;if(view)view.message.textContent=m;thumbStrip();cloudPaint()}
 const schedule=(ms=600,why='external')=>{const own=session;clearTimeout(timer);if(!own)return;const mobile=!!(api.tree||api.mobilePolicy), panel=!!view?.pairActive33?.();
 const plan=InkPulse33.plan(own,ms,why,mobile,panel,busy);if(!plan)return;
 timer=setTimeout(()=>{if(own!==session||own.userHold||own.paused||view?.pairActive33?.()||mobile&&document.hidden)return;
 const a=round(plan.why);own.flight33=a;a.catch(()=>{}).finally(()=>{if(own.flight33===a)own.flight33=null})},plan.wait)
 }
 const hidden=s=>document.hidden&&!(s.background&&api.pick)
 const known=s=>Object.fromEntries(Object.entries(s.rows).filter(([,r])=>r.rev).map(([k,r])=>[k,r.rev]))
 async function queue(s){
  if(!api.tree||s!==session||!s.background||s.paused||!api.ready())return
  const turn=++s.queueVersion
  try{
   const Saves=[]
   for(const current of api.notes()){
    if(current.trash||Saves.length>=64)continue
    const n=structuredClone(current),Item=await keyOf(s.cfg.Vault,n.id),row=s.rows[Item]
    if(!row?.rev||row.deleted||row.pending?.length||row.files?.length||warnings.some(w=>w.k===Item))continue
    const doc=project(n)
    if(assets(doc).size||row.hash===await fingerprint(doc))continue
    check(s,n)
    Saves.push({Item,Base:row.rev,Body:{Note:doc}})
    if(json(Saves).length>1800000){Saves.pop();break}
   }
   if(turn===s.queueVersion&&s.background&&api.ready())await call(s,'background-queue',{JobID:s.jobID,Version:turn,Known:known(s),Saves})
  }catch(e){if(s===session&&s.background&&api.ready())report('后台队列未更新，回到前台后重新核对。')}
 }
 async function disable(s){
  if(!s?.jobID)return
  if(s.stopping)return s.stopping
  s.queueVersion++
  const JobID=s.jobID
  try{
   s.stopping=(async()=>{
    if(s.opening)await s.opening.catch(()=>{})
    if(api.tree){
     const r=await api.send({...s.cfg,JobID,Op:'background-stop'})
     if(!r?.Stopped||r.Error)fail('后台任务尚未确认停止，请重试。')
    }
    s.background=false;s.jobID=''
   })()
   await s.stopping
  }finally{s.stopping=null}
 }
 async function toggle(){
  const s=session
  if(!s||s.pendingAdmin||s.disconnecting)return
  s.pendingAdmin=true;clearTimeout(timer)
  try{
   if(s.jobID){await disable(s);return}
   for(let i=0;busy&&i<60;i++)await new Promise(resolve=>setTimeout(resolve,100))
   if(busy||s.paused)fail('请先完成首次对账。')
   check(s)
   if(s.disconnecting)return
   s.lanOnly=!!(view&&!view.localLink.hidden&&view.localCheck.checked)
   s.jobID=crypto.randomUUID();s.queueVersion=0
   if(api.tree){
    s.opening=call(s,'background-start',{Confirm:true,LocalLink:!!s.lanOnly,JobID:s.jobID,Known:known(s)})
    try{await s.opening}catch(e){await disable(s);throw e}finally{s.opening=null}
   }
   if(s!==session||s.stopping||!s.jobID)return
   s.background=true
   await queue(s)
  }finally{s.pendingAdmin=false;paint();if(s===session)schedule(450)}
 }
 async function resumed(){
  const s=session
  if(s?.background&&api.tree&&!s.stopping){
   try{
    const r=await call(s,'background-status',{JobID:s.jobID})
    if(!r.Enabled||r.Paused){
     s.paused=true;await disable(s);report('后台同步已暂停，请检查授权和连接后再继续。');paint();return
    }
   }catch{if(s===session){s.paused=true;report('无法核实后台状态，已暂停。');paint()}return}
  }
  edited('wake')
 }
 async function logout(s){
  if(s.cfg.ResumeHandle){const r=await api.send({Local:s.cfg.Local,ResumeHandle:s.cfg.ResumeHandle,Op:'resume-close'});if(!r?.Stopped)fail('自动重连会话尚未断开。');return}
  if(!['googledrive','onedrive','dropbox'].includes(s.cfg.Provider))return
  const result=await api.send({...s.cfg,Op:'logout'})
  if(!result||result.Error)fail('未能结束原库的网盘授权，请重试。')
 }
 async function leave(s){
  if(s!==session||s.leaving||s.disconnecting)return
  s.paused=true;s.leaving=true;freePreviews(s)
  try{
   await disable(s)
   if(s.grant){
    const r=await api.send({Provider:'webdav',Local:s.cfg.Local,Vault:s.cfg.Vault,Op:'pair-stop',Pair:s.grant})
    if(!r?.Pair)fail('原库的局域网授权未确认撤销。')
    delete s.grant
   }
   await logout(s)
   if(s===session){stop();maybeReconnect()}
  }catch(e){report(e.message||'原库未完全断开。');paint()}
  finally{s.leaving=false}
 }
 function cancelSeries(s,message){
  if(!s?.series)return
  InkBackup30.unbind(s);clearTimeout(s.series.timer)
  s.series=null;s.seriesStatus=message||'定期备份已停止，已有备份保留。'
  paint()
 }
 function scheduleSeries(s,delay){
  const plan=s.series
  if(!plan||s!==session)return
  clearTimeout(plan.timer)
  // setTimeout overflows at ~24.8 days. Re-evaluate long monthly waits without running early.
  if(delay>1800000000){const due=Date.now()+delay;plan.timer=setTimeout(()=>scheduleSeries(s,Math.max(0,due-Date.now())),1800000000);return}
  plan.timer=setTimeout(async()=>{
   if(s!==session||plan!==s.series)return
   if(s.cfg.Local!==api.vault()){await leave(s);return}
   if(s.paused||s.disconnecting||busy||s.pendingAdmin||hidden(s)||!api.ready()){
    scheduleSeries(s,4000);return
   }
   if(!InkBackup30.ready(api,s,scheduleSeries,schedule))return;busy=true;plan.running=true;clearTimeout(timer)
   s.seriesStatus='正在逐项校验独立备份…';paint()
   try{
    const r=await InkBackup30.run(api,s,call)
    if(plan!==s.series)return
    const wait=InkBackup30.deferred(s,r)
    if(wait){if(wait.stop)cancelSeries(s,wait.message);else{s.seriesStatus=wait.message;scheduleSeries(s,wait.delay)}return}
    if(!r.Generation)fail('未收到备份目录。')
    let restored;try{restored=(plan.sealed30&&!plan.dest.Endpoint?plan.completed+(r.Backup30?.Unchanged?0:1):await recordGeneration(s.cfg.Local,s.cfg.Vault,plan.dest,r.Generation))}catch{cancelSeries(s,'备份已完成，但本机未能登记恢复点。请保存编号 '+r.Generation+'；本轮不会重复创建。');return}
    InkBackup30.wrote(s,r);if(plan.sealed30&&Number.isInteger(r.BackupPlan30?.Completed))plan.completed=r.BackupPlan30.Completed;else if(!r.Backup30?.Unchanged)plan.completed++;plan.errors=0
    if(plan.coldOneTime30){cancelSeries(s,'本次恢复点已核验，但未登记定期授权；不会重复尝试。已有恢复点保留。');return}
    const dir=plan.dest.Provider==='s3'&&plan.dest.Prefix?plan.dest.Prefix+'/'+r.Generation:r.Generation
    s.seriesStatus=(plan.sealed30?'本机计划新增 ':'已核验 ')+plan.completed+' / '+plan.limit+' 份 · '+dir
    if(plan.rotate){s.seriesStatus=plan.sealed30&&!plan.dest.Endpoint?'本机计划新增 '+plan.completed+' 份 · '+r.Generation+'。历史恢复点仍在独立归档。':(plan.sealed30?'本机计划新增 ':'已核验 ')+plan.completed+' 份 · 轮换恢复点 '+restored+' 个。较早备份仍在归档目录。';scheduleSeries(s,nextBackupDelay(plan.unit,Date.now()))}
    else if(plan.completed>=plan.limit)cancelSeries(s,s.seriesStatus+' · 已达上限，全部保留。')
    else scheduleSeries(s,plan.interval)
   }catch(e){
    if(plan!==s.series)return
    s.seriesStatus='备份未完成，上一份仍保留。'+(e.message||'')
    plan.errors++;scheduleSeries(s,InkBackup30.failed(s))
   }finally{
    if(plan===s.series&&InkBackup30.message(s))s.seriesStatus+=' '+InkBackup30.message(s);plan.running=false;busy=false
    if(session===s){paint();schedule(200)}
   }
  },delay)
 }
 function stop(){
  InkDirectory32.clear(session);InkAsync31.cancel(session);hideCompare();freePreviews(session);strip?.remove();strip=null;
  if(session?.series){InkBackup30.unbind(session);clearTimeout(session.series.timer);session.series=null}
  clearTimeout(timer);session=null;warnings=[];errors=0;report('已停止，凭据已从本次会话移除。');paint()
 }
 const call=async(s,op,data={})=>{
  if(s!==session||s.cfg.Local!==api.vault()){
   if(s===session)await leave(s)
   fail('已切换同步会话。')
  }
  if(s.userHold&&['hint-stage','scan','read','get','has','put','put-batch','commit','watch'].includes(op))fail('同步已手动暂停。')
  const reply=await InkSession31.bounded(api.send({...s.cfg,Op:op,...data}),op==='watch'?40000:op==='scan'?130000:/^(backup|rotate|replicate)/.test(op)?600000:150000)
  if(s!==session||s.cfg.Local!==api.vault()){if(s===session)await leave(s);fail('会话已关闭。')}
  if(s.userHold&&['hint-stage','scan','read','get','has','put','put-batch','commit','watch'].includes(op))fail('同步已手动暂停。');if(!reply||reply.Error){const e=Error(reply?.Error||'未收到有效结果。');e.previewSafe=reply?.PreviewSafe===true;e.retryAfterMs32=Number(reply?.RetryAfterMs32)||0;e.kind=reply?.ErrorKind||'';if(reply?.RateLimited)s.rateLimited30=true;throw e}
  if(op==='commit')InkBackupReconcileRequest30.committed(s);return reply
 }
 async function preview(s,heads){
  const local=new Map(api.notes().map(n=>[n.id,n]))
  const details=[]
  for(const [k,versions] of Object.entries(heads)){
   for(const head of versions){
    if(head.deleted){details.push({title:'回收记录 · '+k.slice(0,8)});continue}
    if(head.kind==='folder'){
     const path=await folderName(s,k,head)
     details.push({k,head,path,title:'文件夹 · '+path+(api.folders().includes(path)?' · 本机已有':' · 本机没有')})
     continue
    }
    const {n,files}=await read(s,k,head)
    const existing=local.get(n.id)
    const diff=!existing?'本机没有':existing.trash?'本机在回收站':await fingerprint(existing)===await fingerprint(n)?'正文相同':'内容不同'
    let text=''
    mapDoc(n,x=>{if(text.length<100&&x.type==='text')text+=x.text;return x})
    details.push({k,head,title:n.folder+' / '+n.title+' · '+diff+' · '+files.length+' 份原件 · '+text.slice(0,100)})
   }
  }
  s.preview=details
 }
 async function restoreOne(s,d){
  if(busy||!s?.paused||session!==s)return
  busy=true
  try{
   if(d.path){
    check(s)
    if(api.folders().includes(d.path))fail('本机已有该文件夹，未改动。')
    await api.changeFolder(d.path,true);d.restored=true;report('已恢复独立文件夹，备份保持不变。');return
   }
   const copyId=await InkDup30.recoveredId(s.cfg.Vault,d.k,d.head.rev);check(s);if(api.notes().some(n=>n.id===copyId)){d.restored=true;report('这一版本已恢复过，保留现有笔记或回收站记录。');return}
   const {n,files}=await read(s,d.k,d.head)
   const refs=assets(n)
   for(const f of files){
    const ref=refs.get(f.ID)
    const bytes=new Uint8Array(f.Size)
    let pos=0
    for(const part of f.Parts){
     const chunk=decode((await call(s,'get',{Ref:part})).Data)
     if(chunk.length!==part.size||await digest(chunk)!==part.sha256)fail('校验失败，未恢复笔记。')
     bytes.set(chunk,pos);pos+=chunk.length
    }
    if(pos!==f.Size||await digest(bytes)!==f.ID.slice(0,64))fail('恢复原件校验失败。')
    check(s)
    if((await api.put(bytes,ref.attrs.mime,{image:ref.image})).assetId!==f.ID)fail('恢复原件类型不一致。')
   }
   check(s);if(api.notes().some(n=>n.id===copyId))fail('恢复副本已存在，未覆盖。');n.id=copyId;n.title+='（恢复副本）'
   await trackIncomingPaths(s,()=>api.apply({...n,trash:false,versions:[],revision:0},'add'))
   d.restored=true;report('已恢复为独立副本。原笔记和备份保持不变。')
  }catch(e){report(e.message)}
  finally{busy=false;paint()}
 }
 async function replicate(s,op,target){
  if(busy||!s||session!==s||s.pendingAdmin||s.disconnecting||s.leaving)fail('请在本轮同步结束后再试。')
  const moving=op==='rotate'||op==='replicate'
  if(moving&&s.grant)fail('请先撤销旧库的直连授权，再迁移。')
  if(op==='backup'&&s.cfg.ResumeHandle)fail('请先在多端同步重新核对已记住的连接，再创建独立备份；也可登记本机加密的定期备份计划。');if(op==='backup')await InkBackup30.manual(api,s,schedule,()=>s===session&&!busy);if(busy||session!==s)fail('同步状态已改变，请重试。');busy=true
  const was=s.paused;s.paused=true
  try{
   // A paused renderer alone cannot fence jobs already queued in Android.
   if(moving)await disable(s)
   report('正在复制并逐项校验已提交的历史与原件…')
   const r=await call(s,op,{Target:target,Confirm:true,...(op==='backup'?{Item:'incremental30',ExpectedBackupHeads30:s.manualBackupHeads30}:{})});if(op==='backup'&&r.Generation){await recordGeneration(s.cfg.Local,s.cfg.Vault,target,r.Generation)}
   if(moving)cancelSeries(s,'迁移已完成，原库定期备份已停止，已有备份保留。')
   report((op==='backup'?'已创建只读备份。':'已校验新库。请停止使用原库，在可信设备重新加入新库。')+'共有 '+Object.keys(r.Heads||{}).length+' 项。')
   s.paused=op==='backup'?was:true
  }catch(e){s.paused=was;throw e}
  finally{busy=false;paint();if(!s.paused)schedule(15000)}
 }

 async function start(cfg,op,transferredRows){
  if(busy||session)fail('请先停止当前会话。')
  if(!api.ready())fail('请等待本地保存完成。')
  busy=true
  const s=session={cfg:{...cfg,Local:api.vault()},rows:{},checks:new Set(),done:new Set(),first:true}
  try{
   report('正在核对库和存储能力…')
   let remote,degraded=false
   try{if(op==='join')await InkDirectory32.preview(s,api,()=>session===s&&!s.cfg.ReadOnly&&api.vault()===s.cfg.Local,()=>{if(!s.paused&&!busy)schedule(0)});if(session!==s||s.cfg.Local!==api.vault())throw Error("连接位置已变更，请重新连接。");remote=await call(s,op)}catch(e){
    if(!e.previewSafe||op!=='join'||s.cfg.ReadOnly||session!==s||s.cfg.Local!==api.vault())throw e
    s.cfg.ReadOnly=cfg.ReadOnly=true;degraded=true
    remote=await call(s,'join')
   }
   s.capability=remote.Capability||null;s.downgraded=degraded||s.cfg.Provider==="saf";
   s.scope=await digest(json([s.cfg.Local,cfg.Provider,cfg.Endpoint,cfg.Provider==="hub"?"":cfg.Prefix,cfg.Vault,remote.Device,...(cfg.BackupID?[cfg.BackupID]:[])]))
   s.rows=await store(s.scope)||{}
   s.userHold=await store(s.scope+':user-hold')===true;if(s.userHold){s.paused=true;rememberedHold=true;holdLocal=s.cfg.Local};s.requests=new Set();s.pins=new Set();s.sendPreview=(op,data)=>call(s,op,data)
   if(api.mobilePolicy){s.linkPolicy=await api.mobilePolicy(s.cfg.Local);s.pins=new Set(await store(s.scope+':offline-pins-v1')||[])}
   if(transferredRows&&op==='join'&&!cfg.ReadOnly){
    // Only transfer proven common versions of this same vault after verified
    // migration. This preserves unsent editor changes; no transport/part ticket is reused.
    const seeded={...s.rows}
    for(const [item,row] of Object.entries(transferredRows)){const heads=remote.Heads?.[item]||[];if(!seeded[item]&&row?.rev&&heads.some(h=>h.rev===row.rev))seeded[item]=structuredClone(row)}
    if(session!==s||api.vault()!==s.cfg.Local)fail('笔记库已切换，迁移连接已取消。')
    await store(s.scope,seeded);s.rows=seeded
   }
   if(s!==session)return
   s.device=remote.Device;await InkCredentials29.verified33(api,cfg);controller31.began(s,cfg,remote.Heads||{})
   if(cfg.ReadOnly){InkDirectory32.clear(s);await preview(s,remote.Heads||{})}
   const joined=Object.keys(remote.Heads||{}).length
   report('远端 '+joined+' 项，本机 '+api.notes().filter(n=>!n.trash).length+' 篇。确认后开始前台自动同步。')
   if(cfg.ReadOnly)report((degraded?'服务无法保证并发写入，已自动降级为':'')+'只读预览。请逐条核对，恢复只会添加独立副本。')
   s.paused=!!(cfg.ReadOnly||s.userHold);
   if(!s.paused){await InkLocal32.resume(s);if(s!==session)return;report('已连接，正在核对变更…');queueMicrotask(()=>{if(session===s)schedule(0,'first')})}
  }catch(e){InkDirectory32.clear(s);if(session===s)session=null;throw e}
  finally{busy=false;paint()}
 }
 async function remember(s,k,row){
  const next={...s.rows,[k]:row}
  await store(s.scope,next);s.rows=next
 }
 function check(s,n){
  if(s.userHold)fail('同步已手动暂停。');if(session!==s||!api.ready()||s.cfg.Local!==api.vault()||hidden(s))fail('编辑器正在保存，稍后自动重试。')
  if(n){
   const current=api.notes().find(x=>x.id===n.id)
   if(!current||current.revision!==n.revision||current.trash!==n.trash||json(project(current))!==json(project(n)))fail('编辑期间内容已变化，已保护本机草稿。')
  }
 }
 async function read(s,k,head,refs){const job=!refs&&InkRead35.take(s,k,head.rev);if(job){const z=await job;if(z.e)throw z.e;return z.v}return readBody35(s,k,head,refs)} async function readBody35(s,k,head,refs){
  const {Body,Peer32:peer}=await call(s,'read',{Item:k,Rev:head.rev,...(refs?{Parents:refs}:{})})
  const n=project(Body.Note)
  if(k!==await keyOf(s.cfg.Vault,n.id))fail('笔记标识不匹配。')
  api.validate(n.doc)
  return {n,files:Body.Files||[],peer}
 }
 async function receive(s,k,head,local,copy=false){
  if(head.deleted){
   if(local&&!local.trash){check(s,local);await api.apply({...local,trash:true,deleted:Date.now(),updated:Date.now()},'trash')}
   await remember(s,k,{id:local?.id,rev:head.rev,deleted:true});return
  }
  const {n,files}=await read(s,k,head)
  if(copy){
   const source=k
   n.title+='（冲突副本）'
   for(let i=0;i<16;i++){
    n.id=await uuid('copy/'+source+'/'+head.rev+(i?'/'+i:''))
    const item=await keyOf(s.cfg.Vault,n.id)
    const existing=api.notes().find(x=>x.id===n.id)
    const previous=s.rows[item],versions=s.currentHeads?.[item]||[]
    const hash=await fingerprint(n)
    if(existing&&(existing.trash||await fingerprint(inflate(project(existing),previous))!==hash))continue
    if(versions.length){
     if(versions.length!==1||versions[0].deleted)continue
     const remote=await read(s,item,versions[0])
     if(await fingerprint(remote.n)!==hash||json(remote.files)!==json(files))continue
     if(!existing)await receive(s,item,versions[0])
     return
    }
    if(previous?.rev)continue
    check(s,existing)
    // Confirm a durable independent revision before resolving any original heads.
    const {Rev}=await call(s,'commit',{Item:item,Parents:[],Body:{Note:n,Files:files}})
    if(!existing)await receive(s,item,{rev:Rev})
    else await remember(s,item,{...previous,id:n.id,rev:Rev,hash,files})
    return
   }
   fail('冲突副本编号已被占用，保留全部原始版本。')
  }
  const hash=await fingerprint(n),pending=[]
  mapDoc(n,x=>{
   if(!['attachment','image'].includes(x.type))return x
   const label=marker(head.rev,pending.length)
   pending.push({label,node:x})
   return {type:'paragraph',content:[{type:'text',text:label}]}
  })
  check(s,local)
  if(!local&&api.notes().some(x=>x.id===n.id))fail('已出现同编号笔记，保留双方。')
  await trackIncomingPaths(s,()=>api.apply({...n,trash:false,versions:[],revision:local?.revision||0},local?'replace':'add'))
  await remember(s,k,{id:n.id,folder:n.folder,rev:head.rev,hash,pending,files})
 }
 async function download(s,k,local,row){
  const original=inflate(project(local),row),refs=assets(original)
  const complete=new Set()
  for(const f of row.files||[]){
   const ref=refs.get(f.ID)
   if(!ref)continue
   await loadPreview(s,f)
   if(s.done.has(f.ID)){complete.add(f.ID);continue}
   try{await api.read(ref.attrs);s.done.add(f.ID);complete.add(f.ID);continue}catch{}
   if(!mobileMedia(s,'download',f.ID,f.Size)){s.heldMedia.add(f.ID);s.heldDownloads.add(f.ID);continue}
   let partNo=0,offset=0
   const chunks=[]
   for(const part of f.Parts){
    const key=s.scope+':'+part.sha256
    let chunk=await store(key)
    if(!chunk||chunk.length!==part.size||await digest(chunk)!==part.sha256){
     if(!s.budget)return false
     s.budget--
     chunk=decode((await call(s,'get',{Ref:part,...(api.mobilePolicy?{MobileOriginalSize:f.Size}:{})})).Data)
     if(chunk.length!==part.size||await digest(chunk)!==part.sha256)fail('原件分块校验失败。')
     s.activePartKeys=f.Parts.map(p=>p.sha256)
     try{await staging(s,'put',part.sha256,chunk)}finally{s.activePartKeys=null}
    }
    partNo++;offset+=chunk.length;chunks.push(chunk);s.cloudMedia33=true;s.partTotal=f.Parts.length;s.partDone=partNo
    report('正在下载原件 '+partNo+' / '+f.Parts.length)
   }
   const bytes=new Uint8Array(offset)
   let pos=0;for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.length}
   if(offset!==f.Size||await digest(bytes)!==f.ID.slice(0,64))fail('原件校验失败，保留历史版本。')
   check(s,local)
   const saved=await api.put(bytes,ref.attrs.mime,{image:ref.image})
   if(saved.assetId!==f.ID)fail('原件类型不一致。')
   s.done.add(f.ID);complete.add(f.ID);s.requests.delete(f.ID)
   for(const part of f.Parts)await staging(s,'remove',part.sha256)
  }
  check(s,local)
  const pending=row.pending||[],keep=pending.filter(p=>!complete.has(p.node?.attrs?.assetId))
  if(keep.length===pending.length)return true
  const mapped=new Map(pending.filter(p=>complete.has(p.node?.attrs?.assetId)).map(p=>[p.label,p.node]))
  const partial=mapDoc(project(local),x=>{const label=x.type==='paragraph'&&x.content?.length===1&&x.content[0].text;if(!mapped.has(label))return x;const node=mapped.get(label);mapped.delete(label);return structuredClone(node)})
  if(mapped.size)fail('原件占位已改变，未覆盖笔记。')
  await trackIncomingPaths(s,()=>api.apply({...local,doc:partial.doc},'replace'))
  await remember(s,k,{...row,pending:keep})
  return true
 }
 async function prepare(s,n,row){
  const files=[]
  for(const [id,ref] of assets(n)){
   const prior=row?.files?.find(f=>f.ID===id)
   if(prior){files.push(prior);continue}
   if(!mobileMedia(s,'upload',id,Number(ref.attrs.size))){s.heldMedia.add(id);s.heldUploads.add(id);return null}
   // Cache only verified descriptors (not the bytes of every attachment).
   // In particular, don't re-read a different 50 MiB blob when the current
   // scheduling slice already exhausted its upload budget.
   s.fileMeta ||= new Map()
   let f=s.fileMeta.get(id),bytes=s.upload?.file?.ID===id?s.upload.bytes:null
   if(f&&f.Parts.every(p=>s.checks.has(p.sha256))){await maybeSendPreview(s,f,ref,bytes);files.push(f);continue}
   if(!s.budget)return null
   const loadBytes=async()=>{
    if(bytes)return bytes
    bytes=await api.read(ref.attrs)
    if(await digest(bytes)!==id.slice(0,64))fail('本机原件校验失败。')
    return bytes
   }
   if(!f){
    await loadBytes()
    f={ID:id,Size:bytes.length,Parts:[]}
    for(let i=0;i<bytes.length;i+=SIZE){
     const part=bytes.subarray(i,i+SIZE)
     f.Parts.push({sha256:await digest(part),size:part.length})
    }
    if(f.Parts.length<=8192){
     while(s.fileMeta.size&&(s.fileMeta.size>=128||s.fileMetaWeight+f.Parts.length>8192)){
      const old=s.fileMeta.keys().next().value;s.fileMetaWeight-=s.fileMeta.get(old).Parts.length;s.fileMeta.delete(old)
     }
     s.fileMeta.set(id,f);s.fileMetaWeight=(s.fileMetaWeight||0)+f.Parts.length
    }
    s.upload={file:f,bytes}
   }
   if(['github','gitea','forgejo','webdav','s3'].includes(s.cfg.Provider)&&s.budget>1){
    const selected=[],chosen=new Set();let index=0
    for(const part of f.Parts){
     const offset=index++*SIZE;if(s.checks.has(part.sha256)||chosen.has(part.sha256))continue
     // The native batch checks every exact SHA again, including after a lost acknowledgement.
     if(!(await call(s,'has',{Ref:part,...(api.mobilePolicy?{MobileOriginalSize:f.Size}:{})})).Missing){s.checks.add(part.sha256);continue}
     chosen.add(part.sha256);selected.push([part,offset]);if(selected.length===Math.min(s.budget,3))break
    }
    if(selected.length){
     await loadBytes();s.upload={file:f,bytes};const Batch=selected.map(([part,offset])=>({Ref:part,Data:encode(bytes.subarray(offset,offset+part.size))}))
     const ext=api.mobilePolicy?{MobileOriginalSize:f.Size}:{}
     if(Batch.length===1)await call(s,'put',{...Batch[0],...ext});else await call(s,'put-batch',{Batch,...ext})
     for(const [part] of selected)s.checks.add(part.sha256);s.budget-=selected.length;s.cloudMedia33=true;s.partTotal=f.Parts.length;s.partDone=f.Parts.reduce((n,p)=>n+Number(s.checks.has(p.sha256)),0)
     report('已校验 '+selected.length+' 个原件分块')
    }
   }
   let i=0
   for(const part of f.Parts){
    const offset=i++*SIZE
    if(s.checks.has(part.sha256))continue
    if(!s.budget)return null
    const {Missing}=await call(s,'has',{Ref:part,...(api.mobilePolicy?{MobileOriginalSize:f.Size}:{})})
    if(Missing){
     s.budget--;await loadBytes();s.upload={file:f,bytes}
     await call(s,'put',{Ref:part,Data:encode(bytes.subarray(offset,offset+part.size)),...(api.mobilePolicy?{MobileOriginalSize:f.Size}:{})})
    }
    s.checks.add(part.sha256);s.cloudMedia33=true;s.partTotal=f.Parts.length;s.partDone=i
    report('正在上传原件 '+i+' / '+f.Parts.length)
   }
   await maybeSendPreview(s,f,ref,bytes);files.push(f)
  }
  return files
 }
 const folderKey=(v,name)=>uuid('inkstone/folder/'+v+'/'+name)
 async function trackIncomingPaths(s,action){
  const before=new Set(api.folders?.()||[]);const result=await action()
  if(session===s&&s.cfg.Local===api.vault()){s.incomingPaths??=new Set();for(const p of api.folders?.()||[])if(!before.has(p))s.incomingPaths.add(p)}
  return result
 }
 async function logicalFolder(v,name){const e=api.folderRegistry?globalThis.InkstoneFolderIDs.entry(api.folderRegistry(),name):{origin:name};return e.id||folderKey(v,e.origin)}
 const validFolder=p=>typeof p==='string'&&p.length>0&&p.length<=100&&p!=='未分类'&&p.split('/').every(part=>part&&part.trim()===part&&part!=='.'&&part!=='..'&&!/[\\\x00-\x1f\x7f]/.test(part))
 async function folderName(s,k,head){
  const {Body}=await call(s,'read',{Item:k,Rev:head.rev})
  if(!validFolder(Body.Folder)||(Body.FolderID?Body.FolderID!==k||!globalThis.InkstoneFolderIDs.idOK(k):k!==await folderKey(s.cfg.Vault,Body.Folder)))fail('文件夹标识不匹配，已暂停。')
  return Body.Folder
 }
 async function syncFolder(s,k,local,heads){
  const row=s.rows[k],head=heads[0]
  if(!head&&row?.rev)fail('远端缺少已确认的文件夹，已暂停。')
  if(!api.folders||!api.changeFolder)fail('此版本不支持文件夹同步，已暂停。')
  if(heads.some(h=>h.kind!=='folder')||row&&row.kind!=='folder')fail('文件夹类型已改变，已暂停。')
  const live=heads.find(h=>!h.deleted)
  // The path is a versioned field, not an identity. Never reuse the old name when a distinct folder has since occupied it.
  const current=local&&api.folders().includes(local)&&await logicalFolder(s.cfg.Vault,local)===k?local:undefined
  const incoming=live?(row?.rev===live.rev&&row.name?row.name:await folderName(s,k,live)):undefined
  let name=current||incoming||row?.name
  if(!name)return
  if(!validFolder(name)||!globalThis.InkstoneFolderIDs.idOK(k))fail('文件夹身份无效，已保留。')
  if(!current&&!row&&!live)return
  const present=!!current
  const token=json([k,current,incoming,row?.name,row?.rev,heads.map(h=>h.rev)])
  const action=InkAsync31.check(s,k,token)
  const ask=(text,options)=>warn(k,'文件夹「'+name+'」 · '+text,options.map(([text,action])=>({token,text,action})))
  const record=(rev,deleted=false)=>remember(s,k,{kind:'folder',name,rev,deleted})
  if(!current&&incoming&&api.folders().includes(incoming)&&await logicalFolder(s.cfg.Vault,incoming)!==k){
   const entry=globalThis.InkstoneFolderIDs.entry(api.folderRegistry(),incoming)
   if(entry.id||entry.origin!==incoming||Object.entries(s.rows).some(([other,r])=>other!==k&&r.kind==='folder'&&!r.deleted&&r.name===incoming)){ask('本机存在独立创建的同名目录；请先更名，未合并。',[]);return}
   if(!s.incomingPaths?.has(incoming)&&action!=='folderAdopt'){ask('本机已有这个旧目录，请核对后关联到同一远端文件夹。',[['关联现有目录','folderAdopt']]);return}
  }

  const contains=f=>f===name||f?.startsWith(name+'/')
  const occupied=()=>api.folders().some(f=>f!==name&&contains(f))||api.notes().some(n=>!n.trash&&contains(n.folder))
  const publish=async gone=>{
   check(s)
   if((!!current)!==Boolean(api.folders().includes(name)&&await logicalFolder(s.cfg.Vault,name)===k))fail('编辑期间文件夹发生变化，已保留。')
   if(gone&&(occupied()||Object.values(s.rows).some(r=>!r.deleted&&(r.kind==='folder'?r.name!==name&&contains(r.name):contains(r.folder))))){
    warn(k,'文件夹「'+name+'」仍有内容，请先逐条核对笔记和子文件夹。');return
   }
   const {Rev}=await call(s,'commit',{Item:k,Kind:'folder',Delete:gone,Body:gone?undefined:{Folder:name,...(k!==await folderKey(s.cfg.Vault,name)?{FolderID:k}:{})},Parents:heads.map(h=>h.rev),Confirm:!!action})
   await record(Rev,gone)
  }
  const apply=async(add)=>{
   check(s)
   if(!add&&occupied())fail('文件夹非空，已保留本机内容。')
   if(add&&api.folders().includes(name)){
    if(await logicalFolder(s.cfg.Vault,name)!==k){
     // Accept only an implicit path added by notes already received from this same sync library.
     const pathEntry=globalThis.InkstoneFolderIDs.entry(api.folderRegistry(),name)
     if(pathEntry.id||pathEntry.origin!==name||Object.entries(s.rows).some(([id,r])=>id!==k&&r.kind==='folder'&&!r.deleted&&r.name===name)||!s.incomingPaths?.has(name)&&action!=='folderAdopt')fail('存在另一个同名文件夹，请先更名；未合并。')
     await api.bindFolder(name,k)
    }
   }else if(api.folders().includes(name)!==add)await trackIncomingPaths(s,()=>api.changeFolder(name,add,add?k:null))
  }
  if(!head){if(present&&(!s.incomingPaths?.has(name)||globalThis.InkstoneFolderIDs.entry(api.folderRegistry(),name).id))await publish(false);return}
  if(heads.length>1){
   if(!live&&!present){await record(head.rev,true);return}
   if(action==='folderKeep'){await publish(false);await apply(true);return}
   ask('出现并发版本，尚未删除任何内容',[['保留文件夹','folderKeep']]);return
  }
  if(head.deleted){
   if(!present){if(row?.rev!==head.rev||!row.deleted)await record(head.rev,true);return}
   if(action==='folderKeep'){await publish(false);return}
   if(action==='folderAccept'){await apply(false);await record(head.rev,true);return}
   const options=[['保留并恢复到远端','folderKeep']]
   if(!occupied())options.unshift(['移除本机空文件夹','folderAccept'])
   ask(occupied()?'远端已移除，本机非空，已保护':'远端已移除，等待核对',options);return
  }
  if(current&&incoming&&current!==incoming){
   if(row?.rev===head.rev||action==='keepLocalPath'){await publish(false);return}
   if(row?.name===current||action==='useRemotePath'){
    if(api.folders().includes(incoming)&&await logicalFolder(s.cfg.Vault,incoming)!==k&&Object.values(s.rows).some(r=>r.kind==='folder'&&!r.deleted&&r.name===incoming)){ask('目标路径已有另一文件夹，请先更名',[]);return}
    await trackIncomingPaths(s,()=>api.moveSyncedFolder(current,incoming,k));name=incoming;await record(head.rev);return
   }
   ask('两端分别改名，两个版本均已保留',[['保留本机名称','keepLocalPath'],['采用远端名称','useRemotePath']]);return
  }
  if(present){if(row?.rev!==head.rev)await record(head.rev);return}
  if(!row||action==='folderCancel'){await apply(true);await record(head.rev);return}
  if(action==='folderDelete'){await publish(true);return}
  ask('等待确认移除文件夹',[['确认移除空文件夹','folderDelete'],['取消移除文件夹','folderCancel']])
 }
 let comparison=null
 function hideCompare(){if(comparison){comparison.dialog.remove();comparison=null}}
 // SPDX-License-Identifier: GPL-3.0-only
// SPDX-License-Identifier: GPL-3.0-only
// Conservative multi-way 3-way merge. All versions are complete projected notes, never text flattened.
// SPDX-License-Identifier: GPL-3.0-only
// Merge one logical month. The editor's existing day marker is structural;
// never identify a diary from a title or folder. Retain blocks, not plain text.
const InkDiary35=(()=>{
 const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const cmp=(a,b)=>a<b?-1:a>b?1:0;
 const day=b=>b?.type==='heading'&&/^b-journal-day-(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))$/.exec(b.attrs?.blockId)?.[1]||'';
 function month(n){const d=(n?.doc?.content||[]).map(day).filter(Boolean);return d.length&&d.every(x=>x.slice(0,7)===d[0].slice(0,7))?d[0].slice(0,7):''}
 function sections(n){const m=new Map;let key='';m.set(key,[]);for(const b of n?.doc?.content||[]){const d=day(b);if(d){key=d;if(m.has(d)){const first=m.get(d)[0];if(sem(first)!==sem(b)){const copy=structuredClone(b);copy.attrs={...copy.attrs,blockId:'b-daytitle35-'+short(d+'|'+m.get(d).length+'|'+sem(b))};m.get(d).push(copy)}continue}m.set(d,[])}m.get(key).push(b)}return m}
 function sig(b){return b?canonical(b):''}
 function sem(b){return b?canonical(InkMerge32.cloneNode(b,true)):''}
 // FNV only generates a display identifier. Full canonical block strings are
 // compared for equality; distinct colliding variants never overwrite each other.
 function short(s){let a=2166136261,b=0xc2b2ae35;for(let i=0;i<s.length;i++){a=Math.imul(a^s.charCodeAt(i),16777619);b=Math.imul(b^s.charCodeAt(i),3266489909)}return [a,b].map(n=>(n>>>0).toString(16).padStart(8,'0')).join('')}
 const empty=b=>b?.type==='paragraph'&&!(b.content||[]).length;
 // Deterministic progressive LCS restricted to intervals between shared stable IDs.
 // Matches are pairs, not a Set of visible strings. One branch can never
 // donate the same slot twice. On excessive/unordered evidence preserve both.
 function alignEmpty(vs){
  const signs=vs.map(r=>r.map(([k,b])=>[k,sem(b)])),order=vs.map((_,i)=>i).sort((a,b)=>cmp(canonical(signs[a]),canonical(signs[b])));
  const rows=vs.map(r=>r.slice()),owners=new Map,aliases=new Map;
  for(let i=0;i<rows.length;i++)for(const [k] of rows[i])owners.set(k,(owners.get(k)||0n)|(1n<<BigInt(i)));
  const rep=k=>{let a=k;while(aliases.has(a))a=aliases.get(a);return a};
  const apply=([k,b])=>{const a=rep(k);return k===a?[k,b]:[a,{...b,attrs:{...b.attrs,blockId:a}}]};
  let templ=[];let budget=1500000;
  for(const bi of order){const branch=rows[bi]=rows[bi].map(apply),index=new Map(templ.map(([k],j)=>[k,j])),anchors=[[-1,-1]];for(let j=0;j<branch.length;j++){const k=branch[j][0];if(index.has(k))anchors.push([index.get(k),j])}anchors.push([templ.length,branch.length]);
   if(anchors.some(([i],j)=>j&&i<=anchors[j-1][0]))continue;
   const result=[];for(let p=1;p<anchors.length;p++){const [ai,aj]=anchors[p-1],[ei,ej]=anchors[p];let i=ai+1,j=aj+1;
    const n=ei-i,m=ej-j;
    // Precompute semantic forms outside the DP. Equal IDs are always anchors.
    if(n&&m&&n*m<=budget){budget-=n*m;const aa=templ.slice(i,ei).map(x=>sem(x[1])),bb=branch.slice(j,ej).map(x=>sem(x[1])),dp=new Uint16Array((n+1)*(m+1)),W=m+1;
     const ok=(x,y)=>!(owners.get(templ[ai+1+x][0])&owners.get(branch[aj+1+y][0]))&&aa[x]===bb[y];
     for(let x=n-1;x>=0;x--)for(let y=m-1;y>=0;y--)dp[x*W+y]=ok(x,y)?1+dp[(x+1)*W+y+1]:Math.max(dp[(x+1)*W+y],dp[x*W+y+1]);
     while(i<ei&&j<ej){const x=i-ai-1,y=j-aj-1;if(ok(x,y)){const k=templ[i][0],old=branch[j][0];aliases.set(old,k);owners.set(k,owners.get(k)|owners.get(old));branch[j]=[k,{...branch[j][1],attrs:{...branch[j][1].attrs,blockId:k}}];result.push(templ[i++]);j++}else if(dp[(x+1)*W+y]>=dp[x*W+y+1])result.push(templ[i++]);else result.push(branch[j++])}
    }
    result.push(...templ.slice(i,ei),...branch.slice(j,ej));if(ei<templ.length)result.push(templ[ei])
   }templ=result
  }return rows.map(r=>r.map(apply))
 }

 function combine(base,branches,asDiary){
  const rows=ls=>{const seen=new Map,used=new Set,reserved=new Set(ls.map(b=>b.attrs?.blockId).filter(Boolean));return ls.map(b=>{const raw=b.attrs?.blockId||'',seed=raw||'b-old35-'+short(sem(b));let n=seen.get(seed)||0;seen.set(seed,n+1);let k=seed;
   if(!raw||n){k='b-old35-'+short(seed)+'-'+n;while(used.has(k)||reserved.has(k))k='b-old35-'+short(seed)+'-'+(++n);b={...b,attrs:{...b.attrs,blockId:k}}}
   used.add(k);return [k,b]})};
  const bs=rows(base),raw=branches.map(v=>rows(v.blocks)),vs=asDiary&&!base.length?alignEmpty(raw):raw,bm=new Map(bs),maps=vs.map(v=>new Map(v)),result=new Map,computed=new Set;
  const keys=[...new Set([...bm.keys(),...maps.flatMap(m=>[...m.keys()])])].sort();
  for(const k of keys){
   const b=bm.get(k),choices=new Map;
   for(let i=0;i<maps.length;i++){const v=maps[i].get(k);if(sem(v)===sem(b))continue;
    const s=sem(v),rec={v};const old=choices.get(s);if(!old||cmp(sig(v),sig(old.v))<0)choices.set(s,rec)}
   if(choices.size<2){const x=choices.size?[...choices.values()][0].v:b;if(x)result.set(k,[x]);continue}
   if(!asDiary&&!(b&&[...choices.values()].every(x=>x.v&&x.v.type===b.type)&&maps.every(m=>m.has(k))))return null;
   const variants=[...choices.entries()].filter(([,x])=>x.v).sort(([a],[b])=>cmp(a,b));if(!variants.length)continue;
   const out=[];
   for(const [j,[s,{v}]] of variants.entries()){
    let id=j?'b-v35-'+short(k+'|'+s):k;let n=0;while(j&&(computed.has(id)||keys.includes(id)))id='b-v35-'+short(k+'|'+s)+'-'+(++n);computed.add(id);
    // A structural day marker remains unique even when its displayed heading
    // was edited independently; the second version is an ordinary heading.
    const node={...v,attrs:{...v.attrs,blockId:id}};
    if(j&&['attachment','image'].includes(node.type)){const h=short(id)+short('asset/'+id);node.attrs.attachmentUuid=h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20)}
    out.push(node)
   }result.set(k,out)
  }
  // In each gap retain branch order by adjacency; prefer the existing base
  // order except when a single consistent reorder is observed.
  const bk=bs.map(x=>x[0]).filter(k=>result.has(k)),set=new Set(bk),orders=vs.map(r=>r.map(x=>x[0]).filter(k=>set.has(k)));
  const changed=orders.filter(o=>{const have=new Set(o);return canonical(o)!==canonical(bk.filter(k=>have.has(k)))});
  if(!asDiary&&changed.some(o=>o.length!==bk.length||canonical(o)!==canonical(changed[0])))return null;
  const order=changed.length&&changed.every(o=>o.length===bk.length&&canonical(o)===canonical(changed[0]))?changed[0]:bk;
  const edges=new Map([...result.keys()].map(k=>[k,new Set])),deg=new Map([...result.keys()].map(k=>[k,0]));
  const edge=(a,b)=>{if(a&&b&&a!==b&&!edges.get(a).has(b)){edges.get(a).add(b);deg.set(b,deg.get(b)+1)}};
  order.forEach((k,i)=>edge(order[i-1],k));for(const seq of vs){let last;for(const [k] of seq){if(!result.has(k))continue;if(!set.has(k)||!set.has(last))edge(last,k);last=k}}
  // v7 time is encoded big-endian; same millisecond uses the full stable ID.
  const time=k=>/^b-[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab]/.test(k)?parseInt(k.slice(2,15).replace('-',''),16):0;
  const tie=(a,b)=>time(a)-time(b)||cmp(a,b);
  const heap=[],push=k=>{let i=heap.length;heap.push(k);while(i){const p=(i-1)>>1;if(tie(heap[p],k)<=0)break;heap[i]=heap[p];i=p}heap[i]=k},pop=()=>{const k=heap[0],x=heap.pop();if(heap.length){let i=0;while(2*i+1<heap.length){let j=2*i+1;if(j+1<heap.length&&tie(heap[j+1],heap[j])<0)j++;if(tie(x,heap[j])<=0)break;heap[i]=heap[j];i=j}heap[i]=x}return k};
  for(const [k,d] of deg)if(!d)push(k);let out=[],fallback,fp=0;while(deg.size){let k;if(heap.length){k=pop();if(!deg.has(k))continue}else{if(!asDiary)return null;fallback||=[...deg.keys()].sort(tie);while(!deg.has(fallback[fp]))fp++;k=fallback[fp++]}out.push(...result.get(k));deg.delete(k);for(const v of edges.get(k))if(deg.has(v)){const d=deg.get(v)-1;deg.set(v,d);if(!d)push(v)}}
  // Normalize the order of previously split siblings only when their exact
  // machine-issued ID matches this base and their full semantic body. Never
  // remove a node by text, and keep independently typed repeated blocks.
  const memberships=new Map, positions=new Map;
  for(const [k,values] of result)if(values.length>1||bm.has(k)){
   for(const v of values)memberships.set(v,k)
  }
  const roots=[...new Set(memberships.values())];
  if(roots.length*out.length<=1000000){for(const v of out){
   const id=v.attrs?.blockId;if(!id?.startsWith('b-v35-'))continue;
   const candidates=roots.filter(k=>id==='b-v35-'+short(k+'|'+sem(v)));if(candidates.length===1)memberships.set(v,candidates[0])
  }}
  for(let i=0;i<out.length;i++){const g=memberships.get(out[i]);if(!g)continue;const q=positions.get(g)||[];q.push(i);positions.set(g,q)}
  for(const ix of positions.values())if(ix.length>1){const v=ix.map(i=>out[i]).sort((x,y)=>cmp(sem(x),sem(y))||cmp(x.attrs?.blockId||'',y.attrs?.blockId||''));ix.forEach((idx,i)=>out[idx]=v[i])}
  return out
 }
 // Invalid historical addresses can reappear in different day sections or
 // nested list/table children. Keep content, references and genuine duplicates
 // distinct; reserve every existing name before deterministically repairing
 // only otherwise ambiguous subsequent addresses. No valid unique ID changes.
 function distinct(blocks){
  const reserved=new Set,used=new Set,au=new Set,ar=new Set;function all(n){if(n.attrs?.blockId)reserved.add(n.attrs.blockId);if(n.attrs?.attachmentUuid)ar.add(n.attrs.attachmentUuid);n.content?.forEach(all)}blocks.forEach(all);
  let section='';function visit(n,path){let a=n.attrs;const id=a?.blockId;if(id&&used.has(id)){let seed='b-dup35-'+short(section+'|'+path+'|'+id),v=seed,k=0;while(used.has(v)||reserved.has(v))v=seed+'-'+(++k);n={...n,attrs:a={...a,blockId:v}}}if(a?.blockId)used.add(a.blockId);
   if((n.type==='attachment'||n.type==='image')&&a?.attachmentUuid){let v=a.attachmentUuid;if(au.has(v)){let salt=0;do{const x=section+'/'+path+'/'+(a.blockId||'')+'/'+salt++,h=short(x)+short('asset/'+x);v=[h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20)].join('-')}while(au.has(v)||ar.has(v));n={...n,attrs:{...a,attachmentUuid:v}}}au.add(v)}
   if(n.content)n={...n,content:n.content.map((x,i)=>visit(x,path+'/'+i))};return n}
  return blocks.map((n,i)=>{const d=day(n);if(d)section=d;return visit(n,''+i)})
 }
 function merge(b,vs,meta=[]){
  const m=vs.map(month).find(Boolean),diary=!!m&&vs.every(v=>month(v)===m)&&(!b||month(b)===m);
  if(vs.length>34||[...vs,...(b?[b]:[])].some(n=>!Array.isArray(n?.doc?.content)||n.doc.content.length>10000))return null;
  if(!diary&&!b||!vs.length||vs.some(v=>v.id!==vs[0].id)||b&&b.id!==vs[0].id)return null;
  vs=vs.map(n=>({...n,doc:InkMerge32.cloneNode(n.doc)}));if(b)b={...b,doc:InkMerge32.cloneNode(b.doc)};
  const basis=b||{...vs[0],doc:{type:'doc',content:[]}},part=n=>diary?sections(n):new Map([['',n?.doc?.content||[]]]);
  const bm=part(b),branches=vs.map(part);if(!bm||branches.some(x=>!x))return null;
  const blocks=[];for(const key of [...new Set([...bm.keys(),...branches.flatMap(x=>[...x.keys()])])].sort((a,b)=>!a?-1:!b?1:cmp(b,a))){
   const v=combine(bm.get(key)||[],branches.map((x,i)=>({blocks:x.get(key)||[],who:meta[i]?.device||'',time:vs[i].updated})),diary);if(!v)return null;
   if(key&&v.length&&!v.some(day)){const marker=bm.get(key)?.[0];if(marker)blocks.push(marker)}
   blocks.push(...v)
  }
  const out=structuredClone(basis);for(const k of new Set(vs.flatMap(Object.keys))){
   if(k==='doc'||k==='metaChoices35')continue;if(k==='lineage35'){const rec=InkLineage35.records([...(b?.lineage35||[]),...vs.flatMap(v=>v.lineage35||[])]);if(!rec.length)return null;out[k]=rec;continue}
   if(k==='updated'){out[k]=Math.max(...vs.map(x=>x[k]));continue}
   if(k==='created'&&diary){out[k]=Math.min(...vs.map(x=>x[k]));continue}
   const vals=vs.map(x=>x[k]).filter(x=>!b||canonical(x)!==canonical(b[k]));
   if(!vals.length)continue;
   if(!vals.every(x=>canonical(x)===canonical(vals[0]))){
    if(!diary)return null;
    if(k==='tags'){out[k]=[...new Set(vs.flatMap(n=>n.tags||[]))].sort(cmp);continue}
    if(k==='star'){out[k]=vs.some(n=>n.star===true);continue}
    if(k==='title'||k==='folder'){const values=[...new Set(vals.filter(x=>typeof x==='string'))].sort(cmp);if(!values.length)return null;
     out[k]=values[0];out.metaChoices35={...out.metaChoices35,[k]:values};continue}
    return null
   }
   out[k]=structuredClone(vals[0])
  }
  if(diary){const h={};for(const k of ['title','folder']){const options=[...new Set([...(out.metaChoices35?.[k]||[]),...vs.flatMap(n=>n.metaChoices35?.[k]||[]),...(b?.metaChoices35?.[k]||[])])].filter(x=>typeof x==='string'&&x.length<=1024).sort(cmp);if(options.length)h[k]=options.slice(0,64)}if(Object.keys(h).length)out.metaChoices35=h;else delete out.metaChoices35}
  out.doc={...basis.doc,content:distinct(blocks)};return out
 }
 return {month,merge,combine}
})();

;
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
  const original=await hash(inflate(project(local),row));check(s,local);if(original!==hsh)await applyLocal(s,k,n,files,local,Rev,{rev:Rev,hash:hsh,deleted:false});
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
  const row=s.rows[k];
  // Never bypass tombstones, materialization, explicit decisions or a failed read.
  if(local&&!local.trash&&heads.length&&heads.every(h=>!h.deleted)&&!s.cfg.ReadOnly&&!row?.deleted){
   const now=inflate(project(local),row),raw=typeof InkDirty35!=='undefined'?await InkDirty35.hash(s,k,now,row,heads,x=>json({...x,updated:0}),hash):await hash(now),unchanged=heads.length===1&&row?.rev===heads[0].rev&&raw===row.hash;
   if(!unchanged){const {list}=await inspect(s,k,heads);check(s,local);
    const meaning=InkMerge32.content(now);if(list.length===heads.length&&list.every(v=>v.n.id===now.id&&InkMerge32.content(v.n)===meaning)){
     const ranked=[...list].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:a.h.rev>b.h.rev?1:0)),best=ranked[0];
     if(heads.length>1){const chosen=freeze(best.n);
      // Keep validated lineage evidence outside the visible body. A repeated
      // receipt with contradictory content is a failed check, not equality.
      if(chosen.id===InkLineage35.key(chosen)){
       const byRev=new Map;for(const q of [now,...list.map(v=>v.n)])for(const r of q.lineage35||[]){const tag=r.id+'/'+r.rev,old=byRev.get(tag);if(old&&old.hash!==r.hash)throw Error('月记历史来源不一致，已保留原版本。');byRev.set(tag,r)}
       if(byRev.size){const rec=InkLineage35.records([...byRev.values()]);if(rec.length!==byRev.size)throw Error('月记历史凭据未通过核对。');chosen.lineage35=rec}
      }
      return commit(s,k,local,chosen,heads,list.map(v=>v.files))
     }
     const extras={rev:best.h.rev,hash:best.hash,deleted:false};
     if(raw!==best.hash)await applyLocal(s,k,best.n,best.files,local,best.h.rev,extras);
     else if(row?.rev!==best.h.rev||row?.hash!==raw)await remember(s,k,{...row,...extras,id:now.id,title:now.title,folder:now.folder,files:best.files});
     drop(local);return true
    }
   }
  }

  if(!local&&!row&&heads.length>1&&heads.every(h=>!h.deleted)&&!s.cfg.ReadOnly){const {list}=await inspect(s,k,heads);const seed=[...list].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:1))[0];await receive(s,k,seed.h);return false}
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
  const branch35=list.map(v=>({n:v.n,device:v.sources[0]}));if(!list.some(v=>v.hash===hsh))branch35.push({n,device:s.device});
  if(InkDiary35.month(n)&&branch35.every(v=>InkDiary35.month(v.n)===InkDiary35.month(n))){
   const common=base&&row?.rev?(list.find(v=>v.h.rev===base)?.n||(await read(s,k,{rev:base})).n):null;
   const merged=InkDiary35.merge(common,branch35.map(v=>v.n),branch35);if(merged)return commit(s,k,local,merged,heads,all)
  }
  if(base&&(row?.rev||list.some(v=>v.hash===hsh))){const common=list.find(v=>v.h.rev===base)?.n||(await read(s,k,{rev:base})).n;const merged=InkMerge32.merge(common,[n,...list.map(v=>v.n)])||InkDiary35.merge(common,branch35.map(v=>v.n),branch35);if(merged)return commit(s,k,local,merged,heads,all)}
  if(await localBranch(s,k,n,local,heads,row,hsh,list))return false;
  for(const v of list)if(v.hash!==hsh&&InkMerge32.content(v.n)!==sem)await preserve(s,k,v);
  if(!peers.length){const ordered=list.every(v=>InkMerge32.content(v.n)===sem)?[...list].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:1)):[];return commit(s,k,local,ordered[0]?.n||n,heads,all)}
  const token=json([k,hsh,row?.rev,heads.map(h=>h.rev)]);notices.set(n.id,{s,k,token,peers});s.forks32=notices.size;repaint();return true
 }
 function visible(s,k,local,token){const entry=notices.get(local.id);if(!entry||entry.s!==s||entry.k!==k||entry.token!==token)return [];return entry.peers}
 return {before,start,visible,decide,redraw,lineage:(s,heads)=>InkLineage35.reconcile({...A,merge:InkDiary35.merge},s,heads)}
}
const InkConflict31=(()=>{
 const canon=x=>JSON.stringify(x,(k,v)=>{if(!v||typeof v!=='object'||Array.isArray(v))return v;const keys=Object.keys(v).filter(key=>!(k==='attrs'&&key==='blockId')).sort();if(k==='attrs'&&!keys.length)return undefined;return Object.fromEntries(keys.map(key=>[key,v[key]]))})
 const empty=b=>b?.type==='paragraph'&&!(b.content||[]).some(v=>v.type==='text'?/\S/u.test(v.text||''):v.type!=='hardBreak')
 function rows(a,b){const counts=new Map();for(const x of b){if(empty(x))continue;const k=canon(x);counts.set(k,(counts.get(k)||0)+1)}
  return a.flatMap((block,i)=>{if(empty(block))return [];const k=canon(block),n=counts.get(k)||0;if(n)counts.set(k,n-1);return [{i,block,diff:!n}]})}
 function flat(b){if(!b)return '';if(b.type==='text')return b.text||'';if(b.type==='hardBreak')return '\n';
  if(b.type==='image'||b.type==='attachment')return (b.type==='image'?'图片':'附件')+'：'+(b.attrs?.name||b.attrs?.alt||'未命名');
  if(/math/i.test(b.type))return b.attrs?.latex||b.attrs?.formula||'数学公式';
  const text=(b.content||[]).map(flat).join(b.type==='tableRow'?' ｜ ':['table','bulletList','orderedList','taskList','blockquote','listItem'].includes(b.type)?'\n':'');return text||({horizontalRule:'分隔线',codeBlock:'空代码块',table:'表格',heading:'空标题',taskItem:'待办事项',paragraph:''}[b.type]??'嵌入内容')}
 const hh=t=>Number.isFinite(t)&&t>0&&!Number.isNaN(+new Date(t))?new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})+' 修改':''
 const el=(tag,cls,txt)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(txt!=null)x.textContent=txt;return x}
 const btn=(cls,txt)=>{const b=el('button',cls,txt);b.type='button';return b}
 const icon=mobile=>{const x=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(x.namespaceURI,'path');x.setAttribute('viewBox','0 0 24 24');x.setAttribute('aria-hidden','true');x.setAttribute('width','16');x.setAttribute('height','16');p.setAttribute('d',mobile?'M6 3h12v17H6z M10 17h4':'M3 4h18v13H3z M12 17v3 M8 21h8');p.setAttribute('fill','none');p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width','1.6');p.setAttribute('stroke-linejoin','round');x.append(p);return x}
 async function mount({dialog,note,heads,singleHead,readOnly,read,alive,valid,close,can,submit,mobile}){
  let gen=0,working=false,rev='',selected=new Set(),which=0,only=false,page=0,remote=null,left=[],right=[];const cache=new Map();
  dialog.className='ink-unified-compare ink-cmp31';dialog.setAttribute('aria-label','冲突版本对比');const top=el('header','cmp31-top'),title=el('h3',null,'冲突版本对比'),hint=el('p',null,'先比较两端的内容，再选择如何处理。本机笔记不会在预览时改变。'),x=btn('cmp31-x','×'),sw=btn('cmp31-filter','仅看差异'),version=el('div','cmp31-version'),sel=el('select'),meta=el('span'),hash=el('code');sw.setAttribute('role','switch');sw.setAttribute('aria-checked','false');x.setAttribute('aria-label','关闭对比');sel.setAttribute('aria-label','选择对端版本');top.append(title,x,hint,sw,version);version.append(sel,meta,hash);sel.hidden=heads.length===1;meta.hidden=!sel.hidden;
  function versionLabel(i,n){const h=heads[i];return ['对端版本 '+(i+1),h.deviceName||h.device_name||h.deviceId?.slice(0,8),hh(n?.updated??h.updated)].filter(Boolean).join(' · ')}
  function options(){for(let i=0;i<heads.length;i++){let o=sel.options[i];if(!o){o=document.createElement('option');sel.add(o)}o.value=String(i);o.textContent=versionLabel(i,cache.get(heads[i].rev)?.n)+' · '+heads[i].rev.slice(0,8)}sel.value=String(which);meta.textContent=versionLabel(which,remote?.n);hash.textContent=heads[which].rev.slice(0,8);hash.hidden=!sel.hidden}
  const middle=el('main','cmp31-scroll'),grid=el('div','cmp31-grid'),footer=el('footer','cmp31-foot'),feedback=el('div','cmp31-feedback'),retry=btn('cmp31-light','重新读取'),status=el('span'),ex=el('details','cmp31-extra'),summary=el('summary',null,'添加合并说明'),extra=el('textarea'),actions=el('div','cmp31-actions');feedback.setAttribute('role','status');extra.setAttribute('aria-label','合并说明');extra.placeholder='可选：补充一段合并说明';extra.maxLength=6000;ex.append(summary,extra);feedback.append(status,retry);footer.append(feedback,ex,actions);middle.append(grid);dialog.append(top,middle,footer);
  document.body.append(dialog);dialog.showModal();x.onclick=close;dialog.oncancel=e=>{e.preventDefault();close()};
  const controls=new Map();for(const [k,n] of [['local','保留本机'],['restore','保留对端'],['both','两份都保留'],['merge','合并已选段落']]){const b=btn(k==='merge'?'cmp31-primary':'',n);b.dataset.resolve=k;if(k==='restore'&&!singleHead)continue;controls.set(k,b);actions.append(b);b.onclick=e=>resolve(e,k,b)}
  function buttons(){for(const [key,b] of controls){b.disabled=working||!remote||readOnly||(key==='merge'&&selected.size===0&&!extra.value.trim());if(key==='merge'&&!working){b.textContent='合并（追加 '+selected.size+' 段）';b.title=b.disabled&&!working?'请选择对端差异段落，或添加合并说明':'保留本机正文并追加所选对端段落'}}sel.disabled=working;extra.disabled=working;actions.hidden=readOnly;ex.hidden=readOnly}
  async function resolve(e,key,b){if(!e.isTrusted||working||!remote||readOnly||!alive())return;let msg=can();if(msg){status.textContent=msg;return}if(key==='merge'&&!selected.size&&!extra.value.trim())return;const out={action:key,selected32:rev};if(key==='merge')out.merge={rev,indices:[...selected].sort((a,b)=>a-b),extra:extra.value.trim()};
   working=true;buttons();grid.inert=true;sw.disabled=true;const old=b.textContent;b.classList.add('cmp31-wait');b.setAttribute('aria-busy','true');b.textContent=key==='merge'?'合并中…':'正在处理…';status.textContent='正在核对版本并提交选择…';
   try{const result=await submit(out,b.textContent);if(!alive())return;if(result?.ok){close();return}status.textContent=result?.message||'未能确认结果，请重新核对。'}catch(err){if(alive())status.textContent=err?.message||'操作未完成，请重新核对。'}finally{working=false;sw.disabled=false;grid.inert=false;b.textContent=old;b.classList.remove('cmp31-wait');b.removeAttribute('aria-busy');buttons()}}
  function draw(resetScroll=false){grid.replaceChildren();const cfg=[left,right].map(a=>a.filter(r=>!only||r.diff));const pages=Math.max(1,Math.ceil(Math.max(...cfg.map(a=>a.length))/80));page=Math.min(page,pages-1);
   cfg.forEach((items,j)=>{const section=el('section','cmp31-card'),bar=el('div','cmp31-bar'),name=el('strong',null,j?'对端版本 · '+(heads[which].deviceName||'来源设备未知'):'本机版本'),badge=el('small',j?'cmp31-badge':'',j?right.filter(v=>v.diff).length+' 处差异':hh(note.updated));bar.append(icon(j||mobile),name,badge);section.append(bar);
    if(j&&!readOnly){const tools=el('div','cmp31-picks');for(const [a,n] of [[true,'全选差异'],[false,'清空']]){const b=btn('cmp31-light',n);b.disabled=working||!right.some(r=>r.diff);b.onclick=()=>{selected=new Set(a?right.filter(v=>v.diff).map(v=>v.i):[]);draw();buttons()};tools.append(b)}bar.append(tools)}
    const list=el('ol','cmp31-list');section.append(list);for(const v of items.slice(page*80,(page+1)*80)){const li=el('li',v.diff?'cmp31-diff':'cmp31-same'),label=el(j&&v.diff&&!readOnly?'label':'div','cmp31-line');if(j&&v.diff&&!readOnly){const c=el('input');c.type='checkbox';c.checked=selected.has(v.i);c.setAttribute('aria-label','追加对端第 '+(v.i+1)+' 段');c.onchange=()=>{if(c.checked)selected.add(v.i);else selected.delete(v.i);buttons()};label.append(c)}let t=flat(v.block);label.append(el('span',null,t.length>1600?t.slice(0,1600)+'…（仅缩短预览）':t));li.append(label);list.append(li)}if(!list.childElementCount)list.append(el('li','cmp31-muted',only?'此侧没有更多差异段落':'此侧没有非空段落'));grid.append(section)});
   if(pages>1){const pager=el('div','cmp31-pager');for(const [d,n] of [[-1,'上一页'],[1,'下一页']]){const b=btn('',n);b.disabled=page+d<0||page+d>=pages;b.onclick=()=>{page+=d;draw(true)};pager.append(b)}pager.prepend(el('small',null,(page+1)+' / '+pages));grid.append(pager)}if(resetScroll)middle.scrollTop=0}
  async function load(){const g=++gen;rev=heads[which].rev;remote=null;grid.replaceChildren();ex.open=false;extra.value='';page=0;selected=new Set();retry.hidden=true;status.textContent='正在读取对端版本…';buttons();options();
   try{const bounded=()=>{let timer;return Promise.race([read(heads[which]),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('读取超时，请重试。')),35000)})]).finally(()=>clearTimeout(timer))};const info=cache.get(rev)||await bounded();if(!alive()||g!==gen)return;if(!valid())throw Error('会话已变化，请关闭对比并重新连接。');cache.set(rev,info);remote=info;left=rows(note.doc.content||[],info.n.doc.content||[]);right=rows(info.n.doc.content||[],note.doc.content||[]);selected=new Set(right.filter(v=>v.diff).map(v=>v.i));options();draw(true);status.textContent=readOnly?'只读连接：可比较，不会写回。':!left.some(v=>v.diff)&&!right.some(v=>v.diff)?'没有可追加的差异段落；标题、顺序或其他笔记属性仍可能不同。':'合并保留本机原文，仅追加所选对端整段。';buttons()}catch(err){if(alive()&&g===gen){status.textContent='读取失败：'+(err?.message||'请稍后重试');retry.hidden=false;buttons()}}}
  retry.onclick=load;sel.onchange=()=>{which=Number(sel.value);void load()};sw.onclick=()=>{only=!only;sw.setAttribute('aria-checked',String(only));page=0;if(remote)draw(true)};extra.oninput=buttons;await load()
 }
 return {rows,mount}
})();
 const cf32=makeConflict32({api,json,project,inflate,hash:fingerprint,key:keyOf,uuid,assets,marker,mapDoc,call,read,receive,remember,check,prepare,track:trackIncomingPaths,store,compare:compareNote,refresh:()=>{again=true;setTimeout(()=>void round(),0)},session:()=>session});
 async function compareNote(s,w){
  if(!w.compare||s!==session||s.userHold||s.pendingAdmin||s.cfg.Local!==api.vault())return;const local=api.notes().find(n=>n.id===w.compare.id&&!n.trash)
  const heads=(s.currentHeads?.[w.k]||[]).filter(h=>!h.deleted);if(!local||!heads.length)return
  const note=inflate(project(local),s.rows[w.k]),hash=await fingerprint(note)
  const identity=json([w.k,hash,s.rows[w.k]?.rev,(s.currentHeads?.[w.k]||[]).map(h=>h.rev)])
  if(identity!==w.compare.token)fail('版本已变化，请重新核对后再比较。')
  const peers=cf32.visible(s,w.k,local,identity);if(!peers.length){again=true;setTimeout(()=>void round(),0);return}hideCompare();const dialog=el('dialog'),c=comparison={dialog};await InkConflict31.mount({dialog,note,heads:peers.map(v=>v.h),singleHead:true,readOnly:s.cfg.ReadOnly,mobile:!!api.mobilePolicy,read:h=>peers.find(v=>v.h.rev===h.rev),alive:()=>comparison===c,valid:()=>session===s,close:hideCompare,can:()=>session!==s||s.userHold?'同步已暂停，请重新核对。':'',submit:out=>cf32.decide(s,w.k,local,heads,out,identity,out.selected32)})}
 async function mergeDivergence(s,k,local,n,heads,token){
  const plan=s.choice?.merge,head=heads.find(h=>!h.deleted&&h.rev===plan?.rev)
  if(!head||s.choice?.token!==token||s.cfg.ReadOnly||!Array.isArray(plan.indices)||typeof plan.extra!=='string'||plan.extra.length>6000)fail('合并依据已改变，未改动原文。')
  const remote=await read(s,k,head),blocks=remote.n.doc.content||[],ids=plan.indices
  if(ids.length>blocks.length||ids.some((v,i)=>!Number.isInteger(v)||v<0||v>=blocks.length||i&&v<=ids[i-1]))fail('选择的段落无效。')
  const allowed31=new Set(InkConflict31.rows(blocks,n.doc.content||[]).filter(v=>v.diff).map(v=>v.i));if(ids.some(i=>!allowed31.has(i)))fail('不能追加相同或空白段落，请重新比较。')
  if(!ids.length&&!plan.extra.trim())return true
  // Keep the original local structure and any extra competing heads. Never flatten a rich block.
  for(const h of heads)if(!h.deleted&&h.rev!==head.rev)await receive(s,k,h,null,true)
  const merged=structuredClone(n);merged.doc.content=(merged.doc.content||[]).concat(ids.map(i=>structuredClone(blocks[i])))
  if(plan.extra.trim())merged.doc.content.push({type:'paragraph',content:[{type:'text',text:plan.extra.trim()}]})
  api.validate(merged.doc);const row=s.rows[k],descriptors=new Map()
  for(const f of [...(row?.files||[]),...remote.files]){
    const prev=descriptors.get(f.ID);if(prev&&(prev.Size!==f.Size||json(prev.Parts)!==json(f.Parts)))fail('附件版本不一致，未合并。');descriptors.set(f.ID,f)
  }
  const files=await prepare(s,merged,{...row,files:[...descriptors.values()]})
  if(!files){warn(k,'附件还在传输，原文保留；完成后请重新核对合并。');return false}
  check(s,local);const {Rev}=await call(s,'commit',{Item:k,Parents:heads.map(h=>h.rev),Confirm:true,Body:{Note:merged,Files:files}})
  // Re-read the confirmed durable body before replacing the editor. If the local note
  // moved during the write, normal reconciliation keeps it alongside the committed version.
  check(s,local);await receive(s,k,{rev:Rev},local);return true
 }


 function warn(k,label,actions=[],compare=null){if(compare&&!cf32.visible(session,k,{id:compare.id},compare.token).length)compare=null;if(actions.length||compare||label.startsWith('文件夹「')&&label.includes('仍有内容'))warnings.push({k,label,actions,compare})}
 // A saved note can be read in plain-text preview while its originals are still being verified.
 // Neither this separate UI nor its data has a path to editor apply/save/delete, backup or conflict resolution.
 function textForHint(n){
  let out='',cut=false;const max=30000
  function append(t){if(!t||cut)return;if(out.length+t.length>max){out+=t.slice(0,max-out.length);cut=true}else out+=t}
  function walk(x){if(!x||typeof x!=='object'||cut)return
   if(x.type==='text'){append(String(x.text||''));return}
   if(x.type==='image'||x.type==='attachment'){append('〔附件传输中〕');return}
   if(x.type==='hardBreak'){append('\n');return};for(const y of x.content||[])walk(y)
   if(['paragraph','heading','listItem','codeBlock','tableRow','taskItem','blockquote'].includes(x.type))append('\n')
  }
  walk(n.doc);if(out.length&&/[\uD800-\uDBFF]$/.test(out))out=out.slice(0,-1)
  return {Text:out.trim(),Truncated:cut}
 }
 function hintUI(s){
  const current=s===session&&s?.cfg.Local===api.vault()?s:null, items=current?.incomingHints||[],host=document.querySelector('#editor')?.parentElement
  let panel=document.getElementById('ink-sync-readonly-hint')
  if(!host||!items.length){panel?.remove();return}
  if(!panel){panel=el('aside');panel.id='ink-sync-readonly-hint';panel.setAttribute('aria-label','待传原件的只读正文先览');panel.style.cssText='margin:6px 8px;padding:8px 10px;background:var(--accent-soft,var(--paper,Canvas));color:var(--ink,CanvasText);border-radius:10px;max-height:min(29vh,220px);overflow:auto;overflow-wrap:anywhere;min-width:0;box-sizing:border-box';host.insertBefore(panel,document.querySelector('#editor'))}
  const key=json(items.map(h=>[h.Device,h.Item,h.Title,h.Text,h.Files,h.Verified,h.Size,h.Truncated]));if(panel._contents===key)return;const open=new Set([...panel.querySelectorAll('details[open]')].map(e=>e.dataset.k));panel._contents=key;panel.replaceChildren()
  for(const h of items){
   const details=el('details'),summary=el('summary',(h.Title||'无标题笔记')+' · 正文先览'),identity=h.Device+'/'+h.Item;details.dataset.k=identity
   const first=el('p',(h.Text||'').split('\n').find(x=>x.trim())?.slice(0,90)||'附件笔记'),meta=el('small','原件待就绪 · '+h.Files+' 个附件'+(h.Size?' · 已核验 '+Math.floor(100*h.Verified/h.Size)+'%':'')+' · 只读，不改动本机笔记'),body=el('p',h.Text)
   first.style.cssText='font-size:12px;margin:4px 0';meta.style.cssText='display:block;font-size:11px;opacity:.76';body.style.cssText='white-space:pre-wrap;line-height:1.5;margin:6px 0';details.append(summary,body);if(h.Truncated)details.append(el('small','较长正文先显示前段；原件就绪后可查看完整笔记。'))
   details.open=open.has(identity);panel.append(details,first,meta)
  }
 }
 async function stageTextHint(s,k,n,local,heads,row,refs,hash){
  const fresh=[...refs].filter(([id])=>!row?.files?.some(f=>f.ID===id));if(!fresh.length||heads.length>1||heads.some(h=>h.deleted)||s.cfg.ReadOnly||s.paused)return
  const size=fresh.reduce((v,[,f])=>v+(Number.isSafeInteger(f.attrs.size)&&f.attrs.size>0?f.attrs.size:0),0)
  if(size<1048576&&fresh.every(([id])=>!s.fileMeta?.get(id)||s.fileMeta.get(id).Size<1048576))return
  let verified=0,actual=0;for(const [id,ref] of fresh){const f=s.fileMeta?.get(id);actual+=f?.Size||Math.max(0,Number(ref.attrs.size)||0);if(f)for(const part of f.Parts)if(s.checks.has(part.sha256))verified+=part.size}
  const percent=actual?Math.floor(Math.min(actual,verified)*10/actual):0, now=Date.now(),key=hash+'|'+heads.map(h=>h.rev).join('-')+'|'+percent
  s.sentHints||=new Map();const prev=s.sentHints.get(k);if(prev&&(prev.key===key&&now-prev.at<3600000||now-prev.at<1500))return
  check(s,local);const txt=textForHint(n);if(!txt.Text&&!n.title)return
  const hint={Item:k,Title:String(n.title||'').slice(0,256),Base:heads.map(h=>h.rev),Files:fresh.length,Size:actual,Verified:Math.min(verified,actual),...txt}
  try{await call(s,'hint-stage',{Item:k,Hint:hint});s.sentHints.set(k,{key,at:now})}catch{/* Optional sidecars never block authoritative sync; back off. */s.sentHints.set(k,{key:'',at:now+45000})}
 }
 async function process(s,k,local,heads){
  const done32=await cf32.before(s,k,local,heads);if(done32!=null)return done32;
  const row=s.rows[k],head=heads[0],isGone=!local||!!local.trash
  const name=local?.title||row?.title||'笔记 '+k.slice(0,8)
  const n=isGone?null:inflate(project(local),row)
  const hash=await InkDirty35.hash(s,k,n,row,heads,x=>json({...x,updated:0}),fingerprint)
  const token=json([k,hash,row?.rev,heads.map(h=>h.rev)])
  let action=InkAsync31.check(s,k,token)
  const ask=(label,options,compare=false)=>warn(k,name+' · '+label,options.map(([text,a])=>({text,action:a,token})),compare?{id:n.id,token}:null)
  if(!s.cfg.ReadOnly&&local&&!local.trash&&row?.deleted&&heads.length===1&&head.rev===row.rev&&head.deleted){if(!action)action='local'}
  if(!head&&row?.rev)fail('远端缺少已确认的历史，已暂停。')
  if(!row&&!local&&head&&!head.deleted&&heads.length===1){
   await receive(s,k,head);return true
  }
  if(!row&&isGone&&!head)return true
  if(isGone&&heads.length===1&&head.deleted){
   if(row&&(!row.deleted||row.rev!==head.rev))await remember(s,k,{id:row.id,deleted:true,rev:head.rev})
   return true
  }
  if(row?.deleted&&isGone&&head?.rev===row.rev&&heads.length===1)return true
  if(row?.deleted&&head?.rev!==row.rev&&isGone&&heads.length===1&&!head?.deleted){
   if(action==='restore'||(local?.trash&&!s.cfg.ReadOnly&&head.parents?.includes(row.rev)))await receive(s,k,head,local);else ask('对端恢复了笔记，等待核对',[['恢复此版本','restore']])
   return true
  }
  const changed=hash!==row?.hash,remoteChanged=head?.rev!==row?.rev
  if(!isGone&&heads.length===1&&remoteChanged&&!head.deleted&&(changed||!row)){
   const remote=await read(s,k,head)
   if(await fingerprint(remote.n)===hash){
    await remember(s,k,{...row,id:n.id,folder:n.folder,rev:head.rev,hash,files:remote.files,deleted:false})
    return true
   }
  }
  if(heads.length>1||(!row&&head)||(!isGone&&row?.rev&&changed&&remoteChanged)||(isGone&&remoteChanged)||(head?.deleted&&changed&&!isGone&&!row?.deleted)){
   const options=[]
   if(isGone&&heads.length>1&&!s.cfg.ReadOnly){
    const live=heads.filter(h=>!h.deleted)
    if(!live.length)return true
    if(!row?.rev||row.deleted){
     if(action!=='restoreAll'){
      ask('首次核对发现多个版本，原条目尚未改动',[['恢复正文并保留其他版本副本','restoreAll']]);return true
     }
     const primary=live[0],{n:original,files}=await read(s,k,primary)
     for(const h of live.slice(1))await receive(s,k,h,null,true)
     check(s,local)
     if(!local&&api.notes().some(x=>x.id===original.id))fail('已出现同编号笔记，保留双方。')
     const {Rev}=await call(s,'commit',{Item:k,Parents:heads.map(h=>h.rev),Confirm:true,Body:{Note:original,Files:files}})
     await receive(s,k,{rev:Rev},local)
     return true
    }
    if(action!=='keepCopies'){
     ask('存在并发版本，请逐条核对',[['保留正文副本并确认原条目删除','keepCopies']]);return true
    }
    for(const h of heads)if(!h.deleted)await receive(s,k,h,null,true)
    check(s,local)
    if(api.notes().some(n=>!n.trash&&n.id===row?.id))fail('本机已恢复，取消删除。')
    const {Rev}=await call(s,'commit',{Item:k,Delete:true,Confirm:true,Parents:heads.map(h=>h.rev)})
    await remember(s,k,{id:row?.id,rev:Rev,deleted:true});return true
   }
   if(!isGone&&!s.cfg.ReadOnly)options.push(['保留本机及对端副本','both'],['选用本机版本','local'])
   if(heads.length===1&&!head.deleted)options.push(['采用远端版本','restore'])
   if(action==='restore'){await receive(s,k,head,local);return true}
   if(action==='merge'&&!isGone)return mergeDivergence(s,k,local,n,heads,token)
   if(!['both','local'].includes(action)){
    ask('版本冲突，双方内容均保留',options,!isGone&&heads.some(h=>!h.deleted));return true
   }
   if(action==='both'){
    for(const h of heads)if(!h.deleted&&h.rev!==row?.rev)await receive(s,k,h,null,true)
   }
  }else if(isGone){
   if(!row?.rev)return true
   if(action==='restore'){await receive(s,k,head,local);return true}
   if((action!=='delete'&&!(local?.trash&&heads.length===1&&head.rev===row.rev))||s.cfg.ReadOnly){
    ask('等待确认删除',s.cfg.ReadOnly?[['取消删除','restore']]:[['确认删除','delete'],['取消删除','restore']]);return true
   }
   check(s,local)
   if(!local&&api.notes().some(x=>x.id===row.id))fail('笔记已恢复，取消删除。')
   const {Rev}=await call(s,'commit',{Item:k,Delete:true,Confirm:true,Parents:[row.rev]})
   await remember(s,k,{id:row.id,rev:Rev,deleted:true});return true
  }else if(!changed&&remoteChanged){
   await receive(s,k,head,local);return true
  }else if(!changed){
   if(row.pending?.length)return download(s,k,local,row)
   return true
  }
  if(!n)return true
  if(s.cfg.ReadOnly){warn(k,name+' · 只读模式下保留本机修改');return true}
  const refs=assets(n)
  const removal=row?.deleted||row?.files?.some(f=>!refs.has(f.ID))
  if(removal&&!['replace','local','both'].includes(action)){
   if(action==='restore'){await receive(s,k,head,local);return true}
   ask(row.deleted?'等待确认恢复':'等待确认移除原件引用',[['确认本次更改','replace'],['撤销本机更改','restore']]);return true
  }
  await stageTextHint(s,k,n,local,heads,row,refs,hash)
  const files=await prepare(s,n,row)
  if(!files)return false
  check(s,local)
  const parents=['both','local'].includes(action)?heads.map(h=>h.rev):row?.rev?[row.rev]:[]
  const {Rev}=await call(s,'commit',{Item:k,Body:{Note:n,Files:files},Parents:parents,Confirm:!!action})
  await remember(s,k,{id:n.id,title:n.title,folder:n.folder,rev:Rev,hash,files,pending:row?.pending?.filter(p=>refs.has(p.node.attrs.assetId))||[]})
  if(files.some(f=>f.ID===s.upload?.file?.ID))s.upload=null
  return !row?.pending?.length&&!remoteChanged
 }
 async function round(cause33='manual'){
  if(busy){again=true;return}
  const s=session
  if(s&&s.cfg.Local!==api.vault()){await leave(s);return}
  if(!s||s.paused||s.pendingAdmin||s.disconnecting)return;if(InkSync28.waitMs(s,0)>0){schedule(0);return}
  if(s.fgChecking30){schedule(180);return}if(!api.ready()||hidden(s)){if(!hidden(s)&&!s.localSaving32){s.localSaving32=true;report('等待本机保存完成…');paint()}schedule(1300);return}s.localSaving32=false;const batch33=InkPulse33.take(s,cause33),wake32=s.wake32,seq32=InkLocal32.serial(api);
  busy=true;again=false
  // Bind each approval to one fresh scan. Taps arriving during a scan are
  // queued separately and must match both the local state and remote heads.
  InkBackupReconcileRequest30.begin(s);s.choice=s.nextChoice||InkAsync31.take(s);s.nextChoice=null
  let more=false,error='',kind='';const problem=e=>{if(e.kind==='attention'||kind!=='attention'&&e.kind!=='temporary')kind=e.kind||'other';else if(!kind)kind=e.kind}
  try{
   s.cloudScan33=true;s.cloudMedia33=false;s.partTotal=0;s.partDone=0;s.textTotal=0;s.textDone=0;s.heldMedia=new Set();s.heldUploads=new Set();s.heldDownloads=new Set();s.previewBudget=2;s.holdForLink=false
   if(api.mobilePolicy){
    s.linkPolicy=await api.mobilePolicy(s.cfg.Local);const l=s.linkPolicy
    if(!['wifi','wired','unmetered','offline'].includes(l.link)&&!l.mobileText){s.holdForLink=true;report('正文已保存到本机，正在等待允许的网络。');return}
   }
   report('正在核对逐设备清单…')
   const wantHints=s.cause33==='manual'&&(!s.lastHintPoll||Date.now()-s.lastHintPoll>30000)
   const auto35=['wake','idle','hub'].includes(s.cause33)&&!batch33;const scan=await call(s,'scan',wantHints?{WantHints:true}:auto35?{AutoCheck35:true}:{});if(scan.CooldownWait35>0)return;const {Heads={}}=scan;s.dirtyBatch35=batch33 instanceof Set&&scan.FastUnchanged32?batch33:null;s.indexDue35=!!scan.IndexPending35;InkDirectory32.align(s,Heads);controller31.snapshot(s,Heads);InkPulse33.heads(s,Heads);InkRealtime30.scan(s,Heads);InkBackupReconcileRequest30.observe(s,scan.BackupHeads30);s.remotePending29=Number(scan.PendingRemote)||0
   if(wantHints){s.lastHintPoll=Date.now();const fresh=(scan.Hints||[]).filter(h=>typeof h.Text==='string'&&typeof h.Title==='string'),seenHint=new Set(fresh.map(x=>x.Device+'/'+x.Item))
    s.incomingHints=scan.HintScanComplete?fresh:[...fresh,...(s.incomingHints||[]).filter(x=>!seenHint.has(x.Device+'/'+x.Item))].slice(0,48);s.ownHintIDs=scan.OwnHintIDs||[]}
   if(s.incomingHints)s.incomingHints=s.incomingHints.filter(h=>h.Until*1000>Date.now()&&json((Heads[h.Item]||[]).map(a=>a.rev))===json(h.Base||[]))
   hintUI(s);if(!again&&!warnings.length&&InkLocal32.clean(s,scan,api)){s.lastOK=Date.now();errors=0;report('本轮无新变更');return}
   s.currentHeads=Heads;await cf32.start(s)
   const local=new Map()
   for(const n of api.notes())local.set(await InkRead35.key(s,n.id,keyOf),structuredClone(n))
   if(wantHints&&!s.cfg.ReadOnly){for(const item of (s.ownHintIDs||[]).filter(id=>!local.has(id)||local.get(id).trash||s.rows[id]?.rev&&!(s.rows[id]?.pending||[]).length&&Heads[id]?.length===1&&Heads[id][0].rev===s.rows[id].rev&&local.get(id)?.title===s.rows[id].title).slice(0,3)){
    // Only clear absent/trash, or a fully reconciled local document with no outstanding body change.
    const ln=local.get(item),row=s.rows[item];if(ln&&!ln.trash&&(!row?.rev||await fingerprint(inflate(project(ln),row))!==row.hash))continue
    try{check(s,ln);await call(s,'hint-stage',{Item:item});s.sentHints?.delete(item)}catch{}
   }}
   const folders=new Map()
   for(const name of api.folders?.()||[])if(validFolder(name))folders.set(await logicalFolder(s.cfg.Vault,name),name)
   const allKeys=[...new Set([...Object.keys(Heads),...Object.keys(s.rows),...local.keys(),...folders.keys()])]
   const folder=k=>folders.has(k)||s.rows[k]?.kind==='folder'||Heads[k]?.[0]?.kind==='folder'
   const keys=allKeys.filter(k=>!folder(k)),folderKeys=allKeys.filter(folder).sort((a,b)=>Number(!!Heads[b]?.length)-Number(!!Heads[a]?.length)||((s.rows[b]?.name||folders.get(b)||'').split('/').length-(s.rows[a]?.name||folders.get(a)||'').split('/').length));s.textTotal=allKeys.length;s.textDone=0
   if(folderKeys.some(k=>local.has(k)))fail('文件夹编号冲突，已暂停。')
   const removals=keys.filter(k=>s.rows[k]?.rev&&!s.rows[k]?.deleted&&(!local.has(k)||local.get(k).trash))
   if(InkLocal32.gate(s,Heads,local,s.rows)){report(s.risk32);return}
   const heavy=k=>!!s.rows[k]?.pending?.length||JSON.stringify(local.get(k)?.doc||{}).includes('"assetId":"')
   keys.sort((x,y)=>Number(heavy(x))-Number(heavy(y)))
   warnings=[];s.budget=3
   const positions35=new Map(keys.map((k,i)=>[k,i]));InkRead35.start(s);for(const k of InkDirectory32.order(s,keys)){InkRead35.fill(s,keys,positions35.get(k),Heads,local,()=>session===s&&!hidden(s),readBody35);
    if(session!==s||s.paused)return
    try{
     const complete=await process(s,k,local.get(k),Heads[k]||[]);if(!complete)more=true;InkAsync31.worked(s,k,complete);InkDirectory32.done(s,k);s.textDone++
    }catch(e){
     if(session!==s)return;problem(e);error=e.message||'本轮尚未完成。';controller31.problem(s,e);if(InkSession31.closed(e)||InkSession31.stale(e)||s.paused)throw e
     if(/已暂停|库标识/.test(error))throw e
    }
   }
   for(const k of folderKeys){
    if(session!==s||s.paused)return
    try{await syncFolder(s,k,folders.get(k),Heads[k]||[]);InkAsync31.worked(s,k,true);s.textDone++}
    catch(e){if(session!==s)return;problem(e);error=e.message||'文件夹核对失败。';controller31.problem(s,e);if(InkSession31.closed(e)||InkSession31.stale(e)||s.paused)throw e;if(/已暂停|库标识/.test(error))throw e}
   }
   if(!error&&!more&&!again&&!warnings.length&&!s.risk32&&await cf32.lineage(s,Heads))more=true;
   if(!error&&!s.userHold){controller31.fresh(s);s.full31=false;s.rateLimited30=false;
    s.firstConfirmed=true;InkBackupReconcileRequest30.finish(api,s,()=>session===s&&!busy&&!error&&!again&&!more&&!warnings.length);if(InkRealtime30.reconciled(s,api,more,warnings,again)){s.stableSerial32=seq32===InkLocal32.serial(api)?seq32:null;s.lastOK=Date.now();s.full31=true;if(wake32||s.backoff32)await InkLocal32.finish(s,wake32)}errors=0
    InkCredentials29.confirmed(api,s);void InkBackup30.recover(api,s,scheduleSeries,schedule,()=>session);void queue(s)
    report(s.remotePending29?'其他设备有 '+s.remotePending29+' 项发布尚未完成；已核对部分可继续使用。':warnings.length?'有 '+warnings.length+' 项待核对，其他笔记继续同步。':s.heldMedia.size?'正文已核对 · '+s.heldMedia.size+' 个原件等待所选网络或手动下载':more?'正文已核对，正在处理原件或新版本…':'已完成本轮核对 · '+new Date().toLocaleTimeString())
   }
  }catch(e){if(session!==s)return;problem(e);error=e.message||'同步连接失败。';controller31.problem(s,e)}
  finally{
   InkRead35.stop(s);busy=false;if(session===s&&s.indexDue35&&!s.userHold&&!s.paused&&!more&&!again&&!error&&!document.hidden){s.indexDue35=false;void call(s,"index-flush35").catch(()=>{})}InkPulse33.finish(s,{error,more,again});InkAsync31.ended(s,error,warnings,session===s);s.choice=null
   if(s.paused||s.disconnecting||error)s.nextChoice=null
   if(session===s){
    if(s.stale31){paint();void controller31.refreshAfterStale(s);return}if(s.closed31){if(!controller31.afterClosed(s)){report(s.problem31);paint()}return}if(error&&kind==='network-policy'){s.holdForLink=true;report('正文已保存在本机，原件在队列中等待允许的网络。');error=''}
    if(error){
     if(!/编辑期间|正在保存/.test(error))errors++
     if(kind==='attention'||!['temporary','sync-timeout','native-busy'].includes(kind)&&errors>=4||/已暂停|库标识/.test(error))s.paused=true
     report(error+(s.paused?' 自动同步已暂停。':' 将自动重试。'))
    }
    InkSync28.retry(s,error?kind:'',errors);if(error)await InkLocal32.failed(s,kind).catch(()=>{});paint();schedule(error?Math.min(300000,1000*2**Math.min(errors,9)):more&&!s.heldMedia?.size?250:InkPulse33.cadence(s),error?'retry':more&&!s.heldMedia?.size?'continue':'idle')
   }
  }
 }
 async function waitNotice(s){
  if(!s||s!==session||s.paused||busy||s.pendingAdmin)return
  if(hidden(s)||Date.now()-s.scanned>30000){schedule(500);return}
  busy=true;again=false;s.watching31=true;s.watchAt31=Date.now();paint()
  let next=0
  try{
   const {Hub}=await call(s,'watch',{Item:s.cursor||''})
   if(s.cfg.Prefix&&view?.route)view.route.textContent=Hub?.Via==='lan'?'通知连接 · 局域网':'通知连接 · 服务地址'
   if(!Hub?.Cursor)throw Error('未获得服务变更标识。')
   if(Hub.Cursor!==s.cursor){s.cursor=Hub.Cursor;next=50}
  }catch(e){
   if(s!==session)return
   if(InkSession31.closed(e)||InkSession31.stale(e)){controller31.problem(s,e);report(s.problem31);if(s.stale31)void controller31.refreshAfterStale(s);return}if(e.kind==='attention'||/授权无效/.test(e.message)){s.paused=true;report(e.message);paint();return}
   next=2500
  }finally{
   busy=false;s.watching31=false;if(s===session)paint()
   if(s===session&&!s.paused&&!s.pendingAdmin){
    if(again||next)schedule(again?80:next)
    else timer=setTimeout(()=>waitNotice(s),250)
   }
  }
 }
 const el=(tag,text)=>{const x=document.createElement(tag);if(text)x.textContent=text;return x}
 function paint(){
  cloudPaint();if(!view)return
  view.renderDash?.();view.renderMedia();
  const {list,run,end,settings,identity}=view
  list.replaceChildren();const state31=controller31.model();end.disabled=!session||state31.loading;run.disabled=!session||state31.loading||busy&&!session?.watching31&&!session?.quiet33;run.setAttribute('aria-busy',String(state31.loading));InkAsync31.lockInfo(run,session&&run.disabled&&!state31.loading);InkAsync31.cause(run,session&&run.disabled&&!state31.loading?'正在同步中，本轮结束后可核对。':'');InkAsync31.cause(end,session&&end.disabled?'正在核对，稍后可断开。':'');
  settings.hidden=!!session&&!view.destination
   for(const b of settings.querySelectorAll('[data-step35]')){const keys=['backup','review','copy','switch'],pos=keys.indexOf(b.dataset.step35),st=session?.migration?.Stage;const active=st==='copied'?3:st==='reviewed'||st==='resumable'?2:session?.rollbackLocation?1:0;b.dataset.phase35=pos<active?'done':pos===active?'ready':'blocked';b.disabled=!!busy||pos>active}
  const c=session?.capability,ro=session?.cfg.ReadOnly
  view.capCard.hidden=!session||(!c&&!ro)
  const checks=c?[['远端读取与列举',c.Read&&c.Enumeration],['写入后读回原内容',c.Write&&c.Readback],['同版本同时写入仅有一方成功',c.StrongValidator&&c.ConditionalWrites]]:[]
  const capText=ro?(session.downgraded?'已降级为只读 · 不会上传、更改或删除笔记。':'只读预览 · 未执行写入检测。'):checks.map(([name,ok])=>(ok?'已验证：':'未验证：')+name).join('\n')
  if(view.capText.textContent!==capText)view.capText.textContent=capText
  view.background.hidden=!session||session.cfg.ReadOnly||(!session.background&&(session.paused||!['hub','s3','webdav','github','gitea','forgejo','sftp','onedrive','googledrive','dropbox'].includes(session.cfg.Provider)))
  view.background.textContent=session?.background?'停止本次后台同步':'允许本次会话后台同步'
  view.backgroundInfo.hidden=view.background.hidden
  const durableAllowed=!!session&&!session.paused&&!session.lanOnly&&(api.tree?session.background:!!api.pick)&&['webdav','s3','sftp','hub','gitea','github','forgejo',...(!api.tree?['folder']:[]),...(session?.cfg?.Token?.startsWith('local-oauth-')?(['onedrive','googledrive','dropbox']):[])].includes(session.cfg.Provider)
  view.coldPublish.hidden=!api.tree||!durableAllowed||!!session?.cfg.ResumeHandle||!!view.durableState?.PublishSaved
  view.resumeToggle.hidden=!durableAllowed||!!session?.cfg.ResumeHandle||!!view.durableState?.ResumeOnOpen
  view.durableEntry.hidden=!(api.tree||api.pick)||!view.durableState?.Enabled&&!durableAllowed
  view.durableToggle.hidden=!api.tree&&!view.durableState?.Enabled
  view.durableToggle.textContent=view.durableState?.Enabled?(api.tree?'关闭预取并清除本机凭据':'关闭自动连接并清除本机凭据'):'启用退出后的正文预取'
  view.durableInfo.textContent=view.durableState?.Attention?'后台预取已暂停，请重新核对授权。':view.durableState?.ResumeOnOpen?'已开启：打开此库时自动双向同步，退出后仅预取正文。':view.durableState?.Enabled?'后台仅预取正文，不提交退出前的旧草稿。系统通常每 15 分钟或更久安排一次。':'仅在本机加密保存这个连接；退出后由 Android 在联网时预取正文，不上传草稿。' 
  if(api.tree&&view.durableState?.PublishSaved&&!view.durableState.Attention)view.durableInfo.textContent='退出后可同步已保存、已有共同版本且不含附件的正文。遇到删除或冲突，留到打开应用再核对。'
  if(!api.tree)view.durableInfo.textContent=view.durableState?.Enabled?'打开此库时会恢复双向同步；彻底退出应用后不会继续传输。':'只保存到本机 Windows 凭据保护区；重新打开时会先验证对端。'
  view.localLink.hidden=view.background.hidden||!api.tree||session?.cfg.Provider!=='hub'||!session.cfg.Region||!!session.cfg.Prefix||!/^https:\/\/(?:10[.]|192[.]168[.]|172[.](?:1[6-9]|2[0-9]|3[01])[.])(?:[0-9]{1,3}[.]){1,2}[0-9]{1,3}(?::[0-9]+)?\/?$/.test(session.cfg.Endpoint)
  view.localCheck.disabled=!!session?.jobID
  if(!session||session.jobID)view.localCheck.checked=!!session?.lanOnly
  if(session?.paused&&session.background)void disable(session).catch(()=>{})
  view.seriesSummary.hidden=!session?.seriesStatus
  view.movedHint.hidden=!session?.migratedHere;view.seriesSummary.textContent=session?.seriesStatus||''
  view.seriesStop.hidden=!session?.series
  view.seriesStop.disabled=!!session?.series?.running
  view.route.hidden=!session?.cfg.Prefix||session?.cfg.Provider!=="hub"
  view.devices.hidden=!session||!!session.cfg.ResumeHandle||session.cfg.Provider!=='hub'||session.cfg.ReadOnly
  if(view.devices.hidden)view.deviceList.replaceChildren()
  view.revoke.hidden=!session?.grant
  view.revoke.textContent='撤销直连 '+(session?.grant?.Phone||'')
  view.connectButtons.hidden=!!session
  view.targetButtons.hidden=!session
  view.vaultField.hidden=!!session
  run.hidden=!!session?.cfg.ReadOnly
  let preview31=view.preview31;if(!preview31){preview31=document.createElement('section');preview31.className='s31-readonly-preview';list.closest('.s28-review')?.after(preview31);view.preview31=preview31}preview31.replaceChildren();preview31.hidden=!session?.preview?.length;if(!preview31.hidden)preview31.append(el('h4','只读恢复预览'));for(const d of session?.preview||[]){
   const row=el('p',d.title+' ')
   if(d.head&&!d.restored){
    const s=session,b=el('button',d.path?'恢复文件夹':'恢复为独立副本');b.type='button'
    b.onclick=e=>{if(e.isTrusted)void restoreOne(s,d)};row.append(b)
   }
   preview31.append(row)
  }
  run.textContent=state31.loading?'正在核对…':session?.closed31?'重新连接':session?.userHold?'继续同步':session?.paused?'确认并开始自动同步':'立即核对'
  identity.textContent=session?.device?'库 '+session.cfg.Vault+' · 本机 '+session.device+(session.cfg.ReadOnly?' · 只读':''):''
  const owner=session
  for(const w of InkAsync31.rows(owner,warnings)){
   const p=el('p',w.label+' ')
   if(w.compare){const link=el('button','比较与合并');link.type='button';link.onclick=e=>{if(e.isTrusted&&owner===session)void compareNote(owner,w).catch(e=>report(e.message||'暂时不能比较版本。'))};InkAsync31.row(owner,w,p,link,{});p.append(link)}
   for(const a of w.actions){
    const button=el('button',a.text);button.type='button'
    InkAsync31.row(owner,w,p,button,a)
    button.onclick=e=>{if(!e.isTrusted||!owner||session!==owner||button.disabled)return;void InkAsync31.enqueue(owner,w.k,a,a.text,paint,()=>{if(session!==owner)return;if(busy)again=true;else void round()},w).then(r=>{if(!r.ok&&session===owner)report(r.message)})}
    p.append(button)
   }
   list.append(p)
  }
 }
 function mount(root){
  if(!api.supported())return;if(InkPulse33.keep(view,root,api.vault()))return
  const box=el('section'),summary=el('h4','多端同步 · 独立库'),settings=el('div'),list=el('div'),message=el('p',status),identity=el('small')
  box.className='ink-unified ink-mobile-sync-card'
  box.style.cssText='padding:16px;display:grid;gap:10px;min-width:0;overflow-wrap:anywhere;border:1px solid color-mix(in srgb,currentColor 15%,transparent);border-radius:12px'
  message.setAttribute('role','status')
  const button=(parent,title,fn)=>{
   const b=el('button',title);b.type='button';b.className='neutral'
   b.onclick=async e=>{if(b.disabled||!e.isTrusted)return;try{if(view?.run===b){await fn();return}await InkAsync31.run(b,fn);if(view?.end===b&&!session)InkAsync31.toast('已停止并断开同步')}catch(err){report(err.message||'同步未完成。');InkAsync31.toast(err.message||'未完成，请重试。',true)}}
   parent.append(b);return b
  }
  const field=(label,type='text')=>{
   const l=el('label',label),x=el(type==='select'?'select':'input')
   if(type!=='select')x.type=type
   l.style.cssText='display:grid;gap:4px;margin:8px 0';x.style.cssText='width:100%;min-width:0;max-width:100%;box-sizing:border-box'
   x.autocomplete='off';l.append(x);settings.append(l);return x
  }
  settings.append(el('p','新建时请使用单独的空目录。加入前核对库编号。默认不保存密码和密钥。需要自动连接时，可在核验通过后选择仅在本机加密保存。'))
  const provider=field('存储通道','select')
  provider.add(new Option('WebDAV · HTTPS','webdav'))
  provider.add(new Option('砚记同步服务 · 变更通知','hub'))
  for(const name of ['GitHub','Gitea','Forgejo'])provider.add(new Option(name+' · 私有仓库',name.toLowerCase()))
  provider.add(new Option('Dropbox · 应用文件夹','dropbox'))
  provider.add(new Option('OneDrive · 应用文件夹','onedrive'))
  provider.add(new Option('Google Drive · 应用数据','googledrive'))
  provider.add(new Option('S3 / R2 · HTTPS','s3'))
  provider.add(new Option('SFTP · 已核对指纹的 SSH 服务','sftp'))
  if(api.tree)provider.add(new Option('安卓文档目录 · 只读预览','saf'))
  if(api.pick)provider.add(new Option('本地文件夹','folder'))
  const endpoint=field('独立目录地址'),pick=button(settings,'选择目录',async()=>{
   const p=provider.value,local=api.vault(),dest=await (api.tree||api.pick)()
   if(!dest||!box.isConnected||provider.value!==p||api.vault()!==local)return
   endpoint.value=dest
   if(p==='saf'){
    const r=await api.send({Provider:p,Local:local,Endpoint:dest,ReadOnly:true,Op:'saf-capability'})
    if(!box.isConnected||provider.value!==p||api.vault()!==local||endpoint.value!==dest)return
    if(!r.CanRead){endpoint.value='';fail(r.Error||'无法读取此目录，请重新选择。')}
    report(r.CanCreateFiles?'目录可读写文件，但未提供跨设备版本保护。已降级为只读核对，不会改动目录。':'目录可读。已选择只读核对，不会改动目录。')
   }
  })
  const certificate=field('固定 HTTPS 服务证书（可选，可信的 Base64 DER）')
  const prefix=field('桶内独立前缀（小写英文、数字、短横线）'),region=field('区域（R2 请填 auto）'),token=field('临时会话令牌（可选）','password')
  const user=field('用户名或 Access Key ID'),password=field('密码或 Secret Access Key','password'),vault=field('库编号（创建时可留空）')
  const sftpAuth=field('SSH 认证方式','select')
  sftpAuth.add(new Option('密码','password'));sftpAuth.add(new Option('本机私钥文件','key'))
  const privateFile=field('本机 SSH 私钥（仅用于本机签名）','file')
  let pem='',fileEpoch=0
  const resetPem=()=>{++fileEpoch;pem='';privateFile.value=''}
  privateFile.onchange=async()=>{
   const epoch=++fileEpoch;pem=''
   try{const f=privateFile.files?.[0];if(!f)return
    if(!f.size||f.size>65536)fail('请选择 64 KiB 以内的 SSH 私钥文件。')
    const v=await f.text()
    if(epoch!==fileEpoch||provider.value!=='sftp'||sftpAuth.value!=='key')return
    if(!/^-----BEGIN (?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----/.test(v))fail('文件不是支持的 SSH 私钥格式。')
    pem=v
   }catch{if(epoch===fileEpoch){resetPem();report('未能读取所选私钥。')}}
  }
  sftpAuth.onchange=()=>{resetPem();password.value=''
   if(provider.value==='sftp'&&sftpAuth.value==='key'){settings.insertBefore(privateFile.parentNode,password.parentNode);privateFile.parentNode.hidden=false}else{privateFile.parentNode.remove()}
   password.parentNode.firstChild.textContent=sftpAuth.value==='key'?'私钥口令（未加密时留空）':'密码或 Secret Access Key'
  }
  const key=field('端到端加密密钥（可选，64 位十六进制）','password')
  button(settings,'生成并显示新库密钥',()=>{
   if(!key.value)key.value=hex(crypto.getRandomValues(new Uint8Array(32)))
   key.type='text';report('请离线保管密钥，遗失后无法恢复。不加密时留空。')
  })
  const isCloud=p=>['googledrive','onedrive','dropbox'].includes(p)
  const callback=el('p','默认只在本次连接使用授权；如需在本机续期，请在登录前勾选。客户端回调地址：http://127.0.0.1:39877/inkstone/oauth。')
  const offlineLabel=el('label'),offline=el('input');offline.type='checkbox';offlineLabel.append(offline,document.createTextNode('允许此设备在授权到期时自动续期'));settings.append(offlineLabel)
  if(api.tree)button(settings,'清除此笔记库保存的配对授权',async()=>{if(!await confirm35('清除本机为此笔记库保存的设备令牌？如设备不再使用，也请在电脑端撤销授权。'))return;const r=await api.send({Op:'forget-hub-device',Confirm:true,Local:api.vault()});if(!r?.Stopped||r.Error)fail('未能清除本机设备授权。');forget();password.value='';report('已清除本机保存的配对授权。')})
  const clearCloud=button(settings,'清除此笔记库保存的网盘授权',async()=>{if((!api.pick&&!api.tree)||!await confirm35('清除此库保存在本机的网盘授权？其他设备及远端文件不会改动。'))return;const local=api.vault(),r=await api.send({Op:'forget-cloud-device',Confirm:true,Local:local});if(!r?.Stopped||r.Error)fail('尚未清除授权。');forget();token.value='';report('已清除此库在本机保存的网盘授权。')})
  let ticket
  const forget=()=>{
   const saved=ticket
   ticket=null
   if(saved)void api.send({...saved,Op:'logout'}).catch(()=>{})
  }
  const genRoot=button(settings,'为新库分配 Google 存储编号',async()=>{
   const saved=ticket,ns=endpoint.value.trim(),Local=api.vault()
   if(!saved||saved.Provider!=='googledrive'||!box.isConnected||saved.Local!==Local||saved.Endpoint!==ns||prefix.value.trim())fail('请先登录并留空存储编号；加入其他设备时请填该设备的编号。')
   genRoot.disabled=true
   try{const out=await api.send({...saved,Op:'allocate-google-root',Confirm:true})
    if(saved!==ticket||api.vault()!==Local||!box.isConnected||prefix.value.trim())return
    if(!/^[A-Za-z0-9_-]{8,100}$/.test(out.Generation||''))fail(out.Error||'无法分配存储编号。')
    prefix.value=out.Generation;report('存储编号已生成。另一端使用同一编号与库编号加入。')
   }finally{genRoot.disabled=false}
  })
  const browserInfo=callback.textContent
  const nativeGoogle=()=>api.tree&&provider.value==='googledrive'
  settings.append(callback)
  const login=button(settings,'用系统浏览器登录网盘',async()=>{
   const p=provider.value,ns=endpoint.value.trim(),id=user.value.trim(),Local=api.vault()
   if(busy||!isCloud(p)||(!nativeGoogle()&&!id)||!/^[a-z][a-z0-9-]{2,47}$/.test(ns))fail('请填写客户端编号和 3 至 48 位独立目录名，以小写字母开头。')
   login.disabled=true;forget();token.value=''
   report(nativeGoogle()?'请在系统授权页确认访问应用数据。':'请在系统浏览器完成授权。')
   try{
    const r=await api.send({Provider:p,Endpoint:ns,Op:'authorize',Local,User:id,Confirm:true,OfflineConsent:!!(api.pick||api.tree)&&offline.checked})
    if(!r.Access)fail(r.Error||'授权未完成。')
    if(Local!==api.vault()||!box.isConnected||p!==provider.value||ns!==endpoint.value.trim()||id!==user.value.trim()){
     await api.send({Provider:p,Endpoint:ns,Op:'logout',Local,Token:r.Access})
     return
    }
    ticket={Provider:p,Endpoint:ns,Local,Token:r.Access}
    token.value=r.Access
    report(r.OfflineEnabled?'网盘已授权，本机可自动续期。核验后可另选自动连接。':offline.checked?'本次登录成功，但服务未授予自动续期；本次连接仍可使用。':'网盘已临时授权。请核对目录和库编号。')
   }finally{login.disabled=false}
  })
  user.oninput=()=>{if(isCloud(provider.value)){forget();token.value=''}}
  endpoint.oninput=()=>{forget();token.value=password.value=key.value='';key.type='password';resetPem()}
  provider.onchange=()=>{
   forget();key.value='';key.type='password'
   certificate.value='';certificate.parentNode.hidden=!['webdav','s3'].includes(provider.value)
   const cloud=isCloud(provider.value)
   callback.hidden=login.hidden=!cloud;offlineLabel.hidden=!cloud||!(api.pick||api.tree);clearCloud.hidden=!cloud||!(api.pick||api.tree);offline.checked=false
   callback.textContent=nativeGoogle()?'使用 Google Play 服务，只访问砚记专用应用数据。可选在本机记住本次选择的账号；若系统要求再次确认，请回到前台授权。':browserInfo
   login.textContent=nativeGoogle()?'使用 Google 登录':'用系统浏览器登录网盘'
   user.parentNode.firstChild.textContent=cloud?'OAuth 客户端编号':'用户名或 Access Key ID'
   const folder=['saf','folder'].includes(provider.value)
   for(const x of [prefix,region,token]){x.parentNode.hidden=provider.value!=='s3';x.value=''}
   const git=['github','gitea','forgejo'].includes(provider.value)
   const hub=provider.value==='hub'
   const sftp=provider.value==='sftp'
   resetPem();sftpAuth.value='password';sftpAuth.parentNode.hidden=!sftp;privateFile.parentNode.remove()
   genRoot.hidden=provider.value!=='googledrive';prefix.parentNode.hidden=!hub&&provider.value!=='s3'&&genRoot.hidden
   prefix.parentNode.firstChild.textContent=provider.value==='googledrive'?'Google 存储编号（新库可分配，另一端填写同一编号）':hub?'优先使用局域网（可选，同一服务的内网 IP:端口）':'桶内独立前缀（小写英文、数字、短横线）'
   region.parentNode.hidden=!(git&&provider.value!=='github')&&!hub&&!sftp&&provider.value!=='s3'
   region.parentNode.firstChild.textContent=hub||git?'指定服务证书（可选，可信的 Base64 DER）':sftp?'SSH 主机指纹（从可信渠道核对 SHA256:…）':'区域（R2 请填 auto）'
   endpoint.parentNode.firstChild.textContent=cloud?'应用内独立目录名（小写字母、数字和短横线）':git?'私有仓库 HTTPS 地址（所有者/仓库，已初始化默认分支）':hub?'砚记服务 HTTPS 地址':sftp?'SFTP 地址（sftp://主机/独立目录）':provider.value==='s3'?'存储桶 HTTPS 地址':'独立目录地址'
   endpoint.readOnly=folder;endpoint.value='';pick.hidden=!folder
   user.parentNode.hidden=password.parentNode.hidden=folder
   password.parentNode.hidden=folder||cloud
   user.parentNode.hidden=folder||git||hub||!!nativeGoogle()
   password.parentNode.firstChild.textContent=git?'仅此仓库的访问令牌':hub?'设备访问令牌':'密码或 Secret Access Key'
   user.value=password.value=''
  }
  provider.onchange()
  let backup28=null;const target=()=>backup28?.is()?backup28.read():({...(provider.value==='sftp'&&sftpAuth.value==='key'?{SFTPKey:pem||fail('请选择并等待本机私钥读取完成。')} : {}),Certificate:certificate.value.trim(),Provider:provider.value,Endpoint:endpoint.value.trim(),Prefix:prefix.value.trim(),Region:region.value.trim(),Token:token.value,User:user.value,Password:password.value,Key:key.value})
  const setup=async op=>{
   if(isCloud(provider.value)&&!token.value)fail('请先登录网盘。')
   if(provider.value==='googledrive'&&op!=='view'&&!/^[A-Za-z0-9_-]{8,100}$/.test(prefix.value.trim()))fail('请先分配新库的存储编号，或输入另一端指定的编号。')
   // SFTP writes require a verified hardlink-backed generation store; native code refuses incompatible servers.
   if(provider.value==='saf'&&op==='create')fail('所选文档目录不提供安全的并发写入，无法在这里新建同步库。可只读加入现有库，或选择 WebDAV、S3 等双向通道。')
   if(provider.value==='saf'&&op==='join')op='view'
   if(!endpoint.value.trim())fail('请先指定独立目录。')
   if(op==='create'&&!vault.value)vault.value=crypto.randomUUID()
   if(!vault.value)fail('请填写另一端显示的库编号。')
   if(peer||live)await dismiss()
   const cfg={...target(),Vault:vault.value.trim(),ReadOnly:op==='view'}
   key.type='password'
   await InkCredentials29.prepare(api,cfg,op);await start(cfg,op==='view'?'join':op)
   resetPem();ticket=null;token.value=key.value=password.value=''
  }
  const connectButtons=el('div'),targetButtons=el('div')
  settings.append(connectButtons,targetButtons)
  button(connectButtons,'新建独立库',()=>setup('create'))
  button(connectButtons,'加入已有库',()=>setup('join'))
  button(connectButtons,'只读核对与恢复预览',()=>setup('view'))
  const profiles=el('details'),profileBody=el('div'),chooseSaved=el('select'),profileName=el('input'),transferText=el('textarea'),hint=el('small')
  profiles.append(el('summary','本库连接配置'),profileBody)
  chooseSaved.setAttribute('aria-label','已保存的连接配置');profileName.setAttribute('aria-label','配置名称');profileName.placeholder='例如：实验室 R2';profileName.maxLength=48
  transferText.setAttribute('aria-label','非敏感配置文本');transferText.rows=4;transferText.autocomplete='off'
  for(const input of [chooseSaved,profileName,transferText]){input.style.cssText='display:block;box-sizing:border-box;width:100%;margin:6px 0;min-width:0'}
  hint.textContent='仅存连接位置，不存账号、令牌或内容密钥。切换配置只填表；不会启动同步、迁移资料或访问网络。'
  profileBody.append(hint,chooseSaved,profileName)
  const transferHelp=el('p','跨设备文本仅含服务商、库编号和公开服务主机。目录、证书、前缀及凭据须在接收设备核对填写。请勿在任何名称或地址中填写密码。')
  const group=el('div')
  const mounts=()=>{if(session||busy||!box.isConnected)fail('请先断开当前同步再管理连接配置。');return api.vault()}
  const refreshProfiles=async(wanted='')=>{
   const local=api.vault(),entries=await readProfiles(local);if(local!==api.vault()||!box.isConnected)return
   chooseSaved.replaceChildren(new Option('选择已保存配置',''));for(const r of entries)chooseSaved.add(new Option(r.label,r.id));chooseSaved.value=entries.some(x=>x.id===wanted)?wanted:''
  }
  const picked=async()=>{const local=mounts(),id=chooseSaved.value,r=(await readProfiles(local)).find(x=>x.id===id);if(!r||local!==mounts())fail('请选择本库已有的配置。');return r}
  const capture=()=>cleanProfile({provider:provider.value,endpoint:endpoint.value.trim(),region:region.value.trim(),prefix:prefix.value.trim(),vault:vault.value.trim()},false)
  function fillProfile(data){mounts();if(!Array.from(provider.options).some(o=>o.value===data.provider))fail('此设备不支持该通道。');provider.value=data.provider;provider.onchange();key.type='password';key.value=token.value=password.value=user.value=certificate.value='';vault.value=data.vault;endpoint.value=data.endpoint;prefix.value=data.prefix||'';region.value=data.region||'';settings.dispatchEvent(new CustomEvent('ink33-fill'))}
  profiles.ontoggle=()=>{if(profiles.open)void refreshProfiles(chooseSaved.value).catch(()=>report('无法读取本机连接配置。'))}
  button(profileBody,'另存为新配置',async()=>{const local=mounts(),label=profileName.value.trim();if(!label||label.length>48||/[\x00-\x1f\x7f]/.test(label))fail('请填写 1–48 个字的配置名称。');const data=capture();const id=crypto.randomUUID();await mutateProfiles(local,rows=>{if(rows.length>=64)fail('每个本机库最多保存 64 个连接位置。');if(rows.some(r=>r.label===label))fail('名称已存在，请换一个名称。');return [...rows,{id,label,data}]});if(local!==api.vault()||!box.isConnected)return;await refreshProfiles(id);report('已保存非敏感连接位置；没有保存凭据。')})
  button(profileBody,'载入配置',async()=>{const r=await picked();fillProfile(cleanProfile(r.data,false));profileName.value=r.label;transferText.value='';report('已填入连接位置。请核对服务、凭据和库编号后再加入。')})
  button(profileBody,'移除此配置',async()=>{const local=mounts(),r=await picked();if(local!==mounts()||!await confirm35('仅移除本机保存的连接位置「'+r.label+'」？不会删除远端数据。'))return;await mutateProfiles(local,rows=>rows.filter(x=>x.id!==r.id));if(local===api.vault()&&box.isConnected){await refreshProfiles();report('该连接位置已从本机移除。')}})
  profileBody.append(transferHelp,transferText,group)
  button(group,'导出非敏感配置文本',()=>{mounts();const {provider:p,endpoint:e,vault:v}=cleanProfile(capture(),true);transferText.value=JSON.stringify({format:'inkstone-connection',version:1,provider:p,endpoint:e,vault:v},null,2);transferText.select();report('已生成可复制的配置文本。没有导出凭据、文件路径或存储前缀。')})
  button(group,'预填导入配置',()=>{mounts();if(transferText.value.length>4096)fail('配置文本过大。');let raw;try{raw=JSON.parse(transferText.value)}catch{fail('配置不是有效的 JSON 文本。')}if(!raw||raw.format!=='inkstone-connection'||raw.version!==1||Object.keys(raw).some(k=>!['format','version','provider','endpoint','vault'].includes(k)))fail('配置版本或字段不受支持。');const d=cleanProfile(raw,true);if(raw.endpoint!==d.endpoint)fail('跨设备配置仅接受公开主机，不接受路径、账号或密钥。');fillProfile(d);report('已预填公开配置。请独立核对服务主机，在本机选择目录并授权；尚未保存或连接。')})
  settings.append(profiles)

  const actions=el('div')
  const deviceList=el('div')
  async function manage(op='grants',item=''){
   const s=session
   if(!s||s.cfg.Provider!=='hub'||s.cfg.ReadOnly||s.pendingAdmin)return
   s.pendingAdmin=true;clearTimeout(timer)
   try{
    for(let i=0;busy&&i<60;i++)await new Promise(resolve=>setTimeout(resolve,100))
    if(busy||s!==session)fail('请等待本轮同步结束。')
    clearTimeout(timer)
    const {Hub}=await call(s,op,{Item:item,Confirm:true})
    if(s!==session||!box.isConnected)return
    deviceList.replaceChildren()
    if(Hub.Secret){
     const once=el('input');once.type='password';once.readOnly=true;once.value=Hub.Secret
     once.setAttribute('aria-label','一次性显示的设备令牌')
     deviceList.append(el('p','仅交给这台设备。请通过可信渠道单独传递，关闭后无法再次查看。'),once)
     button(deviceList,'显示或隐藏令牌',()=>{once.type=once.type==='password'?'text':'password'})
     button(deviceList,'清除令牌显示',()=>{once.value='';once.remove()})
    }
    for(const g of Hub.Grants||[]){
     const row=el('p',(g.Owner?'管理端 · ':'设备 · ')+(g.Device||'待首次提交')+' · '+g.ID.slice(0,10)+(g.Revoked?' · 已撤销':''))
     deviceList.append(row)
     if(!g.Owner&&g.Revoked)button(row,'重新签发令牌',()=>{
      row.querySelector('button')?.remove()
      button(row,'确认重新授权此设备',()=>manage('reissue',g.ID))
     })
     if(!g.Owner&&!g.Revoked)button(row,'撤销设备',async()=>{
      row.querySelector('button')?.remove()
      button(row,'确认撤销此设备',()=>manage('revoke',g.ID))
     })
    }
    button(deviceList,'签发新设备令牌',()=>manage('issue'))
    if(op==='revoke')report('访问令牌已撤销。已下载的副本仍保留，需要时请换钥迁移。')
   }finally{s.pendingAdmin=false;if(session===s)schedule(800)}
  }
  const capSelect=el('select'),thumbToggle=el('input'),cacheStatus=el('small')
  thumbToggle.type='checkbox';for(const n of [64,128,256,512])capSelect.add(new Option(n+' MiB',String(n)))
  const media=el('details'),mediaHead=el('summary','附件与移动网络'),mediaMode=el('select'),optCell=el('input'),optOriginal=el('input'),mediaStatus=el('small'),mediaList=el('div')
  media.append(mediaHead);media.hidden=true;mediaMode.setAttribute('aria-label','原件下载策略')
  for(const [key,title] of [['smart','智能按需下载'],['wifi','仅 Wi-Fi 或有线网络'],['all','全部下载'],['manual','仅手动下载']])mediaMode.add(new Option(title,key))
  const mr=(title,node)=>{const l=el('label',title);l.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:10px;margin:8px 0';l.append(node);media.append(l)}
  optCell.type=optOriginal.type='checkbox';mr('原件下载',mediaMode);mr('移动数据同步正文',optCell);mr('移动数据传输大原件',optOriginal);mr('移动数据加载缩略图',thumbToggle);mr('下载临时缓存上限',capSelect)
  button(media,'清理下载缓存',async()=>{const s=session;if(!s||s.cfg.Local!==api.vault())return;if(busy)fail('本轮传输还未结束，请稍后重试。');const left=await staging(s,'trim');if(s!==session)return;freePreviews(s);cacheStatus.textContent='临时缓存已清理（剩余 '+Math.ceil(left/MB)+' MiB）。本机笔记、附件原件和待上传数据均未删除。';paint()})
  cacheStatus.textContent='缓存仅包含可重新下载的临时分块与缩略图；不含本机唯一原件。';media.append(cacheStatus)
  mediaStatus.setAttribute('role','status');media.append(mediaStatus,mediaList)
  const saveMedia=async()=>{
   const s=session;if(!s?.scope||s.cfg.Local!==api.vault()||!api.mobilePolicy)return
   const out=await api.mobilePolicy(s.cfg.Local,{mode:mediaMode.value,mobileText:optCell.checked,mobileOriginals:optOriginal.checked,mobileThumbs:thumbToggle.checked,cacheMiB:Number(capSelect.value)})
   if(s!==session||s.cfg.Local!==api.vault())return
   const oldCap=s.linkPolicy?.cacheMiB||128;s.linkPolicy=out;if(out.cacheMiB<oldCap)await staging(s,'limit');schedule(60);paint()
  }
  for(const ctl of [mediaMode,optCell,optOriginal,thumbToggle,capSelect])ctl.onchange=e=>{if(e.isTrusted)void saveMedia().catch(e=>report(e.message))}
  const renderMedia=()=>{
   const s=session,p=s?.linkPolicy;media.hidden=!api.mobilePolicy||!p;if(media.hidden)return
   mediaMode.value=p.mode;optCell.checked=p.mobileText;optOriginal.checked=p.mobileOriginals;thumbToggle.checked=p.mobileThumbs;capSelect.value=String(p.cacheMiB||128)
   mediaStatus.textContent=p.link==='offline'?'当前未联网，原件留在队列中。':p.mode==='smart'?'优先正文；使用移动数据时按需读取大原件。':'原件策略仅影响传输，不会移除笔记中的附件。'
   if(!media.open)return
   const keep=document.activeElement?.getAttribute('data-media-focus');mediaList.replaceChildren()
   const tracked=new Map()
   for(const row of Object.values(s.rows||{})){for(const p of row.pending||[]){const id=p.node?.attrs?.assetId;if(!id||tracked.has(id))continue;const f=row.files?.find(x=>x.ID===id);if(f)tracked.set(id,{name:mediaName(f,p.node.attrs),size:f.Size})}}
   for(const id of s.pins||[])if(!tracked.has(id))tracked.set(id,{name:'已标记的原件 '+id.slice(0,8),size:0})
   const entries=[...tracked];let count=0
   for(const [id,a] of entries.slice(s.mediaPage||0,(s.mediaPage||0)+12)){
    const line=el('div'),label=el('span',a.name);line.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0';const u=s.previewURLs?.get(id);if(u){const im=el('img');im.src=u;im.alt='附件缩略图';im.decoding='async';im.style.cssText='width:54px;height:38px;object-fit:contain;border-radius:6px';line.append(im)}line.append(label)
    if(!s.pins?.has(id)){const once=button(line,'本次下载',()=>{s.requests.add(id);schedule(40);report('已加入下载队列，仍遵守移动数据限制。')});once.setAttribute('data-media-focus','read-'+id)}
    const toggle=button(line,s.pins?.has(id)?'取消离线标记':'始终离线可用',async()=>{
      if(s!==session||s.cfg.Local!==api.vault())return;const next=new Set(s.pins);if(next.has(id))next.delete(id);else next.add(id)
      await store(s.scope+':offline-pins-v1',[...next]);if(s!==session)return;s.pins=next;schedule(40);paint()
    });toggle.setAttribute('data-media-focus','pin-'+id);mediaList.append(line);count++
   }
   if(s.mediaPage>0)button(mediaList,'上一页',()=>{s.mediaPage=Math.max(0,s.mediaPage-12);paint()})
   if((s.mediaPage||0)+count<entries.length)button(mediaList,'下一页',()=>{s.mediaPage=(s.mediaPage||0)+12;paint()})
   if(keep&&mediaList.contains(document.activeElement)===false){const target=[...mediaList.querySelectorAll('[data-media-focus]')].find(x=>x.dataset.mediaFocus===keep);if(target)target.focus({preventScroll:true})}
  }
  media.ontoggle=()=>{if(media.open)renderMedia()}


  const durableEntry=el('div'),durableInfo=el('small')
  durableEntry.style.cssText='padding:9px 12px;border-radius:10px;background:var(--accent-soft,transparent);min-width:0'
  const durableToggle=button(durableEntry,'启用退出后的正文预取',async()=>{
   if(!view||!(api.tree||api.pick))return
   const local=api.vault(),on=!!view.durableState?.Enabled,s=session
   if(!on&&(!s?.background||s.paused||s.cfg.Local!==local||s.lanOnly))fail('请先启用此次连接的后台同步。')
   const r=await api.send(on?{Local:local,Op:'persistent-stop',Confirm:true}:{...s.cfg,Op:'persistent-start',Confirm:true,JobID:s.jobID})
   if(!r||r.Error||on&&!r.Stopped||!on&&!r.Enabled)fail(r?.Error||'后台设置未完成。')
   if(view?.durableEntry!==durableEntry||api.vault()!==local)return
   if(on&&s?.cfg.ResumeHandle){s.paused=true;await logout(s);stop()}
   await refreshDurable()
  })
  const resumeToggle=button(durableEntry,'打开此库时自动恢复双向同步',async()=>{
   const s=session,local=api.vault()
   if(!s||(api.tree&&!s.background)||s.paused||s.lanOnly||s.cfg.Local!==local||s.cfg.ResumeHandle)fail('请先用已验证的连接完成一次双向同步。')
   if(!await confirm35('在此设备加密记住当前专用连接？以后打开这个笔记库时，先核验对端，再自动同步本机已保存的改动。'+(api.tree?'应用退出时只预取正文，不会发布旧草稿。':'彻底退出应用后不会继续传输。')))return
   const r=await call(s,'persistent-start',{Confirm:true,ResumeOnOpen:true,JobID:s.jobID})
   if(!r.Enabled)fail('未保存自动重连授权。')
   await refreshDurable()
  })
  const coldPublish=button(durableEntry,'退出后也同步已保存的正文',async()=>{
   const s=session;if(!api.tree||!s?.background||s.paused||s.lanOnly||s.cfg.ResumeHandle||s.cfg.Local!==api.vault()||!s.device||!s.scope)fail('请使用当前已验证连接启用后台同步。')
   if(!await confirm35('',true)||session!==s||!s.background||s.paused||s.cfg.Local!==api.vault())return
   const r=await call(s,'persistent-start',{Confirm:true,ResumeOnOpen:true,PublishSaved:true,Scope:s.scope,Device:s.device,JobID:s.jobID});if(!r.Enabled)fail('尚未保存后台写入授权。')
   await refreshDurable()
  })
  durableEntry.append(durableInfo)
  const refreshDurable=async()=>{
   const local=api.vault();if(!(api.tree||api.pick)||!local)return
   const r=await api.send({Local:local,Op:'persistent-state'})
   if(view?.durableEntry!==durableEntry||api.vault()!==local||r?.Error)return
   view.durableState=r;paint()
  }
  const background=button(actions,'允许本次会话后台同步',toggle)
  const backgroundInfo=el('p',api.tree?'仅限本次会话。退到后台后按系统调度预取正文，并提交已同步纯文字笔记的保存内容。删除、冲突和附件回到前台处理。退出应用后需重新授权。':'仅限本次会话。允许窗口最小化时继续自动核对和同步。')
  const localLink=el('label'),localCheck=el('input')
  localCheck.type='checkbox';localLink.append(localCheck,' 仅用本地网络接收与发送后台正文，允许 Wi-Fi 或有线网络未联网。仅连接指定内网地址，核对服务证书。')
  actions.append(backgroundInfo,localLink)
  const devices=button(actions,'管理服务设备',()=>manage())
  const run=button(actions,'立即核对',async()=>{await controller31.run()})
  const clearFields=()=>{if(backup28?.is()){backup28.wipe();return}forget();for(const x of [user,password,key,endpoint,token,prefix,region,certificate])x.value='';key.type='password'}
  const revokeNow=async()=>{
   if(!session?.grant)return
   if(busy)fail('请等待本轮操作结束再撤销。')
   await sendPair('stop',session.grant)
   delete session.grant;report('已撤销本次局域网授权。');paint()
  }
  const revoke=button(actions,'撤销直连',revokeNow)
  const end=button(actions,'已由连接菜单接管',()=>{})
 targetButtons.append(el('p','请为每一份备份或迁移选择新的空目录。只复制已提交的版本。加密源须填写目标密钥。迁移换钥后请在服务端撤销旧设备权限，旧密钥仍可读取原库。'))
  for(const [op,title] of [['backup','创建只读备份']]){
   InkBackup30.action(button(targetButtons,title,async()=>{
    const s=session;if(s?.series?.sealed30&&op==='backup'){await InkBackup30.force(api,s,scheduleSeries,schedule,()=>session);return}const owner28=backup28,mark28=owner28?.stamp(),dest=target();if(!dest.Endpoint)fail('请填写或选择目标目录。')
    const moving=op!=='backup'
    if(moving&&(peer||live))fail('请先结束配对，再迁移。')
    if(!await confirm35(title+'？请核对独立的空目录 '+safePlace35(dest.Endpoint)+' / '+dest.Prefix+(moving?'。迁移前将停止本次后台同步，成功后停止原库定期备份。请先确认其他设备已停止写入。':'')))return
    await InkSync28.idle28(s,()=>session,()=>busy,()=>clearTimeout(timer),()=>schedule(800),()=>owner28?.usable()&&owner28.stamp()===mark28);await replicate(s,op,dest);if(owner28?.usable()&&owner28.stamp()===mark28)owner28.wipe();paint()
   }),'now',()=>session)
  }
  const wizard=el('details'),guide=el('div'),moveState=el('p');wizard.append(el('summary','更换同步服务 / 换钥迁移'),guide)
  guide.append(el('p','准备切换时将停止旧连接的会话后台任务。先选独立备份位置保存恢复点，再选择空的新服务。旧服务的数据不删除；切换前请先保存其他设备正在编辑的笔记。'),moveState);targetButtons.append(wizard)
  function releaseMigration(s){
   if(!s?.migrationHold)return
   if(s.migrationInFlight){s.migrationHold.release=true;return}
   const hold=s.migrationHold;delete s.migrationHold
   if(s!==session||s.migratedHere||['late-source','stale-copy','switched'].includes(s.migration?.Stage))return
   s.paused=hold.paused;if(!s.paused)schedule(500)
  }
  async function migration(stage){
   const s=session,d=target()
   if(!s||busy||s.disconnecting||s.leaving||s.cfg.ReadOnly||s.grant||peer||live)fail('请先结束本轮操作和设备配对，再通过可写的主连接迁移。')
   if(s.cfg.ResumeHandle)fail('迁移需要重新手动核对服务凭据。请先断开自动连接后再进入。')
   if(!d.Endpoint)fail('请选择独立目标位置。')
   if(isCloud(d.Provider)&&(!ticket||ticket.Provider!==d.Provider||ticket.Endpoint!==d.Endpoint||ticket.Local!==s.cfg.Local||ticket.Token!==d.Token))fail('请为这个目标目录重新登录网盘。')
   if(d.Provider==='googledrive'&&stage!=='backup'&&!/^[A-Za-z0-9_-]{8,100}$/.test(d.Prefix))fail('请先分配新库的 Google 存储编号。')
   const labels={backup:'在当前选中的独立备份位置创建恢复点？',copy:'复制并逐项校验所有已提交的历史和原件？此步不会切换服务。',switch:'将此设备切换到已校验的新服务？旧服务标为只读并保留数据。请确保其他设备已保存并停止编辑；它们需要重新选择新服务。本机原自动连接授权将清除。'}
   let place=d.Endpoint;try{const u=new URL(d.Endpoint);place=u.protocol+'//'+u.host+u.pathname}catch{};if(d.Prefix)place+=' / '+d.Prefix
   if(labels[stage]&&!await confirm35(labels[stage]+'\n目标：'+place.slice(0,220)))return
   const oldPaused=s.paused,local=s.cfg.Local
   if(stage==='backup'&&!s.migrationHold)s.migrationHold={paused:oldPaused}
   s.paused=true;s.migrationInFlight=true;busy=true
   let switched=false,stageError=false;clearTimeout(timer)
   moveState.textContent=({backup:'正在建立独立恢复点并校验原件…',review:'正在只读核对目标位置…',copy:'正在复制历史与原件，逐项核验；尚未切换。',switch:'正在最终核对恢复点、新目标及旧服务版本。请勿重复提交。'})[stage]||''
   try{
    if(stage!=='review'&&s.background)await disable(s)
    if(stage==='backup'){
     const result=await call(s,'backup',{Item:'generation',Target:d,Confirm:true});if(!result.Generation)fail('没有收到已校验的恢复点。')
     await recordGeneration(local,s.cfg.Vault,d,result.Generation);s.migration=null;s.rollbackLocation=d
     moveState.textContent='恢复点 '+result.Generation+' 已核验。请把上方位置改为独立的新服务，然后核对差异。'
    }else{
     const op='migration-'+stage,id=s.migration?.ID||'';if(stage!=='review'&&!id)fail('请先核对新服务。')
     const r=await call(s,op,{Target:d,ReviewID:id,Confirm:true,...(stage==='switch'?{Rollback:s.rollbackLocation}: {})});if(!r.Migration)fail('未取得迁移核验结果。');const info=r.Migration;s.migration=info
     if(info.Stage==='stale-copy'||info.Stage==='late-source'){s.paused=true;moveState.textContent='旧服务出现迟到的修改。新旧数据都已保留，不自动切换；请只读核对并为最新内容重新创建备份。';return}
     if(info.Stage==='reviewed')moveState.textContent='目标为空 · '+info.Items+' 项 · '+info.Versions+' 个历史版本 · 原件约 '+(info.OriginalBytes/1048576).toFixed(1)+' MiB。已有独立恢复点；此时尚未写入目标。'
     else if(info.Stage==='resumable')moveState.textContent='已识别本机上次中断的迁移。只会续传此恢复点缺少的对象；已有内容核对后跳过。'
     else if(info.Stage==='copied')moveState.textContent='目标已核验。旧服务还在使用；保存并停止其他设备的编辑后，再确认切换。'
     else if(info.Stage==='switched'){switched=true;cancelSeries(s,'已迁移，旧位置的独立备份保留。');moveState.textContent='原服务已标记为只读，正在连接新服务。'}
     else fail('未识别的迁移状态。')
    }
   }catch(err){stageError=true;moveState.textContent=err.message||'这一步没有完成，可在此重试。';throw err}
   finally{busy=false;s.migrationInFlight=false;if(session===s){s.paused=switched||!!s.migrationHold||['late-source','stale-copy'].includes(s.migration?.Stage)?true:oldPaused
    if((stageError&&stage==='backup')||s.migrationHold?.release)releaseMigration(s);paint();if(!s.paused)schedule(500)}}
   if(switched&&s===session&&api.vault()===local){
    // Explicit switch retires this vault's old native authority. Never automatically
    // grant durable storage of the new credentials; let the owner opt in separately.
    try{const x=await api.send({Local:local,Op:'persistent-state'});if(x?.Enabled){const c=await api.send({Local:local,Op:'persistent-stop',Confirm:true});if(!c?.Stopped)fail('旧服务已切换为只读，但本机旧授权尚未清除。请手动清除后再加入新服务。')}}
    catch(e){report(e.message||'旧授权未确认清除，请手动检查。');return}
    if(session!==s||api.vault()!==local)return
    await logout(s);if(session!==s||api.vault()!==local)return
    const previousRows=structuredClone(s.rows),newCfg={...d,Vault:s.cfg.Vault,ReadOnly:false}
    // The newly authorized target may be a distinct native ticket. The form no longer owns it;
    // clearing the form MUST NOT log the new primary out while we're joining it.
    const inherited=isCloud(d.Provider)&&ticket?.Local===local&&ticket.Token===d.Token?ticket:null
    if(inherited)ticket=null;stop();clearFields();if(view)view.destination=false
    try{await start(newCfg,'join',previousRows);if(session&&!session.cfg.ReadOnly&&api.vault()===local){session.migratedHere=true;session.paused=false;schedule(30);report('已切换，正在与新服务对账。其他设备请重新加入新服务。');paint()}}
    catch(e){if(inherited)await api.send({...inherited,Op:'logout'}).catch(()=>{});report('旧服务保留只读，新服务已验证；请用新服务的地址和凭据重新加入。'+(e.message||''))}
   }
  }
  const steps35=el('div');steps35.className='c35-stepgrid';guide.append(steps35);for(const [stage,title] of [['backup','1 · 创建迁移前备份'],['review','2 · 核对新服务差异'],['copy','3 · 复制并校验'],['switch','4 · 确认切换']])button(steps35,title,()=>migration(stage)).dataset.step35=stage
  button(guide,'退出迁移向导',()=>{if(busy)return;releaseMigration(session);wizard.open=false;moveState.textContent='已退出迁移向导，已创建的恢复点和目标副本均保留。';paint()})
  const seriesSummary=el('p')
  const seriesStop=InkBackup30.action(button(actions,'停止定期备份',()=>InkBackup30.stopPlan(api,session,cancelSeries)),'stop',()=>session)
  const extra=el('section'),period=el('select'),count=el('select')
  period.setAttribute('aria-label','备份间隔');count.setAttribute('aria-label','本次最多备份')
  for(const [text,hours] of [['每小时',1],['每天',24],['每周',168],['每月（按日历）','month']])period.add(new Option(text,hours))
  for(const n of [3,7,30])count.add(new Option(n+' 份',n))
  const retention=el('select');retention.setAttribute('aria-label','备份保留方式')
  retention.add(new Option('日 / 周 / 月轮换恢复点','rotate'));retention.add(new Option('保留指定份数后暂停','limit'))
  const showPlan=()=>{count.hidden=retention.value!=='limit'};retention.onchange=showPlan;showPlan()
  {const info=el('p','独立恢复点按近期轮换保留，旧原件不自动删除。'),l=el('label',''),r=el('label','');l.className=r.className='m30-field';l.append(el('span','备份频率'),period);r.append(el('span','轮换策略'),retention);extra.classList.add('m30-remote-plan');extra.append(info,l,r,count)}
  button(extra,'启用定期备份',async()=>{
   const s=session,dest=target()
   if(!s||s.series||s.paused||s.disconnecting)fail('请先开始同步，或停止已有备份计划。')
   if(!['folder','s3'].includes(dest.Provider)||!dest.Endpoint||dest.Provider==='s3'&&!dest.Prefix)fail('请选择独立的本地目录或填写 S3 前缀。')
   if(s.cfg.Key&&!dest.Key)fail('加密库必须填写备份密钥。')
   if(!await confirm35('在本机加密记住独立备份计划，以后自动补备。停止定期备份会撤销这项授权。备份至：'+safePlace35(dest.Endpoint)+' / '+dest.Prefix+' ？请另存密钥。'))return
   s.series={dest,completed:0,errors:0,limit:Number(count.value),rotate:retention.value==='rotate',unit:period.value,interval:nextBackupDelay(period.value,Date.now())}
   InkBackup30.bind(api,s,scheduleSeries,schedule);InkBackup30.initialConsent30(api,s);s.seriesStatus='已启用本次会话的增量备份，先核对改动。'
   clearFields();view.destination=false;paint();scheduleSeries(s,20)
  })
  const inspection=el('section'),saved=el('select'),manual=el('input'),details=el('div')
  saved.setAttribute('aria-label','本机轮换恢复点');manual.setAttribute('aria-label','独立备份编号');manual.placeholder='粘贴另一台设备的 ink-… 备份编号'
  saved.onchange=()=>{if(saved.value)manual.value=saved.value};inspection.append(saved,manual)
  const selected=()=>{const d=target(), v=session?.cfg.Vault||(backup28?.is()?backup28.vault():vault.value.trim());if(!['folder','s3'].includes(d.Provider)||!d.Endpoint||!v)fail('请选择备份所在的独立目录或 S3 前缀，并核对原笔记库编号。');return {d,v,local:api.vault()}}
  button(inspection,'列出轮换恢复点',async()=>{const {d,v,local}=selected(),owner28=backup28,mark28=owner28?.stamp(),rows=await InkBackup30.catalog(api,d,v,local,await store(await backupCatalogKey(local,v,d)));if(local!==api.vault()||!box.isConnected||!owner28?.usable()||owner28.stamp()!==mark28)return;const kept=InkBackup30.includeTips(rows,retainedBackups(Array.isArray(rows)?rows:[],Date.now()));saved.replaceChildren(new Option('请选择恢复点',''));for(const r of kept)saved.add(new Option(new Date(r.time).toLocaleString()+' · '+r.id.slice(-4),r.id));details.textContent=kept.length?'按日、周、月归档；选中后可预览。':'本机没有这处备份的创建记录，可粘贴已有的备份编号。'})
  button(inspection,'只读预览此备份',async()=>{
   details.replaceChildren();const {d,v,local}=selected(),id=manual.value.trim(),credentials=JSON.stringify(d);if(!bakName.test(id))fail('请先选择恢复点或填写正确的独立备份编号。')
   const r=await api.send({...d,Local:local,Vault:v,Op:'backup-inspect',Item:id,Confirm:true,Target:d})
   if(local!==api.vault()||!box.isConnected||manual.value.trim()!==id||JSON.stringify(target())!==credentials)return
   if(r?.Error||!r?.Preview)fail(r?.Error||'未取得备份预览。')
   const a=r.Preview;details.replaceChildren(el('p','笔记 '+a.Notes+' · 文件夹 '+a.Folders+' · 冲突 '+a.Conflicts+' · 回收记录 '+a.Trash))
   for(const t of a.Titles||[])details.append(el('div',t))
   details.append(el('small',a.VerifiedAt30?'全部历史原件已逐一回读校验 · '+new Date(a.VerifiedAt30).toLocaleString():'已核验以上 '+(a.VerifiedTitles||0)+' 个标题（最多 24 个）。未下载原件，不会改动当前笔记库。'))
  })
  for(const input of [manual,key,endpoint,prefix,vault,token,password,user])input.addEventListener('input',()=>details.replaceChildren())
  for(const input of [provider,region,saved])input.addEventListener('change',()=>details.replaceChildren())
  button(inspection,'从此备份恢复独立副本…',async()=>{
   if(session||busy)fail('请先停止当前同步，再选择备份位置。不会覆盖正在使用的笔记。')
   const {d,v,local}=selected(),id=manual.value.trim();if(!bakName.test(id))fail('请先选择恢复点或填写正确的独立备份编号。')
   const cfg={...d,Local:local,Vault:v,BackupID:id,ReadOnly:true}
   const owner28=backup28;await start(cfg,'join');owner28?.wipe()
  })
  inspection.append(details)
  const panels=el('details');panels.append(el('summary','独立备份恢复预览'),inspection)
  targetButtons.append(extra)
  actions.append(seriesSummary)
  const capCard=el('details'),capHeading=el('summary','连接检测结果'),capText=el('div')
  capCard.style.cssText='padding:9px 12px;border:1px solid var(--accent-border,color-mix(in srgb,currentColor 14%,transparent));border-radius:10px;min-width:0'
  capHeading.style.cssText='font-weight:600;color:var(--accent,inherit);cursor:pointer'
  capText.style.cssText='white-space:pre-line;line-height:1.65;margin-top:6px;font-size:.9em'
  capCard.append(capHeading,capText);const route=el("small"),movedHint=el("p","新服务已启用，原服务保留只读。");box.append(summary,settings,identity,movedHint,route,message,capCard,actions,media,durableEntry,deviceList,list,panels)
  const pairing=el('div')
  let pairLocal='',peer=null,video,live,watch,pausedBefore=false
  const sendPair=async(op,pair,extra={})=>{
   const Local=pairLocal||session?.cfg.Local||api.vault()
   const valid=()=>Local===api.vault()&&(!session||session.cfg.Local===Local)
   const cleanup=op==='stop'||op==='cancel'
   if(!cleanup&&!valid())fail('库已切换，配对已取消。')
   const q={Provider:'webdav',Vault:pair.QR?.Vault||session?.cfg.Vault||'',Op:'pair-'+op,Pair:pair,...extra,Local}
   const result=await api.send(q)
   if(!result?.Pair)fail(result?.Error||'配对已过期，请重新开始。')
   if(!cleanup&&!valid()){
    const Pair=result.Pair.QR?{QR:result.Pair.QR}:pair
    if(Pair.QR)await api.send({...q,Op:api.qr?'pair-stop':'pair-cancel',Pair}).catch(()=>{})
    fail('库已切换，配对已取消。')
   }
   return result.Pair
  }
  const endCamera=()=>{
   live?.getTracks().forEach(t=>t.stop());live=null
   if(video)video.srcObject=null
   video?.remove();video=null
  }
  const dismiss=async(cancel=true)=>{
   clearTimeout(watch);endCamera()
   const last=peer;peer=null;pairing.replaceChildren()
   if(last&&cancel)await sendPair(api.qr?'stop':'cancel',last).catch(()=>{})
   if(session&&api.qr&&session.cfg.Local===api.vault()){if(!session.userHold&&!session.paused)schedule(InkPulse33.cadence(session),'idle')}
  }
  const countdown=()=>{
   clearTimeout(watch)
   if(pairLocal!==api.vault()||!box.isConnected||!peer||Date.now()>=peer.QR.Until*1000){
    void dismiss();report('配对已结束。');return
   }
   watch=setTimeout(countdown,1000)
  }
  const cancelPair=()=>button(pairing,'取消配对',async()=>{await dismiss();report('已取消配对。')})
  const hostPair=async(direct=false)=>{const candidate28=session;if(candidate28&&busy)await InkSync28.idle28(candidate28,()=>session,()=>busy,()=>clearTimeout(timer),()=>schedule(800),()=>box.isConnected&&active===0&&!peer&&candidate28.cfg.Local===api.vault());
   if(!session||session.grant||busy||peer||session.cfg.ReadOnly||(!direct&&session.cfg.Provider==='folder'))fail('请先连接可写库并等待本轮同步完成。每次仅授权一台手机。')
   const s=session
   pairLocal=s.cfg.Local
   const {Addresses=[]}=await sendPair('addresses',{})
   if(!Addresses.length)fail('未检测到局域网 IPv4 地址。')
   const addr=el('select')
   for(const ip of Addresses)addr.add(new Option(ip,ip))
   pairing.replaceChildren(el('p',direct?'请核对可信局域网地址。确认后手机可经本机读写此库，最多一小时，随时可撤销。':'请选择可信局域网地址。只传送存储地址和库编号，手机需单独登录。'),addr)
   const discoverRow=el('label'),discover=el('input');discover.type='checkbox';discover.checked=false;discoverRow.append(discover,document.createTextNode('三分钟内允许附近设备发现（可选）'));pairing.append(discoverRow)
   const allowDevice=el('input');allowDevice.type='checkbox'
   if(!direct&&s.cfg.Provider==='hub'){const row=el('label');row.append(allowDevice,document.createTextNode('为这台手机签发独立、可撤销的设备授权（不传电脑凭据或笔记库密钥）'));pairing.append(row)}
   button(pairing,'显示三分钟配对码',async()=>{
    if(s===session&&busy)await InkSync28.idle28(s,()=>session,()=>busy,()=>clearTimeout(timer),()=>schedule(800),()=>addr.isConnected&&active===0&&!peer&&s.cfg.Local===api.vault());if(s!==session||busy||peer||!addr.isConnected||active!==0)return
    pausedBefore=s.paused
    try{
     const result=await sendPair('start',{Address:addr.value,Direct:direct,Discoverable:discover.checked,EnrollHub:allowDevice.checked},{...s.cfg})
     peer={QR:result.QR}
     const current=peer
     pairing.replaceChildren(api.qr('inkstone:pair:1:'+JSON.stringify(peer.QR)),el('p','在手机上扫描并核对两端显示的安全码。'))
     if(discover.checked)pairing.append(el('p',result.Presence?'附近名称：'+result.Presence+'（仅供识别，仍须扫码确认）':'此网络未能启用附近发现，仍可直接扫描二维码。'))
     const code=el('strong');pairing.append(code);cancelPair()
     let approved=false
     const approve=button(pairing,'两端一致，允许配对',async()=>{
      if(peer!==current||!peer.Phone)return
      const r=await sendPair('approve',peer,{Confirm:true})
      if(r.State==='waiting'){approved=true;approve.disabled=true;code.textContent+=' · 等待手机确认'}
     })
     approve.disabled=true
     const poll=async()=>{
      if(peer!==current)return
      if(!box.isConnected||Date.now()>=current.QR.Until*1000){await dismiss();return}
      try{
       const r=await sendPair('status',current)
       if(peer!==current)return
       if(r.State==='active'){
        s.grant={QR:current.QR,Phone:r.Phone}
        await dismiss(false);report('已授权局域网直连，可随时撤销。');paint();return
       }
       if(r.State==='closed'){await dismiss();report('配对会话已关闭，请在手机核对结果。');return}
       if(r.Code&&!approved){current.Phone=r.Phone;code.textContent=r.Code+' · 手机 '+r.Phone;approve.disabled=false}
      }catch{await dismiss();return}
      watch=setTimeout(poll,1100)
     }
     watch=setTimeout(poll,800)
    }catch(e){await dismiss();throw e}
   })
  }
  const scanned=async data=>{
   endCamera()
   if(!data?.startsWith('inkstone:pair:1:')||data.length>3400)fail('未识别有效的砚记配对码。')
   const QR=JSON.parse(data.slice('inkstone:pair:1:'.length))
   const current={QR,Proof:hex(crypto.getRandomValues(new Uint8Array(32)))}
   const response=await sendPair('hello',current)
   peer=current;countdown()
   pairing.replaceChildren(el('strong',response.Code),el('p','电脑 '+QR.Desktop+' · 库 '+QR.Vault+' · 本机 '+response.Phone+'。两端安全码一致后，请先在电脑允许。'))
   cancelPair()
   const allowDevice=el('input');allowDevice.type='checkbox'
   if(response.CanEnroll){const row=el('label');row.append(allowDevice,document.createTextNode('接收这台手机的独立设备授权，并加密保存在本机'));pairing.append(row)}
   button(pairing,'安全码一致，接收设置',async()=>{
    if(peer!==current)return
    const r=await sendPair('claim',{...current,AcceptEnrollment:!!response.CanEnroll&&allowDevice.checked})
    if(r.Code!==response.Code)fail('配对安全码已变，请取消重试。')
    if(!r.Config)fail('等待电脑确认，请在电脑允许后重试。')
    const c=r.Config
    if(c.Provider==='peer'){
     current.Phone=response.Phone
     await dismiss(false)
     await start({Provider:'peer',Vault:c.Vault,Endpoint:'peer-'+c.Desktop,Pair:current},'join')
     return
    }
    clearFields();resetPem();sftpAuth.value='password';provider.value=c.Provider;provider.onchange()
    endpoint.value=c.Endpoint;certificate.value=c.Certificate||'';prefix.value=c.Prefix;region.value=c.Region;vault.value=c.Vault
    key.value='';token.value='';password.value=r.DeviceHandle||''
    await dismiss(false)
    settings.dispatchEvent(new CustomEvent('ink33-fill'));
    const local33=api.vault(),same=()=>local33===api.vault()&&!session&&box.isConnected&&vault.value===c.Vault&&endpoint.value===c.Endpoint&&provider.value===c.Provider;
    if(r.DeviceHandle&&!c.Encrypted&&same()){await setup('join');return}
    const saved33=await InkRoutes33.known(api,{...c,Local:local33});
    if(saved33&&!c.Certificate&&same()&&InkCredentials29.adopt33(api,saved33)){await setup('join');return}
    if(same())report('地址与库编号已从配对设备填好。'+(c.Encrypted?'请提供本机授权与此库密钥。':'此服务需在新设备上单独授权。')+'已有本机凭据或独立设备授权时可直接加入。')
   })
  }
  const scan=async()=>{
   if(peer||session)return
   pairLocal=api.vault()
   pairing.replaceChildren()
   const file=el('input');file.type='file';file.accept='image/*'
   pairing.append(el('p','扫描电脑上的配对码，或选择二维码图片。图像仅在本机识别。'),file)
   const nearby=el('p');const find=button(pairing,'查找附近待配对的电脑',async()=>{const local=api.vault();find.disabled=true;nearby.textContent='正在查找附近的砚记…'
    try{const r=await sendPair('nearby',{});if(!find.isConnected||local!==api.vault())return;const names=(r.Nearby||[]).filter(x=>/^ink-[0-9a-f]{12}$/.test(x)).slice(0,12)
     nearby.textContent=names.length?'附近（未验证）：'+names.join('、')+'。请扫描对应电脑的二维码。':'未发现附近正在配对的电脑。仍可直接扫码。'}
    catch{if(find.isConnected)nearby.textContent='此网络不能使用附近发现，仍可扫描二维码。'}finally{find.disabled=false}});pairing.append(nearby)
   const canvas=el('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})
   const decode=(source,w,h)=>{
    const scale=Math.min(1,1400/Math.max(w,h))
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)
    ctx.drawImage(source,0,0,canvas.width,canvas.height)
    return api.decodeQR(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height)
   }
   file.onchange=async()=>{
    const f=file.files?.[0];if(!f)return
    try{
     endCamera()
     if(f.size>8<<20)fail('图片超过 8 MiB。')
     const img=await createImageBitmap(f)
     let text
     try{text=decode(img,img.width,img.height)}finally{img.close()}
     await scanned(text)
    }catch{report('配对码无效或已过期。')}
   }
   button(pairing,'打开相机',async()=>{
    endCamera()
    if(!navigator.mediaDevices?.getUserMedia)fail('相机不可用，可选择二维码图片。')
    live=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
    if(!box.isConnected||document.hidden){endCamera();return}
    const v=video=el('video');v.muted=true;v.playsInline=true;v.style.width='100%';v.srcObject=live;pairing.append(v)
    await v.play()
    const deadline=Date.now()+180000
    const frame=async()=>{
     if(video!==v)return
     if(!box.isConnected||document.hidden||Date.now()>deadline){endCamera();return}
     try{
      const text=v.videoWidth&&decode(v,v.videoWidth,v.videoHeight)
      if(text){await scanned(text);return}
      setTimeout(frame,280)
     }catch{endCamera();report('请确认配对码有效，或选择二维码图片。')}
    }
    void frame()
   })
   button(pairing,'关闭相机',endCamera)
  }
  if(api.qr){button(actions,'配对手机',()=>hostPair(false));button(actions,'局域网直连',()=>hostPair(true))}
  if(api.decodeQR)button(connectButtons,'扫码配对',scan)
  box.append(pairing)

  view?.cleanup?.()
  // Three independent views. Keep the actual forms and actions, never clone a
  // credential input, submit a form, or enable synchronization just by switching tabs.
  const dashboard=el('nav'),syncPane=el('div'),backupPane=el('div'),historyPane=el('div')
  dashboard.setAttribute('aria-label','同步与备份分类');dashboard.setAttribute('role','tablist')
  dashboard.style.cssText='display:flex;gap:4px;padding:4px;border-radius:12px;background:var(--surface-muted,rgba(120,120,120,.10));margin:5px 0 12px'
  for(const n of [...box.children])if(n!==summary)syncPane.append(n)
  summary.textContent='同步与备份';box.append(dashboard,syncPane,backupPane,historyPane)
  const localBackup=Array.from(targetButtons.children).find(n=>n.tagName==='BUTTON'&&InkBackup30.isAction(n,'now')),backupWork=el('section')
  backupPane.append(backupWork);if(localBackup)backupWork.append(localBackup);backupWork.append(extra,seriesSummary,seriesStop);backupPane.append(panels)
  const qrCard=Array.from(connectButtons.querySelectorAll('button')).find(b=>b.textContent==='扫码配对'),topState=el('div')
  topState.style.cssText='padding:10px 12px;margin:6px 0;border-radius:12px;background:var(--accent-soft,rgba(120,120,120,.08));overflow-wrap:anywhere'
  if(qrCard){qrCard.textContent='扫描二维码，连接已有设备';qrCard.style.cssText='width:100%;min-height:42px;text-align:start;color:var(--accent,currentColor)';syncPane.prepend(qrCard)}
  syncPane.prepend(topState)
  function paintDash(){const s=session;topState.textContent=s?((providerNames[s.cfg.Provider]||'当前服务')+' · '+statusFor()+(s.lastOK?' · 最近成功 '+new Date(s.lastOK).toLocaleTimeString():'')):'笔记仍保存在本机。请选择一种同步方式，或连接已配置的设备。';if(qrCard)qrCard.hidden=!!s;backupWork.hidden=!s;syncUI27?.sync(active)}
  const pages=[['多端同步',syncPane],['自动备份',backupPane],['版本历史',historyPane]]
  const tabs=[],backupActions=el('div'),backupMessage=el('p','备份和多端同步互相独立。恢复时先核对，再恢复为独立副本。'),historyMsg=el('p','查看当前笔记的历史版本；恢复会创建副本，不会覆盖现有正文。')
  backupPane.append(backupMessage,backupActions);historyPane.append(historyMsg)
  const command=(node,label,action)=>{const b=el('button',label);b.type='button';b.className='neutral';b.dataset.act=action;node.append(b);return b}
  let refreshLocalBackup=()=>{};
  if(api.archive){
   const group=el('section'),heading=el('strong','本机自动备份'),description=el('p','有改动才留快照，相同原件只存一次。备份独立存放且未加密，请选择自己控制的目录。可将核验后的恢复点导出为 ZIP。'),
   line=el('p'),buttons=el('div');line.setAttribute('role','status');group.style.cssText='padding:14px;border-radius:14px;background:var(--panel,Canvas);margin-block:10px';buttons.style.cssText='display:flex;gap:8px;flex-wrap:wrap';group.classList.add('m30-backup-card');line.classList.add('m30-backup-status');description.classList.add('m30-backup-caption');buttons.classList.add('m30-actions');group.append(heading,description,line,buttons);backupPane.prepend(group);
   const interval=el('select');interval.setAttribute('aria-label','备份周期');for(const [v,n] of [['hourly','每小时（推荐）'],['enable','每天'],['weekly','每周'],['monthly','每月']])interval.add(new Option(n,v));{const l=el('label',''),label=el('span','备份频率');l.className='m30-field';l.append(label,interval);buttons.append(l)}
   const choices=el('select'),inspect=el('button','预览恢复点'),choiceLine=el('p');choices.setAttribute('aria-label','已核验的恢复点');inspect.type='button';inspect.className='neutral';const exportPoint=el('button','导出此恢复点为 ZIP');exportPoint.type='button';exportPoint.className='neutral';exportPoint.hidden=true;group.append(choices,inspect,exportPoint,choiceLine);
   choices.onchange=()=>{exportPoint.hidden=true;choiceLine.textContent=''};
   exportPoint.onclick=async e=>{if(!e.isTrusted)return;const l=api.vault();exportPoint.disabled=true;try{const result=await InkAsync31.run(exportPoint,()=>api.archive(l,'export:'+choices.value),{key:'localZip:'+l+':'+choices.value,label:'导出恢复点中…'});if(group.isConnected&&api.vault()===l)choiceLine.textContent='已写入独立备份目录：'+result.fileName+'。可从「本机备份与导入」恢复为新副本。'}catch{choiceLine.textContent='未能导出已核验副本；原库和恢复点均未改动。'}finally{exportPoint.disabled=false}};
   inspect.onclick=async e=>{if(!e.isTrusted)return;const local=api.vault();try{const p=await InkAsync31.run(inspect,()=>api.archive(local,'preview:'+choices.value),{write:false});if(group.isConnected&&api.vault()===local){exportPoint.hidden=!p.incremental;choiceLine.textContent=p.date+' · '+p.notes+' 篇笔记 · '+p.originals+' 个原件 · '+(p.history?'含历史版本':'不含历史版本')+(p.incremental?'。可导出为独立 ZIP，不覆盖当前库。':'。未改动当前库；可在「本机备份与导入」选择此 ZIP 恢复为新副本。')}}catch{if(group.isConnected&&api.vault()===local)choiceLine.textContent='未通过回读校验，不能恢复。'}};
   const ctrls={};let getLocal=()=>api.vault();const show=(r)=>{if(!r)return;if(r.local)window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:r}));line.textContent=(!r.ready?'尚未选择独立备份目录':r.status||'备份目录已就绪').replace(/[。·\s]+$/u,'')+(r.pendingCount?' · '+r.pendingCount+' 篇改动待备份':'')+(r.count?' · '+r.count+' 个可选恢复点':'');const previous=choices.value;choices.replaceChildren();for(let i=(r.dates||[]).length-1;i>=0;i--)choices.add(new Option(r.dates[i].includes('T')?new Date(r.dates[i]).toLocaleString():r.dates[i],String(i)+(r.ids30?.[i]?':'+r.ids30[i]:'')));if([...choices.options].some(o=>o.value===previous))choices.value=previous;choices.hidden=inspect.hidden=!choices.options.length;
   ctrls.choose.disabled=!!r.enabled;interval.disabled=!!r.enabled;if(r.enabled&&r.period)interval.value=r.period;ctrls.enable.disabled=!r.ready||r.enabled;ctrls.disable.disabled=!r.enabled;ctrls.now.disabled=!r.ready;ctrls.enable.hidden=!!r.enabled;ctrls.disable.hidden=!r.enabled;line.dataset.m30Tone=r.warning||Number(r.failures)>0?'warn':Number(r.coveredAt)>0&&r.pendingCount===0?'ok':'neutral'};
   let actSeq31=0,actBusy31=false,readSeq31=0;const act=async mode=>{if(actBusy31||mode==='status'&&readSeq31)return;const mutation=mode!=='status',seq=++actSeq31,local=getLocal();if(mutation){actBusy31=true;group.setAttribute('aria-busy','true');group.inert=true}if(mode==='status'){readSeq31=seq;ctrls.status.dataset.loading='true';line.textContent='正在核对本机备份状态…'}try{const r=await InkSession31.bounded(api.archive(local,mode),mode==='status'?12000:600000);if(mode==='status'&&(!r||typeof r.ready!=='boolean'))throw Error('未获得本机目录状态');if(seq===actSeq31&&group.isConnected&&getLocal()===local&&r){show(mode==='status'?{...r,target:'local',local}:r);if(mode==='now'&&r.pendingCount===0&&Number(r.coveredAt)>0&&!r.failures)InkAsync31.toast('本机备份已覆盖当前改动')}}catch(err){if(seq===actSeq31&&group.isConnected&&getLocal()===local){if(mode==='status'){window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:{local,target:'local',statusError31:true}}));line.textContent='未能读取备份状态，请点右侧刷新重试。'}else{line.textContent='操作未确认完成。请刷新状态并核对目录授权。';throw err}}}finally{if(mutation){actBusy31=false;group.removeAttribute('aria-busy');group.inert=false}if(mode==='status'&&readSeq31===seq){readSeq31=0;delete ctrls.status.dataset.loading}}};
   for(const [mode,label] of [['choose','选择独立目录'],['enable','开启定期备份'],['now','立即备份'],['disable','停止定期备份'],['status','刷新状态']]){
    const b=el('button',label);b.type='button';b.className='neutral';b.onclick=e=>{if(e.isTrusted)void InkAsync31.run(b,()=>act(mode==='enable'?interval.value:mode)).catch(e=>line.textContent=e.message)};btnsAdd(mode,b);
   }
   function btnsAdd(k,b){ctrls[k]=b;b.dataset.m30Backup=k;if(k==='disable')b.hidden=true;buttons.append(b)}
      const cold=document.createElement('details'),coldSummary=el('summary','从已有备份目录恢复'),coldPick=el('button','选择已有备份目录'),coldList=el('select'),coldPrev=el('button','上一页'),coldNext=el('button','下一页'),coldCheck=el('button','校验恢复点'),coldExport=el('button','导出独立 ZIP'),coldMsg=el('p');
   cold.classList.add('m30-cold');coldMsg.classList.add('m30-cold-status');cold.append(coldSummary,coldPick,coldList,coldPrev,coldNext,coldCheck,coldExport,coldMsg);group.append(cold);
   cold.querySelectorAll('button').forEach(b=>{b.type='button';b.className='neutral'});coldList.setAttribute('aria-label','所选目录中的增量恢复点');coldMsg.setAttribute('role','status');
   coldMsg.textContent='换机或重装后，选择 Inkstone-Backups- 开头的目录即可核验。备份目录只读；导出时可另选「下载」等位置，不改当前笔记。';
   let coldOffset=0,coldTotal=0,coldVerified='',coldBusy=false;
   function coldPaint(){const has=!!coldList.value;coldPick.disabled=coldBusy;coldList.disabled=coldBusy;coldList.hidden=!has;coldPrev.hidden=coldOffset===0;coldNext.hidden=coldOffset+40>=coldTotal;coldPrev.disabled=coldNext.disabled=coldBusy;coldCheck.hidden=!has;coldCheck.disabled=coldBusy;coldExport.hidden=!has||coldVerified!==coldList.value;coldExport.disabled=coldBusy;}
   function coldOptions(r){coldList.replaceChildren();coldVerified='';coldOffset=r.offset;coldTotal=r.total;for(const v of r.items){const t=v.modified?new Date(v.modified).toLocaleString():'时间未知';coldList.add(new Option(t+' · '+v.id.slice(0,8),v.id))}
    coldMsg.textContent='已发现 '+r.total+' 个候选恢复点。请选择一项核验，核验前不视为可恢复。';}
   async function coldRun(e,mode){if(!e.isTrusted||coldBusy)return;const l=api.vault(),hash=coldList.value;coldBusy=true;coldPaint();try{
    const res=await InkAsync31.run(e.currentTarget,()=>mode==='pick'?window.InkstoneNet.request('archiveChoose',{local:l,recovery30:true}):api.archive(l,mode==='prev'?'browsePage30:'+Math.max(0,coldOffset-40):mode==='next'?'browsePage30:'+(coldOffset+40):mode==='check'?'browsePreview30:'+hash:'browseExport30:'+hash),{write:mode==='export'});
    if(!group.isConnected||api.vault()!==l||!res)return;if(res.items)coldOptions(res);else if(mode==='check'){coldVerified=hash;coldMsg.textContent='已逐项核验：'+res.notes+' 篇笔记，'+res.originals+' 个原件。';}else coldMsg.textContent='已校验并另存到所选位置：'+res.fileName+'。从「本机备份与导入」恢复为新副本。';
   }catch(err){coldVerified='';coldMsg.textContent='未完成恢复：'+(String(err?.message||'请重新选择目录并校验。').slice(0,180));}
   finally{coldBusy=false;coldPaint();}}
   coldPick.onclick=e=>coldRun(e,'pick');coldPrev.onclick=e=>coldRun(e,'prev');coldNext.onclick=e=>coldRun(e,'next');coldCheck.onclick=e=>coldRun(e,'check');coldExport.onclick=e=>coldRun(e,'export');coldList.onchange=()=>{coldVerified='';coldPaint()};coldPaint();


 refreshLocalBackup=()=>act('status');
   const paint30=e=>{const r=e.detail;if(!group.isConnected){window.removeEventListener('inkstone-backup-state30',paint30);return}if(r?.target==='local'&&r.local===api.vault()){const pending=r.pendingCount?' · '+r.pendingCount+' 篇改动待备份':'';line.textContent=(r.message||r.status||'').replace(/[。·\s]+$/u,'')+pending+(r.coveredAt?' · 最近核验 '+new Date(r.coveredAt).toLocaleString():'');}};
   window.addEventListener('inkstone-backup-state30',paint30);
  }
  command(historyPane,'当前笔记版本历史','versions');command(backupActions,'本机备份与导入','backup-menu')
  if(api.pick){const legacy=el('div');const goto=el('button','本机 Git 版本库');goto.type='button';goto.className='neutral';goto.dataset.settingsPage='local-versions';legacy.append(goto);historyPane.append(legacy)}
  let active=0
  const tabStyle=(btn,on)=>{btn.style.cssText='flex:1 1 0;min-width:0;padding:7px 3px;border:0;border-radius:9px;font:inherit;font-weight:'+ (on?'600':'500')+';background:'+(on?'var(--panel,Canvas)':'transparent')+';color:'+(on?'var(--accent,currentColor)':'inherit')+';box-shadow:'+(on?'0 1px 4px rgba(0,0,0,.12)':'none')}
  function chooseDash(i,focus=false){
    if(!Number.isInteger(i)||!pages[i])return;const previous=active;active=i
    // Use the existing independently reviewed destination fields. Clearing them
    // on context changes prevents a cloud credential being reused for a backup.
    if(previous!==i&&view?.destination){releaseMigration(session);clearFields();view.destination=false;paint()}
    if(i===1){
     refreshLocalBackup();void 0
     
     if(view)paint();wizard.hidden=true;extra.hidden=!session
     backupActions.hidden=false;backupMessage.textContent=session?'选择与主同步位置分离的备份目录，设置周期或先做恢复预览。':'可以从独立备份恢复；启用定期远端备份前请先在「多端同步」加入笔记库。'
    }else{
     
     wizard.hidden=false;extra.hidden=false
    }
    for(let j=0;j<pages.length;j++){const [name,p]=pages[j],on=i===j;p.hidden=!on;p.setAttribute('role','tabpanel');p.setAttribute('aria-label',name);p.style.display=on?'':'none';const b=tabs[j];if(b){b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;tabStyle(b,on)}}
    paintDash();if(focus)tabs[i].focus({preventScroll:true})
    if(i===2&&previous!==2)root.dispatchEvent(new CustomEvent('inkstone-history-page',{bubbles:true}))
  }
  for(const [i,[name]]of pages.entries()){const b=el('button',name);b.type='button';b.setAttribute('role','tab');b.onclick=e=>{if(e.isTrusted)chooseDash(i)};b.onkeydown=e=>{const n=({ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2})[e.key];if(n!==undefined){e.preventDefault();chooseDash(n,true)}};tabs.push(b);dashboard.append(b)}
   const syncUI27=InkSync27.board({box,sync:syncPane,backup:backupPane,hist:historyPane,settings,dash:dashboard,top:topState,info:identity,actions,run,end,qr:qrCard,pairing,connect:connectButtons,target:targetButtons,work:backupWork,panels,backActions:backupActions,backMsg:backupMessage,histMsg:historyMsg,select:provider,primary:connectButtons.querySelector("button"),active:()=>active,session:()=>session,api,sync31:()=>controller31.model(),recover31:()=>controller31.recover(),refresh31:()=>controller31.run(),choose:chooseDash,clean:clearFields,desktop:false,scan,message,endpoint,pick,prefix,region,token,user,pass:password,vault,key,cert:certificate,device28:deviceList,list28:list,cap28:capCard,media28:media,controls33:{bg:toggle,refresh:refreshDurable,hold:async want=>{const s=session;await holdSync(want);if(want&&s){const until=performance.now()+45000;while(busy&&s===session&&performance.now()<until)await new Promise(done=>setTimeout(done,90));if(s!==session||busy)throw Error('上一轮写入尚未收到回执，未清除配置。请保持暂停，稍后重新核对。');}},state:()=>view?.durableState,
 bgAllowed:s=>['hub','s3','webdav','github','gitea','forgejo','sftp','onedrive','googledrive','dropbox'].includes(s.cfg.Provider),
 resumeAllowed:s=>!s.lanOnly&&['folder','hub','s3','webdav','github','gitea','forgejo','sftp','onedrive','googledrive','dropbox'].includes(s.cfg.Provider),
 detach:async(s,erase)=>{
 if(!s||s!==session||s.cfg.Local!==api.vault()||s.disconnecting)throw Error('同步会话已改变。');
 const priorHold=!!s.userHold,priorPause=!!s.paused;s.disconnecting=true;s.userHold=true;s.paused=true;clearTimeout(timer);
 let detached=false;try{
 await disable(s);const until=performance.now()+45000;while(busy&&s===session&&performance.now()<until)await new Promise(done=>setTimeout(done,90));if(s!==session||busy)throw Error('上一轮写入尚未收到回执，未清除配置。请保持暂停，稍后重新核对。');if(s.grant)await revokeNow();if(peer||live)await dismiss();if(s!==session||s.cfg.Local!==api.vault())throw Error('笔记库已切换。');
 const q={};for(const k of ['Local','Vault','Endpoint','Prefix','Provider','Region'])q[k]=s.cfg[k]||'';
 const rr=await api.send({...q,Op:erase?'persistent-erase33':'persistent-detach33',Confirm:true,...(erase?{ControlDraft33:s.draft31||s.cfg.DraftHandle||''}:{})});if(!rr?.Stopped||rr.Error)throw Error(rr?.Error||'设备尚未确认断开。');
 detached=true;await store(s.scope+':user-hold',null);
 rememberedHold=false;holdError=false;holdLocal='';checkedLocal=s.cfg.Local;
 if(s!==session||s.cfg.Local!==api.vault())throw Error('笔记库已切换。');clearFields();view.destination=false;stop();return rr
 }catch(err){if(!detached){if(busy){s.userHold=true;s.paused=true;await store(s.scope+':user-hold',true)}else{s.userHold=priorHold;s.paused=priorPause}}else if(s===session){stop()}throw err}
 finally{s.disconnecting=false;if(s===session)paint()}
 }},mobileUI31:{bg:background,bgInfo:backgroundInfo,cold:coldPublish,start:resumeToggle,stop:durableToggle,refreshState:refreshDurable,getState:()=>view?.durableEntry===durableEntry?view.durableState:null},durable28:durableEntry,join33:()=>setup('join'),purge33:async d=>{await mutateProfiles(d.Local,rows=>rows.filter(r=>!InkRoutes33.scope(d,{Local:d.Local,Provider:r.data.provider,Vault:r.data.vault,Region:r.data.region,Prefix:r.data.prefix,Endpoint:r.data.endpoint})));await refreshProfiles()},providers28:providerNames,status28:statusFor,bindBackup28:b=>{backup28=b},clearPreview28:all=>{details.replaceChildren();if(all){saved.replaceChildren();manual.value=""}}});const archiveUI31=inkMobileArchive31({readStatus:refreshLocalBackup,backup:backupPane,seriesStop,work:backupWork,panels,box,backActions:backupActions,session:()=>session,active:()=>active,api});if(archiveUI31){const syncBase31=syncUI27.sync,disposeBase31=syncUI27.dispose;syncUI27.sync=i=>{syncBase31(i);archiveUI31.sync()};syncUI27.dispose=()=>{archiveUI31.dispose();disposeBase31()}}chooseDash(0)


  const panel33=InkPulse33.panel(box,pairing,box.querySelector('.s28-pair-guide'),box.querySelector('.s27-quick'),()=>active,on=>{clearTimeout(timer);if(!on&&session&&!busy)schedule(InkPulse33.cadence(session),'idle')});root.prepend(box);root.dispatchEvent(new Event('ink31-history-ready',{bubbles:true}));view={local33:api.vault(),dialog33:root.closest('dialog,[role="dialog"]'),board33:box,pairActive33:panel33.active,pairView33:panel33.has,renderDash:()=>{panel33.update();paintDash()},renderMedia,cleanup:()=>{panel33.dispose();syncUI27.dispose();releaseMigration(session);resetPem();forget();if(peer||live)void dismiss()},seriesStop,seriesSummary,movedHint,background,backgroundInfo,localLink,localCheck,list,message,capCard,capText,durableEntry,durableInfo,durableToggle,resumeToggle,coldPublish,route,run,end,devices,deviceList,settings,identity,connectButtons,targetButtons,revoke,vaultField:vault.parentNode};paint();void refreshDurable().catch(()=>{})
 }
 // No secrets leave native storage. Older pull-only consents never authorize writes.
 let bootTimer=0,bootChecking=false,checkedLocal='',lastRetry=0
 async function reconnectOnOpen(){
  if(!(api.tree||api.pick)||session||busy||bootChecking||document.hidden)return
  let local;try{local=api.vault();if(!local||!api.supported()||!api.ready()){bootTimer=setTimeout(reconnectOnOpen,1300);return}}catch{bootTimer=setTimeout(reconnectOnOpen,1300);return}
  if(checkedLocal===local||Date.now()<lastRetry)return
  bootChecking=true
  try{
   const r=await api.send({Op:'resume-on-open',Local:local})
   if(!r||r.Error)throw Error(r?.Error||'无法检查本机连接。')
   if(session||api.vault()!==local||document.hidden)return
   if(!r.Enabled){rememberedHold=!!r.Paused;holdLocal=rememberedHold?local:'';cloudPaint();checkedLocal=local;return}
   if(r.Config?.Local!==local||!r.Config.ResumeHandle)fail('已保存的连接无效。')
   await start(r.Config,'join') // checks identity, old base and live storage capabilities before writing.
   const s=session
   if(!s||s.cfg.ResumeHandle!==r.Config.ResumeHandle||s.cfg.Local!==api.vault())return
   checkedLocal=local
   if(s.cfg.ReadOnly||s.downgraded||s.userHold)return
   s.paused=false;report('已恢复此库的双向同步，正在核对本机改动。');paint();schedule(50)
  }catch(e){lastRetry=Date.now()+30000;report(e.message||'自动连接失败，已保留本机笔记。');paint();bootTimer=setTimeout(reconnectOnOpen,31000)}
  finally{bootChecking=false}
 }
 const maybeReconnect=()=>{clearTimeout(bootTimer);if((api.tree||api.pick)&&!session)bootTimer=setTimeout(reconnectOnOpen,500)}
 maybeReconnect()
 window.addEventListener('inkstone-foreground',()=>{wake33();maybeReconnect()})
 window.addEventListener('online',maybeReconnect)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)maybeReconnect()})

 let focusTimer33;
 function wake33(){clearTimeout(focusTimer33);const own=session;if(!own||InkPulse33.hidden()||view?.pairActive33?.())return;
 if(Date.now()-(own.lastOK||0)<15000){if(!busy&&!own.paused&&!own.userHold)schedule(InkPulse33.cadence(own),'idle');return}
 focusTimer33=setTimeout(()=>{if(own===session&&!busy&&!own.userHold&&!own.paused&&!document.hidden&&!view?.pairActive33?.())void InkRealtime30.resume(own,resumed)},1000)}
 function visible33(){clearTimeout(focusTimer33);if(InkPulse33.hidden()){clearTimeout(timer);if(session&&!(api.tree||api.mobilePolicy))schedule(300000,'idle')}else wake33()}
 const edited=(reason='save',ids)=>{if(!session){maybeReconnect();return}if(session&&session.cfg.Local!==api.vault()){void leave(session);return}if(reason==='save'){const s=session;InkPulse33.save(s,ids);s.full31=false;void InkLocal32.dirty(s).catch(()=>{if(session===s)report('待同步标记保存失败；本机笔记仍在，下次重新核对。')});if(s.localSaving32&&api.ready()){s.localSaving32=false;if(!s.risk32&&!s.userHold){s.paused=false;schedule(0)}}}if(session.paused||session.pendingAdmin||session.disconnecting)return;if(reason==='save'){if(busy){again=true;return}schedule(2500,'save')}else if(!busy)schedule(0,'wake')}
 window.addEventListener('focus',wake33);

 window.addEventListener('inkstone-local-save',ev=>{
  const s=session
  if(s?.background&&api.tree&&!s.stopping){
   const Version=++s.queueVersion
   void call(s,'background-invalidate',{JobID:s.jobID,Version}).then(()=>{
    if(s.queueVersion===Version&&!s.stopping)void queue(s)
   }).catch(()=>{if(s===session)void disable(s).catch(()=>report('后台任务未确认停止。'))})
  }
  edited('save',ev.detail?.ids)
 })
 window.addEventListener('online',()=>{if(session&&navigator.onLine)InkRealtime30.online(session);wake33()})
 document.addEventListener('visibilitychange',visible33)
 return Object.freeze({mount,edited,state:()=>({connected:!!session,paused:!!session?.paused,busy,errors,ready:!!api.ready(),message:status})})
}
Object.defineProperty(window,'InkstoneUnified',{value:Object.freeze({connect})})
})()
