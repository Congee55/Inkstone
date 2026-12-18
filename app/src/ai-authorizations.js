import {esc,icon} from './ui.js'
import {permissionOptions} from './ai-agent-native.js'
import {toolRestriction,directCandidate} from './agent-permission.js'

// Friendly labels only. The registry, not this dictionary, determines which
// commands exist, which group they belong to and which restrictions apply.
const labels={
 request_empty_trash:'发起清空回收站确认',get_app_state:'查看应用状态',get_app_info:'查看应用信息',list_commands:'列出命令',search_commands:'搜索命令',
 get_command_schema:'查看命令参数',execute_command:'调用已授权命令',get_operation_history:'查看操作记录',
 undo_action:'撤销操作',redo_action:'重做操作',
 list_settings:'列出设置',search_settings:'搜索设置',get_setting:'读取设置',get_settings:'批量读取设置',
 update_setting:'更改设置',batch_update_settings:'批量更改设置',reset_setting:'重置单项设置',
 get_layout:'读取布局',update_layout:'更改布局',switch_theme:'切换主题',toggle_sidebar:'显示或隐藏侧栏',
 toggle_focus_mode:'切换专注模式',set_editor_width:'调整正文宽度',open_note_tab:'打开笔记标签页',
 switch_note_tab:'切换笔记标签页',close_note_tab:'关闭笔记标签页',
 search_notes:'搜索笔记',read_note:'读取笔记',read_note_blocks:'读取笔记内容块',read_notes:'批量读取笔记',
 get_current_note:'读取当前笔记',list_recent_notes:'列出最近笔记',get_note_metadata:'读取笔记属性',
 get_note_statistics:'统计笔记内容',find_duplicate_notes:'查找重复笔记',create_note:'新建笔记',
 duplicate_note:'复制笔记',rename_note:'重命名笔记',move_note:'移动笔记',append_note:'追加笔记内容',set_star:'更改星标',
 get_editor_state:'查看编辑器状态',get_selection:'读取选文',get_cursor_position:'读取光标位置',
 insert_text:'在光标处插入文本',replace_selection:'替换选文',replace_block_text:'改写指定文字块',
 format_selection:'设置选文格式',insert_table:'插入表格',insert_code_block:'插入代码块',
 insert_heading:'插入标题',insert_link:'插入链接',insert_markdown:'插入 Markdown',
 list_folders:'列出文件夹',get_folder_tree:'查看目录结构',list_folder_notes:'列出目录中的笔记',
 create_folder:'新建文件夹',batch_move_notes:'批量移动笔记',list_tags:'列出标签',add_tags:'添加标签',
 remove_tags:'移除标签',batch_add_tags:'批量添加标签',get_backlinks:'查看反向链接',get_outgoing_links:'查看出站链接',
 find_related_notes:'查找相关笔记',find_broken_links:'查找失效链接',get_knowledge_graph:'查看知识图谱',create_backlink:'添加双向链接',
 list_tasks:'搜索待办',create_task:'新建待办',complete_task:'更改待办完成状态',insert_todo:'插入待办',
 list_attachments:'列出附件',search_attachments:'搜索附件',read_attachment:'提取附件文本',
 get_image_info:'查看图片信息',read_pdf:'读取 PDF',read_word:'读取 Word / ODT',read_excel:'读取表格文档'
}
const modules={
 笔记:'NotebookPen',编辑器:'PencilLine',文件夹:'Folder',标签:'Tags',双向链接:'Link2',
 待办:'ListChecks',附件:'Paperclip',布局:'PanelTop',设置:'Settings2',应用:'Command'
}
const filters=[['all','全部'],['read','只读'],['write','可修改'],['limited','受限'],['off','已停用']]
const label=t=>labels[t.name]||t.description.split(/[，。；]/)[0]
const byValue=(rows,v)=>rows.find(([k])=>k===v)?.[1]||''
const scopeText=s=>byValue(permissionOptions,s.permission)+' · 笔记仅按本轮引用授权'
const automatic=new Set(['switch_theme','toggle_sidebar','toggle_focus_mode'])
const privacy='启用后仍需按本轮范围授权。相近功能的命令须分别管理。'
const button=(attr,name,css='')=>`<button type="button" class="${css}" ${attr}>${esc(name)}</button>`
const count=(n,total)=>n+' / '+total
const metadata=t=>`<small class="ag-tool-meta">${esc(t.description)} <code>${esc(t.name)}</code></small>`
function toolRow(t,s){
 const text=label(t),kind=t.humanOnly?'不可撤销':t.readOnly?'只读':t.risk>=3?'重要修改':'可修改'
 return `<label class="ag-tool" data-access="${t.readOnly?'read':'write'}">
  <span class="ag-tool-name" title="${esc(t.description+' · '+t.name)}"><strong>${esc(text)}</strong>${metadata(t)}</span>
  <span class="ag-tool-policy"><small class="ag-tool-kind">${kind}</small><small data-ag-reason></small></span>
  <input class="ink-pref-toggle" type="checkbox" role="switch" aria-label="${esc(text+' · '+t.name)}"
    data-ag-tool="${esc(t.name)}" ${s.disabled.includes(t.name)?'':'checked'}>
 </label>`
}
function groupHTML(module,tools,s){
 return `<details data-ag-module="${esc(module)}">
  <summary>${icon(modules[module]||'Wrench',16)}<strong>${esc(module)}</strong><small data-ag-group-count></small>${icon('ChevronDown',15)}</summary>
  <div class="ag-group-actions">
   <small data-ag-group-info></small>
   ${button('data-ag-batch="disable"','停用本组')}${button('data-ag-batch="enable"','启用本组')}
  </div>
  ${tools.map(t=>toolRow(t,s)).join('')}
 </details>`
}

export function renderAuthorization(registry,s){
 const tools=registry?.catalog?.()||[]
 if(!tools.length)return '<p class="subtle">未连接应用命令中心。</p>'
 const groups=[...new Set([...Object.keys(modules),...tools.map(t=>t.module)])]
 return `<details class="ag-advanced ag-authorization" data-ag-section="tools">
 <summary>${icon('Wrench',17)}<strong>授权工具</strong><small data-ag-enabled></small>${icon('ChevronDown',15)}</summary>
 <div>
  <p class="ag-policy-info"><span data-ag-defaults></span>${privacy}</p>
  <div class="ag-tool-controls">
   <div class="ag-tool-field">${icon('Search',16)}
    <input type="search" data-ag-tool-search aria-label="搜索授权工具" placeholder="搜索名称、用途或命令 ID" spellcheck="false" autocomplete="off">
    <button type="button" data-ag-clear hidden title="清空搜索" aria-label="清空搜索">${icon('X',15)}</button>
   </div>
   <div class="ag-tool-bar">
    <div role="group" class="ag-tool-filters" aria-label="按工具类型和状态筛选">
     ${filters.map(([key,name])=>button(`data-ag-filter="${key}" aria-pressed="${key==='all'}"`,name)).join('')}
    </div>
    ${button('data-ag-descriptions aria-pressed="false"','显示说明')}
   </div>
   <div class="ag-tool-result"><small data-ag-matches aria-live="polite"></small>
    ${button('data-ag-expand','展开全部')}
   </div>
   <div class="ag-tool-feedback" hidden><span data-ag-feedback role="status"></span>${button('data-ag-undo-permissions','撤销')}</div>
  </div>
  <div class="ag-tools">${groups.map(m=>{const rows=tools.filter(t=>t.module===m);return rows.length?groupHTML(m,rows,s):''}).join('')}</div>
  <p class="subtle" data-ag-no-tools hidden>没有匹配的工具。${button('data-ag-reset','清除筛选')}</p>
 </div></details>`
}

function confirmBatch(section,trigger,tools,activate,apply){
 const dialog=document.createElement('dialog')
 dialog.className='ag-batch-dialog'
 dialog.setAttribute('aria-labelledby','ag-batch-title')
 const edits=tools.filter(t=>!t.readOnly).length
 const action=activate?'启用':'停用'
 dialog.innerHTML=`<h2 id="ag-batch-title">${action} ${tools.length} 个工具？</h2>
 <p>${esc(tools[0].module)} · 只读 ${tools.length-edits} 项，允许修改 ${edits} 项</p>
 <ul>${tools.map(t=>`<li>${esc(label(t))}<small>${esc(t.name)}</small></li>`).join('')}</ul>
 <p>${activate?(tools.some(t=>t.humanOnly)?'此项只允许智能体打开人工确认。不允许自动或直接清空，永久删除不可撤销。':privacy):'将从本机当前笔记库的工具清单移除，不会删除笔记。'}更改权限会停止当前智能体任务。</p>
 <footer>${button('data-ag-batch-cancel autofocus','取消','neutral')}${button('data-ag-batch-apply','确认'+action,'primary')}</footer>`
 section.append(dialog)
 dialog.onclose=()=>{
  dialog.remove()
  if(trigger.isConnected&&!trigger.disabled&&trigger.getClientRects().length)trigger.focus({preventScroll:true})
  else section.querySelector('[data-ag-tool-search]')?.focus({preventScroll:true})
 }
 dialog.querySelector('[data-ag-batch-cancel]').onclick=()=>dialog.close()
 dialog.querySelector('[data-ag-batch-apply]').onclick=e=>{
  if(!e.isTrusted||!dialog.open||!section.isConnected)return
  dialog.close()
  apply()
 }
 dialog.showModal()
}

export function bindAuthorization(panel,ctx,read,persist){
 const section=panel.querySelector('[data-ag-section=tools]')
 if(!section)return ()=>{}
 const q=sel=>section.querySelector(sel)
 const search=q('[data-ag-tool-search]'),expand=q('[data-ag-expand]'),clear=q('[data-ag-clear]')
 const feedback=q('[data-ag-feedback]'),undo=q('[data-ag-undo-permissions]'),descriptions=q('[data-ag-descriptions]')
 const tools=new Map(ctx.registry.catalog().map(t=>[t.name,t]))
 const groups=[...section.querySelectorAll('[data-ag-module]')].map(group=>({
  group,rows:[...group.querySelectorAll('.ag-tool')].map(row=>{
   const input=row.querySelector('[data-ag-tool]'),tool=tools.get(input.dataset.agTool)
   const index=[tool.name,label(tool),tool.description,tool.module].join(' ').toLocaleLowerCase()
   return {row,input,tool,index,reason:row.querySelector('[data-ag-reason]')}
  })
 }))
 const rows=groups.flatMap(g=>g.rows)
 const tabs=[...section.querySelectorAll('[data-ag-filter]')]
 let filter='all',savedOpen=null,previous=null
 function announce(text,error=false){
  feedback.textContent=text
  feedback.parentNode.dataset.error=String(error)
  feedback.parentNode.hidden=!text
  undo.hidden=!previous
 }
 function expansion(){
  const open=groups.filter(g=>!g.group.hidden).every(g=>g.group.open)
  expand.textContent=open?'收起全部':'展开全部'
  expand.setAttribute('aria-expanded',String(open))
 }
 function refresh(){
  const s=read(),disabled=new Set(s.disabled)
  const query=search.value.trim().toLocaleLowerCase(),terms=query.split(/\s+/)
  const filtering=!!query||filter!=='all'
  if(filtering&&!savedOpen)savedOpen=new Map(groups.map(({group})=>[group,group.open]))
  const policy={scope:'app',canWrite:s.permission!=='readonly',attachments:s.attachments,
   active:false,selection:false}
  let hits=0,enabled=0,restricted=0
  for(const {group,rows:items} of groups){
   let visible=0,on=0,batchable=0,batchOn=0
   for(const {row,input,tool,index,reason} of items){
    const enabledNow=input.checked=!disabled.has(tool.name)
    const limited=toolRestriction(tool,policy)
    if(enabledNow)enabled++
    const matches=filter==='all'||filter==='read'&&tool.readOnly||filter==='write'&&!tool.readOnly||
     filter==='off'&&!enabledNow||filter==='limited'&&limited&&enabledNow
    row.hidden=!matches||!terms.every(word=>index.includes(word))
    row.dataset.enabled=String(enabledNow)
    const hint=!enabledNow?(tool.humanOnly?'默认停用 · 须单独启用':'已停用'):limited||(tool.humanOnly?'必须人工确认':tool.readOnly?'':s.permission==='trust'&&directCandidate(tool)?'可撤销 · 直接执行':s.permission==='auto'&&automatic.has(tool.name)?'可申请自动执行':'需确认')
    reason.textContent=hint
    reason.hidden=!hint
    input.setAttribute('aria-description',tool.description+' '+hint)
    if(!row.hidden){visible++;if(!tool.humanOnly){batchable++;if(enabledNow)batchOn++}if(enabledNow){on++;if(limited)restricted++}}
   }
   group.hidden=!visible
   if(filtering)group.open=!!visible
   else if(savedOpen)group.open=savedOpen.get(group)
   group.querySelector('[data-ag-group-count]').textContent='已启用 '+count(on,visible)
   group.querySelector('[data-ag-group-info]').textContent=(filtering?'匹配 ':'共 ')+visible+' 项'
   for(const b of group.querySelectorAll('[data-ag-batch]')){
    const enable=b.dataset.agBatch==='enable'
    b.disabled=enable?batchOn===batchable:!batchOn
    b.textContent=(enable?'启用':'停用')+(filtering?'匹配项':'本组')
   }
   hits+=visible
  }
  if(!filtering)savedOpen=null
  clear.hidden=!search.value
  tabs.forEach(tab=>tab.setAttribute('aria-pressed',String(tab.dataset.agFilter===filter)))
  q('[data-ag-no-tools]').hidden=!!hits
  q('[data-ag-enabled]').textContent='已启用 '+count(enabled,rows.length)
  q('[data-ag-defaults]').textContent='智能体默认：'+scopeText(s)+'。'
  q('[data-ag-matches]').textContent=(filtering?'匹配 ':'共 ')+hits+' 项'+(restricted?' · 其中 '+restricted+' 项默认受限':'')
  expand.hidden=!hits
  expansion()
 }
 function change(items,activate,trigger,revert=false){
  const before=read().disabled
  const changed=items.filter(t=>before.includes(t.name)===activate)
  if(!changed.length){refresh();return}
  const after=new Set(before)
  for(const t of changed)activate?after.delete(t.name):after.add(t.name)
  const apply=()=>{
   if(JSON.stringify(read().disabled)!==JSON.stringify(before)){
    previous=null;refresh();announce('授权已更改，请核对后重试。',true);return
   }
   const sensitive=changed.find(t=>t.humanOnly)
   if(!persist({disabled:[...after],...(sensitive?{allowTrashReview:activate}:{})})){
    refresh();announce('权限未保存，已恢复原设置。',true);return
   }
   previous=revert?null:{items:changed,activate:!activate,expected:[...after]}
   refresh()
   announce((revert?'已撤销 · ':'')+(activate?'已启用 ':'已停用 ')+(changed.length===1?label(changed[0]):changed.length+' 个工具'))
   if(trigger.hidden||!trigger.getClientRects().length)search.focus()
  }
  if(trigger.hasAttribute('data-ag-batch')||changed.length>1||activate&&changed.some(t=>t.humanOnly))confirmBatch(section,trigger,changed,activate,apply)
  else apply()
 }
 for(const {group,rows:items} of groups){
  group.ontoggle=expansion
  for(const b of group.querySelectorAll('[data-ag-batch]'))b.onclick=()=>{
   const choices=items.filter(({row,tool})=>!row.hidden&&!tool.humanOnly).map(r=>r.tool)
   change(choices,b.dataset.agBatch==='enable',b)
  }
  for(const {input,tool} of items)input.onchange=()=>change([tool],input.checked,input)
 }
 tabs.forEach(tab=>tab.onclick=()=>{filter=tab.dataset.agFilter;refresh()})
 descriptions.onclick=()=>{
  const show=descriptions.getAttribute('aria-pressed')!=='true'
  descriptions.setAttribute('aria-pressed',String(show))
  descriptions.textContent=show?'隐藏说明':'显示说明'
  q('.ag-tools').classList.toggle('ag-expanded',show)
 }
 expand.onclick=()=>{
  const open=expand.getAttribute('aria-expanded')!=='true'
  for(const {group} of groups)if(!group.hidden)group.open=open
  expansion()
 }
 undo.onclick=()=>{
  if(!previous)return
  if(JSON.stringify(read().disabled)!==JSON.stringify(previous.expected)){
   previous=null;refresh();announce('工具设置已变化，未覆盖更新的权限。',true);return
  }
  change(previous.items,previous.activate,undo,true)
 }
 search.oninput=refresh
 search.onkeydown=e=>{
  if(e.key==='Escape'&&search.value&&!e.isComposing){e.preventDefault();clear.click()}
 }
 clear.onclick=()=>{search.value='';refresh();search.focus()}
 q('[data-ag-reset]').onclick=()=>{filter='all';clear.click()}
 section.ontoggle=()=>{
  if(section.open&&section.isConnected) section.scrollIntoView({block:'start',behavior:'instant'})
 }
 refresh()
 return refresh
}
