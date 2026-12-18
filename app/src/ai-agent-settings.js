import {themedConfirmation} from './themed-confirm.js'
import {esc,icon,toast} from './ui.js'
import {trashReviewTool} from './agent-permission.js'
import {bindAuthorization,renderAuthorization} from './ai-authorizations.js'
import {bindMaintenance} from './ai-maintenance.js'
import {aiPrefs} from './ai-provider.js'
import {effortOptions} from './ai-effort.js'
import {agentAvailable,agentLogs,limitRanges,tabOptions,normalizeMode,permissionOptions,safeText} from './ai-agent-native.js'

// The desktop-local path and permissions are not part of notebook metadata,
// imports, exports or the AI-readable Settings Registry.
const storageKey=ctx=>'inkstone.agent.settings.1.'+(ctx.vaultId?.()||'local')
const choice=(pairs,v,fallback)=>pairs.some(([key])=>v===key)?v:fallback
const managedRelease='1.19.6',rollbackRelease='1.19.5'
const releaseURL='https://github.com/anomalyco/opencode/releases/download/v'+managedRelease+'/opencode-windows-x64.zip'
function clean(p={}){
 const s={
  mode:normalizeMode(p.mode),scope:'app',
  permission:choice(permissionOptions,p.permission,'confirm'),
  effort:choice(effortOptions(aiPrefs().endpoint),p.effort,''),
  notifications:p.notifications!==false,attachments:p.attachments===true,allowTrashReview:p.allowTrashReview===true,
  disabled:Array.isArray(p.disabled)?[...new Set(p.disabled.filter(x=>typeof x==='string'&&/^[a-zA-Z0-9_.-]{1,96}$/.test(x)))].slice(0,512):[],
  path:typeof p.path==='string'?p.path.trim().slice(0,1024):'',
 }
 if(!s.allowTrashReview&&!s.disabled.includes(trashReviewTool))s.disabled.unshift(trashReviewTool)
 for(const [key,[,min,max,def]] of Object.entries(limitRanges)){
  s[key]=Number.isInteger(p[key])&&p[key]>=min&&p[key]<=max?p[key]:def
 }
 return s
}
export function agentPrefs(ctx){
 try{const raw=localStorage.getItem(storageKey(ctx));return clean(raw===null?{permission:'auto'}:JSON.parse(raw))}catch{return clean()}
}

const group=(label,html)=>`<section class="ink-setting-group"><h4>${esc(label)}</h4><div>${html}</div></section>`
const field=(label,node,symbol='SlidersHorizontal')=>`<label class="ink-setting-row"><span>${icon(symbol,16)}${esc(label)}</span>${node}</label>`
const dt=t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
function operationList(registry){
 const ops=registry?.history?.()||[]
 const shown=new Set()
 return ops.slice(-48).reverse().map(o=>{
  const canUndo=o.canUndo&&o.status==='applied'&&!shown.has(o.taskId)
  if(canUndo)shown.add(o.taskId)
  return `<div class="ag-operation"><div><strong>${esc(o.title)}</strong><small>${esc(dt(o.at))} · ${o.status==='undone'?'已撤销':'已应用'}</small><p>${esc(safeText(o.summary,320))}</p></div>${canUndo?`<button type="button" class="neutral" data-ag-undo="${esc(o.taskId)}">撤销任务</button>`:''}</div>`
 }).join('')||'<p class="subtle">尚无可显示的操作。</p>'
}
function logs(){
 return agentLogs.slice(-24).reverse().map(x=>dt(x.time)+'  '+x.message).join('\n')||'本次启动尚无诊断记录。'
}
const policyHint={
 trust:'仅授权范围内已注册且可撤销的普通操作可直接执行。重要修改仍需确认，正文撤销记录仅在本次运行中保留。',
 confirm:'每次修改前先预览，确认后才执行。',
 readonly:'只能读取授权内容，不允许修改笔记和设置。',
 auto:'授权后可自动切换主题、侧栏和专注模式。改动正文等其他操作仍需确认。'
}
export function renderAgentSettings(root,ctx){
 const s=agentPrefs(ctx),available=agentAvailable(),disabled=available?'':'disabled'
 const sel=(key,label,options,glyph)=>{
  const value=key==='mode'?(s.mode==='chat'||s.mode==='ask'?'chat':'agent'):s[key]
  return `<div class="ink-setting-row ag-choice-row" data-ag-row="${key}"><span>${icon(glyph,16)}${esc(label)}</span><div class="ag-options" role="group" aria-label="${esc(label)}">${options.map(([id,name])=>`<button type="button" data-ag-choice="${key}" data-value="${esc(id)}" aria-pressed="${value===id}">${key==='permission'?icon(id==='readonly'?'Lock':id==='confirm'?'ShieldQuestion':id==='trust'?'ShieldBolt':'ShieldCheck',14):''}${esc(name)}</button>`).join('')}</div>${key==='mode'?'':'<small data-ag-hint></small>'}</div>`
 }
 const toggle=(key,label,glyph)=>field(label,`<input class="ink-pref-toggle" type="checkbox" role="switch" data-ag-pref="${key}" ${s[key]?'checked':''}>`,glyph)
 const advanced=(key,label,glyph,html)=>`<details class="ag-advanced" data-ag-section="${key}"><summary>${icon(glyph,16)}<strong>${label}</strong>${icon('ChevronDown',14)}</summary><div>${html}</div></details>`
 root.insertAdjacentHTML('beforeend',`<div class="ag-settings">
  <section class="ag-engine">
   <div class="ag-hero"><span class="ag-glyph">${icon('ShieldCheck',20)}</span><div><strong>OpenCode</strong>
    <span class="ag-badge" data-ag-badge>${available?'检测中':'浏览器模式'}</span></div>
   <div class="ink-settings-actions ag-actions">
    <button type="button" class="primary" data-ag-maintain="check" ${disabled}>${icon('BadgeCheck',15)}检查连接</button>
    <button type="button" class="neutral" data-ag-maintain="install" ${disabled}>${icon('Download',15)}安装或修复</button>
    <button type="button" class="neutral" data-ag-cancel hidden>停止</button>
   </div></div>
   <progress data-ag-progress aria-label="OpenCode 安装进度" max="100" hidden></progress><small data-ag-bytes hidden></small>
   <p role="status" id="ag-status">${available?'正在本机查找并校验 OpenCode…':'安装和连接检查需要 Windows 桌面版。'}</p>
   ${advanced('binary','程序位置与离线安装','FolderOpen',`
    <p class="subtle" data-ag-detected hidden></p>
    <label class="ink-setting-field">可执行文件<input data-ag-pref="path" placeholder="留空时自动查找本机已安装程序" maxlength="1024" spellcheck="false" value="${esc(s.path)}"></label>
    <p class="subtle">无法在线下载？复制官方 ZIP 地址，在浏览器下载并解压，再选择 opencode.exe。启动前会校验版本和 SHA-256。</p>
    <div class="ink-settings-actions ag-actions">
     <button type="button" class="neutral" data-ag-pick ${typeof window.inkAgentPickExecutable==='function'?'':'hidden'}>${icon('FolderOpen',15)}选择程序</button>
     <button type="button" class="neutral" data-ag-copy>${icon('Copy',15)}复制官方 ZIP 地址</button>
     <button type="button" class="neutral" data-ag-maintain="rollback" ${disabled}>安装旧兼容版 ${rollbackRelease}</button>
    </div>
    <small data-ag-release-url hidden></small>`)}
   <details class="ag-logs"><summary>${icon('FileText',15)}本次运行日志${icon('ChevronDown',14)}</summary><pre>${esc(logs())}</pre></details>
  </section>
  ${renderAuthorization(ctx.registry,s)}
  ${group('默认行为与数据访问',sel('mode','打开时的模式',tabOptions,'Sparkles')+sel('permission','智能体执行权限',permissionOptions,'ShieldCheck')+
   '<p class="subtle">笔记访问由本轮「添加引用」决定，不会自动读取当前笔记或笔记库。</p>'+toggle('attachments','允许读取授权范围内的附件','Paperclip')+toggle('notifications','任务结束时在应用内提醒','CircleCheck'))}
  <div class="ag-extra">
   ${advanced('limits','执行限制','SlidersHorizontal',`<div class="ag-limits">${Object.entries(limitRanges).map(([k,[label,min,max]])=>
    `<label class="ink-setting-field">${label}<input type="number" data-ag-pref="${k}" min="${min}" max="${max}" step="1" value="${s[k]}" required title="${min} – ${max}"></label>`).join('')}</div>`)}
   ${advanced('history','可撤销的操作记录','History',`<p class="subtle">修改记录与对话历史独立。笔记的撤销快照只保留在本次运行。</p><div class="ag-history">${operationList(ctx.registry)}</div>`)}
  </div>
  <p class="subtle ag-save" aria-live="polite">设置仅保存在这台设备上的当前笔记库。</p>
 </div>`)
 const panel=root.querySelector('.ag-settings')
 const q=x=>panel.querySelector(x)
 const prefs=q('.ag-save'),vault=storageKey(ctx)
 const hints=s=>{q('[data-ag-row=permission] [data-ag-hint]').textContent=policyHint[s.permission]}
 hints(s)
 const refreshTools=bindAuthorization(panel,ctx,()=>agentPrefs(ctx),persist)
 function persist(patch){
  const previous=agentPrefs(ctx),next=clean({...previous,...patch})
  try{
   if(!panel.isConnected||storageKey(ctx)!==vault)throw Error('stale settings')
   if(patch.disabled&&JSON.stringify(next.disabled)!==JSON.stringify(patch.disabled))throw Error('invalid tool IDs')
   const raw=JSON.stringify(next)
   localStorage.setItem(vault,raw)
   if(localStorage.getItem(vault)!==raw)throw Error('settings not persisted')
   if(!patch.disabled){hints(next);refreshTools()}
   prefs.textContent='已保存到本机，当前笔记库生效。'
   document.dispatchEvent(new CustomEvent('ink-agent-config',{detail:{keys:Object.keys(patch),vault:storageKey(ctx)}}))
   return true
  }catch{toast('未能保存智能体设置，请检查本机空间。',true);return false}
 }
 panel.querySelectorAll('[data-ag-choice]').forEach(el=>el.onclick=()=>{
  const key=el.dataset.agChoice
  if(agentPrefs(ctx)[key]===el.dataset.value||!persist({[key]:el.dataset.value}))return
  el.parentElement.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(el===b)))
 })
 panel.querySelectorAll('[data-ag-pref]').forEach(el=>el.onchange=()=>{
  const k=el.dataset.agPref
  const value=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.value.trim()
  if(!el.checkValidity()){
   el.reportValidity();el.value=agentPrefs(ctx)[k];return
  }
  if(k==='path'&&value&&(!/^[a-z]:[\\/]/i.test(value)||!/\.exe$/i.test(value)||/[<>"|?*\x00-\x1F]/.test(value))){
   toast('请使用本机磁盘上的 OpenCode .exe 绝对路径。',true);el.value=agentPrefs(ctx).path;return
  }
  if(!persist({[k]:value})){
   if(el.type==='checkbox')el.checked=!el.checked
   else el.value=agentPrefs(ctx)[k]
  }
 })
 const history=q('.ag-history')
 history.onclick=async e=>{
  const btn=e.target.closest('[data-ag-undo]')
  if(!e.isTrusted||!btn||btn.disabled)return
  if(!await themedConfirmation({title:'撤销修改',message:'撤销本任务的全部可恢复修改？',accept:'确认撤销',trigger:btn})||!btn.isConnected||btn.disabled)return
  btn.disabled=true
  try{
   await ctx.registry.undo(btn.dataset.agUndo)
   history.innerHTML=operationList(ctx.registry)
   document.dispatchEvent(new CustomEvent('ink-agent-undone',{detail:{taskId:btn.dataset.agUndo}}))
   toast('已撤销该任务的修改。')
  }catch(err){toast(err?.message||'未能撤销，请检查最新版本。',true)}
  finally{btn.disabled=false}
 }
 const path=q('[data-ag-pref=path]'),pick=q('[data-ag-pick]')
 pick.onclick=async()=>{
  if(pick.disabled||typeof window.inkAgentPickExecutable!=='function')return
  const before=path.value;pick.disabled=true
  try{
   const selected=await window.inkAgentPickExecutable()
   if(!selected||!panel.isConnected||!panel.closest('dialog[open]')||path.value!==before||path.disabled)return
   if(typeof selected!=='string'||selected.length>path.maxLength)throw Error('程序路径过长，请复制到较短的本机目录。')
   path.value=selected
   path.dispatchEvent(new Event('change'))
  }catch(e){if(panel.isConnected)toast(safeText(e?.message)||'未能选择本机程序。',true)}
  finally{pick.disabled=path.disabled}
 }
 q('[data-ag-copy]').onclick=async()=>{
  try{await navigator.clipboard.writeText(releaseURL);toast('官方 ZIP 地址已复制')}
  catch{const fallback=q('[data-ag-release-url]');fallback.hidden=false;fallback.textContent=releaseURL}
 }
 bindMaintenance(panel,ctx,agentPrefs,logs)
}
