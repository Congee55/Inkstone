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
 return Object.freeze({begin,observe,committed,finish});
})();
