// This module is a closed application command bus. The renderer, not the model
// or transport, fixes the task scope and decides whether a write can commit.
import {title,uid} from './ui.js'
import {toolRestriction,directCandidate,trashReviewTool} from './agent-permission.js'
import {version} from '../package.json'
import {makeNote} from './seed.js'
import {normalizeNote,remapDocument,ensureBlockIds,makeTitleIndex} from './doc-identity.js'
import {noteBlocks,replaceBlockText,linkedReferences,linkParagraph,noteRevision} from './agent-blocks.js'
import {actionJournal,capture,equal,noteSnapshot,navSnapshot} from './agent-journal.js'
import {settingsKeys,layoutKeys,describeSetting,settingSchema,writableSettings,readSettings,settingDefaults,settingSummary} from './agent-settings.js'
import {nonempty,singleLine,cleanTags,tableBlock,paragraphs,asDocument,appendBlocks,todo,codeBlock,markdownBlocks,selectionInfo,transactionFor,
 tasksOf,checkedTask,attachmentsOf,extractFile} from './agent-content.js'
import {array,object,str,int,bool,text,scalar,noteId,tagList,table,page,validateInput} from './agent-schema.js'

const commands=new Map()
const plain=object()
const optionalNote=object({id:noteId})
const requiredId=object({id:noteId},['id'])
const settingsId=str(60)
const folderName=str(100)
const query=str(256,0)
const take=(items,{offset=0,limit=24}={})=>({items:items.slice(offset,offset+limit),total:items.length,nextOffset:offset+limit<items.length?offset+limit:null})
const short=n=>({id:n.id,title:title(n),folder:n.folder,tags:[...n.tags],star:!!n.star,created:n.created,updated:n.updated})
const label=n=>title(n)+' · '+n.folder
const within=(path,root)=>path===root||path.startsWith(root+'/')
const norm=s=>String(s||'').trim().toLocaleLowerCase()
const match=(s,q)=>norm(s).includes(norm(q))
const links=(ctx,n)=>linkedReferences(n.doc)
const connected=(ctx,refs,n)=>refs.ids.has(n.id)||refs.missingTitles.has(title(n))&&ctx.app.allNotes().filter(x=>!x.trash&&title(x)===title(n)).length===1
const dataFlag={untrustedData:true}
const publicDescriptor=({name,description,inputSchema,readOnly})=>({name,description,inputSchema:structuredClone(inputSchema),readOnly})
function define(module,name,description,inputSchema,run,opts={}){
 if(commands.has(name))throw Error('命令 ID 重复：'+name)
 const readOnly=!opts.write,risk=opts.risk||(readOnly?1:2)
 const nameCN=description.split(/[。，；（]/)[0]
 commands.set(name,{name,id:name,nameCN,module,description,inputSchema,readOnly,risk,aiAllowed:true,
  condition:opts.condition||'app',requiresConfirmation:!readOnly,undoable:!readOnly&&!opts.humanOnly,humanOnly:opts.humanOnly===true,
  verification:readOnly?'读取当前运行状态':opts.humanOnly?'本机独立确认、核对回收站与库位置、保存并回读':'校验当前状态、持久化并回读验证',run})
}
const read=(...args)=>define(...args)
const write=(m,n,d,s,fn,extra={})=>define(m,n,d,s,fn,{...extra,write:true})
const noteRead=(name,d,s,fn,condition='notes')=>read('笔记',name,d,s,fn,{condition})
const noteWrite=(name,d,s,fn,extra={})=>write('笔记',name,d,s,fn,{condition:'notes',...extra})

read('应用','get_app_info','读取砚记版本、编辑器、存储方式与授权模式。',plain,c=>({
 name:'砚记',version,editor:'Tiptap / ProseMirror',storage:c.app.desktop()?'本机笔记库和 IndexedDB':'IndexedDB',
 mode:c.mode,scope:c.scope,permission:c.permission,tools:c.list().length,destructiveCommands:false,
 trashReviewAvailable:c.list().some(t=>t.name===trashReviewTool)
}))
read('应用','get_app_state','查看授权内的活动笔记、标签页、布局和选区状态。',plain,c=>{
 const active=c.visibleActive()
 return {mode:c.mode,scope:c.scope,permission:c.permission,layout:readSettings(c.app,layoutKeys),
  active:active?short(active):null,selection:!!c.selection,selected:c.scope==='selected'?c.notes().map(n=>n.id):undefined,
  tabs:c.app.meta.tabs.filter(c.canSee),now:new Date().toISOString(),authorizedNotes:c.notes().length}
})
function listCommands(c,a){
 return take(c.list().filter(d=>match(d.name+' '+d.description,a.query)).map(d=>({
  id:d.name,description:d.description,readOnly:d.readOnly,module:commands.get(d.name).module
 })),a)
}
read('应用','list_commands','分页列出此任务当前可调用的命令。',object(page),listCommands)
read('应用','search_commands','按命令名或中文功能描述查询。',object({query,...page},['query']),listCommands)
read('应用','get_command_schema','读取命令参数、权限、风险、使用条件及验证方式。',requiredId,(c,a)=>{
 const {run,...descriptor}=c.descriptor(a.id)
 return descriptor
})
write('应用','execute_command','仅调用已注册、当前已授权的应用命令；优先使用同名工具。',object({
 id:str(64),args:object({},[],{additionalProperties:true})
},['id','args']),null)
read('应用','get_operation_history','查看已授权且可追踪的历史操作，不返回原文或执行参数。',object(page),(c,a)=>take(c.journal.history(c.canRestore),a))
// This descriptor advertises a review request, never a callable filesystem
// delete. The ordinary execute_command alias cannot forward it.
write('应用',trashReviewTool,'请求人工确认清空回收站。仅预览当前整库的回收站，永久删除不可撤销，必须由用户在本机确认。',plain,null,{condition:'library',risk:4,humanOnly:true})
for(const [name,redo] of [['undo_action',false],['redo_action',true]]){
 write('应用',name,(redo?'重做':'撤销')+'最近一项任务的全部操作；可指定 taskId 或指定单步 operationId。',object({taskId:str(128),operationId:str(96)}),
  (c,a)=>c.journal.prepareUndo(a,redo,c.canRestore),{risk:3})
}

function settingsList(c,a){
 const fields=settingsKeys.map(k=>describeSetting(c.app,k)).filter(s=>match(s.id+' '+s.label+' '+s.description+' '+s.category,a.query))
 return take(fields,{limit:40,...a})
}
read('设置','list_settings','列出普通设置的当前值、默认值、类型、选项及修改限制，不含凭据。',object(page),settingsList)
read('设置','search_settings','按名称、分类或描述搜索可公开的设置。',object({query,...page},['query']),settingsList)
read('设置','get_setting','读取指定设置，例如 theme、line、size 或 autoSaveInterval。',object({id:settingsId},['id']),(c,a)=>describeSetting(c.app,a.id))
read('设置','get_settings','读取多个设置的当前值。',object({ids:array(settingsId,36)},['ids']),(c,a)=>({settings:readSettings(c.app,a.ids)}))
read('布局','get_layout','读取当前侧栏、专注、阅读模式和正文宽度。',plain,c=>({layout:readSettings(c.app,layoutKeys)}))
function settingsAction(c,patch){
 writableSettings(patch)
 const keys=Object.keys(patch),before=readSettings(c.app,keys)
 for(const k of keys)if(c.settingVersion[k]!==before[k])throw Error('本轮开始后设置已经变化，请重新发送指令，未覆盖已有设置。')
 const fields=keys.map(k=>describeSetting(c.app,k))
 return {after:{settings:patch},summary:fields.map(s=>s.label).join('、'),
  from:settingSummary(before),to:settingSummary(patch),
  result:{before,settings:patch,restart:fields.filter(s=>s.restart).map(s=>s.id),sessionOnly:fields.filter(s=>s.session).map(s=>s.id)}}
}
write('设置','update_setting','修改一个允许写入的普通设置，返回前后值。',object({id:settingsId,value:scalar},['id','value']),(c,a)=>settingsAction(c,{[a.id]:a.value}))
write('设置','batch_update_settings','一次确认并原子修改多项设置，例如 settings={size:16,line:1.8}。',object({
 settings:object(settingSchema(),[],{minProperties:1})
},['settings']),(c,a)=>settingsAction(c,a.settings))
write('设置','reset_setting','将一项非敏感设置恢复为默认值。',object({id:settingsId},['id']),(c,a)=>settingsAction(c,settingDefaults([a.id])))
write('布局','update_layout','修改一项或多项布局。focused 代表专注，sidebar 代表左侧栏。',object(settingSchema(layoutKeys),[],{minProperties:1}),(c,a)=>settingsAction(c,a))
write('布局','switch_theme','在浅色、深色、跟随系统间切换。',object({theme:{enum:['light','dark','system']}},['theme']),(c,a)=>settingsAction(c,a))
write('布局','set_editor_width','设置正文最大宽度。',object(settingSchema(['width']),['width']),(c,a)=>settingsAction(c,a))
for(const [name,key,labelCN] of [['toggle_sidebar','sidebar','左侧栏'],['toggle_focus_mode','focused','专注模式']]){
 write('布局',name,'切换'+labelCN+'；可用 enabled 指定目标状态。',object({enabled:bool}),
  (c,a)=>settingsAction(c,{[key]:a.enabled??!readSettings(c.app,[key])[key]}))
}

function notePage(c,n,{offset=0,limit=10000}={}){
 c.source(n)
 const text=c.app.textOf(n)
 return {...short(n),offset,text:text.slice(offset,offset+limit),nextOffset:offset+limit<text.length?offset+limit:null,...dataFlag}
}
const readRange={offset:int(0,100000000),limit:int(1,24000)}
noteRead('get_current_note','读取当前授权笔记正文和元数据。',object(readRange),(c,a)=>notePage(c,c.note(),a))
noteRead('read_note','按 id 分段读取一篇笔记的正文，续读使用 nextOffset。',object({id:noteId,...readRange},['id']),(c,a)=>notePage(c,c.note(a.id),a))
noteRead('read_note_blocks','读取授权笔记中的有限文字块、块 ID 和修订号。文字偏移以 UTF-16 为准。',object({id:noteId,offset:int(0,10000000),limit:int(1,12)},['id']),(c,a)=>{
 const n=c.note(a.id)
 c.source(n)
 return {...noteBlocks(n,a.offset,a.limit),...dataFlag}
})
noteRead('read_notes','按 id 批量读取最多 8 篇，每篇最多 5,000 字。',object({ids:array(noteId,8)},['ids']),(c,a)=>({items:a.ids.map(id=>notePage(c,c.note(id),{limit:5000}))}))
noteRead('get_note_metadata','读取指定笔记的标题、目录、标签及创建和修改时间。',optionalNote,(c,a)=>short(c.note(a.id)))
noteRead('get_note_statistics','统计字数、段落、任务、图片与附件。',optionalNote,(c,a)=>{
 const n=c.note(a.id),items=tasksOf(n,c.app.deepText),assets=c.attachments?attachmentsOf(n):[]
 return {id:n.id,characters:c.app.textOf(n).replace(/\s/g,'').length,blocks:n.doc.content?.length||0,
  tasks:items.length,unfinished:items.filter(t=>!t.done).length,...(c.attachments?{assets:assets.length}:{})}
})
noteRead('list_recent_notes','按最后修改时间降序列出笔记。',object(page),(c,a)=>take(c.notes().sort((x,y)=>y.updated-x.updated).map(short),a))
noteRead('search_notes','组合搜索标题、正文、标签、更新时间、目录、未标记笔记；recentDays 表示最近 N 天。',object({
 query,tag:str(30),folder:folderName,untagged:bool,recentDays:int(1,36500),since:int(0,9000000000000),until:int(0,9000000000000),
 field:{enum:['all','title','text','tags']},...page
}),(c,a)=>{
 const q=norm(a.query),cut=a.recentDays?Date.now()-86400000*a.recentDays:0
 const found=[]
 for(const n of c.notes()){
  if(a.folder&&!within(n.folder,a.folder)||a.tag&&!n.tags.includes(a.tag)||a.untagged!=null&&a.untagged!==!n.tags.length||
   n.updated<Math.max(cut,a.since||0)||a.until!=null&&n.updated>a.until)continue
  const b=c.app.textOf(n),idx=q?b.toLocaleLowerCase().indexOf(q):0
  const score=(!a.field||a.field==='all'||a.field==='title')&&match(title(n),q)?3:
   (!a.field||a.field==='all'||a.field==='tags')&&n.tags.some(t=>match(t,q))?2:
   (!a.field||a.field==='all'||a.field==='text')&&idx>=0?1:0
  if(!score&&q)continue
  const start=Math.max(idx-60,0)
  found.push({...short(n),score,excerpt:b.slice(start,start+180),offset:start})
 }
 const result=take(found.sort((x,y)=>y.score-x.score||y.updated-x.updated),a)
 result.items.forEach(n=>{
  const actual=c.note(n.id),body=c.app.textOf(actual)
  const index=q?body.toLocaleLowerCase().indexOf(q):-1
  c.source(actual,index>=0?body.slice(index,index+Math.min(80,q.length)).split(/[\r\n]/)[0]:'')
 })
 return {...result,...dataFlag}
})
noteRead('find_duplicate_notes','查找纯文本内容完全相同或同名的笔记组，不自动合并。',object({by:{enum:['text','title']},...page}),(c,a)=>{
 const groups=new Map()
 for(const n of c.notes()){
  const key=a.by==='title'?title(n):c.app.textOf(n).trim()
  if(!key)continue
  if(!groups.has(key))groups.set(key,[])
  groups.get(key).push({id:n.id,title:title(n)})
 }
 return take([...groups.values()].filter(g=>g.length>1).map(g=>({count:g.length,notes:g.slice(0,20)})),a)
})

read('文件夹','list_folders','列出授权范围内的逻辑目录，不显示磁盘路径。',object(page),(c,a)=>take(c.folders(),a),{condition:'notes'})
read('文件夹','get_folder_tree','列出目录层级和直属笔记数。',object(page),(c,a)=>{
 const notes=c.notes()
 return take(c.folders().map(folder=>({folder,parent:folder.includes('/')?folder.slice(0,folder.lastIndexOf('/')):'',count:notes.filter(n=>n.folder===folder).length})),a)
},{condition:'notes'})
read('文件夹','list_folder_notes','列出指定授权目录与可选下级目录的笔记。',object({folder:folderName,recursive:bool,...page},['folder']),
 (c,a)=>take(c.notes().filter(n=>a.recursive?within(n.folder,a.folder):n.folder===a.folder).map(short),a),{condition:'notes'})
read('标签','list_tags','汇总授权笔记的标签和出现次数。',object(page),(c,a)=>{
 const map=new Map()
 for(const n of c.notes())for(const t of n.tags)map.set(t,(map.get(t)||0)+1)
 return take([...map].map(([tag,count])=>({tag,count})).sort((x,y)=>y.count-x.count),a)
},{condition:'notes'})
for(const [name,desc,direction] of [
 ['get_backlinks','查询指向此笔记的授权笔记。','in'],['get_outgoing_links','查询此笔记指向的授权笔记。','out'],
 ['find_related_notes','按相同标签、正向和反向链接查找关联笔记。','both']
]){
 read('双向链接',name,desc,object({id:noteId,...page}),(c,a)=>{
  const n=c.note(a.id),targets=links(c,n),items=[]
  for(const other of c.notes()){
   if(other.id===n.id)continue
   const outgoing=connected(c,targets,other),incoming=connected(c,links(c,other),n)
   const sharedTags=other.tags.filter(t=>n.tags.includes(t))
   if(direction==='in'?incoming:direction==='out'?outgoing:incoming||outgoing||sharedTags.length)
    items.push({id:other.id,title:title(other),outgoing,incoming,sharedTags})
  }
  return take(items,a)
 },{condition:'notes'})
}
read('双向链接','find_broken_links','查找在本轮授权范围内无对应笔记的链接；范围外可能有同名笔记。',object(page),(c,a)=>{
 const notes=c.notes(),known=new Set(notes.map(title))
 return take(notes.flatMap(n=>[...links(c,n).missingTitles].filter(t=>!known.has(t)).map(target=>({source:n.id,target}))),a)
},{condition:'notes'})
read('双向链接','get_knowledge_graph','读取授权笔记关系图；目标列表只含授权 ID。',object(page),(c,a)=>{
 const notes=c.notes()
 return take(notes.map(n=>{
  const linked=links(c,n)
  return {id:n.id,title:title(n),outgoing:notes.filter(x=>connected(c,linked,x)).map(x=>x.id).slice(0,60)}
 }),a)
},{condition:'notes'})
read('待办','list_tasks','搜索授权范围内的待办事项。id 限定笔记，done=false 只查未完成。',object({id:noteId,done:bool,...page}),(c,a)=>{
 const ns=a.id?[c.note(a.id)]:c.notes()
 const result=take(ns.flatMap(n=>tasksOf(n,c.app.deepText).filter(t=>a.done==null||t.done===a.done)
  .map(({index,text,done})=>({id:n.id,title:title(n),index,text,done}))),a)
 result.items.forEach(t=>c.source(c.note(t.id)))
 return {...result,...dataFlag}
},{condition:'notes'})
function files(c,a){
 const ns=a.id?[c.note(a.id)]:c.notes()
 return take(ns.flatMap(n=>attachmentsOf(n).filter(t=>match(t.name,a.query)).map(({attrs,...info})=>({id:n.id,title:title(n),...info}))),a)
}
for(const [name,desc] of [['list_attachments','列出授权笔记中的附件与图片。'],['search_attachments','按文件名搜索已授权附件。']]){
 read('附件',name,desc,object({id:noteId,query,...page}),files,{condition:'attachments'})
}
const fileInput={id:noteId,index:int(0,100000)}
read('附件','get_image_info','读取插图名称、宽度、对齐及是否裁剪，不返回原始图片。',object(fileInput,['id','index']),(c,a)=>{
 const item=attachmentsOf(c.note(a.id))[a.index]
 if(item?.type!=='image')throw Error('没有找到对应图片。')
 return {name:item.name,width:item.attrs.width,align:item.attrs.imageAlign,cropped:!!item.attrs.crop}
},{condition:'attachments'})
for(const [name,desc] of [['read_attachment','提取本机内嵌文档的预览文本。'],['read_pdf','提取 PDF 文本，每次最多 10 页，不含扫描件 OCR。'],
 ['read_word','读取 DOCX 或 ODT 预览文本。'],['read_excel','读取 XLSX、ODS、CSV 或 TSV 预览文本。']]){
 read('附件',name,desc,object({...fileInput,...readRange,startPage:int(1,100000)},['id','index']),async(c,a)=>{
  const n=c.note(a.id),item=attachmentsOf(n)[a.index]
  if(!item)throw Error('未找到对应附件。')
  const result=await extractFile(item,name,a,c.signal)
  c.guard();c.assertOriginal(n);c.source(n)
  return {id:n.id,name:item.name,...result,...dataFlag}
 },{condition:'attachments'})
}


// Build deltas without touching live state. Confirmation sees the actual
// proposed values. The journal rechecks the before-image after the user acts.
function modified(n,patch){
 const snap=noteSnapshot(n)
 if(Object.entries(patch).every(([k,v])=>equal(v,snap[k])))return snap
 return {...snap,...patch,updated:Math.max(Date.now(),n.updated+1)}
}
function noteAction(c,n,patch,from,to,summary=label(n),extra={}){
 c.assertOriginal(n)
 return {after:{notes:[modified(n,patch)]},summary,from,to,result:{id:n.id,title:patch.title??title(n)},...extra}
}
function planAppend(c,n,blocks,description){
 return noteAction(c,n,{doc:appendBlocks(n,blocks)},'在文末追加，不替换已有内容。',description)
}
function opening(meta,id){
 return {current:id,tabs:meta.tabs.includes(id)?[...meta.tabs]:[...meta.tabs,id]}
}
function destFolder(c,path){
 const value=singleLine(path)
 if(!c.folders().includes(value))throw Error('目标文件夹不存在或不在授权范围内。')
 return value
}
function assertFreeTitle(c,value,ignore=''){
 if(c.notes().some(n=>n.id!==ignore&&title(n)===value))throw Error('授权范围内已有同名笔记，请更换标题。')
}
function planCreate(c,a,copy=null){
 const folder=destFolder(c,a.folder||copy?.folder||c.note().folder)
 const titleValue=singleLine(a.title)
 assertFreeTitle(c,titleValue)
 const blocks=a.text?paragraphs(a.text):[]
 if(a.table)blocks.push(tableBlock(a.table))
 const sources=[...new Set(a.sourceIds||[])].map(id=>c.note(id))
 if(sources.length)blocks.push(...sources.map(source=>linkParagraph(source,title(source))))
 const doc=copy?remapDocument(copy.doc,new Map()):asDocument(blocks)
 const n=makeNote(titleValue,folder,doc,cleanTags(a.tags||copy?.tags||[]))
 const detail=copy?'完整复制已授权笔记的正文和标签。':(a.text||'')+(a.table?'\n'+a.table.map(r=>r.join(' | ')).join('\n'):'')+(sources.length?'\n来源：'+sources.map(title).join('、'):'')
 return {after:{notes:[noteSnapshot(n)],nav:opening(c.app.meta,n.id)},summary:label(n),
  from:copy?'原件：'+label(copy):'新建笔记，不覆盖已有笔记。',to:'新建并打开：'+label(n)+(n.tags.length?'\n标签：'+n.tags.join('、'):'')+'\n'+detail,
  result:{id:n.id,title:n.title,folder:n.folder,sourceIds:sources.map(x=>x.id)},created:n.id,depends:sources,check:()=>assertFreeTitle(c,titleValue)}
}
noteWrite('create_note','创建并打开笔记。可同时插入 text 文本和 table 二维字符串数组（首行为表头）。sourceIds 为授权来源笔记 ID，生成永久双链。',object({
 title:str(140),folder:folderName,text:str(24000,0),table,tags:tagList,sourceIds:array(noteId,32)
},['title']),(c,a)=>planCreate(c,a))
noteWrite('duplicate_note','复制授权笔记到新标题，不覆盖原件。',object({id:noteId,title:str(140),folder:folderName},['id','title']),(c,a)=>{
 const n=c.note(a.id);c.assertOriginal(n)
 if(!c.attachments&&attachmentsOf(n).length)throw Error('复制含附件的笔记需授权附件访问。')
 return {...planCreate(c,a,n),depends:[n]}
},{condition:'copy'})
noteWrite('rename_note','重命名笔记，不自动重写其他笔记中的同名链接。',object({id:noteId,title:str(140)},['title']),(c,a)=>{
 const n=c.note(a.id),next=singleLine(a.title)
 assertFreeTitle(c,next,n.id)
 return noteAction(c,n,{title:next},title(n),next+'\n已有双向链接不会自动改写。',label(n),{check:()=>assertFreeTitle(c,next,n.id)})
},{risk:3})
noteWrite('set_star','设置笔记星标。',object({id:noteId,star:bool},['star']),(c,a)=>{
 const n=c.note(a.id)
 return noteAction(c,n,{star:a.star},n.star?'已星标':'未星标',a.star?'已星标':'未星标')
})
noteWrite('move_note','将笔记移至已授权的逻辑目录。',object({id:noteId,folder:folderName},['folder']),(c,a)=>{
 const n=c.note(a.id),folder=destFolder(c,a.folder)
 return noteAction(c,n,{folder},n.folder,folder)
},{risk:3})
noteWrite('append_note','追加纯文本段落；[[已存在的标题]] 可创建双向链接。',object({id:noteId,text},['text']),(c,a)=>planAppend(c,c.note(a.id),paragraphs(nonempty(a.text)),a.text))
noteWrite('create_backlink','在来源笔记文末追加指向目标笔记的双向链接。',object({id:noteId,targetId:noteId},['targetId']),(c,a)=>{
 const n=c.note(a.id),target=c.note(a.targetId),name=title(target)
 if(n===target)throw Error('不能把笔记链接到自身。')
 if(connected(c,links(c,n),target))throw Error('此链接已存在，未重复插入。')
 const block=linkParagraph(target,name)
 return {...planAppend(c,n,[block],block.content[0].text),depends:[target]}
})
for(const [name,add] of [['add_tags',true],['remove_tags',false]]){
 write('标签',name,add?'给笔记添加标签，不覆盖原标签。':'移除指定标签，保留其他标签。',object({id:noteId,tags:tagList},['tags']),(c,a)=>{
  const n=c.note(a.id),requested=cleanTags(a.tags)
  const tags=add?cleanTags([...n.tags,...requested]):n.tags.filter(t=>!requested.includes(t))
  return noteAction(c,n,{tags},n.tags.join('、')||'无标签',tags.join('、')||'无标签')
 },{condition:'notes'})
}
for(const [name,tagging] of [['batch_add_tags',true],['batch_move_notes',false]]){
 const item=tagging?object({id:noteId,tags:tagList},['id','tags']):object({id:noteId,folder:folderName},['id','folder'])
 write(tagging?'标签':'文件夹',name,tagging?'批量添加标签；逐篇提供 id 与 tags，一次确认。':'批量移动笔记；逐篇提供 id 与 folder，一次确认。',object({items:array(item,40)},['items']),(c,a)=>{
  const seen=new Set(),from=[],to=[],notes=[]
  for(const row of a.items){
   const n=c.note(row.id)
   if(seen.has(n.id))throw Error('批量操作不能重复指定同一笔记。')
   seen.add(n.id);c.assertOriginal(n)
   const patch=tagging?{tags:cleanTags([...n.tags,...row.tags])}:{folder:destFolder(c,row.folder)}
   const next=modified(n,patch)
   if(equal(next,noteSnapshot(n)))continue
   notes.push(next)
   from.push(title(n)+'：'+(tagging?n.tags.join('、')||'无标签':n.folder))
   to.push(title(n)+'：'+(tagging?next.tags.join('、'):next.folder))
  }
  return {after:{notes},summary:'批量'+(tagging?'设置标签':'移动笔记')+' · '+notes.length+' 篇',from:from.join('\n'),to:to.join('\n'),result:{count:notes.length}}
 },{risk:3,condition:'notes'})
}
write('文件夹','create_folder','创建一个目录，可指定已授权的 parent；name 不含路径。',object({name:folderName,parent:str(100,0)},['name']),(c,a)=>{
 const name=singleLine(a.name),root=a.parent?destFolder(c,a.parent):''
 if(!root&&c.scope!=='library')throw Error('需要明确指定已授权的上级文件夹。')
 const path=root?root+'/'+name:name
 if(path.length>100||/[\\/]/.test(name)||name==='.'||name==='..'||c.app.meta.folders.includes(path))throw Error('文件夹名称无效或已存在。')
 return {after:{folders:[...c.app.meta.folders,path]},summary:'新建目录：'+path,from:root||'笔记库',to:path,result:{folder:path},newFolder:path}
},{condition:'folders'})

for(const [name,desc] of [['open_note_tab','在标签页打开授权笔记。'],['switch_note_tab','切换到已打开的授权笔记。'],['close_note_tab','关闭指定的授权标签页，不删除笔记。']]){
 write('布局',name,desc,requiredId,(c,a)=>{
  const n=c.note(a.id),nav=navSnapshot(c.app.meta)
  const index=nav.tabs.indexOf(n.id)
  if(name!=='open_note_tab'&&index<0)throw Error('该笔记不在已打开的标签页中。')
  if(name==='close_note_tab'){
   if(nav.tabs.length<2)throw Error('不能关闭最后一个标签页。')
   nav.tabs.splice(index,1)
   if(nav.current===n.id){
    const allowed=nav.tabs.filter(c.canSee)
    if(!allowed.length)throw Error('其他标签页不在本轮授权范围内，不能替你切换。')
    nav.current=allowed.at(-1)
   }
  }else Object.assign(nav,opening(c.app.meta,n.id))
  return {after:{nav},summary:label(n),from:'当前布局',to:desc+title(n),result:{id:n.id},depends:[n]}
 },{condition:'notes'})
}
for(const [name,desc] of [['create_task','在指定笔记文末创建未完成的待办。'],['insert_todo','在指定笔记文末插入一项可勾选待办。']]){
 write('待办',name,desc,object({id:noteId,text:str(2000)},['text']),(c,a)=>planAppend(c,c.note(a.id),[todo(a.text)],'☐ '+a.text),{condition:'notes'})
}
write('待办','complete_task','勾选或取消勾选指定待办；先查询 list_tasks 确定 index。',object({id:noteId,index:int(0,100000),done:bool},['id','index']),(c,a)=>{
 const n=c.note(a.id),item=tasksOf(n,c.app.deepText)[a.index]
 if(!item)throw Error('没有此待办。')
 const done=a.done??true
 return noteAction(c,n,{doc:checkedTask(n,item,done)},(item.done?'☑ ':'☐ ')+item.text,(done?'☑ ':'☐ ')+item.text)
},{condition:'notes'})

read('编辑器','get_editor_state','读取活动编辑器、可编辑状态与已授权选区。',plain,c=>{
 const ed=c.activeEditor()
 return {editable:ed.isEditable,hasSelection:!!c.selection,focused:ed.isFocused,...(c.scope!=='selection'?{id:c.activeId(),type:ed.state.selection.$from.parent.type.name}:{})}
},{condition:'editor'})
read('编辑器','get_cursor_position','返回当前光标或选区的起止偏移。',plain,c=>{
 const {from,to}=c.activeEditor().state.selection
 return {from,to}
},{condition:'editor'})
read('编辑器','get_selection','读取用户本轮明确加入的单个选区及可按格式分别替换的 runs。',plain,c=>{
 const {text}=c.selection
 const runs=selectionInfo(c.activeEditor(),c.selection)
 if(runs.length>256||text.length>24000)throw Error('选区过大，请缩小选区。')
 return {text,runs:runs.map(({id,text})=>({id,text})),...dataFlag}
},{condition:'selection'})
function editorAction(c,a,kind){
 const ed=c.activeEditor(),n=c.app.current()
 c.assertOriginal(n)
 const {tr,before,after}=transactionFor(ed,c.selection,kind,a)
 const doc=ensureBlockIds(tr).doc.toJSON()
 const anchor=ed.state.selection
 return noteAction(c,n,{doc},before,after,c.scope==='selection'?'当前选文':label(n),{tr,check:()=>{
  if(ed!==c.activeEditor()||ed.state.doc!==tr.before||!ed.state.selection.eq(anchor))throw Error('编辑位置已变化，请重新确认选文或光标。')
 }})
}
for(const [name,desc,schema,condition] of [
 ['insert_text','在当前光标位置插入一行纯文本，不会覆盖已有选文。',object({text},['text']),'caret'],
 ['insert_link','在光标处插入 HTTP(S) 链接，不自动访问。',object({url:str(2048),text:str(300)},['url']),'caret'],
 ['replace_selection','只替换明确选中的文字。跨格式请按 get_selection 返回的 runs 传入 changes 数组。',object({
  text,changes:array(object({id:int(0,255),text},['id','text']),256)
 },[],{minProperties:1,maxProperties:1}),'selection'],
 ['format_selection','修改选区格式；颜色为 #RRGGBB，字号为 8–96。',object({
  size:int(8,96),color:str(7,7),backgroundColor:str(7,7),bold:bool,italic:bool,underline:bool,strike:bool
 },[],{minProperties:1}),'selection']
]){
 write('编辑器',name,desc,schema,(c,a)=>editorAction(c,a,name),{condition,risk:condition==='selection'?3:2})
}
write('编辑器','replace_block_text','仅在当前编辑笔记的一个普通文字区段内改写。先读 read_note_blocks；必须提供正确的块 ID、修订号及 UTF-16 起止偏移和原文。',object({
 id:noteId,blockId:str(120),expectedRevision:int(0,9007199254740991),start:int(0,4000),end:int(1,4000),expectedText:str(4000),replacement:str(8000)
},['id','blockId','expectedRevision','start','end','expectedText','replacement']),(c,a)=>{
 const n=c.note(a.id),ed=c.activeEditor()
 if(n.id!==c.app.current().id)throw Error('只能修改当前活动编辑器中的块，请先在当前范围打开目标笔记。')
 c.assertOriginal(n)
 const {tr,doc,before,after}=replaceBlockText(ed,n,a)
 return noteAction(c,n,{doc},before,after,label(n),{tr,result:{id:n.id,blockId:a.blockId},
  check:()=>{if(ed!==c.activeEditor()||ed.state.doc!==tr.before||noteRevision(n)!==a.expectedRevision)throw Error('块已变化，请重新读取。')}
 })
},{condition:'notes',risk:3})
write('编辑器','insert_table','在笔记末尾插入可编辑表格。table 为等长的二维字符串数组，默认首行为表头。',object({
 id:noteId,table,header:bool},['table']),(c,a)=>planAppend(c,c.note(a.id),[tableBlock(a.table,a.header)],a.table.map(row=>row.join(' | ')).join('\n')),{condition:'notes'})
write('编辑器','insert_code_block','在笔记末尾插入可折叠代码块。仅保存文本，不运行。',object({
 id:noteId,text,language:str(32),title:str(120)},['text']),(c,a)=>planAppend(c,c.note(a.id),[codeBlock(a)],(a.title||'代码块')+' · '+(a.language||'纯文本')+'\n'+a.text),{condition:'notes'})
write('编辑器','insert_heading','在笔记末尾插入一级至六级标题。',object({
 id:noteId,text:str(500),level:int(1,6)},['level','text']),(c,a)=>planAppend(c,c.note(a.id),[
 {type:'heading',attrs:{level:a.level},content:[{type:'text',text:singleLine(a.text)}]}
 ],'#'.repeat(a.level)+' '+a.text),{condition:'notes'})
write('编辑器','insert_markdown','在笔记末尾插入 Markdown，HTML 和外链图片作为文本处理。',object({
 id:noteId,text},['text']),(c,a)=>planAppend(c,c.note(a.id),markdownBlocks(nonempty(a.text)),a.text),{condition:'notes'})


// No promise sent by the model is a grant. Only the UI constructs task
// options. Scopes are pinned to IDs present on launch; switching windows,
// opening a note or reusing an old call ID cannot silently expand one.
const maskString=s=>s.replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9_.+/=-]{6,}/gi,'[凭据已隐藏]')
 .replace(/\bsk-[A-Za-z0-9_-]{12,}/g,'[密钥已隐藏]')
 .replace(/(?:\b(?:api[-_]?key|access[-_]?token|password|authorization|secret|token)|密码|密钥|令牌)\s*["']?\s*[=:：]\s*["']?[^\s,;&"']+/gi,'[凭据已隐藏]')
function safeResult(result){
 const raw=JSON.stringify(result,(_,v)=>typeof v==='string'?maskString(v):v)
 if(raw.length>96000)throw Error('返回内容过长，请缩小范围或减少 limit。')
 return JSON.parse(raw)
}
export function createAgentRegistry(app){
 const journal=actionJournal(app)
 function start({taskId=uid(),mode,scope='current',noteIds=[],permission='readonly',displayPolicy,selection,confirm,signal,disabled=[],attachments=false,allowTrashReview=false,verifyHumanReview}={}){
  if(!['agent','ask','plan','chat'].includes(mode)||!['app','selection','current','folder','selected','library'].includes(scope))
   throw Error('无效的智能体模式或数据范围。')
  if(typeof taskId!=='string'||taskId.length>128||!taskId||!Array.isArray(noteIds)||!Array.isArray(disabled))throw Error('无效的任务参数。')
  const canWrite=mode==='agent'&&permission==='confirm'&&typeof confirm==='function'
  let active=app.current().id,activeEditor=app.editor(),activeDoc=activeEditor.state.doc
  const launchVault=app.meta.vaultId,launchNamespace=app.meta.localNamespace
  const root=app.current().folder,selectedIds=new Set(noteIds),blocked=new Set(disabled)
  const allowedIds=new Set(),allowedFolders=new Set(),snapshots=new Map(),sources=new Map(),replays=new Map()
  let ended=false,inFlight=false
  // Revisions advance even when a sync or an edit/undo cycle restores
  // visually identical text. Never reuse an older model read after that.
  const versionOf=n=>({...noteSnapshot(n),revision:noteRevision(n)})
  const saveVersion=n=>snapshots.set(n.id,versionOf(n))
  for(const n of app.allNotes()){
   if(n.trash)continue
   if(scope==='library'||scope==='folder'&&within(n.folder,root)||scope==='selected'&&selectedIds.has(n.id)||scope==='current'&&n.id===active){
    allowedIds.add(n.id);allowedFolders.add(n.folder);saveVersion(n)
   }
  }
  if(scope==='folder'||scope==='library')for(const f of app.meta.folders)if(scope==='library'||within(f,root))allowedFolders.add(f)
  if(scope==='selected'&&!allowedIds.size)throw Error('请至少明确引用一篇要授权的笔记。')
  if(scope==='app')selection=null
  if(selection){
   if(selection.ranges||selection.id!==active||selection.doc&&selection.doc!==activeDoc||selection.ed&&selection.ed!==activeEditor||
    scope!=='selection'&&!allowedIds.has(active))throw Error('选文与授权笔记不匹配，请重新选择。')
   selectionInfo(activeEditor,selection)
   selection={id:active,from:selection.from,to:selection.to,text:selection.text}
   saveVersion(app.current())
  }else if(scope==='selection')throw Error('仅选文模式需要先选择并引用一段文字。')
  function canSee(id){
   if(!allowedIds.has(id))return false
   const n=app.allNotes().find(n=>n.id===id&&!n.trash)
   return !!n&&(scope!=='folder'||within(n.folder,root))
  }
  function guard(){
   if(ended||signal?.aborted)throw Error('任务已停止，未再执行后续操作。')
   if(app.meta.vaultId!==launchVault||app.meta.localNamespace!==launchNamespace)throw Error('当前笔记库已切换，未执行。')
  }
  function assertOriginal(n){
   if(!n||!snapshots.has(n.id)||!app.allNotes().includes(n)||!equal(snapshots.get(n.id),versionOf(n)))throw Error('目标笔记在本轮期间发生变化，未覆盖新内容。请重新提交任务。')
  }
  function currentEditor(){
   guard()
   if(active!==app.current().id||activeEditor!==app.editor()||activeEditor.isDestroyed||activeDoc!==activeEditor.state.doc)
    throw Error('活动笔记或编辑位置已变化，请重新发起任务。')
   return activeEditor
  }
  function note(id=active){
   if(!canSee(id))throw Error('未找到该笔记或不在授权范围内。')
   return app.allNotes().find(n=>n.id===id)
  }
  function available(d){
   if(!d||mode==='chat'||!d.aiAllowed||blocked.has(d.name))return false
   if(d.humanOnly&&!(allowTrashReview===true&&canWrite&&app.desktop()&&typeof verifyHumanReview==='function'&&typeof app.trashClaim==='function'&&typeof app.requestTrash==='function'))return false
   return !toolRestriction(d,{scope,canWrite,attachments,selection,
    active:(d.condition==='caret'||d.condition==='editor')&&canSee(active)})
  }
  // Commands omitted at launch are never activated later by a tool result.
  const enabled=new Set([...commands.values()].filter(available).map(d=>d.name))
  const trashClaim=enabled.has(trashReviewTool)?Promise.resolve().then(()=>app.trashClaim()).catch(()=>null):null
  function descriptor(id){
   const d=commands.get(id)
   if(!enabled.has(id)||!available(d))throw Error('该命令未注册、已禁用或超出当前模式和数据授权。')
   return d
  }
  function canRestore(row){
   if(blocked.has(row.command)||!enabled.has(row.command))return false
   if(scope==='app'&&(row.before.nav||row.before.notes||row.before.folders))return false
   if(row.before.folders&&scope!=='library')return false
   // A navigation-only operation may expose a prior tab's title via its
   // summary, or switch back to it on undo. Check both sides of the actual
   // tab delta, not the unrelated tabs that stay open throughout.
   const inScope=id=>canSee(id)||(scope==='library'||row.taskId===taskId&&allowedIds.has(id))&&
    app.allNotes().some(n=>n.id===id&&n.trash)
   const {before,after}=row
   if(before.nav||after.nav){
    if(!before.nav||!after.nav)return false
    const a=before.nav,b=after.nav
    if(a.current!==b.current&&(!inScope(a.current)||!inScope(b.current)))return false
    if(a.tabs.some(id=>!b.tabs.includes(id)&&!inScope(id))||b.tabs.some(id=>!a.tabs.includes(id)&&!inScope(id)))return false
   }
   // Restoring a move can also send a note out of its approved folder.
   return [...(before.notes||[]),...(after.notes||[])].every(n=>
    inScope(n.id)&&(scope==='library'||allowedFolders.has(n.folder)))
  }
  // The UI may approve some writes automatically, but the registry always
  // requires its confirmation callback. This value only labels state queries.
  const policy=['auto','trust'].includes(displayPolicy)?displayPolicy:'confirm'
  const c={app,journal,mode,scope,permission:canWrite?policy:'readonly',signal,attachments:attachments===true,
   get selection(){return selection},activeId:()=>active,activeEditor:currentEditor,
   canSee,canRestore,note,descriptor,assertOriginal,guard,
   notes:()=>app.allNotes().filter(n=>!n.trash&&allowedIds.has(n.id)&&(scope!=='folder'||within(n.folder,root))),
   visibleActive:()=>active===app.current().id&&canSee(active)?app.current():null,
   source:(n,hit='')=>{
    if(canSee(n.id))sources.set(n.id,{id:n.id,title:title(n),hit:hit||sources.get(n.id)?.hit||undefined})
   },
   folders:()=>app.meta.folders.filter(f=>allowedFolders.has(f)),
   settingVersion:readSettings(app,settingsKeys),
   list:()=>[...commands.values()].filter(d=>enabled.has(d.name)&&available(d)).map(publicDescriptor)}
  function afterWrite(plan){
   if(plan.created)allowedIds.add(plan.created)
   if(plan.newFolder)allowedFolders.add(plan.newFolder)
   if(plan.after.notes?.length){
    const saved=new Map(app.allNotes().map(n=>[n.id,n]))
    for(const n of plan.after.notes){
     if(n.trash){snapshots.delete(n.id);sources.delete(n.id)}
     else saveVersion(saved.get(n.id))
    }
   }
   if(plan.after.settings)Object.assign(c.settingVersion,plan.after.settings)
   if(plan.after.nav||plan.tr||plan.after.notes?.some(n=>n.id===active)){
    if(app.current().id===(plan.after.nav?.current||active)){
     active=app.current().id;activeEditor=app.editor()
     if(activeDoc!==activeEditor.state.doc)selection=null
     activeDoc=activeEditor.state.doc
    }
   }
  }
  async function execute(name,args){
   guard()
   let d=descriptor(name)
   validateInput(d.inputSchema,args)
   if(name==='execute_command'){
    d=descriptor(args.id)
    if(!d.run||d.readOnly||d.humanOnly)throw Error('不能间接请求清空回收站、递归调用或转发未授权工具。')
    args=args.args;validateInput(d.inputSchema,args)
   }
   if(d.readOnly){
    const result=await d.run(c,args)
    guard()
    return safeResult({...result,ok:true,changed:false,verified:true})
   }
   if(!canWrite)throw Error('此任务只读。')
   if(d.humanOnly){
    const check=()=>{
     guard();descriptor(trashReviewTool)
     if(active!==app.current().id||activeEditor!==app.editor())throw Error('当前笔记已切换，未执行。')
    }
    check();app.assertWritable?.()
    const claim=await trashClaim
    check()
    if(!claim)throw Error('回收站为空，或无法核对任务开始时的回收站。请重新发起。')
    const yes=await confirm({direct:false,humanOnly:true,command:d.name,title:'打开清空回收站的人工确认',summary:'将检查当前笔记库的 '+claim.summary+'。笔记和文件夹名称仅显示在本机确认框。',risk:'打开确认框不会删除。清空不可撤销；必须由你在独立确认框输入「清空」并点击永久删除。'})
    if(yes!==true)throw Error('未批准打开确认，回收站未变更。')
    check();app.assertWritable?.()
    const beforePermanent=async()=>{
     check()
     if(await verifyHumanReview()!==true)throw Error('本轮工具请求已失效，未永久删除。')
     check()
    }
    const receipt=await app.requestTrash(claim,beforePermanent,signal)
    if(!receipt)throw Error('清空未确认，未执行。')
    return {ok:true,verified:true,changed:true,undoable:false,message:receipt.warning?'磁盘已确认清空，重新打开砚记后核对缓存。':'本机回收站已清空。',notes:receipt.notes,folders:receipt.folders}
   }
   const plan=d.run(c,args)
   let scopedIndex
   if(!plan.perform&&plan.after?.notes)for(const after of plan.after.notes){
    const old=app.allNotes().find(n=>n.id===after.id)
    if(after.trash||equal(old?.doc,after.doc))continue
    const next={...after,doc:structuredClone(after.doc)}
    if(!scopedIndex){
     const allowed=new Set(c.notes().map(n=>n.id))
     scopedIndex=makeTitleIndex(app.allNotes())
     for(const [name,id] of scopedIndex.byName)if(!allowed.has(id))scopedIndex.byName.delete(name)
    }
    normalizeNote(next,scopedIndex)
    if(plan.tr&&!equal(plan.tr.doc.toJSON(),next.doc)){
     // The deterministic upgrade may attach link metadata to new text; a
     // local selected transaction may never rewrite unrelated content.
     if(d.name==='replace_block_text')throw Error('该块需要先迁移或重新打开后才能安全编辑。')
     plan.tr=null
    }
    after.doc=next.doc
   }
   const before=plan.before||capture(app,plan.after)
   const targets=new Set((plan.after.notes||[]).map(n=>n.id))
   const revisions=()=>targets.size?new Map(app.allNotes().filter(n=>targets.has(n.id)).map(n=>[n.id,noteRevision(n)])):new Map()
   const pending=revisions()
   const assertLive=()=>{
    guard();descriptor(d.name)
    app.assertWritable?.()
    if(active!==app.current().id||activeEditor!==app.editor())throw Error('已切换活动笔记，未执行。')
    for(const n of plan.depends||[])assertOriginal(n)
    if(targets.size){
     const live=revisions()
     if(pending.size!==live.size||[...pending].some(([id,rev])=>live.get(id)!==rev))throw Error('确认期间目标笔记的修订已变化，请重新读取后再提交。')
    }
    for(const note of plan.after.notes||[])if(!note.trash&&!plan.newFolder&&!(plan.after.folders||app.meta.folders).includes(note.folder))throw Error('目标文件夹已经变化。')
    plan.check?.()
   }
   assertLive()
   const preview={
    direct:directCandidate(d)&&d.undoable===true&&!plan.perform&&name===d.name&&
     !!(before.settings&&plan.after.settings||before.notes?.length&&plan.after.notes?.length),
    title:d.nameCN,command:d.name,summary:plan.summary,before:plan.from,after:plan.to,
    count:plan.after.notes?.length||0,
    risk:d.risk>=3?'将修改现有数据。请确认操作对象与内容；如后续有其他更改，将拒绝覆盖。':'只执行以上修改，可在操作记录中撤销。'
   }
   if(await confirm(preview)!==true)throw Error('用户未批准本次操作，未执行。')
   assertLive()
   if(equal(before,plan.after))return {ok:true,verified:true,changed:false,message:'已经是目标状态。'}
   const receipt=plan.perform?await plan.perform(assertLive):await journal.run({
    taskId,command:d.name,title:d.nameCN,summary:plan.summary,before,after:plan.after,tr:plan.tr
   },assertLive)
   afterWrite(plan)
   const actual=plan.result?.id&&canSee(plan.result.id)?app.allNotes().find(n=>n.id===plan.result.id):null
   return safeResult({...(scope==='selection'?{}:plan.result),...(actual?{revision:noteRevision(actual)}:{}),...receipt,ok:true})
  }
  async function invoke(name,args={},callId=''){
   guard()
   if(typeof name!=='string'||typeof callId!=='string'||callId.length>160)throw Error('无效工具请求。')
   const signature=JSON.stringify([name,args])
   if(signature.length>160000)throw Error('工具参数过长。')
   if(callId&&replays.has(callId)){
    const old=replays.get(callId)
    if(old.signature!==signature)throw Error('请求编号冲突，已拒绝。')
    return old.promise
   }
   if(inFlight)throw Error('上一步操作尚未结束。')
   inFlight=true
   const promise=execute(name,structuredClone(args)).finally(()=>{inFlight=false})
   if(callId)replays.set(callId,{signature,promise})
   return promise
  }
  return {list:c.list,invoke,sources:()=>[...sources.values()].filter(n=>canSee(n.id)),
   finish:()=>{ended=true;replays.clear();snapshots.clear();selection=null}}
 }
 // The local permission editor reads only display metadata. It never opens
 // a task (or takes note snapshots) and never passes this catalogue to MCP.
 const catalog=()=>[...commands.values()].filter(d=>d.aiAllowed).map(
  ({module,name,description,condition,readOnly,risk,humanOnly})=>({module,name,description,condition,readOnly,risk,humanOnly}))
 return Object.freeze({start,catalog,list:()=>[...commands.values()].map(publicDescriptor),
  history:()=>journal.history().reverse(),undo:(taskId,operationId)=>journal.prepareUndo({taskId,operationId}).perform(()=>{})})
}

