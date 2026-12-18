import { $,esc,icon,modal,toast,download,dateKey,bytes } from './ui.js'
import {saveStatus,observeSave,retrySaves,hasSaveError,pending} from './storage.js'
import {reasonText} from './save-queue.js'
import {inlineAssets} from './asset-store.js'
import {publicAppearance} from './notebook-prefs.js'
const labels={pending:'暂存中…',cached:'已缓存 · 待写盘',writing:'写盘中…',saved:'已保存',failed:'写盘失败','cache-failed':'缓存失败',retry:'等待重试',rescue:'只读救援'}
const clean=x=>String(x??'').slice(0,512)
const listIssues=rows=>rows?.length?'<ul class="ink-issue-list">'+rows.map(r=>'<li><code>'+esc(clean(r.path||r.assetId||r.code))+'</code> · '+esc(clean(r.message||r.error))+'</li>').join('')+'</ul>':''
function textOf(x,depth=0){
 if(!x||depth>100)return ''
 const value=x.text||x.attrs?.name||x.attrs?.alt
 if(typeof value==='string')return value
 return Array.isArray(x.content)?x.content.map(c=>textOf(c,depth+1)).join(x.type==='paragraph'?'':'\n'):''
}
function exportable(n){
 const allowed=['id','title','doc','folder','tags','star','trash','versions','created','updated','deleted','schemaVersion','revision']
 return Object.fromEntries(allowed.filter(k=>k in n).map(k=>[k,n[k]]))
}
export async function rescueExport(source,issues=[]){
 const missing=[]
 const snapshot=source.notes.map(exportable)
 const notes=await inlineAssets(snapshot,{missing})
 // A recovery file is intentionally separate from a verified .zip backup.
 // If an asset is unavailable, keep its identity alongside the recoverable
 // document instead of silently turning a damaged image into a blank field.
 const shortage=missing.map(({assetId,name})=>({assetId,name,message:'原件缺失或校验未通过，文档保留引用。'}))
 const bundle={kind:shortage.length?'inkstone-rescue':'inkstone-vault',version:1,
  source:source.name,exportedAt:new Date().toISOString(),folders:source.meta?.folders||[],
  settings:publicAppearance(source.meta?.settings||{}),notes,issues:[...issues,...shortage],
  partial:true,missing:shortage}
 const name='砚记应急副本-'+source.kind+'-'+dateKey()+(shortage.length?'-含缺件':'')+'.json'
 download(name,JSON.stringify(bundle),'application/json')
 return shortage
}
function rescueButton(el,source,info,issues=[]){
 el.onclick=async()=>{
  el.disabled=true;info.textContent='正在核对引用和原件…'
  try{
   const missing=await rescueExport(source(),issues)
   info.innerHTML=missing.length?'已生成应急副本，缺少 '+missing.length+' 个引用。不能视为完整备份。'+listIssues(missing):
    '已生成应急副本。建议先在独立库核对，不直接替换原库。'
  }catch{info.textContent='导出未完成。请先保留原库和缓存，尝试逐篇导出。'}
  finally{el.disabled=false}
 }
}
export function showRescue({sources,issues}){
 const app=$('#app')
 app.className='ink-rescue'
 app.innerHTML='<section><div class="rescue-top">'+icon('ShieldCheck',26)+'<h1>只读救援</h1></div>'+
 '<p>检测到笔记库异常。已停用编辑、同步和自动写回。磁盘文件与缓存来自不同来源，请分别核对。</p>'+
 '<details open><summary>故障清单 · '+issues.length+'</summary>'+listIssues(issues)+'</details>'+
 '<div class="rescue-controls"><button class="neutral" id="rescue-report">导出故障清单</button><button class="neutral" id="rescue-reopen">重新检查</button></div>'+
 sources.map(({name,notes},i)=>'<section class="rescue-source" data-source="'+i+'"><header><b>'+esc(name)+' · '+notes.length+' 篇</b><button class="primary" data-export>导出可读内容</button></header><div role="status" class="subtle" data-result></div>'+
  notes.map((n,j)=>'<details data-preview="'+j+'"><summary>'+esc(clean(n.title)||'无标题笔记')+' <small>'+esc(clean(n.folder))+'</small></summary><pre></pre><button class="neutral" data-one="'+j+'">单独导出</button></details>').join('')+'</section>').join('')+'</section>'
 $('#rescue-reopen').onclick=()=>location.reload()
 $('#rescue-report').onclick=()=>download('砚记故障清单-'+dateKey()+'.json',JSON.stringify(issues,null,2),'application/json')
 for(const box of app.querySelectorAll('[data-source]')){
  const source=sources[+box.dataset.source],result=$('[data-result]',box)
  rescueButton($('[data-export]',box),()=>source,result,issues)
  for(const row of box.querySelectorAll('[data-preview]')){
   const n=source.notes[+row.dataset.preview]
   row.ontoggle=()=>{if(row.open)$('pre',row).textContent=textOf(n.doc)}
   rescueButton($('[data-one]',row),()=>({...source,notes:[n]}),result,issues)
  }
 }
}
function estimate(notes){
 const enc=new TextEncoder()
 const size=x=>enc.encode(JSON.stringify(x??null)).byteLength
 const assets=new Map()
 let body=0,history=0
 const walk=n=>{
  if(!n)return
  if(n.attrs?.assetId)assets.set(n.attrs.assetId,n.attrs.size||0)
  n.content?.forEach(walk)
 }
 for(const n of notes){
  body+=size(n.doc);history+=size(n.versions)
  walk(n.doc)
  for(const v of n.versions||[])walk(v.doc)
 }
 const raw=[...assets.values()].reduce((a,b)=>a+b,0),total=raw+body+history
 const ratio=x=>Math.round(x*100/Math.max(1,total))+'%'
 return '正文 '+bytes(body)+' · 历史 '+bytes(history)+'（'+ratio(history)+'） · 引用原件 '+bytes(raw)+'（'+ratio(raw)+'）。同步内容估算 '+bytes(raw+body)+'，不计本地历史、服务端已有对象和压缩。'
}
function details(get){
 const source=()=>({...get(),name:'当前编辑器与本机缓存',kind:'current'})
 const {notes}=source()
 const m=modal('保存与笔记库健康',
  '<p id="save-description"></p><p class="subtle" id="save-metrics"></p>'+
  '<div class="rescue-controls"><button class="primary" type="button" id="save-retry">立即重试</button><button class="neutral" type="button" id="save-emergency">导出应急副本</button></div>'+
  '<div role="status" id="save-export-result" class="subtle"></div>'+
  '<hr><h3>容量与完整性</h3><p class="subtle">'+esc(estimate(notes))+'</p>'+
  '<button class="neutral" id="save-health">只读健康检查</button><div id="save-health-result" role="status"></div>','save-diagnostics')
 const retry=$('#save-retry',m)
 retry.onclick=async()=>{
  retry.disabled=true
  const ok=await retrySaves()
  updateDetails(saveStatus())
  if(!ok&&pending())toast('仍有修改未落盘，请核对状态或导出应急副本。',true)
 }
 rescueButton($('#save-emergency',m),source,$('#save-export-result',m))
 $('#save-health',m).onclick=async e=>{
  const button=e.currentTarget,info=$('#save-health-result',m)
  button.disabled=true;info.textContent='正在只读核对…'
  try{
   if(typeof globalThis.inkVaultHealth==='function'){
    const report=await globalThis.inkVaultHealth()
    const stats=report.stats||report
    info.innerHTML='<p>磁盘：'+esc(stats.noteCount??'—')+' 篇 · '+esc(stats.assetCount??'—')+' 个附件 · 原件读取 '+esc(stats.assetReads??'—')+' 次 · 故障 '+(report.issues?.length||0)+' 项</p>'+listIssues(report.issues)
   }else{
    const missing=[]
    for(const n of notes)await inlineAssets(n,{missing})
    info.innerHTML='浏览器本机缓存：'+notes.length+' 篇 · 缺件 '+missing.length+' 项。'+listIssues(missing)
   }
  }catch{info.textContent='只读检查未能完成，没有清理或写回。'}
  finally{button.disabled=false}
 }
 updateDetails(saveStatus())
}
function updateDetails(s){
 const description=$('#save-description')
 if(!description)return
 const t=s.timings
 description.textContent=(labels[s.phase]||'正在准备')+' · 已确认序号 '+s.lastStored+' / 当前 '+s.serial+
  (s.reason?'。'+reasonText[s.reason]:'')+(s.phase==='retry'?' '+(s.ms/1000)+' 秒后自动重试（'+s.retries+'/3）。':'')
 $('#save-metrics').textContent='启动 '+t.bootMs+' ms（索引 '+t.indexMs+' ms，正文 '+t.bodyMs+' ms） · 缓存 '+t.cacheMs+' ms · 写盘 '+t.writeMs+' ms'
 const retry=$('#save-retry')
 retry.hidden=!hasSaveError()||s.reason==='conflict'
 retry.disabled=s.phase==='writing'
}
export function setupSaveUI(get,block){
 const el=$('#save-state')
 const open=()=>details(get)
 el.tabIndex=0;el.onclick=open;el.title='查看保存详情与健康检查'
 el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open()}}
 let wasBad=false,notified=false
 function paint(s){
  const bad=hasSaveError()||['retry','failed','cache-failed'].includes(s.phase)
  block(bad)
  // Start the native timer once, only after cache recovery and verified
  // persistence. Rescue mode never sets up this observer. No provider,
  // credential or notebook data crosses this readiness signal.
  if(!notified&&!bad&&s.phase==='saved'&&!pending()&&window.inkSync?.schedule?.ready){
   notified=true
   Promise.resolve().then(()=>window.inkSync.schedule.ready()).catch(()=>{
    notified=false
    toast('定期同步未能启动，下一次保存时将重试。',true)
   })
  }
  const label=s.reason==='conflict'?'写入冲突':labels[s.phase]||'保存中…'
  el.dataset.phase=s.phase
  el.classList.toggle('failed',bad)
  el.innerHTML=icon(bad?'CircleAlert':s.phase==='saved'?'CheckCheck':'History',14)+esc(label)
  el.title=(s.reason?reasonText[s.reason]+' ':'')+'点击查看保存详情与健康检查'
  if(bad&&!wasBad)toast(label+'。点击保存状态可核对或导出应急副本。',true)
  wasBad=bad
  updateDetails(s)
 }
 observeSave(paint)
 return state=>{
  // Normal persistence reports richer, revision-checked state via observeSave.
  // Trash has its own guarded native transaction and uses this fallback.
  const current=saveStatus()
  if(state==='failed'&&hasSaveError()&&!['retry','failed','cache-failed'].includes(current.phase))paint({...current,phase:'failed'})
  else if(state==='pending'&&current.phase==='saved')paint({...current,phase:'pending'})
  else if(state==='saved'&&current.phase==='saved')paint(current)
 }
}
