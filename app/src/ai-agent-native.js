// Bridges the actual WebView bindings. No direct HTTP, model loop or
// interpretation of provider prose is permitted in the UI.
import {startAgentRequest,guardCredentials,scrubCredentials} from './ai-provider.js'

export const agentAvailable=()=>['Start','Poll','Reply','Cancel'].every(s=>typeof window['inkAgent'+s]==='function')
export const agentMode=m=>['agent','ask','plan'].includes(m)
export const limitRanges={
 maxSteps:['工具步数上限',2,60,16],
 timeoutSec:['任务超时（秒）',30,1800,240],
 maxTokens:['输出预算（Token）',512,64000,8192],
 maxContext:['上下文上限（约 Token）',8192,256000,65536],
}
// Public tabs and backend routes are deliberately separate. Legacy values
// remain valid for restoration, but don't introduce extra tabs.
export const tabOptions=[['chat','对话'],['agent','智能体']]
export const modeOptions=[...tabOptions,['ask','只读查库'],['plan','只读规划'],['quick','本地编辑']]
export function normalizeMode(value){
 const key=typeof value==='string'?value.trim().toLowerCase():''
 if(['quick-edit','quick_edit','edit','快捷编辑'].includes(key))return 'quick'
 return modeOptions.some(([m])=>m===key)?key:'chat'
}
export const scopeOptions=[['app','仅应用设置'],['selection','仅当前选文'],['current','当前笔记'],['folder','当前文件夹'],['selected','指定引用笔记'],['library','整个笔记库']]
export const permissionNames=Object.freeze({readonly:'只读模式',confirm:'全部确认',auto:'安全自动',trust:'完全信任'})
export const permissionOptions=Object.entries(permissionNames)
export const agentLogs=[]
export function safeText(value,limit=600){
 return scrubCredentials(value).replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9_.+/=-]{6,}/gi,'[凭据已隐藏]')
 .replace(/(?:[?&]|\b)(?:key|api[-_]?key|auth(?:orization)?|password|token|secret)\s*[=:]\s*[^\s,;&]+/gi,'[凭据已隐藏]')
 .replace(/\bsk-[A-Za-z0-9_-]{12,}/g,'[密钥已隐藏]').slice(0,limit)
}
function snapshot(x){
 try{
  const raw=JSON.stringify(x,(key,v)=>/(?:^|_)(?:secret|api_?key|password|access_?token|authorization|cookie|credential|path|base64)(?:$|_)/i.test(key)?undefined:typeof v==='string'?safeText(v,320):v,2)
  return raw.length>1800?raw.slice(0,1799)+'…':raw
 }catch{return '内容无法显示'}
}
function noteLog(message){
 const line=safeText(message)
 if(!line||agentLogs.at(-1)?.message===line)return
 agentLogs.push({time:Date.now(),message:line})
 if(agentLogs.length>60)agentLogs.shift()
}
function stopped(signal){
 return signal.reason instanceof Error?signal.reason:Error('已停止任务。')
}
function limited(promise,signal){
 if(signal.aborted)return Promise.reject(stopped(signal))
 return new Promise((resolve,reject)=>{
  const stop=()=>{cleanup();reject(stopped(signal))}
  const cleanup=()=>signal.removeEventListener('abort',stop)
  signal.addEventListener('abort',stop,{once:true})
  Promise.resolve(promise).then(v=>{cleanup();resolve(v)},e=>{cleanup();reject(e)})
 })
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function runJob(request,controller,progress,invoke){
 if(!agentAvailable())throw Error('OpenCode 需要新版 Windows 桌面程序。仍可使用快速聊天或快捷编辑。')
 const {signal}=controller
 signal.throwIfAborted()
 let id='',done=false,last='',steps=0,repeated=0,duplicate=0
 const completed=new Set()
 const cancel=()=>{if(id&&!done)try{Promise.resolve(window.inkAgentCancel(id)).catch(()=>{})}catch{}}
 signal.addEventListener('abort',cancel,{once:true})
 const timer=setTimeout(()=>controller.abort(Error('任务超时，已停止后续步骤。')),(request.timeoutSec||240)*1000)
 try{
  const start=request.action==='run'?startAgentRequest(request):window.inkAgentStart(request)
  const ticket=await limited(Promise.resolve(start).then(t=>{
   id=t?.id||''
   if(signal.aborted)cancel()
   return t
  }),signal)
  if(!id||ticket?.error)throw Error(safeText(ticket?.error)||'未能启动 OpenCode。')
  let previous='',lastBytes=''
  const logLines=new Set()
  for(;;){
   signal.throwIfAborted()
   const event=await limited(window.inkAgentPoll(id),signal)
   signal.throwIfAborted()
   if(!event||!['running','error','cancelled','done'].includes(event.state))throw Error('OpenCode 返回了无法识别的任务状态。')
   const status=safeText(event.status,250)
   const bytes=[event.receivedBytes,event.totalBytes].join(':')
   if(status!==previous&&status||bytes!==lastBytes&&bytes!==':'){
    if(status&&status!==previous&&!event.logs?.length)noteLog(status)
    previous=status;lastBytes=bytes
    progress?.(status,{receivedBytes:event.receivedBytes,totalBytes:event.totalBytes})
   }
   if(Array.isArray(event.logs))for(const line of event.logs.slice(-12)){
    if(logLines.has(line))continue
    logLines.add(line);noteLog(line)
   }
   if(event.state!=='running'){
    done=true
    if(event.state==='cancelled')throw Error('已停止任务。')
    if(event.state==='error'||event.error){
     const err=Error(safeText(event.error)||status||'OpenCode 任务失败。')
     if(request.action==='status'&&event.errorCode==='not-installed')err.code=event.errorCode
     throw err
    }
    return event
   }
   const call=event.call
   if(call){
    if(!invoke||!call.id||!call.name)throw Error('收到意外的工具请求，已停止。')
    if(completed.has(call.id)){
     if(++duplicate>8)throw Error('工具结果未被确认，已阻止重复执行。')
    }else{
     duplicate=0
     if(++steps>request.maxSteps)throw Error('已达到工具步数上限。')
     const signature=JSON.stringify([call.name,call.arguments])
     repeated=signature===last?repeated+1:1;last=signature
     if(repeated>3)throw Error('检测到连续重复的工具请求，已停止。')
     completed.add(call.id)
     // A cancelled task still waits for any already committed atomic write
     // to finish its read-back. A pending confirmation resolves false on abort.
     const result=await invoke(call,async()=>{
      signal.throwIfAborted()
      const current=await limited(window.inkAgentPoll(id),signal)
      if(current?.state!=='running'||current.call?.id!==call.id||JSON.stringify([current.call.name,current.call.arguments])!==signature||current.call.readOnly!==call.readOnly||current.call.requiresConfirmation!==call.requiresConfirmation){
       controller.abort(Error('原工具请求已失效，未批准此操作。'))
       return false
      }
      return true
     })
     signal.throwIfAborted()
     const accepted=await limited(window.inkAgentReply(id,call.id,result),signal)
     if(!accepted?.ok)throw Error(safeText(accepted?.error)||'未能交付工具结果，已阻止本次操作重试。')
     continue
    }
   }
   await limited(pause(150),signal)
  }
 }catch(error){
  noteLog(safeText(error?.message)||'任务异常')
  throw error
 }finally{
  clearTimeout(timer)
  signal.removeEventListener('abort',cancel)
  if(!done&&!signal.aborted)cancel()
 }
}
export function manageAgent(action,path,controller,progress){
 if(!['status','check','install','update','rollback'].includes(action))throw Error('不支持的维护操作。')
 return runJob({action,path:['check','status'].includes(action)?path:'',timeoutSec:action==='status'?30:action==='check'?90:['install','update'].includes(action)?900:240},controller,progress)
}
// A task-specific grant is issued in the UI, never inferred from the prompt.
// End the narrow grant once anything except trusted display state was read.
const trustedReads=new Set(['get_setting','get_settings','get_layout','list_settings','search_settings','list_commands','search_commands','get_command_schema','get_app_info'])
function safeAppearance(call,preview){
 if(!call||call.name!==preview.command||!call.arguments||Object.keys(call.arguments).length!==1)return false
 if(call.name==='switch_theme')return ['dark','light','system'].includes(call.arguments.theme)
 return ['toggle_sidebar','toggle_focus_mode'].includes(call.name)&&typeof call.arguments.enabled==='boolean'
}
export async function executeAgent(ctx,opts){
 const {controller,taskId,mode,permission,scope,noteIds,selection,settings,confirm,progress,event,source,committing}=opts
 const {signal}=controller
 if(!ctx.registry||!agentMode(mode))throw Error('当前版本未连接砚记命令中心。')
 const writable=mode==='agent'&&['confirm','auto','trust'].includes(permission)
 let reviewed=false,confirmLive=null,pendingCall=null,automatic=false
 let grant=permission==='auto'&&opts.appearanceGrant===true
 const checkScope=()=>{if(opts.validateScope&&!opts.validateScope())throw Error('授权的文件夹内容已变化。请重新选择范围。')}
 checkScope()
 const task=ctx.registry.start({
  taskId,mode,scope,noteIds,selection,displayPolicy:permission,permission:writable?'confirm':'readonly',
  signal,disabled:settings.disabled,attachments:settings.attachments,allowTrashReview:settings.allowTrashReview,
  verifyHumanReview:async()=>{
   checkScope()
   return reviewed&&!!confirmLive&&!signal.aborted&&await confirmLive()
  },
  confirm:async preview=>{
   if(!writable||!confirmLive||signal.aborted)return false
   automatic=preview.humanOnly!==true&&(permission==='trust'
    ? preview.direct===true&&pendingCall?.name===preview.command
    : grant&&safeAppearance(pendingCall,preview))
   const yes=automatic||await confirm(preview)
   reviewed=yes===true&&!signal.aborted&&await confirmLive()
   checkScope()
   return reviewed&&!signal.aborted
  }
 })
 let lastWrite=''
 try{
  const tools=task.list().filter(t=>!settings.disabled.includes(t.name)&&(writable||t.readOnly===true))
  if(!tools.length)throw Error('当前权限下无可调用工具，请检查智能体设置。')
  const allowed=new Map(tools.map(t=>[t.name,t]))
  const request={
   action:'run',path:settings.path,mode,tools,model:opts.model,effort:opts.effort,
   endpoint:opts.endpoint,prompt:opts.prompt,...(opts.images?.length?{images:opts.images}:{}),maxSteps:settings.maxSteps,
   maxTokens:settings.maxTokens,maxContext:settings.maxContext,timeoutSec:settings.timeoutSec
  }
  return await runJob(request,controller,progress,async (call,recheck)=>{
   const tool=allowed.get(call.name)
   const title=tool?.description?.split(/[，。；（]/)[0]
   const row={name:safeText(call.name,90),title:safeText(title,44),state:'active',at:Date.now()}
   event(row)
   try{
    signal.throwIfAborted()
    if(!tool||(!writable&&tool.readOnly!==true))throw Error('该工具未获本轮授权。')
    if(typeof call.readOnly==='boolean'&&call.readOnly!==tool.readOnly)throw Error('工具权限声明不一致。')
    if(!tool.readOnly&&call.requiresConfirmation===false)throw Error('修改必须经用户确认。')
    const signature=JSON.stringify([call.name,call.arguments])
    guardCredentials(signature)
    if(!tool.readOnly&&signature===lastWrite)throw Error('已执行过相同修改，请先核对结果。')
    checkScope()
    if(tool.readOnly&&!trustedReads.has(call.name))grant=false
    reviewed=false;automatic=false;pendingCall=call;confirmLive=tool.readOnly?null:recheck
    committing(!tool.readOnly)
    const result=await task.invoke(call.name,call.arguments,call.id)
    if(result?.ok!==true||result?.verified!==true)throw Error('砚记未能验证这一步的实际结果。')
    // Never forward a pasted local key to a model as note or attachment data.
    // The native broker checks Windows-protected secrets independently.
    if(tool.readOnly)guardCredentials(JSON.stringify(result))
    if(result.changed&&!tool.readOnly)lastWrite=signature
    row.state='verified';row.changed=!!result.changed;row.description=snapshot(result)
    row.automatic=automatic&&reviewed
    if(result.taskId===taskId&&typeof result.operationId==='string')row.operationId=result.operationId
    if(!tool.readOnly&&!row.automatic)grant=false
    source(task.sources())
    return tool.readOnly?result:{...result,approved:reviewed}
   }catch(e){
    row.state='failed';row.description=safeText(e?.message)||'工具执行失败。'
    return {ok:false,error:row.description}
   }finally{confirmLive=null;pendingCall=null;committing(false);event(row)}
  })
 }finally{task.finish()}
}
