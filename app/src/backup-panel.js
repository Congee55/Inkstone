import {rememberManualArchive} from './file-locations.js'
import {desktopExitPending,trackDesktopWork} from './desktop-work.js'
import { $, $$, esc, download, dateKey, toast, uid } from './ui.js'
import {configureHistory,historyPolicy} from './backup-history.js'
import {exportArchive,readArchive} from './backup-archive.js'
import {exportMarkdownFolder,markdownZip,markdownZipFiles,readMarkdownDirectory,importMarkdownFolder,markdownCount} from './markdown-exchange.js'
import {flushSaves,pending,readOnlyVault} from './storage.js'

const native=()=>typeof globalThis.inkVaultArchive==='function'
const archive=(action,options={})=>globalThis.inkVaultArchive({action,...options})
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const errorText=e=>String(e?.message||e||'请重试')
const field=(key,label,value,min,max)=>'<label class="ink-archive-field"><span>'+label+'</span><input required type="number" min="'+min+'" max="'+max+'" value="'+value+'" name="'+key+'"></label>'
const button=(id,name,kind='neutral')=>'<button type="button" class="'+kind+'" data-archive="'+id+'">'+name+'</button>'
const checked=(name,label,on=true)=>'<label class="ink-check"><input type="checkbox" name="'+name+'" '+(on?'checked':'')+'>'+label+'</label>'
let scheduled=false,observer,working=false,checking=false,lastFailure=0
// Serialise single-field changes, including changes from a just-closed panel.
// Each operation merges its field into the last *confirmed* policy, never
// into another in-flight edit or unfinished input in an adjacent field.
let policyLane=Promise.resolve()
function queuePolicy(run){
 const task=trackDesktopWork(()=>policyLane.then(run))
 policyLane=task.catch(()=>{})
 return task
}
const historyFields=['minutes','limit','days','budget']
const backupFields=['enabled','hours','keep','automaticHistory']
const policyStatus=name=>'<p class="ink-policy-state" role="status" data-policy-state="'+name+'">更改后自动保存</p>'
function bindPolicies(node,ctx,desktop){
 const q=s=>$(s,node),input=name=>q('[name="'+name+'"]')
 const scope=ctx.meta().vaultId
 const controls=desktop?[...historyFields,...backupFields]:historyFields
 const revisions=new Map()
 let local
 const tell=(type,text,state='')=>{
  if(!node.isConnected){if(state==='error')toast(text,true);return}
  const out=q('[data-policy-state="'+type+'"]')
  out.dataset.state=state;out.textContent=text
 }
 const actual=name=>name==='automaticHistory'?'history':name
 const read=name=>historyFields.includes(name)?historyPolicy()[name]:local?.[actual(name)]
 const restore=name=>{
  const el=input(name)
  if(el.type==='checkbox')el.checked=!!read(name)
  else el.value=read(name)
 }
 const showDirectory=()=>{
  q('[data-archive-dir]').textContent=(local.dir||'尚未选择备份目录')+
   (local.last?' · 最近成功：'+new Date(local.last).toLocaleString('zh-CN'):'')
 }
 const valid=p=>p&&Number.isInteger(p.hours)&&p.hours>=1&&p.hours<=720&&Number.isInteger(p.keep)&&p.keep>=1&&p.keep<=100&&
   typeof p.history==='boolean'&&typeof p.enabled==='boolean'&&typeof p.dir==='string'&&(!p.enabled||p.dir)
 const matchesCurrent=(p,expected)=>valid(p)&&['enabled','hours','keep','history','dir'].every(k=>p[k]===expected[k])
 const load=async()=>{
  if(!node.isConnected)return
  historyFields.forEach(restore)
  q('[data-policy=history]').disabled=false
  if(!desktop)return
  try{
   local=await archive('policy')
   if(!valid(local))throw Error('备份设置无效。')
   backupFields.forEach(restore);showDirectory()
   q('[data-policy=backup]').disabled=false
  }catch(e){
   q('[data-archive-dir]').textContent='未能读取本机设置'
   tell('backup',errorText(e)+' 请重新打开此页再试。','error')
  }
 }
 policyLane.then(load)
 function submit(name,value){
  const history=historyFields.includes(name),kind=history?'history':'backup'
  const version=revisions.get(name)
  tell(kind,'正在保存…')
  return queuePolicy(async()=>{
   try{
    if(ctx.meta().vaultId!==scope||desktopExitPending())throw Error('笔记库已切换或即将关闭，未保存更改。')
    if(value===read(name)){tell(kind,'已保留当前设置');return}
    if(history){
     const updated={...historyPolicy(),[name]:value}
     await ctx.policy(updated)
     configureHistory(updated)
     tell(kind,'历史策略已保存','saved')
    }else{
     if(!local)throw Error('尚未读取备份设置。')
     const next={...local,[actual(name)]:value}
     if(next.enabled&&!next.dir)throw Error('请先选择独立目录，再开启定期备份。')
     const {enabled,hours,keep,history:includeHistory}=next
     const matches=p=>matchesCurrent(p,next)
     let saved
     try{
      saved=await archive('configure',{enabled,hours,keep,history:includeHistory,confirmPicked:name==='dir'?value:''})
      if(!matches(saved))throw Error('未确认备份设置。')
     }catch(error){
      // A lost reply does not mean that the native atomic write failed.
      // Reconcile it with the persisted policy before we accept another edit.
      saved=await archive('policy').catch(()=>null)
      if(!matches(saved)){
       if(!matchesCurrent(saved,local)){
        local=null
        q('[data-policy=backup]').disabled=true
        throw Error('未能核对备份设置，请重新打开此页再试。')
       }
       throw error
      }
     }
     local=saved;showDirectory();lastFailure=0
     tell(kind,'定期备份设置已保存','saved')
     // The native scheduler rechecks the interval before starting a job.
     if(enabled)void policyLane.then(runIfDue)
    }
   }catch(e){
    if(name!=='dir'&&(history||local)&&revisions.get(name)===version)restore(name)
    tell(kind,errorText(e),'error')
   }
  })
 }
 for(const name of controls){
  const el=input(name),kind=historyFields.includes(name)?'history':'backup'
  const dirty=()=>revisions.set(name,(revisions.get(name)||0)+1)
  if(el.type==='checkbox'){
   el.onchange=()=>{dirty();submit(name,el.checked)}
   continue
  }
  let edited=false
  el.oninput=()=>{dirty();edited=true;tell(kind,'按 Enter 或点别处保存')}
  el.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();el.blur()}}
  el.onchange=el.onblur=()=>{
   if(!edited)return
   edited=false
   if(!el.checkValidity()||!Number.isSafeInteger(el.valueAsNumber)){
    const version=revisions.get(name)
    restore(name)
    policyLane.then(()=>{
     if(revisions.get(name)!==version)return
     restore(name)
     tell(kind,'请输入 '+el.min+' 至 '+el.max+' 的整数。已恢复原值。','error')
    })
    return
   }
   submit(name,el.valueAsNumber)
  }
 }
 return path=>submit('dir',path)
}
function nativeJob(action,options={}){return trackDesktopWork(()=>runNativeJob(action,options))}
async function runNativeJob(action,options){
 if(working)throw Error('备份任务仍在运行，请稍后再试。')
 working=true
 try{
  let s=await archive(action,options)
  while(s?.busy){
   await pause(190)
   s=await archive('status')
  }
  if(s?.error)throw Error(s.error)
  return s?.result?.path?s.result:null
 }finally{working=false}
}
async function ensureSynced(){
 if(readOnlyVault()||!await flushSaves()||pending())throw Error('仍有修改未落盘。请先重试保存，或使用应急导出。')
}
async function runIfDue(){
 if(!native()||desktopExitPending()||checking||working||pending()||readOnlyVault()||Date.now()-lastFailure<600000)return
 checking=true
 try{
  const p=await archive('policy')
  if(desktopExitPending()||!p?.enabled||p.last&&Date.now()-p.last<p.hours*3600000)return
  const result=await nativeJob('tick')
  if(result)observer?.('自动备份已验证：'+result.path)
 }catch(e){
  lastFailure=Date.now()
  const message='本次自动备份未完成，旧备份保留。'+errorText(e)
  observer?.(message,true);toast(message,true)
 }finally{checking=false}
}
export function startArchiveTimer(){
 if(scheduled||!native())return
 scheduled=true
 setTimeout(runIfDue,15000)
 setInterval(runIfDue,60000)
}
export function bindBackupPanel(root,ctx){
 if(!ctx)return
 const p=historyPolicy(),desktop=native(),node=document.createElement('div')
 node.className='ink-archives'
 const section=(heading,details)=>'<section class="ink-setting-group"><h4>'+heading+'</h4><div>'+details+'</div></section>'
 const actions=buttons=>'<div class="ink-settings-actions">'+buttons+'</div>'
 node.innerHTML=section('完整 ZIP 备份',
  checked('history','包含版本历史')+
  actions(button('export','生成并校验 ZIP','primary')+button('copy','导入为副本')+(desktop?button('restore','恢复到新库')+button('switch','切换至已有库'):''))+
  '<p class="subtle">保留回收站、文件夹、链接和去重原件。不包含 AI 会话与凭据。ZIP 未加密，请妥善保存。'+
  (desktop?'':'浏览器备份与副本导入限 256 MiB；恢复为独立文件库请使用桌面版。')+'</p>'+
  '<input hidden type="file" data-archive-file="zip" accept=".zip"><div class="ink-archive-review" data-review></div>')+
  section('Markdown 目录交换',checked('yaml','写入 YAML 标题、文件夹、标签及星标')+
   actions(button('markdown','导出目录 ZIP')+(typeof window.showDirectoryPicker==='function'?button('write-dir','导出到文件夹'):'')+button('read-dir','导入目录')+button('read-md','导入目录 ZIP'))+
   '<input hidden type="file" webkitdirectory multiple data-archive-file="directory"><input hidden type="file" accept=".zip" data-archive-file="markdown">'+
   '<p class="subtle">活动笔记与相对路径 assets/ 原件。可能损失裁剪、颜色、折叠和合并单元格等格式。不会访问所选目录以外的文件。</p>')+
  section('版本历史 · 每篇笔记',
   '<fieldset disabled data-policy="history" aria-label="版本历史策略"><div class="ink-archive-grid">'+
    field('minutes','间隔（分钟）',p.minutes,1,60)+field('limit','最多条数',p.limit,1,30)+
    field('days','保留天数',p.days,1,3650)+field('budget','预算（MiB）',p.budget,1,48)+'</div></fieldset>'+
   policyStatus('history')+'<p class="subtle">从下次快照起生效。历史仅引用附件原件；单篇超出预算时保留旧版本并提醒。</p>')+
  (desktop?section('定期 ZIP 备份 · 仅本机',
    '<fieldset disabled data-policy="backup" aria-label="定期 ZIP 备份策略">'+
    checked('enabled','砚记打开时按间隔检查并备份',false)+
    '<div class="ink-backup-directory"><p class="subtle wrappable" data-archive-dir>正在读取本机设置…</p>'+button('choose','选择独立目录')+'</div>'+
    '<div class="ink-archive-grid">'+field('hours','间隔（小时）',24,1,720)+field('keep','保留份数',7,1,100)+'</div>'+
    checked('automaticHistory','定期备份也包含历史')+'</fieldset>'+policyStatus('backup')+
    '<p class="subtle">只轮换此处生成且未改动的备份。关闭定期备份不会删除文件。</p>'):'')+
   '<div role="status" aria-live="polite" class="ink-archive-feedback" data-feedback></div>'
 root.append(node)
 const q=s=>$(s,node),input=k=>q('[name="'+k+'"]')
 function status(text,failed=false){
  if(!node.isConnected){if(text)toast(text,failed);return}
  const output=q('[data-feedback]')
  output.textContent=text;output.classList.toggle('warn',failed)
 }
 observer=status
 const setDirectory=bindPolicies(node,ctx,desktop)
 let busy=false
 const attempt=async fn=>{
  if(busy)return
  busy=true
  const controls=$$('button',node)
  controls.forEach(b=>b.disabled=true)
  try{await policyLane;await fn()}catch(e){if(e?.name!=='AbortError')status(errorText(e),true)}
  finally{busy=false;controls.forEach(b=>b.disabled=false)}
 }
 let accept
 const review=(message,label,fn)=>{
  accept=fn
  const target=q('[data-review]')
  target.innerHTML='<div class="ink-tip"><p class="wrappable">'+esc(message)+'</p>'+button('accept',label,'primary')+' '+button('cancel','取消')+'</div>'
  target.scrollIntoView({block:'nearest'})
 }
 const select=kind=>q('[data-archive-file="'+kind+'"]').click()
 const offerCopy=async (type,files)=>{
  if(!files.length)return
  status('正在检查所选内容…')
  let total,copy
  if(type==='zip'){
   if(files[0].size>256*1024*1024)throw Error('超过副本导入容量，请用桌面版「恢复到新库」。')
   const pack=await readArchive(new Uint8Array(await files[0].arrayBuffer()))
   total=pack.count;copy=()=>pack.asCopies()
  }else{
   if(type==='markdown'&&files[0].size>256*1024*1024)throw Error('Markdown ZIP 超过 256 MiB。')
   const data=type==='markdown'?markdownZipFiles(new Uint8Array(await files[0].arrayBuffer())):await readMarkdownDirectory(files)
   total=markdownCount(data)
   if(!total)throw Error('所选目录没有 Markdown 笔记。')
   copy=()=>importMarkdownFolder(data,ctx.folder())
  }
  const source=ctx.meta().vaultId
  status('')
  review('将新增 '+total+' 篇笔记，使用新编号，不覆盖当前库同名内容。','确认导入副本',async()=>{
   await ensureSynced()
   if(source!==ctx.meta().vaultId)throw Error('已切换笔记库，请重新选择。')
   const bundle=await copy()
   if(source!==ctx.meta().vaultId||!node.isConnected)throw Error('窗口已关闭或笔记库已切换，未新增笔记。')
   await ctx.add(bundle)
   status('已导入并保存 '+total+' 篇副本。')
  })
 }
 for(const el of $$('[data-archive-file]',node))el.onchange=()=>{
  const files=[...el.files];el.value=''
  attempt(()=>offerCopy(el.dataset.archiveFile,files))
 }
 async function doAction(action){
  if(action==='accept'||action==='cancel'){
   const saved=accept;accept=null;q('[data-review]').replaceChildren()
   if(action==='accept'&&saved)await saved()
   return
  }
  q('[data-review]').replaceChildren();accept=null;status('')
  if(action==='copy')return select('zip')
  if(action==='read-dir')return select('directory')
  if(action==='read-md')return select('markdown')
  if(action==='export'){
   await ensureSynced()
   const history=input('history').checked
   status('正在收集原件并校验 SHA-256…')
   if(desktop){
    const {localNamespace,vaultId}=ctx.meta()
    const result=await nativeJob('export',{history})
    if(result)rememberManualArchive(localNamespace||vaultId,result.path)
    return status(result?'已校验 '+result.notes+' 篇笔记、'+result.assets+' 份原件：'+result.path:'')
   }
   const meta=structuredClone(ctx.meta()),notes=structuredClone(await ctx.notes())
   const bytes=await exportArchive(meta,notes,history)
   if(ctx.meta().serial!==meta.serial)throw Error('备份过程中内容已改变，请重新生成。')
   download('Inkstone-'+dateKey()+'.zip',bytes,'application/zip')
   return status('已完成 ZIP 校验，已发起下载。')
  }
  if(action==='restore'){
   await ensureSynced();status('请依次选择 ZIP 和独立目录。')
   const result=await nativeJob('restore')
   if(!result)return status('')
   status('新库已验证，当前库未更改。')
   return review('恢复了 '+result.notes+' 篇笔记、'+result.assets+' 份原件：'+result.path+'。下次启动切换到此库？','下次启动打开新库',async()=>{
    await ensureSynced();await archive('activate')
    status('已设置下次启动打开新库。请完全退出砚记并重新打开。')
   })
  }
  if(action==='switch'){
   await ensureSynced()
   const path=await archive('switch')
   return status(path?'已安排切换，请完全退出砚记后重新打开：'+path:'')
  }
  if(action==='markdown'||action==='write-dir'){
   const destination=action==='write-dir'?await window.showDirectoryPicker({mode:'readwrite'}):null
   await ensureSynced()
   status('正在生成 Markdown 与相对资源目录…')
   const files=await exportMarkdownFolder(await ctx.notes(),ctx.schema(),{yaml:input('yaml').checked})
   if(!destination){
    download('Inkstone-Markdown-'+dateKey()+'.zip',markdownZip(files),'application/zip')
    return status('目录 ZIP 已生成，解压后将 Markdown 和 assets/ 放在一起。')
   }
   const name='Inkstone-'+dateKey()+'-'+uid().slice(0,8)
   const directory=await destination.getDirectoryHandle(name,{create:true})
   for await(const _ of directory.values())throw Error('目标子目录已存在且不为空，未写入。')
   const assets=await directory.getDirectoryHandle('assets',{create:true})
   for(const [p,bytes] of Object.entries(files)){
    const handle=await (p.startsWith('assets/')?assets:directory).getFileHandle(p.split('/').at(-1),{create:true})
    const stream=await handle.createWritable()
    try{await stream.write(bytes);await stream.close()}catch(error){await stream.abort().catch(()=>{});throw error}
   }
   return status('目录已导出：'+name)
  }
  if(action==='choose'){
   const path=await archive('choose')
   if(path)await setDirectory(path)
  }
 }
 node.onclick=e=>{
  const key=e.target.closest('button[data-archive]')?.dataset.archive
  if(!key)return
  e.stopPropagation();attempt(()=>doAction(key))
 }
}
