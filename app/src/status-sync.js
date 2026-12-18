import {$,icon} from './ui.js'
const eventName='ink-sync-activity'
export function reportSyncActivity(phase,label=''){
 window.dispatchEvent(new CustomEvent(eventName,{detail:{phase,label}}))
}
export function syncBadge(manual={},scheduled={},available=true){
 const state=(phase,glyph,label)=>({phase,glyph,label})
 if(!available)return state('idle','RefreshCcw','打开同步设置')
 if(manual.phase==='busy'||scheduled.busy)return state('busy','RefreshCcw',manual.label||'正在运行定期同步')
 if(scheduled.offPending)return state('paused','CircleAlert','正在关闭定期同步')
 if(manual.phase==='error'&&!(scheduled.lastOK>manual.at))return state('error','CircleAlert','上一项同步操作未完成，点击查看详情')
 if(scheduled.paused)return state('paused','CircleAlert','定期同步已暂停，点击查看原因')
 if(scheduled.enabled&&scheduled.lastRun&&(!scheduled.lastOK||scheduled.lastRun>scheduled.lastOK))return state('error','CircleAlert','定期同步尚未成功，点击查看详情')
 if(manual.phase==='verified'||scheduled.enabled&&scheduled.lastOK){
  const at=Math.max(manual.phase==='verified'?manual.at||0:0,scheduled.enabled?scheduled.lastOK||0:0)
  return state('verified','CircleCheck','最近同步完成'+(at?' · '+new Date(at).toLocaleString('zh-CN'):''))
 }
 return state('idle',scheduled.enabled?'History':'RefreshCcw',scheduled.enabled?'等待定期同步':'定期同步未启用，点击打开同步设置')
}
export function setupStatusSync(){
 const button=$('#status-sync')
 if(!button)return
 let scheduled={},manual={},rendered='',polling=false,timer
 const schedule=window.inkSync?.schedule
 button.hidden=false
 function paint(){
  const {phase,glyph,label}=syncBadge(manual,scheduled,!!schedule||!!window.inkSync)
  const key=phase+'|'+label
  if(key===rendered)return
  rendered=key
  button.dataset.sync=phase
  button.innerHTML=icon(glyph,15)
  button.title=label
  button.setAttribute('aria-label',label)
 }
 window.addEventListener(eventName,({detail})=>{
  const {phase,label}=detail||{}
  if(phase==='busy')manual={...manual,before:manual.phase,label:typeof label==='string'?label.slice(0,52):'',phase}
  else if(phase==='idle')manual={...manual,phase:manual.before||'',label:''}
  else if(['error','verified'].includes(phase))manual={phase,at:Date.now()}
  paint()
 })
 async function read(){
  if(polling||document.hidden)return
  polling=true
  clearTimeout(timer)
  try{scheduled=await schedule.status()||{}}catch{/* Keep the last confirmed status. */}
  finally{polling=false;paint();if(!document.hidden)timer=setTimeout(read,scheduled.busy?850:4000)}
 }
 if(typeof schedule?.status==='function'){
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else void read()})
  void read()
 }
 paint()
}
