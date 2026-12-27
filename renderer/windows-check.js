// Desktop host has one foreground native job. A round checks one authoritative
// item at a time. Progress/detail never contains a title, URL or credential.
const InkWinCheck=(()=>{
 const live=new WeakMap, timers=new WeakMap;
 const ops={scan:'等待远端清单',read:'正在读取并核验远端正文',get:'正在接收附件分块',has:'正在核对附件分块',put:'正在发送附件分块','put-batch':'正在发送附件分块',commit:'等待远端确认写入',watch:'等待远端通知'};
 const writes=new Set(['commit','put','put-batch']);
 function progress(s,paint){if(timers.has(s))return;timers.set(s,setTimeout(()=>{timers.delete(s);paint()},180))}
 function detail(s){if(s?.winFolders37)return '正文已处理，正在核对笔记夹。';const q=s&&live.get(s);if(!q||Date.now()-q.at<12000)return '';return ops[q.op]+'，尚未收到结果。可暂停新任务；不要断开或重建库。'}
 function wrap(fn,paint){return async(s,op,...args)=>{
  if(!ops[op])return fn(s,op,...args);
  const x={op,at:Date.now()};live.set(s,x);const timer=setTimeout(()=>{if(live.get(s)===x)paint()},12100);
  try{return await fn(s,op,...args)}catch(e){
   if(s.userHold)throw e;
   const k=e?.kind||(/超时|timed?\s*out/i.test(e?.message||'')?'sync-timeout':'');
   if(k==='attention'){e.stopItem37=true;throw e}
   const unconfirmed=!k&&e?.nativeReply37===true;
   if(!unconfirmed&&!['sync-timeout','temporary','native-busy'].includes(k))throw e;
   const unknown=writes.has(op)&&k!=='native-busy';
   const msg=unknown?'远端写入结果尚未确认。本轮已停止；请重新核对远端后再继续。' :unconfirmed?'未能确认远端返回的结果，本轮已停止；请先检查连接和远端库，再重试核对。':k==='native-busy'?'本机正处理另一项任务，本轮核对已结束，将在空闲时重试。':k==='sync-timeout'?'等待远端返回超时，本轮核对已结束。':'暂时无法完成远端核对，本轮已结束。';
   const n=Number(s.textDone)||0,t=Number(s.textTotal)||0;
   const err=Object.assign(new Error(msg+(t?' 本轮已处理 '+Math.min(n,t)+' / '+t+' 项。':'')),{kind:k||'unconfirmed',retryAfterMs32:e?.retryAfterMs32||0,roundStop37:true,uncertain37:unknown||unconfirmed});throw err
  }finally{clearTimeout(timer);if(live.get(s)===x)live.delete(s)}
 }}
 function failed(s,e){
  if(!e?.roundStop37)return;
  s.winRetry37=(s.winRetry37||0)+1;s.full31=false;
  if(e.uncertain37||s.winRetry37>=3)s.paused=true;
  s.problem31=e.message+(s.paused?' 自动任务已暂停，请点重试。':' 本机笔记已保留。');s.retry31='重试';
 }
 function count(s){const n=s?.textDone,t=s?.textTotal;return Number.isSafeInteger(n)&&Number.isSafeInteger(t)&&t>0?'已处理正文 '+Math.min(n,t)+' / '+t:''}
 return {wrap,detail,count,progress,failed}
})();
