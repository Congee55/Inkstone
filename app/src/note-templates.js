import { $,esc,icon,uid,modal,form,toast,closeModal } from './ui.js'
import {aiAvailable,aiPrefs,providerCall,guardCredentials} from './ai-provider.js'
import {assistantHTML} from './ai-agent-view.js'

const limit=16000,max=40,key='inkstone.note.templates.1'
const scopedKey=namespace=>key+'.'+namespace
const safeBody=value=>typeof value==='string'&&value.length<=limit&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)&&value.trim()
export function templateMarkup(body){
 if(!safeBody(body))throw Error('模板内容为空、包含无效字符或超过 16,000 字。')
 guardCredentials(body)
 return assistantHTML({text:body})
}
function load(namespace){
 const value=localStorage.getItem(scopedKey(namespace))
 if(value===null)return []
 const rows=JSON.parse(value)
 if(!Array.isArray(rows)||rows.length>max||new Set(rows.map(row=>row?.id)).size!==rows.length||rows.some(row=>!row||typeof row.id!=='string'||row.id.length>80||typeof row.name!=='string'||!row.name.trim()||row.name.length>64||!safeBody(row.body)))throw Error('本机模板数据无法读取。为保留原数据，未执行修改。')
 return rows
}
// Only the picker home offers light dismissal. Requiring both trusted
// endpoints outside the dialog keeps a drag or a synthetic click from closing.
const backdropBound=new WeakSet()
function bindChooserBackdrop(dialog){
 if(backdropBound.has(dialog))return
 backdropBound.add(dialog)
 let start=null
 const outside=e=>{
  if(!dialog.open||!dialog.classList.contains('nt-home')||e.target!==dialog)return false
  const r=dialog.getBoundingClientRect()
  return e.clientX<r.left||e.clientX>=r.right||e.clientY<r.top||e.clientY>=r.bottom
 }
 dialog.addEventListener('pointerdown',e=>{start=e.isTrusted&&e.button===0&&outside(e)?e.pointerId:null})
 dialog.addEventListener('pointercancel',()=>{start=null})
 dialog.addEventListener('close',()=>{start=null})
 dialog.addEventListener('click',e=>{
  const same=start!==null&&(!Number.isInteger(e.pointerId)||e.pointerId===start)
  start=null
  if(!dialog.classList.contains('nt-home')||e.target!==dialog)return
  e.stopPropagation() // The generic modal listener does not distinguish drag gestures.
  if(same&&e.isTrusted&&e.button===0&&outside(e))closeModal()
 })
}
export function showTemplateLibrary({namespace,valid,builtins,insert}){
 let rows,task
 const stop=()=>{task?.abort();task=null}
 let storageError=''
 try{rows=load(namespace)}catch{rows=[];storageError='本机自定义模板无法读取，原数据未被覆盖。'}
 const write=(before,next)=>{
  try{
   if(!valid()||JSON.stringify(load(namespace))!==JSON.stringify(before))throw Error('编辑环境或模板列表已变化，请重新打开。')
   localStorage.setItem(scopedKey(namespace),JSON.stringify(next));rows=next;return true
  }catch(e){toast(e.message||'模板未保存，请检查本机存储。',true);return false}
 }
 function home(){
  stop()
  const md=modal('插入模板',`
   <p class="subtle">在光标处或选区末尾插入。保留原文，可撤销。</p>
   <h3>内置模板</h3><div class="templates">${builtins.map((t,i)=>`<button type="button" class="template" data-act="use-template" data-built="${i}" data-index="${i+1}">${icon(t.icon,21)}<strong>${esc(t.name)}</strong></button>`).join('')}</div>
   <div class="nt-head"><h3>自定义模板</h3><button type="button" class="neutral" data-nt="create" ${storageError?'disabled':''}>新建模板</button></div>
   <div class="nt-list">${rows.map((r,i)=>`<div class="nt-row"><button type="button" class="template" data-nt="use" data-i="${i}" title="${esc(r.name)}">${icon('LayoutTemplate',17)}<strong>${esc(r.name)}</strong></button>
   ${[['edit','编辑','Pencil'],['copy','复制','Copy'],['delete','删除','Trash2']].map(([action,title,glyph])=>`<button type="button" class="icon-btn" data-nt="${action}" data-i="${i}" aria-label="${title}：${esc(r.name)}" title="${title}">${icon(glyph,15)}</button>`).join('')}</div>`).join('')||`<p class="subtle">${storageError||'还没有自定义模板。保存在这台设备的当前资料库配置中，不进入同步或备份。'}</p>`}</div>
   `,'nt-dialog nt-home')
  bindChooserBackdrop(md)
  const body=$('.modal-body',md)
  body.onclick=e=>{
   const b=e.target.closest('button')
   if(!b)return
   if(!valid()){closeModal();toast('笔记或编辑状态已变化，请重新选择模板。',true);return}
   if(b.dataset.built!==undefined)return insert(builtins[Number(b.dataset.built)]?.content)
   const r=rows[Number(b.dataset.i)]
   switch(b.dataset.nt){
    case 'create':return edit()
    case 'edit':if(r)return edit(r);break
    case 'copy':if(r)return edit(null,{name:r.name.slice(0,58)+'（副本）',body:r.body});break
    case 'use':if(r)try{insert(templateMarkup(r.body))}catch(e){toast(e.message,true)};break
    case 'delete':if(r)return remove(r);break
   }
  }
 }
 function remove(r){
  const before=rows
  const m=form('删除自定义模板',`<p>删除「${esc(r.name)}」？已插入笔记的内容不会改变。</p><button type="button" class="neutral" data-nt-back>返回模板列表</button>`,'删除',()=>{
   if(write(before,before.filter(x=>x.id!==r.id))){home();$('[data-nt=create]',m)?.focus()}
   return false
  },{danger:true})
  $('[data-nt-back]',m).onclick=home
 }
 function edit(r,start=r){
  const before=rows
  if(!r&&before.length>=max){toast('最多保存 40 个自定义模板。',true);return}
  const prefs=aiPrefs()
  let host=''
  try{host=new URL(prefs.endpoint).host}catch{}
  const available=aiAvailable()&&!!prefs.model&&!!host
  const m=modal(r?'编辑自定义模板':'新建自定义模板',`
   <form>
    <label class="ink-setting-field">模板名称<input name="name" required maxlength="64" value="${esc(start?.name)}"></label>
    <label class="ink-setting-field">模板内容（Markdown）<textarea rows="8" name="body" required maxlength="${limit}">${esc(start?.body)}</textarea></label>
    <details class="nt-generator"><summary>${icon('Sparkles',16)}用 AI 起草</summary>
      <label class="ink-setting-field">你需要什么样的模板？<textarea name="intent" rows="3" maxlength="2000" placeholder="例如：双周项目回顾，含进展、风险和下一步"></textarea></label>
      <p class="subtle">${available?'只把这段描述发送给已配置的 '+esc(host)+' · '+esc(prefs.model)+'，不会发送任何笔记、已有模板或对话。回稿不会自动保存。':'请先在 Windows 桌面版的 AI 设置配置模型。'}</p>
      <button type="button" class="neutral" data-nt-generate ${available?'':'disabled'}>生成预览</button>
      <button type="button" class="neutral" data-nt-stop hidden>停止</button>
      <p data-nt-status role="status"></p>
      <div data-nt-result hidden><label class="ink-setting-field">AI 草稿（可编辑）<textarea rows="5" maxlength="${limit}" name="generated"></textarea></label><button type="button" class="neutral" data-nt-use-draft>替换上方模板草稿</button></div>
    </details>
    <div class="nt-preview"><div class="nt-head"><strong>内容预览</strong><button type="button" class="neutral" data-nt-preview>刷新预览</button></div><div data-nt-rendered></div></div>
    <footer><button type="button" class="neutral" data-nt-back>返回列表</button><button type="submit" class="primary">保存模板</button></footer>
   </form>`,'nt-dialog nt-editor')
  const f=$('form',m),{name,body,intent,generated}=f.elements
  const q=s=>$(s,f)
  const status=text=>{q('[data-nt-status]').textContent=text}
  const ready=()=>valid()&&m.open&&f.isConnected
  const preview=()=>{try{q('[data-nt-rendered]').innerHTML=body.value.trim()?templateMarkup(body.value):'<p class="subtle">暂无内容。</p>'}catch(e){q('[data-nt-rendered]').textContent=e.message}}
  q('[data-nt-preview]').onclick=preview;preview()
  q('[data-nt-back]').onclick=home
  q('[data-nt-stop]').onclick=()=>{stop();q('[data-nt-stop]').hidden=true;q('[data-nt-generate]').disabled=false;status('已停止。')}
  q('[data-nt-generate]').onclick=async e=>{
   if(!e.isTrusted||!ready()||task||!intent.value.trim())return
   const current=aiPrefs()
   if(current.endpoint!==prefs.endpoint||current.model!==prefs.model){status('模型配置已改变，请重新打开编辑器。');return}
   const c=task=new AbortController()
   const cancel=()=>c.abort()
   document.addEventListener('ink-ai-connection',cancel)
   m.addEventListener('close',cancel,{once:true})
   q('[data-nt-generate]').disabled=true;q('[data-nt-stop]').hidden=false;q('[data-nt-result]').hidden=true
   status('正在生成…')
   try{
    const text=await providerCall([{role:'system',content:'仅生成可复用的简体中文笔记模板 Markdown。使用标题、列表、表格和占位符，不要输出 HTML、链接、图片或外层代码围栏。'},{role:'user',content:intent.value.trim()}],c.signal,undefined,prefs.model)
    if(!ready()||c.signal.aborted||task!==c)return
    templateMarkup(text)
    generated.value=text
    q('[data-nt-result]').hidden=false;status('已生成。可先编辑草稿，再手动替换和保存。')
   }catch(err){if(ready()&&task===c)status(c.signal.aborted?'已取消生成。':err.message)}
   finally{
    document.removeEventListener('ink-ai-connection',cancel)
    m.removeEventListener('close',cancel)
    if(task===c){task=null;q('[data-nt-stop]').hidden=true;q('[data-nt-generate]').disabled=false}
   }
  }
  q('[data-nt-use-draft]').onclick=()=>{if(ready()&&generated.value.trim()){body.value=generated.value;preview();body.focus()}}
  f.onsubmit=e=>{
   e.preventDefault()
   if(!ready())return
   try{
    if(!name.value.trim())throw Error('请输入模板名称。')
    guardCredentials(name.value);templateMarkup(body.value)
    if(before.some(x=>x.id!==r?.id&&x.name===name.value.trim()))throw Error('该模板名称已存在。')
    const row={id:r?.id||uid(),name:name.value.trim(),body:body.value}
    if(write(before,r?before.map(x=>x.id===r.id?row:x):[...before,row])){home();toast('模板已保存到本机。')}
   }catch(err){toast(err.message,true)}
  }
  name.focus()
 }
 home()
}
