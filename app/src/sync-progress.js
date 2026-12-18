// The native side owns transfer counters. Keep these outside the credentials
// form: polling must never replace focused inputs or expose account details.
import {esc} from './ui.js'

const format=n=>new Intl.NumberFormat('zh-CN').format(Number(n)||0)
export function size(n){
 if(!(n>=0))return '未知'
 if(n<1024)return format(n)+' B'
 const power=Math.min(3,Math.floor(Math.log(n)/Math.log(1024)))
 return (n/1024**power).toFixed(2)+' '+['B','KiB','MiB','GiB'][power]
}
const codes={
 proxy:'代理连接失败',proxy_config:'代理配置异常',proxy_auth:'代理认证失败',proxy_timeout:'代理连接超时',
 read_idle:'读取停滞',upload_idle:'上传停滞',range_invalid:'续读位置或版本不符',range_unsupported:'服务未接受断点请求',
 missing:'对象不存在',http_status:'HTTP 错误',conflict:'版本冲突',cancelled:'已取消',task_timeout:'任务超时',
 connect_timeout:'连接超时',header_timeout:'响应头超时',upload_timeout:'上传超时',read_timeout:'读取超时',
 dns:'域名解析失败',tls:'TLS 校验失败',network:'连接中断',unexpected_eof:'提前结束',read_interrupted:'读取中断',
 content_length:'长度不符',too_large:'超过上限',sha256:'SHA-256 不符',unverified:'未核实',invalid:'格式无效',
 local_file:'本机读写失败',missing_etag:'无强 ETag',encoding:'编码不支持',other:'其他异常'
}
function logRows(rows){
 const length=n=>n>=0?format(n)+' B':'未知'
 return [...rows].reverse().map(r=>{
  const at=new Date(r.at).toLocaleTimeString('zh-CN',{hour12:false})
  const reason=r.code?(codes[r.code]||'其他异常')+' · '+r.code:''
  return '<li><div><strong>'+esc(r.stage)+'</strong> <span>'+esc(r.method)+' '+(r.status||'无响应')+' · '+format(r.elapsedMs)+' ms</span></div>'+
   '<small>'+esc(at)+' · 预期 '+length(r.expected)+' · 实际 '+length(r.actual)+'</small>'+
   (reason?'<span class="ink-log-reason">'+esc(reason)+'</span>':'')+'</li>'
 }).join('')
}
export function transferMarkup(){
 return '<section id="ink-transfer" aria-label="同步进度" hidden>'+
  '<header><strong id="sync-stage"></strong><span id="sync-files"></span></header>'+
  '<div id="sync-file" dir="auto"></div><progress id="sync-progress" aria-label="已校验进度"></progress>'+
  '<div id="sync-streams" hidden></div>'+
  '<div class="ink-sync-metrics"><span id="sync-verified"></span><span id="sync-retry"></span>'+
  '<span id="sync-upload"></span><span id="sync-download"></span></div></section>'+
  '<div class="ink-settings-actions ink-sync-stop">'+
  '<button type="button" class="neutral" id="sync-cancel" hidden>取消同步</button>'+
  '<button type="button" class="neutral" id="sync-background-cancel" hidden>取消本次同步</button>'+
  '<button type="button" class="neutral" id="sync-resume" hidden>继续同步</button>'+
  '<button type="button" class="neutral" id="sync-diagnostics" aria-expanded="false" aria-controls="sync-log" hidden>查看诊断日志</button></div>'+
  '<section id="sync-log" aria-label="同步诊断" hidden><p class="subtle">仅在内存保留最近一次传输的 200 条请求，按时间倒序。长度未知时不以 0 代替。</p><ol></ol></section>'
}

export function transferMonitor(root,state,live,providerLabel){
 let disposed=false,timer=0,serial=0,latest=null,expanded=false,rowsHTML='',lastJob=null
 const get=s=>root.querySelector(s)
 function paint(){
  const card=get('#ink-transfer')
  if(!card)return
  const p=latest
  const visible=p&&(p.provider===state.provider||p.scheduled||!p.provider)
  // Do not show the preceding completed transfer as the new job's progress.
  const shown=visible&&(!state.busy||p.running)&&(p.running||p.files||p.up||p.down)
  card.hidden=!shown
  const diagnostic=get('#sync-diagnostics')
  diagnostic.hidden=!visible||!(p.events||p.history?.length)
  diagnostic.disabled=false
  get('#sync-log').hidden=diagnostic.hidden||!expanded
  diagnostic.setAttribute('aria-expanded',String(!get('#sync-log').hidden))
  diagnostic.textContent=expanded?'收起诊断日志':'查看诊断日志'
  diagnostic.onclick=()=>{expanded=!expanded;paint();void refresh()}
  const stop=get('#sync-background-cancel')
  stop.hidden=!(p?.scheduled&&p.running&&!state.busy&&window.inkSync?.schedule?.cancel)
  stop.disabled=state.disabling===true
  stop.onclick=async()=>{
   stop.disabled=true
   const status=get('#sync-status')
   try{
    const requested=await window.inkSync.schedule.cancel()
    status.textContent=requested?'已请求停止本次定期同步，请核对最后一次提交。':'本次同步已结束。'
   }catch{status.textContent='未能确认取消，请核对定期同步状态。'}
   void refresh()
  }
  if(!shown)return
  if(p.running&&state.job&&lastJob!==state.job){
   lastJob=state.job
   requestAnimationFrame(()=>{
    if(card.isConnected&&live()&&state.job===lastJob)card.nextElementSibling?.scrollIntoView({block:'nearest'})
   })
  }
  const provider=providerLabel[p.provider]||'同步'
  get('#sync-stage').textContent=(p.running?'':'上次传输 · ')+(p.scheduled?'定期同步 · ':'')+provider+' · '+p.stage
  const streams=p.running&&Array.isArray(p.streams)?p.streams.slice(0,2):[]
  const active=get('#sync-streams')
  active.hidden=!streams.length
  get('#sync-file').textContent=streams.length?'':p.file||''
  if(streams.length){
   const rows=streams.map(s=>{
    const ext=s.file?.split('.').pop()?.toUpperCase()||'附件'
    const label=ext+' · '+s.file.slice(6,14)
    const phase=({'检查已有对象':'下载校验','核验已引用对象':'下载校验','读取附件原件':'正在下载','断点续读附件':s.resumed?'断点续读':'重新下载','上传附件原件':'正在上传','上传后回读':'回读校验'})[s.stage]||s.stage
    return '<div title="'+esc(s.file)+'"><span>'+esc(label)+' · '+esc(phase)+'</span><strong>'+size(s.current)+' / '+size(s.length)+'</strong></div>'
   }).join('')
   const hint=streams.some(s=>s.stage!=='上传附件原件'&&s.stage!=='修复未引用对象'&&s.stage!=='读取附件原件')?'校验会产生下载流量，不代表重复上传。':''
   active.innerHTML=rows+'<small>'+hint+'连续 60 秒无进展才按停滞处理。单次附件请求最长 50 分钟，本次任务最长 75 分钟。</small>'
  }else if(active.childElementCount)active.replaceChildren()
  get('#sync-files').textContent=p.files?format(p.done)+' / '+format(p.files)+' 个文件':p.done?'已校验 '+format(p.done)+' 个文件':''
  const bar=get('#sync-progress')
  if(p.bytes>0||p.files>0){bar.max=p.bytes||p.files;bar.value=p.bytes?p.verified:p.done}
  else bar.removeAttribute('value')
  bar.hidden=!p.running&&!p.files&&!p.bytes
  get('#sync-verified').textContent='已校验 '+size(p.verified)+' / '+(p.bytes>0?size(p.bytes):'总量未知')
  get('#sync-verified').title='已校验 '+format(p.verified)+' B'+(p.bytes>0?' / 共 '+format(p.bytes)+' B':'')
  get('#sync-retry').textContent='当前重试 '+format(p.retry)+' 次 · 累计 '+format(p.retries)+' 次'
  ;['upload','download'].forEach((id,i)=>{
   const el=get('#sync-'+id),n=i?p.down:p.up,rate=i?p.downRate:p.upRate
   el.textContent=(i?'下载 ':'上传 ')+size(n)+' · 均速 '+size(rate)+'/s'
   el.title=format(n)+' B · 含校验和重传的实际流量'
  })
  if(expanded&&p.history){
   const list=get('#sync-log ol'),html=logRows(p.history)
   if(html!==rowsHTML||!list.children.length){list.innerHTML=html;rowsHTML=html}
  }
 }
 async function refresh(){
  clearTimeout(timer)
  if(disposed||!live()||typeof window.inkSync?.progress!=='function')return
  const id=++serial
  try{
   const value=await window.inkSync.progress(expanded)
   if(disposed||id!==serial||!live())return
   latest=value
   paint()
  }catch{
   if(!disposed&&id===serial&&live()&&get('#sync-stage'))get('#sync-stage').textContent='暂时无法读取进度，请以最终校验结果为准。'
  }finally{
   if(!disposed&&id===serial&&live())timer=setTimeout(refresh,state.busy||latest?.running?240:1400)
  }
 }
 return {paint,refresh,dispose(){disposed=true;clearTimeout(timer)}}
}
