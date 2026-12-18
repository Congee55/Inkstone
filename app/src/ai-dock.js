import {Brain,createElement} from 'lucide'
import {esc as h,icon} from './ui.js'
import {permissionNames} from './ai-agent-native.js'
import {effortOptions} from './ai-effort.js'
import {folderTree,withinFolder} from './ai-reference.js'
import {referenceMarkup,attachmentPicker,referenceCheck} from './ai-reference219.js'

const glyph=(shape)=>{
 const svg=createElement(shape)
 for(const [key,value] of Object.entries({width:17,height:17,'stroke-width':1.8,'aria-hidden':true,focusable:false}))svg.setAttribute(key,value)
 return svg.outerHTML
}
const drawing=paths=>`<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`
const extra={Brain:glyph(Brain),
 Model:drawing('<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2.8v2.1m6-2.1v2.1M9 19.1v2.1m6-2.1v2.1M2.8 9h2.1m-2.1 6h2.1M19.1 9h2.1m-2.1 6h2.1"/><path d="M12 8.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"/>'),
 Reference:drawing('<path d="M12 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h8l4 4v4m-5-8v5h5M8 12h6m-6 4h3m6 0h5m-2.5-2.5v5"/>'),
 Prompt:drawing('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m7 10 2 2-2 2m5 0h4m-2-5h3"/>'),
}
const symbolHTML=(symbol,size)=>extra[symbol]||icon(symbol,size)
export const currentTab=mode=>mode==='ask'||mode==='chat'?'chat':'agent'
export const routeLabel={ask:'知识库问答 · 只读',plan:'仅规划 · 只读',quick:'本地编辑'}
const hints={
 chat:'普通对话，不修改笔记或设置',agent:'执行受限的应用命令',
 ask:'查阅授权范围内的笔记和设置，不修改内容',
 plan:'先分析并制定计划，不修改笔记和设置',
 quick:'使用原有排版指令与编辑接口，不启动 OpenCode'
}
export function button(action,label,symbol,attr=''){
 return `<button type="button" class="ink-copilot-icon" data-copilot="${action}" aria-label="${h(label)}" title="${h(label)}" ${attr}>${symbolHTML(symbol,17)}</button>`
}
export const heading=(label,close='dismiss')=>`<div class="cp-subhead"><strong>${h(label)}</strong>${button(close,'收起','X')}</div>`
const ellipsis=(text)=>`<span title="${h(text)}">${h(text)}</span>`
function row(attr,label,symbol,small='',active=false,title=''){
 return `<button type="button" ${attr} title="${h(title||label)}" aria-pressed="${!!active}">${symbolHTML(active&&!attr.startsWith('data-cp-permission')?'Check':symbol,15)}${ellipsis(label)}${small?`<small>${h(small)}</small>`:''}</button>`
}
export function renderReferencePicker(state){
 const {refTab,filter}=state
 const hasDetail=['attachments','notes','folders'].includes(refTab)
 const quote=state.suggested?row('data-copilot="quote-selection"','引用编辑器选文','Quote',state.suggested.text.slice(0,28)):''
 const body=refTab==='notes'?`<label class="cp-ref-search">${icon('Search',16)}<input data-cp-find placeholder="搜索笔记..." aria-label="搜索笔记" value="${h(filter)}" autocomplete="off"></label>${quote}<div class="cp-list cp-ref-list" data-cp-list></div>`:refTab==='folders'?'<div class="cp-list cp-ref-list" data-cp-list></div>':refTab==='attachments'?attachmentPicker(state):''
 return {html:referenceMarkup(state,body),hasDetail}
}
function flyout(state){
 const {picker,refs,commands,filter,prefs,effort,mode,permission,policy,refTab}=state
 if(!picker||picker==='history'||picker==='references')return ''
 const search=label=>`<input data-cp-find placeholder="${label}" aria-label="${label}" value="${h(filter)}" autocomplete="off"><div class="cp-list" data-cp-list></div>`
 const panel=(title,body,action='',extra='')=>`<section class="cp-picker" id="cp-picker" role="group" data-picker="${picker}" aria-label="${h(title)}" ${extra}><div class="cp-subhead"><strong>${h(title)}</strong>${action}</div>${body}</section>`
 const rows=html=>`<div class="cp-list">${html}</div>`
 switch(picker){
 case 'models':return panel('选择模型',search('搜索模型…'))
 case 'effort':{
  const opts=effortOptions(prefs.endpoint)
  return panel('思考强度','<div class="cp-list cp-effort-track" role="toolbar" aria-label="思考强度档位">'+opts.map(([id,label])=>
   `<button type="button" data-cp-effort="${h(id)}" tabindex="${id===effort?'0':'-1'}" aria-pressed="${id===effort}">${h(label)}</button>`).join('')+'</div>')
 }
 case 'access':{
  const local=mode==='quick',value=local?policy==='auto'?'auto':'confirm':permission
  const perms=[...(!local?[['readonly','Lock']]:[]),['confirm','ShieldQuestion'],['auto','ShieldCheck'],...(!local?[['trust','ShieldBolt']]:[])]
  return panel('执行权限',rows('<div class="cp-access-choices" role="group" aria-label="权限档位">'+perms.map(([id,glyph])=>row(`data-cp-permission="${id}"`,local&&id==='auto'?'自动执行':permissionNames[id],glyph,'',value===id)).join('')+'</div>'+
   (!local?'<button type="button" class="cp-manage-tools" data-copilot="tools">'+icon('Wrench',15)+'管理授权工具</button>':'')))
 }
 case 'commands':{
  const saved=commands.map((c,i)=>`<div class="cp-saved">
   <button type="button" data-cp-command="${i}" title="${h(c.prompt.slice(0,180))}">${symbolHTML('Prompt',15)}${ellipsis(c.name)}</button>${button('edit-command','编辑模板','Pencil',`data-index="${i}"`)}${button('remove-command','删除模板','Trash2',`data-index="${i}"`)}</div>`).join('')
  return panel('提示词模板',rows(saved||'<p class="cp-picker-note">还没有模板。用右上角的加号新建一条，选择后会先填进输入框。</p>'),button('add-command','新建提示词模板','Plus'))
 }
 }
 return ''
}
export function modeRow({busy,mode,picker,permission,policy}){
 const tab=currentTab(mode),local=mode==='quick',read=mode==='plan'
 const value=read?'readonly':local?policy==='auto'?'auto':'confirm':permission
 const label=local&&value==='auto'?'自动执行':permissionNames[value]
 const options=[['chat','对话'],['agent','智能体']]
 return `<div class="cp-modebar">
  <div id="cp-work-mode" role="tablist" aria-label="工作模式" data-mode="${mode}">
   ${options.map(([id,name])=>`<button type="button" role="tab" data-cp-tab="${id}" title="${h(hints[id])}" aria-selected="${id===tab}" tabindex="${id===tab?0:-1}" ${busy}>${name}</button>`).join('')}
  </div>
  ${tab==='agent'?`<button type="button" id="${local?'cp-policy':'cp-access'}" data-copilot="access" class="cp-allow" data-value="${local?policy:value}" aria-expanded="${picker==='access'}" aria-label="执行权限：${label}" ${read?'disabled':busy}>${symbolHTML(value==='readonly'?'Lock':value==='confirm'?'ShieldQuestion':value==='trust'?'ShieldBolt':'ShieldCheck',15)}${label}${read?'':icon('ChevronDown',13)}</button>`:''}
 </div>`
}
function context({mode,scope,current,notes,refs,clips,tools,selectedFolders,whole,busy}){
 const items=[]
 for(const [i,s] of clips.entries())items.push(`<button type="button" class="cp-chip cp-passage" data-copilot="selection" data-cp-remove-selection="${i}" aria-label="移除选文：${h(s.text.slice(0,120))}" title="移除这段选文（${s.text.length} 字）：${h(s.text.slice(0,120))}" ${busy}>${icon('Quote',13)}${ellipsis(s.text.trim().slice(0,13)+(s.text.trim().length>13?'…':''))}${icon('X',13)}</button>`)
 for(const t of tools.values())items.push(`<button type="button" class="cp-chip" data-cp-remove-tool="${h(t.id)}" aria-label="移除本轮资料：${h(t.label)}" title="移除本轮资料：${h(t.label)}" ${busy}>${icon(t.kind==='image'?'Image':t.kind==='web'?'Globe':'Paperclip',13)}${ellipsis(t.label)}${icon('X',13)}</button>`)
 if(whole)items.push(`<button type="button" class="cp-chip" data-copilot="remove-library" aria-label="移除整个笔记库" title="移除整个笔记库" ${busy}>${icon('BookOpen',13)}${ellipsis('笔记库')}${icon('X',13)}</button>`)
 for(const folder of selectedFolders)items.push(`<button type="button" class="cp-chip" data-cp-remove-folder="${h(folder)}" aria-label="移除文件夹：${h(folder)}" title="移除文件夹：${h(folder)}" ${busy}>${icon('Folder',13)}${ellipsis(folder)}${icon('X',13)}</button>`)
 for(const id of refs){
  const name=notes.find(n=>n.id===id)?.title||'已移除笔记'
  const label='移除引用：'+name
  items.push(`<button type="button" class="cp-chip cp-note-chip" data-active="true" data-cp-remove-note="${h(id)}" aria-label="${h(label)}" title="${h(label)}" ${busy}>${icon('FileText',14)}${ellipsis(id===current?'当前笔记':name)}${icon('X',13)}</button>`)
 }
 return `<div id="cp-scope" data-value="${scope}" class="cp-chips" ${items.length?'':'hidden'}>${items.join('')}</div>`
}
export function renderDock(state){
 const {busy,run,draft,model,effort,picker,prefs}=state
 const thinking=!!effort&&effort!=='none'
 const option=effortOptions(prefs.endpoint).find(([id])=>id===effort)?.[1]||'默认'
 const select=(name,label,symbol)=>button(name,label,symbol,`aria-expanded="${picker===name}" ${picker===name?'aria-controls="cp-picker"':''} ${busy}`)
 const layout=`<button type="button" id="cp-model" data-copilot="models" data-value="${h(model)}" aria-label="切换模型：${h(model||'选择模型')}" title="${h(model?'当前模型：'+model:'选择模型')}" aria-expanded="${picker==='models'}" ${picker==='models'?'aria-controls="cp-picker"':''} ${busy}>${extra.Model}</button>`
 return `<footer class="cp-dock">
  <section class="cp-compose" aria-label="AI 提问">
   ${context(state)}
   <textarea id="ai-prompt" aria-label="任务或问题" placeholder="输入问题或指令，@ 添加引用…" rows="2" maxlength="18000" ${busy?'readonly':''}>${h(draft)}</textarea>
   <div class="cp-controls">${layout}
    <button type="button" id="cp-effort" data-copilot="effort" data-value="${h(effort)}" data-effort-tone="${h(effort||'default')}" data-thinking="${thinking}" aria-expanded="${picker==='effort'}" ${picker==='effort'?'aria-controls="cp-picker"':''} title="思考强度：${h(option)}" aria-label="思考强度：${h(option)}" ${busy}>${extra.Brain}</button>
    ${select('references','添加引用','Reference')}${select('commands','提示词模板','Prompt')}
    <span class="spacer"></span>
    ${run?`<button type="button" id="ai-stop" class="primary" aria-label="停止请求" title="停止">${icon('Square',14)}</button>`:`<button type="button" id="ai-send" class="primary" aria-label="发送" title="发送 · Enter，换行 · Shift + Enter" ${busy}>${icon('ArrowUp',18)}</button>`}
   </div>
  </section>
  ${flyout(state)}
 </footer>`
}
export function fillPicker(root,state){
 const list=root.querySelector('[data-cp-list]')
 if(!list)return
 const {picker,refs,notes,filter,current,folders,prefs,model,refTab,selectedFolders,expandedFolders,whole}=state
 const term=filter.trim().toLocaleLowerCase(),match=s=>String(s||'').toLocaleLowerCase().includes(term)
 if(picker==='models'){
  const names=[...new Set([model,prefs.model,...prefs.models].filter(Boolean))].filter(match)
  list.innerHTML=names.map(name=>row(`data-cp-model="${h(name)}"`,name,'Sparkles','',name===model)).join('')||'<p>没有匹配的模型，请检查配置。</p>'
 }else if(picker==='references'){
  const checkbox=(attr,label,tag,checked,blocked=false)=>
   `<button type="button" ${attr} class="cp-ref-choice" role="checkbox" aria-label="${h(label)}" aria-checked="${checked}" ${blocked?'disabled':''}>${referenceCheck()}<span class="cp-ref-choice-label">${h(label)}</span>${tag?`<span class="cp-ref-tag" title="${h(tag)}">${h(tag)}</span>`:''}</button>`
  if(refTab==='folders'){
   const folderCounts=new Map()
   for(const n of notes){
    const parts=n.folder.split('/');let path=''
    for(const part of parts){if(!part)continue;path=path?path+'/'+part:part;folderCounts.set(path,(folderCounts.get(path)||0)+1)}
   }
   const selectedPaths=[...selectedFolders]
   const render=(tree,depth=0)=>[...tree.values()].map(({path,name,children})=>{
    const opened=expandedFolders.has(path),covered=whole||selectedPaths.some(f=>f!==path&&withinFolder(path,f))
    const count=folderCounts.get(path)||0
    const expander=children.size?button('expand-ref-folder',(opened?'收起':'展开')+' '+name,opened?'ChevronDown':'ChevronRight',`data-cp-expand-folder="${h(path)}" aria-expanded="${opened}"`):''
    return `<div class="cp-folder-line" style="--cp-depth:${Math.min(12,depth)}">${checkbox(`data-cp-folder="${h(path)}" title="${h(path)}"`,name,count?count+' 篇':'',selectedFolders.has(path)||covered,covered||!count)}${expander}</div>`+(opened?render(children,depth+1):'')
   }).join('')
   list.innerHTML=render(folderTree(folders))||'<p>没有可引用的文件夹</p>'
  }else if(refTab==='notes'){
   const priority=n=>n.id===current?0:n.star?1:2
   const matches=notes.filter(n=>[n.title,n.folder].some(match)).sort((a,b)=>priority(a)-priority(b))
   const entries=matches.slice(0,150),selectedPaths=[...selectedFolders]
   list.innerHTML=(entries.map(n=>{
    const covered=whole||selectedPaths.some(f=>withinFolder(n.folder,f))
    const hint=n.folder?n.folder+' / '+n.title:n.title
    return checkbox(`data-cp-add="${h(n.id)}" ${n.id===current?'data-current-note ':''}title="${h(hint)}"`,n.title,n.folder||'根目录',refs.has(n.id)||covered,covered)
   }).join('')||'<p>没有匹配的笔记</p>')+(matches.length>entries.length?'<p>显示前 150 篇。请缩小搜索范围。</p>':'')
  }
 }

}
export function makeResizable(panel,vault){
 const key='inkstone.ai.width.1.'+vault
 let preferred=0
 try{preferred=Number(localStorage.getItem(key))||0}catch{}
 const size=()=>Math.round(panel.getBoundingClientRect().width)
 const refresh=()=>{
  if(panel.hidden)return
  if(preferred)document.body.style.setProperty('--cp-width',Math.round(Math.min(Math.max(292,preferred),innerWidth>=600?Math.min(680,innerWidth-(innerWidth<700?300:390)):innerWidth))+'px')
  const top=document.querySelector('#workspace')?.getBoundingClientRect().top||0
  panel.style.setProperty('--cp-top',Math.max(top,document.querySelector('.ink-integrated-frame')?37:0)+'px')
  const bar=panel.querySelector('.cp-divider')
  bar?.setAttribute('aria-valuenow',String(size()))
  const rect=panel.querySelector('.cp-dock')?.getBoundingClientRect()
  const effort=panel.querySelector('#cp-effort')?.getBoundingClientRect()
  const compose=panel.querySelector('.cp-compose')?.getBoundingClientRect()
  const access=panel.querySelector('.cp-allow')?.getBoundingClientRect()
  if(rect&&access){
   panel.style.setProperty('--access-top',access.bottom-rect.top+6+'px')
   panel.style.setProperty('--access-height',Math.max(0,panel.getBoundingClientRect().bottom-access.bottom-16)+'px')
  }
  if(rect&&effort)panel.style.setProperty('--effort-bottom',rect.bottom-effort.top+5+'px')
  if(rect&&compose){
   panel.style.setProperty('--model-bottom',rect.bottom-compose.top+7+'px')
   panel.style.setProperty('--model-height',Math.max(0,compose.top-panel.getBoundingClientRect().top-14)+'px')
  }
  if(rect)panel.style.setProperty('--cp-popup-height',Math.max(0,rect.top-panel.getBoundingClientRect().top-52)+'px')
 }
 const observer=new ResizeObserver(refresh)
 window.addEventListener('resize',refresh)
 const set=n=>{
  preferred=n?Math.min(680,Math.max(292,n)):0
  if(!preferred)document.body.style.removeProperty('--cp-width')
  refresh()
 }
 const save=()=>{try{localStorage.setItem(key,String(preferred))}catch{}}
 return ()=>{
  const bar=panel.querySelector('.cp-divider')
  observer.disconnect();observer.observe(panel);observer.observe(document.querySelector('#workspace'));observer.observe(panel.querySelector('.cp-dock'))
  refresh()
  bar.onpointerdown=e=>{
   if(e.button!==0)return
   e.preventDefault()
   const start=e.clientX,w=size()+(innerWidth>=600?12:0)
   bar.setPointerCapture(e.pointerId)
   bar.onpointermove=move=>set(w+start-move.clientX)
   bar.onlostpointercapture=()=>{bar.onpointermove=null;save()}
  }
  bar.ondblclick=()=>{set(0);save()}
  bar.onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight','Home'].includes(e.key))return
   e.preventDefault();set(e.key==='Home'?0:size()+(innerWidth>=600?12:0)+(e.key==='ArrowLeft'?16:-16));save()
  }
 }
}
