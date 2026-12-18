import {themedConfirmation} from './themed-confirm.js'
// Settings dialogs are disposable. The job and its last receipt live at the
// application level so that closing/reopening a dialog cannot cancel an install.
import {manageAgent,agentAvailable,safeText} from './ai-agent-native.js'
import {toast} from './ui.js'

let task=null
const managed=action=>['install','update','rollback'].includes(action)
const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB'

function paint(){
 const root=document.querySelector('dialog[open] .ag-engine')
 if(!root||!task)return false
 const q=s=>root.querySelector(s)
 const {pending,status,failed,downloaded,total,action,finished}=task
 const cancel=q('[data-ag-cancel]'),bar=q('[data-ag-progress]'),label=q('[data-ag-bytes]'),badge=q('[data-ag-badge]')
 for(const b of root.querySelectorAll('[data-ag-maintain]'))b.disabled=pending||!agentAvailable()
 q('[data-ag-pref=path]').disabled=pending
 q('[data-ag-pick]').disabled=pending
 const probe=action==='status'
 badge.textContent=pending?(probe?'检测中':'处理中'):task.missing?'未安装':failed?'未通过':
  task.version?(probe?'已就绪':action==='check'?'已验证':'已安装'):'已完成'
 badge.dataset.state=pending?'pending':task.missing?'missing':failed?'error':task.version?'ok':''
 cancel.hidden=!pending||probe
 cancel.disabled=!!task.controller?.signal.aborted
 const location=q('[data-ag-detected]')
 location.textContent=task.detected?(managed(action)?'受管安装：':'本次检查：')+task.detected:''
 location.hidden=!task.detected
 q('#ag-status').textContent=status
 q('#ag-status').dataset.error=String(failed&&!task.missing)
 const install=q('[data-ag-maintain=install]'),check=q('[data-ag-maintain=check]')
 install.className=task.missing?'primary':'neutral'
 check.className=task.missing?'neutral':'primary'
 bar.hidden=label.hidden=!managed(action)||failed
 if(finished){bar.value=100;label.textContent='100% · 完成校验'}
 else if(total>0){
  // Do not present downloaded bytes as a successful install.
  const percent=Math.min(100,Math.floor(100*downloaded/total))
  bar.value=percent;label.textContent='下载 '+percent+'% · '+size(downloaded)+' / '+size(total)
 }else{
  bar.removeAttribute('value')
  label.textContent=downloaded>0?'已下载 '+size(downloaded):'正在处理…'
 }
 if(bar.hasAttribute('value'))bar.setAttribute('aria-valuetext',label.textContent)
 else bar.removeAttribute('aria-valuetext')
 return true
}
export function bindMaintenance(panel,ctx,getPrefs,logs){
 const paintWithLogs=()=>{
  const shown=paint()
  const log=document.querySelector('dialog[open] .ag-engine .ag-logs pre')
  if(log)log.textContent=logs()
  return shown
 }
 panel.querySelector('[data-ag-cancel]').onclick=()=>{
  if(task?.pending)task.controller.abort(Error('已取消操作。'))
 }
 const path=panel.querySelector('[data-ag-pref=path]')
 // Status is local file discovery + SHA-256 only. The explicit connection
 // check still owns starting the engine and testing its MCP handshake.
 async function start(action,pathChanged=false){
  if(task?.pending||!agentAvailable())return
  const probe=action==='status'
  if(probe&&document.querySelector('#ag-task[data-state=running]')){
   const badge=panel.querySelector('[data-ag-badge]')
   badge.dataset.state='pending';badge.textContent='任务中'
   panel.querySelector('#ag-status').textContent='智能体正在执行任务。任务结束后可重新检测。'
   return
  }
  const question=action==='rollback'?'下载并验证较早的官方兼容版，替换砚记受管目录中的 OpenCode？不会覆盖自定义路径。':'从 OpenCode 官方发布页下载并校验固定兼容版本，安装到本机受管目录？不会覆盖现有系统安装。'
  if(managed(action)){
   const approved=await themedConfirmation({title:'确认 OpenCode 维护',message:question,accept:'确认并继续'})
   if(!approved||!panel.isConnected||task?.pending||!agentAvailable())return
  }
  const job=task={action,path:getPrefs(ctx).path,controller:new AbortController(),pending:true,status:probe?'正在本机查找并校验 OpenCode…':'已提交，等待本机服务响应…',failed:false,downloaded:0,total:0,finished:false}
  const progress=(text,bytes={})=>{
   if(text)job.status=text
   if(Number.isSafeInteger(bytes.receivedBytes)&&bytes.receivedBytes>=0)job.downloaded=bytes.receivedBytes
   if(Number.isSafeInteger(bytes.totalBytes)&&bytes.totalBytes>0)job.total=bytes.totalBytes
   paintWithLogs()
  }
  paintWithLogs()
  try{
   const result=await manageAgent(action,job.path,job.controller,progress)
   job.finished=true
   job.version=safeText(result.version,25)
   if(probe&&(!job.version||!result.path))throw Error('检测结果不完整，请检查本机程序。')
   const message=probe?'已校验 OpenCode '+job.version+' 的本机文件。':safeText(result.status)||'操作已结束'
   const pinned=safeText(result.pinned,25)
   job.detected=safeText(result.path,1024)
   job.status=[message,job.version&&!message.includes(job.version)?'版本 '+job.version:'',
    pinned&&pinned!==job.version&&!message.includes(pinned)?'兼容版本 '+pinned:'',
    managed(action)&&job.path?'仍使用自定义路径，清空后改用受管程序。':''].filter(Boolean).join(' · ')
  }catch(e){
   job.missing=probe&&e?.code==='not-installed'
   job.failed=true;job.status=safeText(e?.message)||'未能完成操作。'
   if(managed(action))document.querySelector('dialog[open] .ag-engine [data-ag-section=binary]')?.setAttribute('open','')
  }finally{
   job.pending=false
   job.controller=null
   if(pathChanged)job.status='路径已更改 · '+job.status
   if(!paintWithLogs()&&managed(action)){
    job.unseen=true
    toast(job.failed?'OpenCode：'+job.status:'OpenCode 维护完成。可在「AI 智能体」中查看详情。',job.failed)
   }
  }
 }
 for(const button of panel.querySelectorAll('[data-ag-maintain]'))button.onclick=()=>start(button.dataset.agMaintain)
 path.addEventListener('change',()=>{
  if(!task?.pending&&task?.path!==getPrefs(ctx).path)void start('status',true)
 })
 // Do not supersede an active install or erase an unseen completion receipt
 // when a user closes Settings and opens it again during the transfer.
 if(task?.pending||task?.unseen&&task.path===getPrefs(ctx).path){
  task.unseen=false
  if(task.failed&&managed(task.action))panel.querySelector('[data-ag-section=binary]').open=true
  paintWithLogs()
 }else if(agentAvailable())void start('status')
}
