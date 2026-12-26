// Opt-in foreground v2 automation. The previous upload-only policy is never
// upgraded silently. Every cycle pulls verified revisions before pushing.
import {desktopExitPending, trackDesktopWork} from './desktop-work.js'
import {reportSyncActivity} from './status-sync.js'

export async function performPairedRound({bridge, ctx, safe, ackReady,onStart=()=>{}}){
 if(!bridge?.pair||typeof bridge.exclusiveScoped!=='function'||!safe())return 'idle'
 const policy=await bridge.schedule.status()
 if(!policy?.enabled||!policy.bidirectional||policy.paused||policy.offPending||policy.busy||!safe())return 'idle'
 const vaultId=ctx.vaultId(),provider=policy.provider
 if(!['webdav','s3'].includes(provider))return 'idle'
 const request=async (send,action,deltaTicket)=>{
  const result=await send({action,vaultId,provider,...(deltaTicket?{deltaTicket}:{})})
  if(!result?.ok)throw Error(result?.error||'双向同步步骤未完成')
  return result
 }
 const allowed=async()=>{
  const confirmed=await bridge.schedule.status()
  return confirmed?.enabled&&confirmed.bidirectional&&!confirmed.paused&&!confirmed.offPending&&
    confirmed.provider===provider&&confirmed.target===policy.target&&ctx.vaultId()===vaultId&&safe()
 }
 return trackDesktopWork(()=>bridge.exclusiveScoped(async send=>{
  if(!await allowed())return 'idle'
  onStart()
  const got=await request(send,'pair-pull')
  if(!safe())return 'deferred'
  if(!got.unchanged){
   const review=await ackReady.review(got,ctx)
   if(review.rows.some(r=>!['add','replace'].includes(r.mode)))throw Error('有删除或冲突需要核对。未应用。')
   if(!safe())return 'deferred'
   await request(send,'pair-ready',review.ticket)
   if(!await allowed())return 'deferred'
   await ackReady.fresh(review,ctx.notes())
   if(!safe())return 'deferred'
   await ctx.apply(review)
   await request(send,'pair-ack',review.ticket)
  }
  if(!await allowed())return 'received'
  await request(send,'schedule-run')
  return 'verified'
 }))
}

export function attachPairedSync({ctx, ackReady, enabled, quick=false,pollMS=30000}){
 const bridge=window.inkSync
 if(!bridge?.pair)return null
 let epoch=0,timer,inFlight=false,lastChange=0,holdUntil=0,failures=0,manualRequested=false,runOnce=true
 function enqueue(delay){
  clearTimeout(timer)
  timer=setTimeout(()=>void run(),delay)
 }
 function edited(){
  epoch++;lastChange=Date.now()
  if(!inFlight)enqueue(2400)
 }
 async function run(){
  if(inFlight)return
  if(desktopExitPending())return
  if(document.hidden){enqueue(pollMS);return}
  if(Date.now()<holdUntil&&!manualRequested){enqueue(Math.min(pollMS,holdUntil-Date.now()));return}
  const manual=manualRequested
  if(!enabled(manual)||Date.now()-lastChange<1800){enqueue(Math.min(pollMS,3200));return}
  const own=epoch
  const stable=()=>epoch===own&&!document.hidden&&!desktopExitPending()&&enabled(manual)
  inFlight=true
  let launched=false,announced=false
  try{
   if(runOnce){
    runOnce=false
    const p=await bridge.schedule.status()
    if(p?.bidirectional&&p.onOpen===false&&!manual&&!lastChange)return
   }
   const result=await performPairedRound({bridge,ctx,ackReady,safe:stable,onStart:()=>{announced=true;reportSyncActivity('busy','正在同步笔记')}})
   launched=result!=='idle'
   if(result==='verified'||result==='received'){failures=0;holdUntil=0;reportSyncActivity('verified')}
   else if(announced)reportSyncActivity('idle')
   if(launched)manualRequested=false
  }catch(error){
   console.warn('双向同步未完成',error instanceof Error?error.message:'')
   failures=Math.min(failures+1,5)
   holdUntil=Date.now()+30000*2**(failures-1)
   manualRequested=false
   reportSyncActivity('error')
  }finally{
   inFlight=false
   if(!launched&&manual)manualRequested=false
   enqueue(epoch!==own?2400:pollMS)
  }
 }
 const resume=()=>{if(!document.hidden&&!inFlight)enqueue(400)}
 window.addEventListener('focus',resume)
 window.addEventListener('online',resume)
 document.addEventListener('visibilitychange',resume)
 if(quick)enqueue(850)
 return {edited,jump:()=>{manualRequested=true;holdUntil=0;enqueue(0)}}
}
