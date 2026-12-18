import { $,closeModal,esc,icon,modal,toast,uid } from './ui.js'
import { hasNativePicker,nativePickAssets } from './asset-picker.js'
import { previewHTMLFragment } from './attachment-previews.js'

const maxText=12000
const maxFile=384*1024
const ext=/\.(txt|md|markdown|log|csv|tsv|json|xml|ya?ml|ini|toml|srt|vtt|html?|css|js|ts|py|sql)$/i
const buttons=[
 ['note','笔记库','BookOpen','搜索笔记或打开大纲'],
 ['file','本机文件','FileText','只读取你选中的文本文件'],
 ['web','公开网页','Globe','读取指定 HTTPS 页面'],
 ['settings','读设置','Settings2','查看当前外观与排版'],
]
const escSpan=text=>esc(String(text??''))
export const webAvailable=()=>typeof window.inkAIWebStart==='function'&&typeof window.inkAIWebPoll==='function'
// Normalize what a person has explicitly entered, not a link from a document.
 // The Go bridge still performs the authoritative URL, DNS, TLS and proxy checks.
export function publicWebAddress(raw){
 const invalid=()=>Error('请输入公开 HTTPS 网址，不要包含账号、查询参数或访问凭据。')
 const value=typeof raw==='string'?raw.trim():''
 if(!value||value.length>1600||/[\x00-\x20\x7f\\]/.test(value)||value.startsWith('//'))throw invalid()
 // A fragment is a browser-local anchor, never part of the outbound request.
 const first=value.split('#',1)[0]
 if(!first||first.includes('?'))throw invalid()
 const address=/^[a-z][a-z0-9+.-]*:\/\//i.test(first)?first:'https://'+first
 let parsed
 try{parsed=new URL(address)}catch{throw invalid()}
 if(parsed.protocol!=='https:'||!parsed.hostname.includes('.')||parsed.username||parsed.password||parsed.port||address.slice(8).split('/')[0].includes('@')||
    !/^[a-z0-9.-]+$/.test(parsed.hostname)||parsed.href.length>1600)throw invalid()
 return parsed.href
}
function trimSource(raw){
 const text=String(raw??'').replace(/[\u0000\u000b\u000c]/g,'').trim()
 if(!text)throw Error('没有可添加的文字。')
 return text.length>maxText?text.slice(0,maxText)+'\n[其余内容未加入上下文]':text
}
export function inertWebText(raw,kind){
 if(kind!=='text/html')return trimSource(raw)
 // Drop every attribute and unsupported tag before the browser parses it.
 // The completed fragment is inert and never mounted in this dialog.
 const main=previewHTMLFragment(raw)
 return trimSource([...walk(main)].join('').replace(/[ \t]+/g,' ').replace(/\n\s*\n\s*\n/g,'\n\n'))
}
function* walk(node){
 if(node.nodeType===3){yield node.data;return}
 if(node.nodeType!==1&&node.nodeType!==11)return
 const block=/^(P|DIV|H[1-6]|UL|OL|LI|TD|TH|PRE|TR|BLOCKQUOTE|SECTION|BR|ARTICLE)$/.test(node.nodeName)
 if(block)yield '\n'
 for(const child of node.childNodes)yield*walk(child)
 if(block)yield '\n'
}
async function deadline(p,ms){
 let timer
 try{return await Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('工具响应超时，没有加入上下文。')),ms))])}
 finally{clearTimeout(timer)}
}
export async function webText(address,active){
 if(!webAvailable())throw Error('网页工具只在 Windows 桌面版可用。')
 // WebView's RPC can reject with a JSON string, not a JavaScript Error.
 // Keep the rejection for the caller to display. If a start reply arrives
 // after our deadline, cancel that orphan rather than consuming a job slot.
 const starter=Promise.resolve().then(()=>{
  if(!active())throw Error('已停止读取网页。')
  return window.inkAIWebStart(address)
 })
 let ticket
 try{ticket=await deadline(starter,5000)}
 catch(err){
  starter.then(id=>{
   if(id&&typeof window.inkAIWebCancel==='function')return window.inkAIWebCancel(id)
  }).catch(()=>{})
  throw err
 }
 if(!ticket)throw Error('未能开始读取网页。')
 const end=Date.now()+17000
 let done=false
 try{
  while(Date.now()<end){
   if(!active())throw Error('已停止读取网页。')
   const result=await deadline(window.inkAIWebPoll(ticket),5000)
   if(!active())throw Error('已停止读取网页。')
   if(result?.state==='ready'){
    done=true
    return {label:'网页 · '+String(result.label||'').slice(0,90),text:inertWebText(result.text,result.kind)}
   }
   if(result?.state!=='pending')throw Error(result?.error||'网页未能读取。')
   await new Promise(res=>setTimeout(res,150))
  }
  throw Error('网页响应超时，没有加入上下文。')
 }finally{
  if(!done&&typeof window.inkAIWebCancel==='function'){
   try{await deadline(window.inkAIWebCancel(ticket),1500)}catch{}
  }
 }
}
async function allowedFile(file){
 if(!file||!ext.test(file.name)||file.size>maxFile)throw Error('请选择不超过 384 KiB 的文本、Markdown、表格文本或代码文件。')
 return {label:'文件 · '+file.name.slice(0,100),text:trimSource(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))}
}
export function openTools(hooks,initial='note',prefill=''){
 const {ctx,addContext,report}=hooks
 const availableTabs=hooks.fileOnly?buttons.filter(([key])=>key==='file'):hooks.webOnly?buttons.filter(([key])=>key==='web'):buttons
 let active=initial,value=prefill,result=null,task=0,operation=0
 const show=()=>{
  const n=++task
  const header='<nav class="ink-tool-tabs" aria-label="工具列表">'+availableTabs.map(([k,label,glyph,desc])=>'<button class="neutral" data-tool-tab="'+k+'" aria-pressed="'+(k===active)+'" title="'+escSpan(desc)+'">'+icon(glyph,16)+escSpan(label)+'</button>').join('')+'</nav>'
  let content=''
  if(active==='note')content='<label class="ink-setting-field">按标题搜索<input id="work-tool-query" value="'+escSpan(value)+'" placeholder="笔记名称" autofocus></label><div id="work-tool-notes"></div><button id="work-tool-outline" class="neutral" type="button">'+icon('ListTree')+'打开当前笔记大纲</button>'
  if(active==='web')content=webAvailable()?'<form id="work-tool-web"><label class="ink-setting-field">公开 HTTPS 地址<input id="work-tool-url" type="url" maxlength="1600" autofocus placeholder="https://example.com/article" value="'+escSpan(value)+'"></label><p class="subtle">只读取这一页，不发送任何笔记、密钥或登录信息，不跟随跳转。</p><button type="submit" class="primary">读取网页</button> <button type="button" id="work-tool-stop" class="neutral" hidden>停止读取</button></form>':'<p class="subtle">浏览器备用版不能联网读取网页。</p>'
  if(active==='file')content='<p class="subtle">仅在本机读取你手动选中的 UTF-8 文件。支持 TXT、Markdown、CSV、JSON 和常见代码文件；不会运行其中的内容。</p>'+(hasNativePicker()?'<button id="work-tool-native" type="button" class="neutral">从 Windows 选择</button>':'')+'<label class="ink-setting-field">选择文本文件<input id="work-tool-local" type="file" accept=".txt,.md,.markdown,.log,.csv,.tsv,.json,.xml,.yml,.yaml,.ini,.toml,.srt,.vtt,.html,.htm,.css,.js,.ts,.py,.sql"></label>'
  if(active==='settings')content='<p class="subtle">只查看主题、字号、字体和行距等排版值。不会显示密钥、存储目录或同步设置。</p><button id="work-tool-settings" type="button" class="neutral">读取当前排版设置</button>'
  const dlg=modal('工作台工具',header+content+'<p id="work-tool-status" role="status" class="subtle"></p><section id="work-tool-result" hidden><strong id="work-tool-label"></strong><pre id="work-tool-text"></pre><p class="subtle">加入上下文后，发送对话才会把内容交给所选模型。</p><button type="button" id="work-tool-add" class="primary">加入本轮上下文</button></section>','ink-work-tools')
  const q=(sel)=>$(sel,dlg)
  const marker=q('#work-tool-status')
  const current=()=>task===n&&dlg.open&&marker.isConnected&&dlg.classList.contains('ink-work-tools')
  const status=s=>{if(current())q('#work-tool-status').textContent=s}
  function display(data){
   if(!current())return
   result=data
   q('#work-tool-label').textContent=result.label
   q('#work-tool-text').textContent=result.text
   q('#work-tool-result').hidden=false
   status('')
  }
  async function run(fn){
   if(!current())return
   const button=q('#work-tool-web [type=submit]')
   if(button?.disabled)return
   if(button)button.disabled=true
   const generation=++operation
   result=null;q('#work-tool-result').hidden=true
   status('正在读取…')
   try{const data=await fn();if(generation===operation)display(data)}catch(e){if(generation===operation)status(typeof e==='string'?e:e?.message||'没有读到内容。')}
   finally{if(current()&&button)button.disabled=false}
  }
  for(const b of dlg.querySelectorAll('[data-tool-tab]'))b.onclick=()=>{active=b.dataset.toolTab;value='';result=null;show()}
  const list=q('#work-tool-notes')
  if(list){
   const search=()=>{
    const term=q('#work-tool-query').value.trim().toLocaleLowerCase()
    const rows=ctx.noteOptions().filter(x=>x.title.toLocaleLowerCase().includes(term)).slice(0,20)
    list.replaceChildren()
    for(const row of rows){
     const wrap=document.createElement('div');wrap.className='ink-work-note'
     const label=document.createElement('span');label.textContent=row.title
     const preview=document.createElement('button');preview.type='button';preview.className='neutral';preview.textContent='读正文';preview.onclick=()=>run(async()=>({label:'笔记 · '+row.title,text:trimSource(await ctx.readNote(row.id))}))
     const open=document.createElement('button');open.type='button';open.className='neutral';open.textContent='打开';open.onclick=()=>{closeModal();ctx.openNote?.(row.id)}
     wrap.append(label,preview,open);list.append(wrap)
    }
    if(!rows.length)list.textContent='没有匹配的笔记。'
   }
   q('#work-tool-query').oninput=search;search()
   q('#work-tool-outline').onclick=()=>{closeModal();ctx.showOutline?.()}
  }
  const web=q('#work-tool-web')
  if(web)web.onsubmit=e=>{
   e.preventDefault()
   run(async()=>{
    const stop=q('#work-tool-stop'),input=q('#work-tool-url')
    let stopped=false
    input.readOnly=true
    stop.hidden=typeof window.inkAIWebCancel!=='function'
    stop.onclick=()=>{stopped=true;stop.disabled=true;status('正在停止…')}
    try{return await webText(input.value.trim(),()=>!stopped&&current())}
    finally{input.readOnly=false;stop.hidden=true;stop.disabled=false;stop.onclick=null}
   })
  }
  if(q('#work-tool-local'))q('#work-tool-local').onchange=e=>{const file=e.target.files[0];if(file)run(()=>allowedFile(file))}
  if(q('#work-tool-native'))q('#work-tool-native').onclick=async()=>{
   const finish=async (files,fromFallback=false)=>{
    if(!files.length)return
    if(!current()){
     // The shared chooser closes its visible fallback dialog just before this
     // callback. A normal completion must not reopen a dismissed tool.
     if(!fromFallback)return
     active='file';result=null;show()
    }
    if(files.length!==1)return toast('每次请选择一个文本文件。',true)
    if(!fromFallback)return run(()=>allowedFile(files[0]))
    const currentTask=task
    try{
     const data=await allowedFile(files[0])
     const d=$('#modal')
     if(task!==currentTask||!d.open||!d.classList.contains('ink-work-tools'))return
     $('#work-tool-label',d).textContent=data.label
     $('#work-tool-text',d).textContent=data.text
     $('#work-tool-result',d).hidden=false
     result=data
    }catch(e){toast(e.message||'无法读取此 UTF-8 文件。',true)}
   }
   await finish(await nativePickAssets('attachment',files=>finish(files,true)))
  }
  if(q('#work-tool-settings'))q('#work-tool-settings').onclick=()=>run(async()=>{
   const a=ctx.appearance()
   const title={theme:'主题',size:'默认字号（px）',line:'行距',width:'正文宽度（px）',zhFont:'中文字体',enFont:'英文字体',codeFont:'代码字体',paragraphGap:'段落间距',letterSpacing:'字间距',bodyAlign:'正文对齐',headingStyle:'标题样式',quoteStyle:'引用样式'}
   return {label:'当前排版设置',text:Object.entries(title).filter(([k])=>a[k]!=null).map(([k,t])=>t+'：'+(a[k]===''?'默认':a[k])).join('\n')}
  })
  q('#work-tool-add').onclick=()=>{
   if(!result||!current())return
   const accepted=addContext({id:uid(),kind:active,...result})
   if(accepted===false){status('没有加入。请清理已有上下文，或回到对应对话再试。');return}
   closeModal();report?.('已添加「'+result.label+'」。发送前仍可移除。')
  }
 }
 show()
}

