import { $, esc, toast, uid, title } from './ui.js'
import { checkedDoc } from './editor.js'
import { assertInlineSource, compactAssets, inlineAssets } from './asset-store.js'
import { readOnlyVault, hasSaveError, pending as saving } from './storage.js'
import { needsIdentityCommit } from './doc-identity.js'
import { desktopExitPending, trackDesktopWork } from './desktop-work.js'
import { transferMarkup, transferMonitor, size as syncSize } from './sync-progress.js'
import {reportSyncActivity} from './status-sync.js'
import { scheduleMarkup, checkDraft, providerLabel, activeChannel, isAutoChannel, paintScheduleTabs } from './sync-schedule.js'

const state={provider:'webdav',profiles:{},saved:{},revision:'',target:'',approvedRemote:'',review:null,busy:false,job:null,commits:[],repo:'',scheduleEpoch:0,disabling:false,resume:null}
const idPattern=/^[0-9a-f][0-9a-f-]{15,79}$/i
const asString=(value,max)=>typeof value==='string'?value.slice(0,max):''
function safeNote(n){
 if(!n||!idPattern.test(n.id))throw Error('同步包含有不支持的笔记编号')
 const now=Date.now()
 return {
  id:n.id,title:asString(n.title,140),folder:asString(n.folder,100)||'同步笔记',
  tags:Array.isArray(n.tags)?n.tags.slice(0,20).map(x=>asString(x,30)).filter(Boolean):[],
  doc:checkedDoc(n.doc),star:n.star===true,trash:n.trash===true,
  created:Number.isFinite(n.created)?n.created:now,updated:Number.isFinite(n.updated)?n.updated:now,
  versions:Array.isArray(n.versions)?n.versions.slice(0,6).map(v=>({at:Number(v.at)||now,title:asString(v.title,140),doc:checkedDoc(v.doc)})):[],
 }
}
function snapshot(raw){
 const o=JSON.parse(raw)
 if(o?.kind!=='inkstone-vault'||o.version!==1||!Array.isArray(o.notes)||o.notes.length>3000)throw Error('不是可同步的砚记 JSON 笔记库（上限 3,000 篇）')
 assertInlineSource(o)
 const notes=o.notes.map(safeNote),seen=new Set()
 for(const n of notes){if(seen.has(n.id))throw Error('同步包里有重复编号');seen.add(n.id)}
 return {notes,folders:Array.isArray(o.folders)?o.folders.map(x=>asString(x,100)).filter(Boolean).slice(0,500):[]}
}
const bytes=new TextEncoder()
async function sha(text){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.encode(text))),x=>x.toString(16).padStart(2,'0')).join('')
}
const material=n=>JSON.stringify([n.title,n.folder,n.tags,!!n.star,!!n.trash,n.doc])
const fingerprint=n=>sha(material(n))
// A vault may contain thousands of notes. Limit crypto work in flight, keep
// the original review order, and never skip fresh validation before merging.
async function compareBatch(items,fn){
 const results=[]
 for(let i=0;i<items.length;i+=12)results.push(...await Promise.all(items.slice(i,i+12).map(fn)))
 return results
}
export async function prepareSync(raw, local, baseline={}, fromGit=false){
 const incoming=snapshot(raw), rows=[], hashes={}, byId=new Map(local.map(n=>[n.id,n]))
 const previous=new Set(local.filter(n=>n.syncSource).map(n=>n.syncSource.id+'|'+n.syncSource.digest))
 const compared=await compareBatch(incoming.notes,async r=>{
   const existing=byId.get(r.id),content=material(r),rh=await sha(content)
   if(!existing||!fromGit&&baseline[r.id]===rh)return {r,rh,existing}
   const localContent=material(existing)
   return {r,rh,existing,lh:localContent===content?rh:await sha(localContent)}
 })
 for(const {r,rh,existing,lh} of compared){
   hashes[r.id]=rh
   if(!existing){if(!r.trash)rows.push({mode:'add',n:r});continue}
   if(!lh||lh===rh)continue
   if(!fromGit&&baseline[r.id]===lh)rows.push({mode:r.trash?'trash':'replace',n:r,expected:lh})
   else if(!r.trash){
    const id=uid(),label=fromGit?'Git 恢复':'同步冲突'
    const known=previous.has(r.id+'|'+rh)
    if(!known)rows.push({mode:'copy',n:{...r,id,title:(r.title||'无标题').slice(0,115)+'（'+label+'）',syncSource:{id:r.id,digest:rh}},original:r.id,expected:lh})
   }
 }
 return {rows,hashes,folders:incoming.folders}
}
export async function assertFresh(review, notes){
 const byId=new Map(notes.map(n=>[n.id,n]))
 await compareBatch(review.rows,async row=>{
   const existing=byId.get(row.original||row.n.id)
   if(row.mode==='add'&&existing)throw Error('预览后本机笔记有变动，请重新拉取')
   if(row.expected&&(!existing||await fingerprint(existing)!==row.expected))throw Error('预览后本机笔记有变动，请重新拉取')
 })
}
export function syncJSON(notes,folders){
 // Explicitly project portable fields even on a compatibility host. Local
 // version history, synchronization state and AI/provider data never leave.
 const visible=notes.map(({id,title,folder,tags,doc,star,trash,created,updated})=>({id,title,folder,tags,doc,star,trash,created,updated}))
 return JSON.stringify({kind:'inkstone-vault',version:1,notes:visible,folders})
}
async function legacyPayload(ctx){
 const raw=syncJSON(await inlineAssets(ctx.notes()),ctx.folders())
 if(bytes.encode(raw).length>48*1024*1024)throw Error('兼容快照超过 48 MiB，请改用增量协议或 ZIP 备份。')
 snapshot(raw)
 return raw
}
const deltaOn=()=>window.inkSync?.delta===true
function deltaTarget(p,c){
 if(p==='github')return 'GitHub · '+c.endpoint+' · '+(c.branch||'默认分支')+' / inkstone-v2/manifest.json'
 if(p==='gitee')return 'Gitee · '+c.endpoint+' · '+(c.branch||'默认分支')+' / inkstone-vault.json（旧版只读）'
 if(p==='git')return '当前库的本机 Git · 独立 v2 版本库'
 return c.endpoint+'.v2/manifest.json'
}
export async function deltaReview(got,ctx,commit=''){
 const report=got.delta
 if(!report?.ticket)throw Error('没有可确认的增量预览。')
 const local=new Map(ctx.notes().map(n=>[n.id,n])),rows=[]
 for(const row of report.rows||[]){
  const prev=local.get(row.id),mode=row.mode
  if(!['add','replace','trash','copy','keep'].includes(mode))throw Error('未知合并操作。')
  let n=row.note
  if(mode==='trash'||mode==='keep'){
   if(!prev)throw Error('本机笔记已改变，请重新拉取。')
   n=mode==='trash'?{...prev,trash:true,deleted:Date.now(),updated:Date.now()}:prev
  }else{
   if(!n||n.schemaVersion!==2||!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(n.id)||!Array.isArray(n.tags)||typeof n.folder!=='string'||typeof n.title!=='string')throw Error('远端文件不是支持的笔记格式。')
   if((mode==='add'||mode==='copy')&&local.has(n.id)||mode==='replace'&&!prev)throw Error('合并目标已改变，请重新拉取。')
   // Validate against the full editor schema but retain the exact allowlisted
   // structure so a re-read can be compared to the reviewed content hash.
   checkedDoc(n.doc)
   n={...n,versions:[],revision:mode==='replace'?prev.revision||0:0}
  }
  rows.push({mode,n,original:mode==='copy'?row.id:undefined,expected:prev?await fingerprint(prev):undefined})
 }
 return {delta:true,ticket:report.ticket,rows,folders:report.folders||[],commit,vault:ctx.vaultId()}

}
const hosted=p=>p==='github'||p==='gitee'
const secrets=new Set(['password','secretKey','sessionToken','token'])
// Only the immutable, validated JSON is retained, never live note objects.
// Do not use it until the authenticated host confirms a matching HTTP 304.
let lastPull,expiry
function forgetPull(){
 clearTimeout(expiry);lastPull=null
}
function keepPull(raw,key,baseKey,got){
 forgetPull()
 if(got.revision&&got.cacheTicket){
  lastPull={raw,key,baseKey,revision:got.revision,ticket:got.cacheTicket}
  expiry=setTimeout(forgetPull,10*60*1000)
 }
}
// A DAV account can expose a completely different object at the same URL.
// Legacy URL-only baselines cannot prove account ownership. A first divergent
// pull therefore retains a conflict copy rather than replacing local data.
const revisionKey=(provider,c)=>provider+'|'+JSON.stringify([c.endpoint,c.username||'',c.accessKey||'',c.region||'',c.branch||''])
const baselineKey=async key=>'sync-v2|'+await sha(key)
const targetLabel=(p,c)=>hosted(p)?providerLabel[p]+' · '+c.endpoint+' · '+(c.branch||'默认分支')+' / inkstone-vault.json':c.endpoint
function targetFields(p,f){
 const input=String(f.endpoint||'').trim()
 if(!input)throw Error(hosted(p)?'请填写私有仓库地址':'请填写同步地址')
 if(hosted(p)){
  const repo=input.replace(new RegExp('^https://'+p+'\\.com/','i'),'').replace(/\/$/,'').replace(/\.git$/,'')
  if(!/^[\w-][\w.-]{0,100}\/[\w-][\w.-]{0,100}$/.test(repo)||repo.includes('..'))throw Error('请填写「所有者/仓库名」或 '+providerLabel[p]+' 的 HTTPS 仓库地址，不要附带令牌。')
  return {endpoint:repo,branch:f.branch||'',token:f.token||''}
 }
 let url
 try{url=new URL(input)}catch{throw Error('请填写完整的 HTTPS 地址')}
 if(url.protocol!=='https:'||url.username||url.password||/[?#\\\r\n]/.test(input)||/%2f|%5c/i.test(input)||/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(input))throw Error('请使用 HTTPS 地址，不要包含账号、密码、查询参数或相对路径。')
 if(p==='webdav'){
  if(f.davPath){
   const parts=f.davPath.replace(/^\/+|\/+$/g,'').split('/')
   if(parts.some(x=>!x||x==='.'||x==='..'||/[\\?#\x00-\x1f]/.test(x)))throw Error('目录只能包含相对路径，不要填写查询参数、上级目录或账号。')
   url.pathname=url.pathname.replace(/\/?$/,'/')+parts.map(encodeURIComponent).join('/')+'/'
  }
  if(/^\/(dav|webdav)$/i.test(url.pathname))url.pathname+='/'
  if(url.pathname.endsWith('/'))url.pathname+='inkstone.json'
  return {endpoint:url.href,username:f.username||'',password:f.password||''}
 }
 const r2=url.hostname.endsWith('.r2.cloudflarestorage.com')
 if(f.bucket||f.objectKey){
  if(!f.bucket||!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/.test(f.bucket)||f.bucket.includes('..'))throw Error('分栏填写时，请提供有效桶名。')
  if(url.pathname!=='/')throw Error('分栏填写时，服务地址只填域名。若使用完整对象地址，请清空桶名和对象名。')
  const key=f.objectKey||'inkstone.json'
  if(key.split('/').some(s=>!s||s==='.'||s==='..')||key.includes('\\'))throw Error('对象名应为文件路径，例如 notes/inkstone.json。')
  url.pathname='/'+f.bucket+'/'+key.split('/').map(encodeURIComponent).join('/')
 }else{
  if(url.pathname==='/')throw Error('请填写完整对象地址，或同时提供桶名。')
  if(url.pathname.endsWith('/'))url.pathname+='inkstone.json'
 }
 if(r2&&url.pathname.split('/').filter(Boolean).length<2)throw Error('R2 路径需要包含桶名和对象名，例如 /私有桶/inkstone.json。')
 return {endpoint:url.href,region:f.region||(r2?'auto':''),accessKey:f.accessKey||'',secretKey:f.secretKey||'',sessionToken:f.sessionToken||''}
}
function connection(p,f,s=state.saved[p]){
 const c=targetFields(p,f)
 // Only opt in for the exact saved identity; native code rechecks this after
 // decryption. Never combine half a manually entered S3 pair with stored data.
 if(f.remember&&s?.remember&&s.provider===p&&s.endpoint===c.endpoint&&
    ['username','accessKey','region'].every(k=>(s[k]||'')===(c[k]||''))&&
    ((s.branch||'')===(c.branch||'')||!s.branch&&f.autoBranch===c.branch)&&
    ![...secrets].some(k=>c[k]))c.useStored=true
 return c
}
function restoreForm(p,s){
 if(!s||s.provider!==p||!s.endpoint)return {}
 const f={endpoint:s.endpoint,remember:s.remember===true}
 if(p==='webdav'){
  f.username=s.username||''
  if(s.directory&&f.endpoint.endsWith('/inkstone.json'))f.endpoint=f.endpoint.slice(0,-'inkstone.json'.length)
 }else if(p==='s3'){
  f.region=s.region||'';f.accessKey=s.accessKey||''
  if(s.split){
   const url=new URL(s.endpoint),[,bucket,...parts]=url.pathname.split('/')
   const split={...f,endpoint:url.origin,bucket,objectKey:parts.map(decodeURIComponent).join('/')}
   if(targetFields(p,split).endpoint===s.endpoint)return split
  }
 }else if(hosted(p))f.branch=s.branch||''
 return f
}
function timing(got){
 if(!got.elapsedMs)return ''
 const t=got.elapsedMs<1000?got.elapsedMs+' ms':(got.elapsedMs/1000).toFixed(2)+' 秒'
 const size=got.readBytes>=1048576?(got.readBytes/1048576).toFixed(2)+' MiB':Math.ceil(got.readBytes/1024)+' KiB'
 return '（'+t+(got.cached?' · 无需重新下载':got.readBytes>1?' · '+size:'')+'）'
}
function syncBreakdown(pending){
 const b=pending.breakdown
 if(!b)return ''
 const pdf=b.pdfs?'（其中 PDF '+Number(b.pdfs)+' 份，'+syncSize(b.pdfBytes)+'）':''
 const delta=b.base?'相比上次确认：'+Number(b.changedNotes)+' 篇正文、'+Number(b.addedAssets)+' 份新增附件，共 '+syncSize(b.candidateBytes)+'，另计清单。':'首次确认本机基线。远端已有的完整文件不会重复上传。'
 return '<div id="sync-breakdown"><strong>正文 '+syncSize(b.noteBytes)+'　附件 '+syncSize(b.assetBytes)+pdf+'</strong><p>'+delta+'</p><small>发布前会下载核验原件。内容大小不等于实际上传或下载流量。</small></div>'
}
function statusError(e){return e instanceof Error?e.message:'本机同步请求失败，请检查数据大小并重试。'}
let currentSettingsPanel
export function openSync(ctx,m,only=""){
 if(!["","git","gitee"].includes(only))return
 if(!m)return
 currentSettingsPanel?.dispose()
 const visible=()=>m.isConnected&&m.closest('dialog')?.open===true
 let timer=null,monitor,updateSchedule=()=>{}
 const instance={visible,draw:(...args)=>draw(...args),schedule:()=>updateSchedule(),offResult(text,error){
  const status=m.querySelector('#sync-status')
  if(status){m.querySelector('#ink-schedule-card')?.after(status);status.textContent=text;status.dataset.kind=error?'error':'info'}
 },dispose(){clearTimeout(timer);timer=null;monitor?.dispose()}}
 currentSettingsPanel=instance
 m.classList.add('ink-sync-panel')
 if(typeof window.inkSync!=='function'){
  m.innerHTML='<div class="ink-tip"><strong>仅桌面端可用</strong><p>请在砚记 Windows 应用中设置同步。浏览器备用版不会连接外部同步服务。</p></div>'
  return
 }
 const schedule=!only&&window.inkSync.schedule
 // Keep the vault policy outside of the manual connection forms. Switching
 // tabs may redraw a form but must not reset or retarget this card.
 m.innerHTML=(schedule?'<section id="ink-schedule-card" class="ink-schedule-card" aria-labelledby="sync-schedule-title"></section>':'')+
  '<section id="ink-sync-manual" aria-labelledby="ink-sync-manual-title"></section>'
 if(!only){
  const legacy=document.createElement('details'),label=document.createElement('summary');label.textContent='旧版连接与定期上传';legacy.append(label,...m.children);m.append(legacy);ctx.unifiedSync?.mount(m)
 }
 const manual=m.querySelector('#ink-sync-manual')
 let scheduleHTML=''
 monitor=transferMonitor(m,state,()=>visible()&&instance===currentSettingsPanel,providerLabel)
 let statusRead=0
 const checkSchedule=async loop=>{
  if(!schedule||!visible()||instance!==currentSettingsPanel)return
  const epoch=state.scheduleEpoch,serial=++statusRead
  const stale=()=>instance!==currentSettingsPanel||!visible()||state.scheduleEpoch!==epoch||statusRead!==serial||state.disabling
  try{
   const fresh=await schedule.status()
   if(stale())return
   if(!fresh||typeof fresh.enabled!=='boolean')throw Error('自动同步状态无效')
   if(state.scheduleUnknown||JSON.stringify(fresh)!==JSON.stringify(state.schedule)){
    const status=m.querySelector('#sync-status')
    if(!state.job&&status&&!manual.contains(status)&&status.dataset.kind!=='error'&&
       (fresh.paused!==state.schedule?.paused||fresh.target!==state.schedule?.target))status.textContent=''
    state.scheduleUnknown=false;state.schedule=fresh;updateSchedule()
   }
  }catch{
   if(stale())return
   // A failed status read is not evidence that the timer is off. Keep
   // the independent Off control available for a pending or active policy.
   state.schedule={...state.schedule,reason:'未能读取定期同步状态，请稍后再试。'}
   state.scheduleUnknown=true
   updateSchedule()
  }finally{
   if(loop&&visible()&&instance===currentSettingsPanel)timer=setTimeout(()=>checkSchedule(true),state.schedule?.busy?400:1300)
  }
 }
 const stopped='已停止后续操作。如已提交，请重新拉取核对结果。'
 const checkStopped=()=>{if(state.job?.stopped||state.job?.superseded)throw Error(stopped)}
 const fetch=async args=>{
  checkStopped()
  // Resuming obtains a new native preview and never replays an approval.
  if(state.job&&['webdav','s3','github'].includes(args.provider)&&['delta-prepare','delta-push','delta-pull'].includes(args.action)){
   state.job.resume={provider:args.provider,key:revisionKey(args.provider,args),vault:args.vaultId,pull:args.action==='delta-pull'}
  }
  let value
  try{value=await window.inkSync(args)}catch{throw Error('本机同步请求失败。请检查快照大小，若刚刚上传，请先拉取确认。')}
  // Stop a late reply from starting another request in a multi-step task.
  checkStopped()
  if(!value?.ok)throw Error(value?.error||'同步操作失败')
  return value
 }
 let pending=null,pendingSchedule=null,draft=null
 function draw(text='',kind='info',scheduledFeedback=false){
  const p=only||(['git','gitee'].includes(state.provider)?'webdav':state.provider), f=state.profiles[p]||{}, isHosted=hosted(p), delta=deltaOn(),incremental=delta&&p!=='gitee'
  const local=p!=='git'&&window.inkSync.profiles===true,saved=state.saved[p]
  const rowInput=(name,label,placeholder='',type='text')=>`<label class="ink-setting-field">${label}<input type="${type}" name="${name}" placeholder="${esc(type==='password'&&f[name]?'本次已填写，留空沿用':placeholder)}" ${type!=='password'?`value="${esc(f[name]||'')}"`:'autocomplete="new-password"'} spellcheck="false"></label>`
  const review=state.review
  const reviewRows=review?review.rows.slice(0,30).map(({mode,n})=>`<li><strong>${({add:'新增',replace:'更新',copy:'保留冲突副本',keep:'远端删除与本机修改冲突 · 保留本机',trash:'移入回收站'})[mode]}</strong> ${esc(title(n))}</li>`).join(''):''
  const remoteFields=()=>{
   if(isHosted)return `${p==='github'?'<p class="subtle">使用已初始化的私有仓库。令牌须有目标仓库的 Contents 读写权限。</p>':
    `<div id="ink-gitee-warning" class="ink-sync-warning" role="note"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 4.4a2 2 0 0 1 3.4 0L22 18.5a2 2 0 0 1-1.7 3H3.7a2 2 0 0 1-1.7-3Z"/><path d="M12 9v5m0 3v.1"/></svg>
       <div><strong>${delta?'Gitee 只读取旧版快照，不支持自动同步':'Gitee 旧版快照 · 令牌安全提示'}</strong>${delta?'请仅使用私有仓库的只读令牌。':'请限制私有仓库的令牌权限。'}令牌会随查询参数发送，可能被 Gitee 记录。</div></div>`}

    <div class="ink-sync-grid">${rowInput('endpoint','私有仓库','所有者/仓库名 或 HTTPS 仓库地址')}${rowInput('branch','已有分支（可选）','留空自动识别默认分支')}</div>
    <div class="ink-sync-grid">${rowInput('token','访问令牌',delta&&p==='gitee'?'私有仓库只读令牌':'私有仓库读写令牌','password')}${delta&&p==='gitee'?'':rowInput('message','提交说明（可选）',delta?'保存砚记增量版本':'保存砚记笔记库快照')}</div>`
   if(p==='s3')return `
    ${rowInput('endpoint','S3 服务地址或完整对象地址','https://账户ID.r2.cloudflarestorage.com')}
    <div class="ink-sync-grid">${rowInput('bucket','桶名（已有完整地址则留空）','my-private-notes')}${rowInput('objectKey','对象名（可选）','inkstone.json')}</div>
    <div class="ink-sync-grid">${rowInput('region','区域','R2 留空用 auto；其他如 us-east-1')}${rowInput('accessKey','Access Key ID','访问密钥 ID')}</div>
    <div class="ink-sync-grid">${rowInput('secretKey','Secret Access Key','秘密访问密钥，非 API 令牌','password')}${rowInput('sessionToken','会话令牌（可选）','仅使用临时凭据时填写','password')}</div>`
   return `
    <div class="ink-sync-grid">${rowInput('endpoint','WebDAV 服务器或完整地址','https://dav.example.com/dav/')}${rowInput('davPath','子目录（可选）','资料/我的笔记')}</div>
    <div class="ink-sync-grid">${rowInput('username','用户名','服务商提供的 WebDAV 账号')}${rowInput('password','密码或授权码','应用专用密码、授权码或服务密码','password')}</div>
    <details class="ink-sync-notes"><summary>如何填写 WebDAV？</summary><p>在网盘、NAS 或自建服务中开启 WebDAV，复制 HTTPS 连接地址，不要使用网页登录页或分享链接。</p><p>先建好父目录，可填完整目录地址（以 / 结尾）或分开填写服务器与子目录。子目录支持中文与空格。地址也可以指定文件名。账号和密码以服务商的 WebDAV 设置为准。</p></details>`
  }
  if(!visible())return
  m.querySelector('#sync-status')?.remove()
  manual.innerHTML=`<h4 id="ink-sync-manual-title">${only==="gitee"?"Gitee 旧快照 · 只读迁移":only==="git"?"本机 Git 版本历史":"旧版手动同步"}</h4>
    <div class="ink-ai-tabs ink-sync-tabs" role="tablist" aria-label="同步方式">${Object.entries(providerLabel).filter(([k])=>only?k===only:!["gitee","git"].includes(k)).map(([k,l])=>`<button type="button" role="tab" aria-selected="${p===k}" data-sync-tab="${k}">${l}</button>`).join('')}</div>
    ${p==='git'?`${state.repo?`<p class="wrappable"><code>${esc(state.repo)}</code></p>`:''}
     ${delta?'<p class="subtle">按篇保存正文和附件，生成只读 Markdown 差异视图。不提交本地历史、缓存或账户设置。</p>':''}
     <label class="ink-setting-field">提交说明<input id="git-message" maxlength="100" value="保存笔记库版本"></label>
     <div class="ink-settings-actions"><button class="primary" id="git-save">创建 Git 版本</button><button class="neutral" id="git-log">刷新版本列表</button></div>
     ${delta?'<details class="ink-sync-more"><summary>更多 · 旧版迁移</summary><div class="ink-settings-actions"><button class="neutral" id="git-old">读取旧版记录</button></div></details>':''}
     <ul class="ink-git-list">${state.commits.map(c=>`<li><div><strong>${esc(c.message||'保存笔记库版本')}</strong> <code>${esc(String(c.commit||c.id||c.hash||'').slice(0,10))}</code><small>${Number(c.at||c.time||c.timestamp||c.when)?new Date(Number(c.at||c.time||c.timestamp||c.when)).toLocaleString():' '}</small></div><button class="neutral" data-git-commit="${esc(c.commit||c.id||c.hash||'')}">预览恢复</button></li>`).join('')}</ul>`:
     `<form id="sync-connection" autocomplete="off">
       ${incremental?'<small class="subtle">v2 增量同步 · 共用笔记和附件，不上传本机历史或设置。旧设备仍读取原地址。</small>':''}
       ${remoteFields()}
       <p id="ink-sync-target" class="subtle wrappable"></p>
       ${local?`<div class="ink-sync-local">
        <label class="check-field" title="仅当前 Windows 账户可解密。取消勾选再保存会移除已存密码或令牌。"><input id="sync-remember" type="checkbox" ${f.remember?'checked':''}>记住凭据（默认仅本次）</label>
        <button type="button" id="sync-save" class="neutral">保存到本机</button>
        ${saved?'<button type="button" id="sync-forget" class="ink-sync-destructive">删除本机配置</button>':''}
       </div><p id="sync-save-state" class="subtle ink-sync-hint"></p>`:''}
       <div class="ink-settings-actions ink-sync-actions"><button type="button" id="sync-check" class="neutral">测试连接</button><button type="button" id="sync-pull" class="neutral">${delta&&!incremental?'读取旧快照并预览':'拉取并预览'}</button>${delta&&!incremental?'':'<button type="button" id="sync-push-review" class="primary">准备上传</button>'}</div>
       <details class="ink-sync-more"><summary>${incremental?'更多 · 旧版迁移':'更多'}</summary><div class="ink-settings-actions">${incremental?'<button type="button" id="sync-legacy" class="neutral">读取旧快照</button>':''}<button type="button" id="sync-clear" class="neutral">${saved?.endpoint?'还原保存值':'清空输入'}</button></div></details>
      </form>
      ${pending?`<div id="ink-sync-confirm" class="ink-tip"><strong>确认上传到 ${esc(providerLabel[p])}</strong><p class="wrappable">${esc(pending.label)}</p><p>${pending.count} 篇笔记，${pending.delta?pending.trash+' 个删除标记，'+pending.assets+' 份资源，共 '+pending.size+'。':'含附件，不含历史，约 '+pending.size+'。'}</p>${syncBreakdown(pending)}<p>远端内容未加密，读者可查看。${isHosted?'上传将创建 Git 提交，历史版本仍可读取。':pending.delta?'仅在条件写入通过后发布清单。':'首次上传只创建新文件，不覆盖同名文件。'}</p><button id="confirm-push" class="primary">确认上传当前笔记库</button></div>`:''}`
    }
    <p id="sync-status" role="status" data-kind="${kind}" class="subtle">${esc(state.busy?state.job?.label:text)}</p>
    ${review?`<section id="ink-sync-review" class="ink-ai-preview"><strong>${review.rows.length} 项待合并变更</strong><ul>${reviewRows}</ul>${review.rows.length>30?'<p class="subtle">这里只列出前 30 项。</p>':''}<p class="subtle">${review.delta?'核对后才合并。修改冲突保留副本；远端删除和本机修改冲突时保留本机。无明确标记不会删除。':'冲突时保留本机原文和副本。旧快照可能重新带回本机已清除的笔记。'}</p><button id="sync-apply" class="primary">${review.rows.length?'确认合并':'记录远端版本'}</button></section>`:''}
    ${delta?transferMarkup():''}`
  const get=id=>$(id,m)
  const bind=(sel,cb)=>{const b=get(sel);if(b)b.onclick=cb}
  if(scheduledFeedback)get('#ink-schedule-card')?.after(get('#sync-status'))
  const form=get('#sync-connection')
  if(p==='gitee')get('[name=token]')?.setAttribute('aria-describedby','ink-gitee-warning')
  function read(store=true){
   if(!form)return {}
   const inputs=Object.fromEntries([...form.querySelectorAll('input[name]')].map(i=>[i.name,i.name==='password'?i.value:i.value.trim()]))
   const same=['endpoint','username','accessKey','bucket','objectKey','region','branch','davPath'].every(k=>(inputs[k]||'')===(f[k]||''))
   const out={...inputs,remember:get('#sync-remember')?.checked===true}
   if(same&&inputs.branch&&inputs.branch===f.autoBranch)out.autoBranch=f.autoBranch
   const typed=[...secrets].some(k=>inputs[k])
   for(const k of Object.keys(inputs))if(secrets.has(k)&&!typed&&same)out[k]=f[k]||''
   if(store)state.profiles[p]=out
   return out
  }
  function preview(){
   const label=get('#ink-sync-target'),profile=read(false)
   if(!label)return
   let c
   try{
    c=profile.endpoint?connection(p,profile):null
    label.textContent=c?'实际目标：'+(delta?deltaTarget(p,c):targetLabel(p,c)):''
   }catch(e){label.textContent=statusError(e)}
   if(local){
    const hint=get('#sync-save-state')
    hint.textContent=c?.useStored?'已启用本机凭据 · 仅当前 Windows 账户可解密':!profile.remember&&saved?.remember?'再次保存将移除本机凭据。':profile.remember?'将使用当前 Windows 账户加密保存凭据。':'只保存连接设置，不保存密码或令牌。'
    for(const el of form.querySelectorAll('[type=password]')){
     el.dataset.normal??=el.placeholder
     el.placeholder=c?.useStored?'本机已加密保存，留空沿用':profile[el.name]?'本次已填写，留空沿用':saved?.remember?'如需使用新配置，请重新填写':el.dataset.normal
    }
   }
  }
  if(form){
   form.onsubmit=e=>e.preventDefault()
   form.oninput=e=>{
    pending=null;state.resume=null;get('#ink-sync-confirm')?.remove();get('#sync-resume')?.setAttribute('hidden','')
    if(pendingSchedule?.channel===p){pendingSchedule=null;updateSchedule()}
    get('#sync-status').textContent=''
    const forget=get('#sync-forget')
    if(forget){delete forget.dataset.confirm;forget.textContent='删除本机配置'}
    if(['endpoint','username','accessKey','bucket','objectKey','region','branch','davPath'].includes(e.target.name)){
     if(local&&saved?.remember)get('#sync-remember').checked=false
     // Clear both the rendered fields and their fallback. Editing a target
     // and then returning to its original value must not revive a secret.
     for(const k of secrets)delete f[k]
     delete f.autoBranch
     for(const el of form.querySelectorAll('[type=password]'))el.value=''
    }
    if(e.target.name!=='message'){
     forgetPull()
     state.review=null;get('#ink-sync-review')?.remove()
     if(state.target.startsWith(p+'|')){
      state.target='';state.revision='';state.approvedRemote=''
     }
    }
    preview()
   }
   preview()
  }
  // The legacy form is redrawn on unlock. The persistent unified card owns its controls.
  const lock=()=>m.querySelectorAll('input,select,button').forEach(el=>{
   if(el.closest('.ink-unified'))return
   if(el.id!=='sync-schedule-off'&&el.id!=='sync-diagnostics')el.disabled=true
  })
  const resume=get('#sync-resume')
  if(resume&&state.resume?.provider===p&&!state.busy){
   resume.hidden=false
   resume.title=state.resume.pull?'重新读取远端并预览，不会自动合并':'重新核对目标和变更，确认后跳过已验证的对象'
   resume.onclick=()=>{
    const retry=state.resume
    try{
     if(!retry||retry.vault!==ctx.vaultId()||retry.key!==revisionKey(p,connection(p,read())))throw Error('笔记库或同步目标已变化，请重新核对。')
     get(retry.pull?'#sync-pull':'#sync-push-review')?.click()
    }catch(e){state.resume=null;draw(statusError(e),'error')}
   }
  }
  monitor.paint()
  const cancel=get('#sync-cancel')
  function allowStop(){
   const job=state.job
   if(!cancel||!window.inkSync.cancel||!job?.canStop)return
   cancel.hidden=false
   cancel.disabled=job.stopped
   cancel.onclick=()=>{
    if(job!==state.job||!job.canStop||job.stopped)return
    job.stopped=true
    cancel.disabled=true
    get('#sync-status').textContent='正在停止，已提交的内容不会自动回退。'
    Promise.resolve().then(()=>window.inkSync.cancel()).catch(()=>{})
   }
  }
  function beginLocalMerge(){
   checkStopped()
   // Once the transfer finished, let the local atomic save and readback
   // finish together. Never offer to re-apply an already saved row.
   state.job.canStop=false
   const stop=get('#sync-cancel')
   if(stop)stop.hidden=true
   state.review=null
   get('#ink-sync-review')?.remove()
   const status=get('#sync-status')
   if(status)status.textContent='正在写入并核对本机变更…'
  }
  if(state.busy){lock();allowStop()}
  if(text||pending||review)requestAnimationFrame(()=>get(pending?'#ink-sync-confirm':review?'#sync-apply':'#sync-status')?.scrollIntoView({block:'nearest'}))
  const exec=async (fn,label='正在核对本机笔记和同步目标…',canStop=true,scheduled=false,readProfile=false,badgeOnSuccess=false)=>{
   if(state.busy||state.disabling||desktopExitPending())return
   if(scheduled)read() // Keep unsaved manual fields through an independent policy operation.
   state.job={canStop,stopped:false,scheduled,label}
   state.busy=true;lock();allowStop()
   reportSyncActivity('busy',label)
   if(canStop)state.resume=null
   if(resume)resume.hidden=true
   monitor.paint();void monitor.refresh()
   const status=get('#sync-status')
   if(scheduled)get('#ink-schedule-card')?.after(status)
   else if(!manual.contains(status))manual.append(status)
   status.textContent=label;status.dataset.kind='info'
   let result='',tone='info'
   try{
    result=await trackDesktopWork(()=>!readProfile&&window.inkSync.exclusive?window.inkSync.exclusive(fn):fn())
    checkStopped()
   }
   catch(e){
    if(state.job.stopped){state.review=null;forgetPull();result=stopped}
    else result=statusError(e)
    if(state.job.resume)state.resume=state.job.resume
    tone='error';pending=null
   }
   finally{
    if(state.job.superseded){
     result=state.offNotice||'正在关闭定期同步…'
     tone=state.retryOff?'error':'info'
    }
    reportSyncActivity(state.job.stopped||state.job.superseded?'idle':tone==='error'?'error':badgeOnSuccess&&result?'verified':'idle')
    state.job=null
    state.busy=false
    if(instance===currentSettingsPanel&&visible())draw(result,tone,scheduled)
    else if(currentSettingsPanel?.visible())currentSettingsPanel.draw(result,tone,scheduled)
    else if(result)toast(result,tone==='error')
    void checkSchedule(false);void monitor.refresh()
   }
  }
  updateSchedule=()=>{
   const card=get('#ink-schedule-card')
   if(!card)return
   const policy=state.schedule
   paintScheduleTabs(manual,state.retryOff||state.scheduleUnknown||policy?.offPending?null:policy)
   const html=scheduleMarkup(state,draft,pendingSchedule)
   if(html!==scheduleHTML){
    const focus=card.contains(document.activeElement)?document.activeElement.id:''
    scheduleHTML=html;card.innerHTML=html
    if(focus)document.getElementById(focus)?.focus({preventScroll:true})
   }
   const amount=get('#sync-schedule-interval'),unit=get('#sync-schedule-unit'),open=get('#sync-schedule-onopen')
   const channel=get('#sync-schedule-channel')
   const pair=get('#sync-schedule-pair')
   const readDraft=()=>({channel:channel.value,amount:amount.value,unit:Number(unit.value),onOpen:open.checked,bidirectional:!!pair?.checked&&!pair.disabled})
   const edit=()=>{
    draft=readDraft();scheduleHTML=''
    amount.max=String(10080/draft.unit)
    pendingSchedule=null
    get('.ink-schedule-confirm')?.remove()
    if(!manual.contains(get('#sync-status')))get('#sync-status').textContent=''
   }
   amount.oninput=edit;unit.onchange=edit;open.onchange=edit;if(pair)pair.onchange=edit
   channel.onchange=()=>{edit();updateSchedule()}
   bind('#sync-schedule-review',()=>{
    if(!policy?.paused||!isAutoChannel(policy.provider)||state.busy)return
    const b=manual.querySelector('[data-sync-tab="'+policy.provider+'"]')
    b?.click();manual.scrollIntoView({block:'nearest'})
   })
   bind('#sync-schedule-prepare',async()=>{
    if(state.job||state.disabling||state.retryOff||desktopExitPending())return
    draft=readDraft()
    pendingSchedule=null
    await exec(async()=>{
     const minutes=checkDraft(draft),chosen=draft.channel
     if(!isAutoChannel(chosen))throw Error('该通道不支持定期同步。')
     let c={}
     if(chosen!=='git'){
      // A global policy can be edited while another tab is selected. Obtain
      // the chosen provider's own saved identity from the host, not the
      // visible manual credentials or an unconfirmed in-memory endpoint.
      const hint='请先在 '+providerLabel[chosen]+' 中测试连接，开启「记住凭据」并保存到本机。定期同步不会使用临时输入。'
      if(!window.inkSync.profiles)throw Error(hint)
      const stored=(await fetch({action:'profile-load',provider:chosen})).profile
      if(!stored?.remember||stored.provider!==chosen||!stored.endpoint)throw Error(hint)
      const savedForm=restoreForm(chosen,stored)
      c=connection(chosen,savedForm,stored)
      if(!c.useStored||chosen===p&&!connection(chosen,read(false),stored).useStored)throw Error(hint)
      if(chosen==='github'&&(!stored.branch||stored.branch!==c.branch))throw Error('请在 GitHub 设置中填写已有的具体分支，并保存凭据。定期同步不会追随变化的默认分支。')
      for(const key of secrets)delete c[key]
     }
     const label=chosen==='git'?'当前库 · 本机 Git':chosen==='github'?'GitHub · '+c.endpoint+' / '+c.branch+' / inkstone-v2/manifest.json':deltaTarget(chosen,c)
     pendingSchedule={request:{action:'schedule-enable',provider:chosen,vaultId:ctx.vaultId(),autoMinutes:minutes,autoOnOpen:draft.onOpen,bidirectional:draft.bidirectional,...c},label,...draft}
     return ''
    },'正在核对已保存的自动同步通道…',false,true,true)
    if(pendingSchedule)get('#sync-schedule-confirm')?.focus()
   })
   bind('#sync-schedule-confirm',()=>exec(async()=>{
    const prepared=pendingSchedule
    pendingSchedule=null
    if(!prepared||prepared.request.vaultId!==ctx.vaultId())throw Error('笔记库已切换，请重新设置定期同步。')
    checkScheduleLocal()
    checkStopped()
    await fetch(prepared.request)
    const fresh=await schedule.status()
    checkStopped()
    if(!fresh?.enabled||activeChannel(fresh)!==prepared.channel||fresh.target!==prepared.label||fresh.minutes!==prepared.request.autoMinutes||(fresh.onOpen!==false)!==prepared.onOpen||!!fresh.bidirectional!==!!prepared.bidirectional)throw Error('定期设置回读不一致，请核对通道和目标。')
    state.scheduleEpoch++
    state.offNotice='';state.retryOff=false;state.scheduleUnknown=false
    state.schedule=fresh
    draft=null
    if(fresh.bidirectional&&fresh.onOpen)ctx.pairNow?.()
    return '已启用 '+providerLabel[prepared.channel]+(fresh.bidirectional?' 双向同步。':' 定期同步。')
   },'正在保存定期同步配置…',false,true))
   bind('#sync-schedule-cancel',()=>{pendingSchedule=null;updateSchedule();get('#sync-schedule-prepare')?.focus()})
   bind('#sync-schedule-now',()=>{if(policy?.bidirectional)return ctx.pairNow?.();return exec(async()=>{
    checkScheduleLocal()
    try{
     const fresh=await schedule.status()
     if(!activeChannel(fresh)||fresh.paused||fresh.busy||fresh.offPending||fresh.provider!==policy.provider||fresh.target!==policy.target)throw Error('自动同步通道或状态已变化，请重新核对后再运行。')
     await fetch({action:'schedule-run'})
    }finally{await checkSchedule(false)}
    return '已完成本次 '+providerLabel[policy.provider]+' 定期同步检查。'
   },'正在检查定期同步目标…',true,true)})
   // This cannot use exec(): it must cancel an existing scheduled job
   // without acquiring the gate held by that very same job.
   bind('#sync-schedule-off',async()=>{
    if(state.disabling)return
    state.preferredChannel=activeChannel(policy)||state.preferredChannel
    pendingSchedule=null;draft=null
    state.disabling=true;state.scheduleEpoch++;state.offNotice=''
    if(state.job?.scheduled)state.job.superseded=true
    updateSchedule()
    let message='',failed=false
    try{
     await trackDesktopWork(async()=>{
      await schedule.disable()
      const fresh=await schedule.status()
      state.schedule=fresh
      if(!fresh||fresh.enabled||fresh.offPending)throw Error(fresh?.reason||'未能确认定期同步已关闭，请重试。')
     })
     state.scheduleUnknown=false
     message='已关闭定期同步和启动同步。若取消时正在提交，请手动拉取核对远端。'
    }catch(e){
     failed=true
     try{state.schedule=await schedule.status()}catch{}
     message=state.schedule?.offPending?state.schedule.reason:e instanceof Error?e.message:'未能确认定期同步已关闭，请重试。'
    }finally{
     state.disabling=false;state.scheduleEpoch++
     state.offNotice=message;state.retryOff=failed
     const panel=currentSettingsPanel
     if(panel?.visible()){
      panel.schedule()
      if(!state.job||state.job.scheduled)panel.offResult(message,failed)
     }else toast(message,failed)
    }
   })
   card.querySelectorAll('input,select,button').forEach(el=>{
    el.disabled=el.id==='sync-schedule-off'?state.disabling:
     !!(!policy||state.busy||state.disabling||policy.busy||policy.offPending||state.retryOff||state.scheduleUnknown)
   })
  }
  updateSchedule()
  if(local&&!Object.hasOwn(state.saved,p)&&!state.busy){
   // Read only the selected profile, without waiting for an automatic transfer.
   // A late disk read cannot overwrite text the user has begun entering.
   state.saved[p]={failed:true}
   exec(async()=>{
    const got=await fetch({action:'profile-load',provider:p})
    state.profiles[p]=restoreForm(p,got.profile)
    state.saved[p]=got.profile||null
    return ''
   },'正在读取本机配置…',false,false,true)
   return
  }
  const tabs=[...manual.querySelectorAll('[data-sync-tab]')]
  for(const b of tabs){
   b.onclick=()=>{
    if(state.busy||state.disabling)return
    read();forgetPull();state.provider=b.dataset.syncTab;state.review=null;state.resume=null;pending=null;draw()
    get('[data-sync-tab="'+state.provider+'"]')?.focus({preventScroll:true})
   }
   b.onkeydown=e=>{
    const index=tabs.indexOf(b),n=tabs.length
    const next={ArrowLeft:(index+n-1)%n,ArrowRight:(index+1)%n,Home:0,End:n-1}[e.key]
    if(next!==undefined){e.preventDefault();tabs[next].click()}
   }
  }
  function resetSession(){
   forgetPull();pending=null;if(pendingSchedule?.channel===p)pendingSchedule=null;state.review=null;state.resume=null
   if(state.target.startsWith(p+'|')){state.target='';state.revision='';state.approvedRemote=''}
  }
  bind('#sync-clear',()=>{
   state.profiles[p]=restoreForm(p,saved);resetSession()
   draw(saved?.endpoint?'已还原本机配置。':'已清空当前输入。')
  })
  bind('#sync-save',()=>exec(async()=>{
   resetSession()
   const profile=read(),c=connection(p,profile)
   // Preserve an implicitly discovered branch as "default" on disk.
   if(c.useStored&&!saved.branch&&profile.autoBranch)c.branch=''
   if(!profile.remember)for(const k of secrets)delete c[k]
   const got=await fetch({action:'profile-save',provider:p,...c,remember:profile.remember,split:!!profile.bucket,directory:!!profile.davPath||profile.endpoint.endsWith('/')})
   if(got.profile?.provider!==p||got.profile.remember!==profile.remember)throw Error('未能确认配置已保存，请重试。')
   state.saved[p]=got.profile
   if(profile.remember){
    for(const k of secrets)delete profile[k]
   }
   return profile.remember?'连接设置与凭据已加密保存在本机。':'已保存连接设置，密码和令牌不写入磁盘。'
  },'正在加密保存…',false))
  bind('#sync-forget',e=>{
   const button=e.currentTarget
   if(!button.dataset.confirm){
    button.dataset.confirm='yes';button.textContent='确认删除本机配置'
    get('#sync-status').textContent='只删除本机保存的 '+providerLabel[p]+' 设置与凭据，不影响笔记和云端文件。'
    return
   }
   exec(async()=>{
    resetSession()
    await fetch({action:'profile-forget',provider:p})
    state.saved[p]=null;state.profiles[p]={}
    return '已删除本机的 '+providerLabel[p]+' 配置。'
   },'正在删除本机配置…',false)
  })
  function useBranch(profile,c,branch){
   if(c.useStored&&!saved.branch)profile.autoBranch=branch
   profile.branch=c.branch=branch
  }
  // The scheduled entry points do not flush drafts into the upload. The
  // native scheduler reads committed vault files, also for “run now”.
  const checkScheduleLocal=()=>{if(readOnlyVault()||hasSaveError()||saving())throw Error('正在保存、保存失败或处于只读状态，请等本机保存完成后再试。')}
  const checkLocal=async()=>{
   if(readOnlyVault()||hasSaveError()||!await ctx.flush()||saving())throw Error('请先处理写盘失败或只读救援，再同步。')
  }
  async function runDelta(action,opts={}){
   if(!incremental)throw Error('当前服务不支持增量提交。')
   checkStopped()
   if(action!=='check'&&action!=='ack')await checkLocal()
   if(action==='prepare'||action==='pull'){
    // Never migrate on open or while checking the connection. Only persist
    // identities already deterministically resolved in the v2 working copy.
    const legacy=ctx.notes().filter(needsIdentityCommit)
    for(let i=0;i<legacy.length;i+=32){
     checkStopped()
     if(!await ctx.flush(...legacy.slice(i,i+32))||saving())throw Error('未能保存升级后的笔记标识，未访问远端。')
    }
   }
   const profile=read(),c=p==='git'?{}:connection(p,profile)
   const data=await fetch({action:'delta-'+action,provider:p,vaultId:ctx.vaultId(),...c,...opts})
   if(data.branch&&isHosted)useBranch(profile,c,data.branch)
   return data
  }
  async function pullDeltaWithBranch(commit,branch){
   get('[name=branch]').value=branch
   f.branch=branch
   if(saved?.remember&&!saved.branch)f.autoBranch=branch
   return pullDelta(commit)
  }
  async function pullDelta(commit=''){
   pending=null;state.review=null
   if(isHosted&&!read().branch){
    const r=await runDelta('check')
    if(!r.branch)throw Error('未获取到有效分支。')
    return pullDeltaWithBranch(commit,r.branch)
   }
   const result=await runDelta('pull',{commit})
   if(!result.missing)state.review=await deltaReview(result,ctx,commit)
   return (result.info||'已读取增量清单，未修改笔记。')+timing(result)
  }
  const remote=async action=>{
   pending=null
   const profile=read(),c=connection(p,profile)
   if(action==='pull'){
    state.review=null;state.target='';state.revision='';state.approvedRemote=''
   }
   const previous=action==='pull'&&lastPull?.key===revisionKey(p,c)?lastPull:null
   let got
   try{got=await fetch({action,provider:p,...c,...(previous?{cacheTicket:previous.ticket}:{})})}
   catch(e){if(action==='pull')forgetPull();throw e}
   if(got.branch&&isHosted)useBranch(profile,c,got.branch)
   const key=revisionKey(p,c)
   if(got.missing){
    forgetPull()
    state.target=key;state.revision='';state.approvedRemote='';state.review=null
    if(delta&&p==='gitee')return '当前分支没有旧版快照。Gitee 仅支持读取，未写入任何文件。'+timing(got)
    return (got.info||'目标尚无快照。首次使用请点「准备上传」。')+timing(got)
   }
   if(action==='check')return (got.info||'测试通过。未修改本机或远端笔记。')+timing(got)
   if(form?.isConnected)get('#sync-status').textContent='正在校验快照并比较本机笔记…'
   if(got.cached&&(!previous||got.cacheTicket!==previous.ticket||got.revision!==previous.revision)){
    forgetPull();throw Error('本机缓存已失效，请重新拉取。')
   }
   if(!got.cached)forgetPull()
   const raw=got.cached?previous.raw:got.snapshot
   const baseKey=got.cached?previous.baseKey:await baselineKey(key)
   state.review=await prepareSync(raw,ctx.notes(),ctx.base(baseKey))
   if(!got.cached)keepPull(raw,key,baseKey,got)
   state.review.key=key;state.review.baseKey=baseKey;state.review.revision=got.revision
   state.target=key;state.revision=got.revision||'';state.approvedRemote=''
   return (got.info||'已拉取。尚未修改你的笔记。')+timing(got)
  }
  bind('#sync-legacy',()=>exec(async()=>{await checkLocal();return remote('pull')},'正在只读检查旧版快照…'))
  bind('#sync-check',()=>exec(async()=>{if(!incremental)return remote('check');const r=await runDelta('check');return (r.info||'读取测试通过。')+timing(r)},'正在测试读取权限…'))
  bind('#sync-pull',()=>exec(()=>incremental?pullDelta():remote('pull'),'正在读取远端快照…'))
  bind('#sync-push-review',()=>exec(async()=>{
    const profile=read(), c=connection(p,profile)
    if(state.review)throw Error('请先确认合并已拉取的变更，再上传')
    if(incremental){
     if(isHosted&&!c.branch){
      const got=await runDelta('check');if(!got.branch)throw Error('未获取到有效分支。')
      useBranch(profile,c,got.branch)
      get('[name=branch]').value=got.branch
      f.branch=got.branch
      if(c.useStored&&!saved.branch)f.autoBranch=got.branch
     }
     const got=await runDelta('prepare',{message:profile.message||''}),info=got.delta
     if(!info?.ticket)throw Error('未能获得有效的上传预览。')
     pending={delta:true,token:info.ticket,key:revisionKey(p,c),label:deltaTarget(p,c),count:info.noteCount,trash:info.trashCount,assets:info.assets,size:syncSize(info.bytes),breakdown:info.breakdown}
     return ''
    }
    if(isHosted&&!c.branch){
     const got=await fetch({action:'check',provider:p,...c})
     if(!got.branch)throw Error('未获取仓库默认分支，请填写已有分支名称')
     useBranch(profile,c,got.branch)
     if(!got.missing&&!(state.target===revisionKey(p,c)&&state.revision))throw Error('已有快照。请先拉取、确认合并，再上传。')
    }
    const key=revisionKey(p,c)
    if(state.target===key&&state.revision&&state.approvedRemote!==state.revision)throw Error('请先确认合并已拉取的变更，再上传')
    const raw=await legacyPayload(ctx),length=bytes.encode(raw).length
    if(length>48*1024*1024)throw Error('快照超过 48 MiB，请先减少附件。')
    snapshot(raw)
    pending={key,label:targetLabel(p,c),count:ctx.notes().length,digest:await sha(raw),size:length>=1048576?(length/1048576).toFixed(2)+' MiB':Math.ceil(length/1024)+' KiB'}
    return ''
  },'正在核对本机修订与远端清单…'))
  bind('#confirm-push',()=>exec(async()=>{
    const profile=read(),c=connection(p,profile),key=revisionKey(p,c)
    if(incremental){
     if(!pending?.delta||pending.key!==key||state.review)throw Error('目标或合并状态已改变。')
     const res=await runDelta('push',{deltaTicket:pending.token,message:profile.message||''})
     pending=null
     return (res.info||'已完成增量提交。')+(res.commit?' 提交 '+res.commit.slice(0,10):'')+timing(res)
    }
    const raw=await legacyPayload(ctx)
    if(!pending||pending.key!==key||pending.digest!==await sha(raw))throw Error('上传目标或内容有变化，请重新准备上传')
    if(state.review||state.target===key&&state.revision&&state.approvedRemote!==state.revision)throw Error('请先确认合并已拉取的变更，再上传')
    const base=await prepareSync(raw,[],{})
    forgetPull()
    const res=await fetch({action:'push',provider:p,...c,...(isHosted?{message:profile.message||''}:{}),revision:state.target===key?state.revision:'',snapshot:raw})
    if(await ctx.setBase(await baselineKey(key),base.hashes)===false)throw Error('同步基线保存失败。')
    state.target=key;state.revision='';state.approvedRemote='';pending=null
    if(res.unchanged)return '内容未变化，未创建重复提交。'
    return res.commit?'已创建 '+providerLabel[p]+' 提交 '+res.commit.slice(0,10)+'。再次上传前请先拉取。':'已上传。再次替换已有远端快照前，请先拉取。'
  },'正在传输并校验增量对象…',true,false,false,true))
  bind('#sync-apply',()=>exec(async()=>{
    if(!state.review)return ''
    const review=state.review
    if(review.delta){
     if(review.vault!==ctx.vaultId())throw Error('笔记库已切换，原预览失效。')
     const request={deltaTicket:review.ticket,commit:review.commit}
     await assertFresh(review,ctx.notes())
     await runDelta('ready',request)
     await assertFresh(review,ctx.notes())
     beginLocalMerge()
     await ctx.apply({...review,rows:review.rows.filter(r=>r.mode!=='keep')})
     try{await runDelta('ack',request)}
     catch(e){throw Error('本机已写入，但未确认同步基线。请重新拉取并核对，不要重复合并。'+statusError(e))}
     return '已合并并回读验证。未发生的变动不会写入历史。'
    }
    if(review.key&&revisionKey(p,connection(p,read()))!==review.key)throw Error('目标已经更改，请重新拉取')
    await assertFresh(review,ctx.notes())
    const compact=await compactAssets({notes:review.rows.map(x=>x.n)})
    await assertFresh(review,ctx.notes())
    beginLocalMerge()
    await ctx.apply({...review,rows:review.rows.map((x,i)=>({...x,n:compact.notes[i]}))})
    if(review.key){if(await ctx.setBase(review.baseKey,review.hashes)===false)throw Error('同步基线保存失败。');if(state.target===review.key)state.approvedRemote=review.revision||''}
    state.review=null
    return review.key&&!review.revision?'已合并，但远端未返回强 ETag，不能安全替换原文件。':'已完成确认过的合并。'
  },'正在核对合并预览…',true,false,false,true))
  bind('#git-save',()=>exec(async()=>{
   const message=get('#git-message').value.trim()||'保存笔记库版本'
   if(incremental){
    state.review=null
    const init=await runDelta('prepare',{message})
    const res=await runDelta('push',{message,deltaTicket:init.delta.ticket})
    const log=await runDelta('log')
    state.commits=log.commits||[];state.repo=log.path||res.path||'';state.legacyGit=false
    return res.unchanged?'无内容变更，没有重复提交。':'已创建 Git 版本 '+res.commit.slice(0,10)+'。'
   }
   const res=await fetch({action:'git-save',message,snapshot:await legacyPayload(ctx)})
   const log=await fetch({action:'git-log'})
   state.commits=log.commits||[];state.repo=log.path||res.path||''
   return res.unchanged?'内容未变化，未创建重复版本。':'已创建 Git 版本。'
  },'正在核对本机 Git 版本…'))
  bind('#git-old',()=>exec(async()=>{const res=await fetch({action:'git-log'});state.commits=res.commits||[];state.repo=res.path||'';state.legacyGit=true;return '仅预览旧版 Git 快照，未写入历史库。'}))
  bind('#git-log',()=>exec(async()=>{const res=incremental?await runDelta('log'):await fetch({action:'git-log'});state.legacyGit=false;state.commits=res.commits||[];state.repo=res.path||'';return '已刷新版本列表。'}))
  m.querySelectorAll('[data-git-commit]').forEach(b=>b.onclick=()=>exec(async()=>{
   if(incremental&&!state.legacyGit)return pullDelta(b.dataset.gitCommit)
   const got=await fetch({action:'git-read',commit:b.dataset.gitCommit})
   state.review=await prepareSync(got.snapshot,ctx.notes(),{},true)
   return '这是恢复预览，原笔记未被修改。'
  }))
 }
 draw()
 void checkSchedule(true)
 void monitor.refresh()
}
