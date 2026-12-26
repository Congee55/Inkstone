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