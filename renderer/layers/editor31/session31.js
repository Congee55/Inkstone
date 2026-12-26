// SPDX-License-Identifier: GPL-3.0-only
// Controller uses native handles, never reconstructs credentials or grants from labels.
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
  function clear(s){s.nextChoice=s.choice=null;s.cursor='';s.full31=false;s.watching31=false;a.clearItems()}
  function disconnectClosed(s){if(!owned(s))return;const local=s.cfg.Local;a.stopTimer();a.inhibit(local);a.stop();detached='同步会话已超时关闭，请重新连接';a.report(detached);a.paint()}
  function afterClosed(s){if(owned(s)&&s.closed31&&!s.cfg.ResumeHandle&&!s.draft31&&!s.cfg.DraftHandle){disconnectClosed(s);return true}return false}
  function problem(s,e){
   if(!owned(s))return;
   if(closed(e)){clear(s);s.paused=true;s.closed31=true;s.problem31='同步会话已超时关闭，请重新连接';s.retry31='重新连接';a.stopTimer()}
   else if(stale(e)){clear(s);s.paused=true;s.stale31=true;s.problem31='远端位置已变化，正在刷新对账摘要。';s.retry31='刷新核对';a.stopTimer()}
   else{s.full31=false;s.problem31=e?.kind==='capability'?'此服务未通过安全写入复核，未恢复自动同步。请核对服务或重新连接并使用只读预览。':e?.kind==='save-pending'?'本机笔记尚未保存完成，请稍后重试核对。':e?.kind==='foreground'?'请返回砚记前台后重试核对。':isTimeout(e)?'同步请求超时，本机笔记已保留。请重新核对。':e?.kind==='attention'?'连接、授权或数据校验未通过，已暂停。请核对连接。':e?.kind==='network-policy'?'当前网络不符合已选同步策略。' :saturated(e)?'本机仍在处理其他请求，未能取得最新对账摘要。请稍后重试。':e?.kind==='temporary'?'暂时无法读取远端状态，请检查连接后重试。':'本轮核对未完成，本机笔记已保留。请检查连接后重试。';s.retry31='重试';if(isTimeout(e)){s.paused=true;s.nextChoice=null;a.stopTimer()}}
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
  async function scan(s){safe(s);const r=await bounded(a.call(s,'scan'),30000);safe(s);return r.Heads||{}}
  function changed(s,heads){snapshot(s,heads,true);clear(s);s.stale31=false;s.paused=true;s.problem31='远端位置已更新：'+s.count31+' 项，本机 '+a.api.notes().filter(n=>!n.trash).length+' 篇。请核对新摘要后再确认。';s.retry31='';a.report(s.problem31)}
  async function refreshAfterStale(s){if(!owned(s)||!s.stale31||s.refreshing31)return;s.refreshing31=true;try{const h=await scan(s);changed(s,h)}catch(e){if(owned(s)){s.stale31=false;problem(s,e);a.report(s.problem31)}}finally{s.refreshing31=false;if(owned(s))a.paint()}}
  async function run(){
   if(flight)return;const s=a.current();if(!s){if(detached){a.focus();a.report(detached)}return}
   if(!owned(s)||s.cfg.ReadOnly||s.refreshing31||s.pendingAdmin||s.series?.running)return;
   const approval=s.paused||!s.firstConfirmed||s.closed31||s.stale31;const ticket={s};flight=ticket;a.stopTimer();a.paint();
   try{
    if(s.userHold){await a.unhold();return}
    // Wait only for the current, owned round/watch; pendingAdmin prevents a successor.
    s.pendingAdmin=true;const until=Date.now()+35000;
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
     if((approval||repaired)&&before!=null&&before!==stamp(h)){changed(s,h);return}
     snapshot(s,h,true);s.guard31=(approval||repaired)?s.basis31:null;s.closed31=s.stale31=false;s.problem31=s.retry31='';s.paused=false;
     try{await a.round()}catch(e){if(!closed(e))throw e;problem(s,e)}
     if(!owned(s)||!s.closed31||repaired)return;
     s.paused=true;s.nextChoice=s.choice=null;if(!await recoverOnce())return;h=await readHeads()
    }
   }catch(e){if(owned(s)&&e?.kind!=='cancelled'){problem(s,e);s.paused=true;a.report(s.problem31)}}
   finally{if(flight===ticket)flight=null;if(owned(s)){if(s.stale31)await refreshAfterStale(s);a.paint()}else a.paint()}
  }
  function model(){
   const s=a.current(),items=s?a.count():0;const now=Date.now();const valid=s&&owned(s);
   const phase=!s?(detached?'closed':'local'):!s.device?'connecting':s.closed31?'closed':s.refreshing31||s.stale31?'refresh':s.cfg.ReadOnly?'readonly':s.userHold?'paused':s.problem31&&s.retry31?'retry':s.paused?s.firstConfirmed?'paused':'pending':s.firstConfirmed?'active':'connecting';
   return {phase,busy:!!flight||!!s?.refreshing31||!!s?.pendingAdmin||a.busy(),confirmed:!!s?.firstConfirmed,consistent:!!valid&&phase==='active'&&!items&&!flight&&(!a.busy()||s.watching31)&&a.api.ready()&&s.full31===true&&!s.problem31&&!s.remotePending29&&!s.heldMedia?.size&&!s.holdForLink&&navigator.onLine!==false,lastOK:s?.lastOK||0,items,error:s?.problem31||(!s?detached:''),recoverLabel:s?.retry31||(!s&&detached?'重新连接':''),listening:!!valid&&s.watching31===true&&!s.paused&&!s.problem31&&now-s.watchAt31<45000,polling:!!valid&&phase==='active'&&s.cfg.Provider!=='hub'&&!s.problem31&&!s.holdForLink&&navigator.onLine!==false,loading:!!flight||!!s?.refreshing31}
  }
  function began(s,cfg,heads){detached='';s.draft31=prepared.get(cfg)||cfg.DraftHandle||'';snapshot(s,heads,true)}
  return {run,problem,afterClosed,snapshot,changed,refreshAfterStale,model,began,reset(){detached=''},fresh(s){if(owned(s)){s.problem31=s.retry31='';s.stale31=false}},recover:()=>run()}
 }
 return {make,remember,closed,stale,bounded,stamp}
})();