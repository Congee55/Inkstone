// Classify from IDs and validated scan metadata only; never inspect a recycled body's doc or assets.
const InkRecords39=(()=>{
 function classify(s,k,n,heads){
  const row=s.rows[k],pending=s.c32q?.has(k)||s.c32material?.has(k),gone=!n||n.trash;
  if(!pending&&gone){
   if(!row&&!heads.length)return 'skip'; // never shared; nothing to delete on the server
   if(heads.length===1&&heads[0].deleted){
    if(!row&&!n||row?.deleted&&heads[0].rev===row.rev)return 'skip';
   }
  }
  // Keep missing-history, concurrent heads, live remote restore and tombstone confirmation paths.
  return gone&&(n?.trash||row?.rev||heads.length&&heads.every(h=>h.deleted))||heads.length===1&&heads[0].deleted?'deletion':'note'
 }
 function schedule(s,keys,folders,local,heads){
  const kind=new Map,work=[];let notes=0,deletions=0;
  for(const k of keys){const type=classify(s,k,local.get(k),heads[k]||[]);if(type==='skip')continue;
   kind.set(k,type);work.push(k);if(type==='deletion')deletions++;else notes++}
  s.records39={kind,notes,deletions,folders:folders.length,done:0,ddone:0,fdone:0};return work
 }
 function done(s,k){const p=s.records39;if(!p)return;if(p.kind.get(k)==='deletion')p.ddone++;else p.done++;s.textDone=p.done}
 function summary(s){const p=s?.records39;return p?'正文 '+p.done+' / '+p.notes+' · 删除记录 '+p.ddone+' / '+p.deletions+' · 目录 '+p.fdone+' / '+p.folders:''}
 function retry(e,attempt){
  if(['DAV_LOGIN','DAV_FORBIDDEN','DAV_TLS','DAV_VAULT','DAV_HISTORY','DAV_CONDITIONS','SYNC_VERIFY','SYNC_UNSUPPORTED','LOCAL_CREDENTIAL'].includes(e?.diag38)||['attention','capability','session-closed','user-paused'].includes(e?.kind))return 0;
  if(!['temporary','network-policy','native-busy','sync-timeout'].includes(e?.kind)&&attempt>2)return 0;
  return Math.min(86400000,Math.max(Number(e?.retryAfterMs32)||0,Math.min(300000,30000*2**Math.min(4,Math.max(0,attempt-1)))))
 }
 return {classify,schedule,done,summary,retry}
})();
