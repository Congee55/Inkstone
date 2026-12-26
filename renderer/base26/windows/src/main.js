import {captureTrashPlan,requestTrashReview} from './trash-dialog.js'
import './network-boundary.js'
import {manageShare} from './share.js'
import {insertTemplateBlocks,templateSelectionEnd} from './template-insert.js'
import {showTemplateLibrary} from './note-templates.js'
import {startArchiveTimer} from './backup-panel.js'
import {findJournal,journalFolder,journalName,journalSection,insertJournalDay,focusJournalDay} from './journal.js'
import {configureHistory,historyPolicy,warnHistoryLimit} from './backup-history.js'
import {backlinks,normalizeNote,visibleDocument,wikiTarget,titlesFor,invalidateTitles,remapDocument,wikiName} from './doc-identity.js'
import {compactAssets,readAsset,putAsset} from './asset-store.js'
import '../../sync-adapters/render/unified.js'
import QRCode from '../third_party/qrcode-terminal/vendor/QRCode/index.js'
import {checkedDoc,exportEditorHTML} from './editor.js'
import {openTasks,rewriteTasks} from './task-list.js'
import {closeHistory,undoDepth,redoDepth} from '@tiptap/pm/history'
import {selectionFormat} from './selection-format.js'
import {applyTypeScale,nominalSize} from './typography.js'
import {headingPrefs,refreshHeadingFolds} from './heading-folds.js'
import {showDocumentOutline} from './document-outline.js'
import {installThemedControls} from './themed-controls.js'
import {installSlimScrollbars} from './scrollbars.js'
import { $, $$, icon, btn, row, uid, esc, title, copyTitle, timeStr, dateKey, countText, toast, form, modal, pop, closePop, closeModal } from './ui.js'
import {layout,exportItems,backupItems} from './layout.js'
import {creationDate,breadcrumb,setupWorkspace} from './workspace.js'
import {openVault,persist,versionBefore,pending,readSavedVault,clearStoredTrash,prepareNotes,retrySaves,readOnlyVault} from './storage.js'
import {setupSaveUI,showRescue} from './save-view.js'
import {isDesktopVault} from './vault-desktop.js'
import {createAgentRegistry} from './agent-registry.js'
import {makeEditor,insertFold,foldAll,reveal,parseHTML,schema as editorSchema} from './editor.js'
import {makeNote,firstVault,templates} from './seed.js'
import {setupLibrary,libraryHTML,expandPath} from './library-tree.js'
import {createTagFilter} from './tag-filter.js'
let library,registry,workspace
import {exportMarkdown,backup,readImage,importFiles} from './files.js'
import {exportFormatted,printFormatted} from './export-formats.js'
import {attachFiles as insertAttachments} from './attachment.js'
import {desktopExitPending,trackDesktopWork} from './desktop-work.js'
import {rememberAssetPlacement,placeAssetNodes} from './asset-placement.js'
import {hasNativePicker,nativePickAssets} from './asset-picker.js'
import {setupEditorTools} from './editor-tools.js'
import {openSettings} from './settings.js'
import {desktopReady} from './desktop-settings.js'
import {applyDesktopTheme,setupDesktopFrame} from './desktop-shell-ui.js'
import {applyNotebookPreferences,appearanceKeys,publicAppearance,startupNote} from './notebook-prefs.js'
import {setupStatusSync} from './status-sync.js'
import {openSync,deltaReview,assertFresh} from './sync-panel.js'
import {attachPairedSync} from './sync-pair.js'
import {configureAI,showAI,refreshAI} from './ai.js'

let meta,notes,ed,editorTools,exportBusy=false
const filePlacement=new Map()
let reading=false,focused=false,mode='all',saveError=false
const past=[],future=[],scrolls=new Map(),headingSessions=new Map()
function headingSession(id){
  // Keep folds when switching notes in this session, but don't write to the
  // note or propagate a local reading decision to another device.
  const session=headingSessions.get(id)||{folds:new Set()}
  headingSessions.delete(id);headingSessions.set(id,session)
  if(headingSessions.size>128)headingSessions.delete(headingSessions.keys().next().value)
  return session
}
const current=()=>notes.find(n=>n.id===meta.current)
const live=()=>notes.filter(n=>!n.trash)
const activeFolder=()=>current()?.folder||meta.folders[0]||'未分类'
const note=id=>notes.find(n=>n.id===id&&!n.trash)
const lookup=key=>live().find(n=>title(n)===key)
function deepText(n){
  if(!n)return ''
  if(n.type==='text')return n.text
  if(n.type==='image')return n.attrs?.alt||''
  if(n.type==='attachment')return n.attrs?.name||''
  return (n.content||[]).map(deepText).join(['paragraph','heading','foldTitle'].includes(n.type)?'':'\n')
}
const memo=new WeakMap()
function textOf(n){if(!memo.has(n.doc))memo.set(n.doc,deepText(n.doc));return memo.get(n.doc)}
function linksTo(n){return backlinks(notes,n)}
let markSaved=()=>{}
let pairedSync=null,applyingPair=false,unifiedSync=null
const save=(...ns)=>{
 const writing=persist(meta,ns,markSaved,notes)
 if(ns.length&&!applyingPair){pairedSync?.edited();unifiedSync?.edited()}
 return writing
}
const isDark=()=>meta.settings.theme==='dark'||meta.settings.theme==='system'&&matchMedia('(prefers-color-scheme:dark)').matches
function applySettings(){
  const root=document.documentElement,s=meta.settings
  root.dataset.theme=s.theme
  applyDesktopTheme(s.theme)
  root.dataset.font=s.font
  applyNotebookPreferences(root,s)
  refreshHeadingFolds(ed)
  root.style.setProperty('--base',s.size+'px')
  applyTypeScale(root)
  root.style.setProperty('--paper-width',s.width+'px')
  root.style.setProperty('--line',String(s.line))
  const template=$('[data-act=templates]')
  const blocked=reading||readOnlyVault()||!ed?.isEditable||!current()
  template.setAttribute('aria-disabled',String(blocked))
  template.title=blocked?'插入模板不可用 · 请先打开可编辑的笔记':'插入模板 · Alt + T'
  template.setAttribute('aria-label',template.title)
  $('[data-act=theme]').innerHTML=icon(isDark()?'Sun':'Moon')
  $('#app').classList.toggle('no-side',!meta.sidebar||focused)
  $('#app').classList.toggle('focus',focused)
  $('#app').classList.toggle('reading',reading)
  $('#title').readOnly=reading
  const focus=$('[data-act=focus]'),read=$('[data-act=read]')
  focus.innerHTML=icon(focused?'Minimize2':'Maximize2');focus.title=focused?'退出专注 (F9)':'专注模式 (F9)'
  read.innerHTML=icon(reading?'PencilLine':'BookOpen');read.classList.toggle('active',reading);read.title=reading?'返回编辑 (Ctrl + Shift + R)':'阅读模式 (Ctrl + Shift + R)'
  for(const b of [focus,read])b.setAttribute('aria-label',b.title)
  editorTools?.sync(ed)
}
const tagFilter=createTagFilter(live,()=>{
  mode=tagFilter.count?'tags':'all'
  if(!meta.sidebar||focused){meta.sidebar=true;focused=false;applySettings();save()}
  renderTree()
})
function resetFilter(){mode='all';tagFilter.reset()}
const taskCounts=new WeakMap()
let pendingTasks=0
function outstanding(doc){
  if(!doc)return 0
  if(taskCounts.has(doc))return taskCounts.get(doc)
  let total=0
  function walk(block){
    if(block.type==='taskItem'&&!block.attrs?.checked)total++
    block.content?.forEach(walk)
  }
  walk(doc)
  taskCounts.set(doc,total)
  return total
}
function updateTaskHint(before,after){
  // Only this note changed. Never redraw or scan the whole tree on input.
  const delta=outstanding(after)-outstanding(before)
  if(!delta)return
  pendingTasks+=delta
  const button=$('#shortcuts [data-act=tasks]')
  button.title='任务清单 · '+pendingTasks+' 项未完成 · Alt + 4'
  button.setAttribute('aria-label',button.title)
}
function renderTree(){
  invalidateTitles(notes)
  const all=live(),stars=all.filter(n=>n.star).length
  tagFilter.prune(all)
  if(mode==='tags'&&!tagFilter.count)mode='all'
  const nav=(action,label,name,badge,shortcut,active=false)=>{
    const hint=label+(badge==null?'':' · '+badge)+' · '+shortcut
    return `<button type="button" data-act="${action}" class="icon-btn nav-row${active?' selected':''}" title="${esc(hint)}" aria-label="${esc(hint)}"${['all','stars','tag-list'].includes(action)?' aria-pressed="'+active+'"':''}>${icon(name)}</button>`
  }
  pendingTasks=all.reduce((s,n)=>s+outstanding(n.doc),0)
  const today=findJournal(notes,dateKey())
  const journalHint=today?.ambiguous?'存在多篇月记':today?.note?.trash?'在回收站':today?.today?'已创建':'未创建'
  const tagCount=new Set(all.flatMap(n=>n.tags)).size
  const tags=nav('tag-list','标签','Tags',tagFilter.count?`${tagCount} 个 · ${tagFilter.label}`:`${tagCount} 个`,'Alt + 5',mode==='tags')
  $('#shortcuts').innerHTML=nav('all','全部笔记','Files',all.length+' 篇','Alt + 1',mode==='all')+
    nav('stars','星标笔记','Star',stars+' 篇','Alt + 2',mode==='stars')+
    nav('daily','今日笔记','CalendarDays',journalHint,'Alt + 3')+
    nav('tasks','任务清单','ListChecks',pendingTasks+' 项未完成','Alt + 4')+
    (tagFilter.count?`<div class="tag-filter">${tags}${btn('clear-tag','清除标签筛选','X','',10)}</div>`:tags)
  for(const b of $$('#tags [data-tag]'))b.setAttribute('aria-pressed',String(tagFilter.has(b.dataset.tag)))
  const listing=mode==='stars'?all.filter(n=>n.star):mode==='tags'?all.filter(tagFilter.test):all
  const tree=$('#tree'),focusedRow=tree.contains(document.activeElement)&&document.activeElement.closest('.note-line')?.dataset.id
  tree.innerHTML=libraryHTML(meta,all,listing,mode)
  library?.selection.clear(true)
  if(focusedRow)tree.querySelector('[data-id="'+CSS.escape(focusedRow)+'"]')?.focus({preventScroll:true})
}
// Preserve tab order without duplicates or an O(tabs × notes) lookup after
// startup, sync or a batch removal. Closing a tab never removes a note.
function liveTabs(ids=meta.tabs){
  const byId=new Map()
  for(const id of ids)byId.set(id,null)
  for(const n of notes)if(!n.trash&&byId.has(n.id))byId.set(n.id,n)
  return [...byId.values()].filter(Boolean)
}
function renderHeader(){
  const n=current()
  if(!n)return
  const tabs=$('#tabs'),open=liveTabs(),inTabs=tabs.contains(document.activeElement)
  const previous=tabs.querySelector('.selected [data-act=open]'),wasId=previous?.dataset.id,offset=tabs.scrollLeft,focusTab=inTabs?{id:document.activeElement.dataset.id,kind:document.activeElement.dataset.act}:null
  // A live title edit may grow the tab beyond the rail. Keep a visible
  // active tab in view, without snapping a scrolled-away selection back
  // into the viewport on autosave or unrelated toolbar refreshes.
  let renamedInView=false
  if(previous&&previous.title!==title(n)){
    const before=previous.parentElement.getBoundingClientRect(),bounds=tabs.getBoundingClientRect()
    renamedInView=before.right>bounds.left&&before.left<bounds.right
  }
  tabs.innerHTML=open.map(x=>`<div class="tab${x===n?' selected':''}"><button ${x===n?'aria-current="page"':''} data-act="open" data-id="${esc(x.id)}" title="${esc(title(x))}"><span>${esc(title(x))}</span></button>${open.length>1?btn('close-tab','关闭标签页','X','data-id="'+esc(x.id)+'"',13):''}</div>`).join('')
  if(inTabs)([...tabs.querySelectorAll('[data-act]')].find(b=>b.dataset.id===focusTab.id&&b.dataset.act===focusTab.kind)||$('.selected [data-act=open]',tabs))?.focus({preventScroll:true})
  $('#crumb').innerHTML=breadcrumb(n.folder,title(n))
  $('#created').innerHTML=creationDate(n.created)
  if(wasId!==n.id||renamedInView||document.documentElement.dataset.tabLayout!=='scroll')workspace?.revealTab()
  else{tabs.scrollLeft=offset;workspace?.measureTabs()}
  const star=$('[data-act=star]')
  star.title=n.star?'取消星标':'加入星标';star.setAttribute('aria-label',star.title);star.classList.toggle('starred',n.star)
  $('[data-act=back]').disabled=!past.some(note);$('[data-act=forward]').disabled=!future.some(note)
  $('#tags').innerHTML=n.tags.map(t=>`<button data-act="filter-tag" data-tag="${esc(t)}" aria-pressed="${tagFilter.has(t)}"># ${esc(t)}</button>`).join('')+(reading?'':`<button class="edit-tags" title="编辑标签" data-act="tags">${icon(n.tags.length?'Plus':'Tag',13)}${n.tags.length?'':' 添加标签'}</button>`)
  document.title=title(n)+' · 砚记'
}
function renderCounts(typing=false){
  const n=current()
  if(!n)return
  $('#word-count').textContent=countText(textOf(n)).toLocaleString()+' 字'
  // Typing modifies the current note's outgoing references, not backlinks
  // from other notes. Refresh those only on navigation or a library change.
  if(typing===true)return
  const incoming=linksTo(n)
  $('#link-count').innerHTML=icon('Waypoints',14)+' '+incoming.length+' 条反向链接'
  $('#backlink-foot').innerHTML=incoming.length?`<div class="foot-title">${icon('Waypoints',16)}反向链接 · ${incoming.length}</div>${incoming.map(x=>row('open',title(x),'FileText','data-id="'+x.id+'"')).join('')}`:''
}
const formatActions=['bold','italic','underline','strike','bulletList','orderedList','taskList','table','link']
let formatInputs,formatFrame=0,lastFormat
function queueSelected(editor){
  // Native drags and keyboard extensions dispatch one transaction per motion.
  // Paint the current selection once per frame, not each intermediate state.
  if(!formatFrame)formatFrame=requestAnimationFrame(()=>{
    formatFrame=0
    if(editor===ed)selected(editor)
  })
}
function selected(editor){
  if(!editor||editor.isDestroyed||!$('#toolbar'))return
  if(formatFrame){cancelAnimationFrame(formatFrame);formatFrame=0}
  formatInputs||=Object.fromEntries(['font','color','background','style','undo','redo',...formatActions].map(key=>[
    key,$(key==='font'?'#font-size':'#toolbar [data-act='+key+']'+({color:' b',background:' b',style:' span'}[key]||''))
  ]))
  const {style,active,level,fontSizes}=selectionFormat(editor.state)
  const prior=lastFormat||{}
  const base=meta.settings.size,defaultSize=nominalSize(base,active.heading?level:undefined,active.foldTitle)
  const actual=fontSizes?.map(([px,h,fold])=>px?Number.parseFloat(px):nominalSize(base,h,fold))||[]
  const mixed=new Set(actual).size>1
  const [size,ink,background,label]=[
    mixed?'':String(actual[0]??(Number.parseFloat(style.fontSize)||defaultSize)),style.color||'#8863d3',style.backgroundColor||'#edbb5a',
    active.heading?'标题 '+level:active.foldTitle?'块标题':'正文'
  ]
  if(document.activeElement!==formatInputs.font&&formatInputs.font.value!==size)formatInputs.font.value=size
  const sizeState=mixed?'mixed':style.fontSize?'explicit':'default'
  if(prior.size!==size||prior.sizeState!==sizeState){
    formatInputs.font.placeholder=mixed?'混合':''
    formatInputs.font.dataset.sizeState=sizeState
    formatInputs.font.title=mixed?'选中了不同字号；输入数值可统一，清空后回车恢复默认':'字号 '+size+' px · '+(style.fontSize?'手动设置':'当前样式默认')+'；清空后回车恢复默认'
  }
  if(prior.ink!==ink)formatInputs.color.style.backgroundColor=ink
  if(prior.background!==background)formatInputs.background.style.backgroundColor=background
  if(prior.label!==label)formatInputs.style.textContent=label
  for(const key of formatActions){
    if(prior.active?.[key]!==active[key])formatInputs[key]?.classList.toggle('active',!!active[key])
  }
  const undo=!undoDepth(editor.state),redo=!redoDepth(editor.state)
  if(formatInputs.undo.disabled!==undo)formatInputs.undo.disabled=undo
  if(formatInputs.redo.disabled!==redo)formatInputs.redo.disabled=redo
  lastFormat={ink,background,label,active,size,sizeState}
  editorTools?.sync(editor)
}
function changed(editor){
  const n=current()
  versionBefore(n)
  const previous=n.doc
  n.doc=editor.getJSON();n.updated=Date.now()
  updateTaskHint(previous,n.doc)
  save(n);renderCounts(true);selected(editor)
}
function mount(scroll=true){
  if(ed)ed.destroy()
  const n=current()
  $('#empty-library').hidden=!!n
  $('#app').classList.toggle('no-document',!n)
  for(const b of $$('.history-controls button,.context-actions button:not([data-act=more])'))b.disabled=!n
  if(!n){
    ed=undefined;reading=false
    renderTree();applySettings();return
  }
  normalizeNote(n,notes)
  n.doc=visibleDocument(n.doc,notes)
  $('#title').value=n.title
  warnHistoryLimit(n)
  ed=makeEditor($('#editor'),n.doc,{editable:!reading,titleIndex:()=>titlesFor(notes),headingSession:headingSession(n.id),headingPrefs:()=>headingPrefs(meta.settings),
    changed,selected:queueSelected,onImage:addImage,onFiles:addDroppedFiles,onWiki:openWiki,onLink:showURL})
  renderTree();renderHeader();renderCounts();selected(ed);applySettings();refreshAI(true)
  $('#paper').scrollTop=scroll?(scrolls.get(n.id)||0):0
  workspace.revealTab()
}
function openNote(id,track=true,{commit=true,changed=[]}={}){
  const n=note(id);if(!n)return
  workspace?.closeDrawer()
  if(templateTarget){templateTarget=null;toast('已切换笔记，未插入模板。请在当前笔记重新选择。',true)}
  closeModal();closePop()
  const old=meta.current
  if(old!==id){
    if(track&&note(old)){past.push(old);future.length=0}
    scrolls.set(old,$('#paper').scrollTop)
    meta.current=id
  }
  if(!meta.tabs.includes(id))meta.tabs.push(id)
  meta.recent=[id,...meta.recent.filter(x=>x!==id)].slice(0,30)
  expandPath(meta,n.folder)
  if((mode==='stars'&&!n.star)||(mode==='tags'&&!tagFilter.test(n)))resetFilter()
  if(old!==id)mount();else{renderHeader();renderTree()}
  if(commit)return save(...changed)
}
function newNote(name='',folder=activeFolder(),doc=null,tags=[]){
  resetFilter();reading=false
  if(!meta.folders.includes(folder)){if(folder&&folder!=="未分类")window.InkstoneFolderIDs.create(meta,folder);meta.folders.push(folder)}
  const n=makeNote(name,folder,doc?remapDocument(doc):doc,tags)
  notes.push(n);openNote(n.id,true,{changed:[n]})
  if(!name)$('#title').focus();else ed.commands.focus('end')
  return n
}
function openToday(){
  const day=dateKey(), found=findJournal(notes,day)
  if(found?.ambiguous)return toast('有多篇本月日记。请在笔记库中核对，未自动改动任何笔记。',true)
  if(found?.note.trash)return toast('本月日记在回收站。恢复后可以继续记录。')
  if(reading)changePreferences({reading:false},false)
  if(!found){
    resetFilter()
    if(!meta.folders.includes(journalFolder))meta.folders.push(journalFolder)
    const n=makeNote(journalName(day),journalFolder,{type:'doc',content:journalSection(day)},['日记'])
    notes.push(n)
    openNote(n.id,true,{changed:[n]})
  }else{
    openNote(found.note.id,true,{commit:found.today})
    if(!found.today){
      if(!insertJournalDay(ed,day))return toast('未能添加今日日期，请重试。',true)
      renderTree()
    }
  }
  focusJournalDay(ed,day)
}
function back(stack,next){
  let id;while(stack.length&&!note(id))id=stack.pop()
  if(id){next.push(meta.current);openNote(id,false)}
}
function openWiki(key,{targetId,label,from,to}={}){
  if(targetId){
    if(note(targetId))return openNote(targetId)
    return toast('原笔记已删除或不在当前库中，未跳转到其他同名笔记。',true)
  }
  const editor=ed,doc=ed.state.doc
  const bind=id=>{
    if(reading||ed!==editor||ed.state.doc!==doc||!ed.isEditable||!Number.isInteger(from)||!Number.isInteger(to))return
    const mark=ed.schema.marks.wikiTarget.create({targetId:id,label:label||''})
    ed.view.dispatch(ed.state.tr.addMark(from,to,mark))
  }
  const candidates=live().filter(n=>title(n)===key)
  if(candidates.length===1){bind(candidates[0].id);return openNote(candidates[0].id)}
  if(candidates.length>1){
    const picker=modal('选择同名笔记',candidates.map(n=>row('wiki-resolve',title(n),'FileText','data-id="'+esc(n.id)+'"',n.folder+' · '+n.id.slice(-6))).join(''))
    for(const b of $$('[data-act=wiki-resolve]',picker))b.onclick=e=>{e.stopPropagation();bind(b.dataset.id);openNote(b.dataset.id)}
    return
  }
  form('创建链接笔记','<p>没有找到「'+esc(key)+'」。要新建这篇笔记吗？</p>','新建笔记',()=>{
    const n=makeNote(key,current().folder)
    notes.push(n);bind(n.id);save(n);openNote(n.id)
  })
}
function showURL(url){
  if(!/^https?:\/\//i.test(url))return toast('只支持 http 和 https 链接')
  modal('网页链接',`<p class="wrappable">${esc(url)}</p><p class="subtle">这是外部地址。请复制链接，到浏览器中打开。</p><footer><button class="primary" data-act="copy-url" data-url="${esc(url)}">复制网址</button></footer>`)
}
const attachFiles=(...args)=>trackDesktopWork(()=>insertAttachments(...args))
function pickAsset(input){return trackDesktopWork(()=>pickAssetInternal(input))}
async function pickAssetInternal(input){
  if(reading||!ed?.isEditable)return toast('请先切换到编辑模式。')
  const retained=rememberAssetPlacement(ed,null,{visible:true})
  if(!retained)return toast('请先打开一篇可编辑的笔记。')
  function browserPicker(){
    if(retained.editor!==ed||reading)return toast('已切换笔记或模式，没有插入文件。')
    filePlacement.set(input,retained)
    const el=$('#'+input);el.value=''
    try{
      if(typeof el.showPicker==='function')el.showPicker()
      else el.click()
    }catch{
      try{el.click()}catch{filePlacement.delete(input);toast('无法打开文件选择器。可以将文件拖进正文。',true)}
    }
  }
  if(!hasNativePicker())return browserPicker()
  const image=input==='picture'
  function receive(files){
    if(!files.length)return
    if(retained.editor!==ed||reading)return toast('已切换笔记或模式，没有插入文件。')
    if(image)return addImage(files[0],retained)
    return attachFiles(ed,files,retained)
  }
  return receive(await nativePickAssets(image?'image':'attachment',receive))
}
function takePlacement(input){
  const retained=filePlacement.get(input)||rememberAssetPlacement(ed)
  filePlacement.delete(input)
  return retained
}
function addImage(file,retained=rememberAssetPlacement(ed)){return trackDesktopWork(()=>insertImage(file,retained))}
async function insertImage(file,retained){
  if(reading||!retained)return
  try{
    const image=await readImage(file)
    if(retained.editor!==ed||reading)return toast('已切换笔记，没有插入图片')
    if(!placeAssetNodes(ed,[{type:'image',attrs:image}],retained))throw Error('无法在当前笔记插入图片')
  }catch(e){toast(e.message,true)}
}
function addDroppedFiles(files,position=null){
  if(!files.length||reading)return
  const where=rememberAssetPlacement(ed,position)
  if(!where)return
  const f=files[0]
  if(files.length===1&&(/^(?:image\/)(png|jpeg|pjpeg|webp|gif|x-png)$/i.test(f.type)||/\.(png|jpe?g|webp|gif)$/i.test(f.name)))addImage(f,where)
  else attachFiles(ed,files,where)
}
function colorPicker(anchor,kind){
  const bg=kind==='background'
  const palette=bg?['#fff0b3','#ffdc9b','#fecbbf','#ffd4e4','#e1d5ff','#cee2ff','#c4edff','#bff2df','#daf2b9','#e2e5e9','#f0ba4d','#ffa293','#fda6d7','#c3a4fc','#8fc4ef','#81dfcf','#b3df7c','#b8c2d3']:['#24242a','#606477','#955b3d','#d44242','#db7631','#b98b0f','#249451','#0b8678','#1184be','#2563d4','#6448ca','#a73dbb','#d03d7d','#ed7254','#76c45b','#40c1cb','#d0bafa','#ffffff']
  const val=ed.getAttributes('textStyle')[bg?'backgroundColor':'color']
  const color=/^#[0-9a-f]{6}$/i.test(val)?val:bg?'#ffe8a3':'#7652c8'
  const p=pop(anchor,`<div class="pop-title">${bg?'文字背景色':'文字颜色'}</div><div class="swatches">${palette.map(c=>`<button title="${c}" aria-label="${c}" style="--swatch:${c}" data-swatch="${c}" data-act="swatch">${val===c?icon('Check',15):''}</button>`).join('')}</div>
  <div class="custom"><input type="color" value="${color}" id="custom-color" aria-label="自定义颜色"><input id="color-hex" aria-label="十六进制颜色" maxlength="7" value="${color}"><button data-act="apply-custom" class="primary">应用</button></div><hr>${row('clear-color',bg?'移除背景色':'恢复默认文字色','Eraser')}`,'palette')
  if(!p)return
  p.dataset.kind=kind
  const picker=$('#custom-color'),hex=$('#color-hex')
  picker.oninput=picker.onchange=()=>hex.value=picker.value
  hex.oninput=()=>{if(/^#[0-9a-f]{6}$/i.test(hex.value))picker.value=hex.value}
  hex.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('[data-act=apply-custom]').click()}}
}
function applyColor(value){
  if(!ed?.isEditable)return
  const bg=$('#popup').dataset.kind==='background'
  const cmd=ed.chain().focus()
  if(value)(bg?cmd.setBackgroundColor(value):cmd.setColor(value)).run()
  else(bg?cmd.unsetBackgroundColor():cmd.unsetColor()).run()
  closePop();selected(ed)
}
function setSize(value){
  if(!ed?.isEditable)return
  if(value!==''&&value===lastFormat?.size){ed.commands.focus();return}
  if(value!==''&&(!Number.isInteger(+value)||+value<8||+value>96)){
    toast('字号请输入 8 至 96 之间的整数');ed.commands.focus();selected(ed);return
  }
  const cmd=ed.chain().focus()
  if(!value)cmd.unsetFontSize().run();else cmd.setFontSize(+value+'px').run()
  closePop();selected(ed)
}
function listNotes(heading,items){
  modal(heading,items.length?items.map(n=>row('open',title(n),'FileText','data-id="'+n.id+'"',n.folder)).join(''):'<p class="empty">暂无相关笔记</p>')
}
function finder(link=false){
  const m=modal(link?'插入链接':'搜索笔记',`<label class="find">${icon(link?'Link2':'Search')}<input autofocus id="query" placeholder="${link?'输入笔记标题或 https:// 网址':'搜索标题、正文或标签…'}" autocomplete="off"></label><div id="results" aria-live="polite"></div>`,'finder')
  const input=$('#query',m),results=$('#results',m)
  let generation=0,waiting=0,submitFor=0
  async function refresh(){
    const ticket=++generation
    waiting=ticket;submitFor=0
    const q=input.value.trim(),term=q.toLocaleLowerCase()
    if(link&&/^https?:\/\//i.test(q)){results.innerHTML=row('url-insert','插入网址：'+q,'Link');waiting=0;return}
    let matches
    // A previous query's result must not remain clickable while this query awaits the index.
    results.innerHTML='<p class="empty" role="status">正在检索…</p>'
    if(q&&isDesktopVault()&&!pending()&&typeof window.inkVaultSearch==='function'){
      try{
        const found=await window.inkVaultSearch(q,link?meta.current:'',50)
        if(ticket!==generation||!m.open||!input.isConnected)return
        if(found.ready&&!pending())matches=(found.hits||[]).flatMap(hit=>{
          const n=note(hit.id)
          return n&&(!link||n.id!==meta.current)?[{n,excerpt:hit.excerpt}]:[]
        })
      }catch{ /* Index is derived; unsaved edits, rebuild or a failed index retain local search. */ }
    }
    if(ticket!==generation||!m.open||!input.isConnected)return
    if(!matches)matches=live().filter(n=>!link||n.id!==meta.current).map(n=>{
      const text=textOf(n).replace(/\s+/g,' ')
      const index=text.toLocaleLowerCase().indexOf(term)
      const score=title(n).toLocaleLowerCase().includes(term)?3:n.tags.some(t=>t.toLocaleLowerCase().includes(term))?2:index>=0?1:0
      return {n,index,score,excerpt:text.slice(Math.max(0,index-18),Math.max(0,index-18)+82)}
    }).filter(x=>x.score).sort((a,b)=>b.score-a.score||b.n.updated-a.n.updated)
    const rows=matches.map(({n,excerpt})=>
      `<button class="result" data-act="${link?'wiki-insert':'open'}" data-id="${n.id}">${icon('FileText')}<div><strong>${esc(title(n))}</strong><small>${esc(n.folder)} · ${esc(excerpt)}</small></div>${icon('CornerDownLeft',14)}</button>`)
    results.innerHTML=`<div class="pop-title">${q?'搜索结果':'最近编辑'} · ${matches.length}${matches.length===50&&isDesktopVault()?'（索引最多显示 50 项）':''}</div>${rows.join('')||'<p class="empty">没有匹配的笔记</p>'}${link&&q&&!lookup(q)?row('wiki-text','插入待建链接 [['+q+']]','Plus'):''}`
    waiting=0
    if(submitFor===ticket){submitFor=0;$('button',results)?.click()}
  }
  input.oninput=refresh;refresh()
  input.onkeydown=e=>{
    if(e.key!=='Enter'||e.isComposing)return
    e.preventDefault()
    if(waiting===generation){submitFor=waiting;return}
    $('button',results)?.click()
  }
}
function taskList(done=false){
  const stale=()=>Error('任务所在笔记已变化，请重新打开任务清单。')
  function check(x){
    if(x.note!==note(x.note.id)||x.note.trash||x.note.doc!==x.doc||x.note.updated!==x.updated)throw stale()
  }
  openTasks({notes:live(),deepText,done,jump:x=>{
    try{check(x)}catch(e){toast(e.message,true);return}
    openNote(x.note.id)
    let index=0
    ed.state.doc.descendants((node,p)=>{if(node.type.name==='taskItem'&&index++===x.index)reveal(ed,p)})
  },apply:(changes,action,filter)=>{
    if(reading||readOnlyVault()||saveError||!ed?.isEditable)throw Error('请先恢复可编辑状态并确认保存成功。')
    // Validate every target against the selection snapshot before any write.
    const batch=changes.map(x=>{
      check(x)
      const doc=rewriteTasks(structuredClone(x.doc),x.indices,action)
      normalizeNote({id:x.note.id,schemaVersion:2,doc},[])
      const parsed=ed.schema.nodeFromJSON(doc)
      parsed.check()
      if(x.note===current()&&!ed.schema.nodeFromJSON(x.doc).eq(ed.state.doc))throw stale()
      return {n:x.note,doc,parsed}
    })
    const active=batch.find(x=>x.n===current())
    for(const {n} of batch)versionBefore(n,{force:true})
    if(active){
      const tr=closeHistory(ed.state.tr.replaceWith(0,ed.state.doc.content.size,active.parsed.content))
      ed.view.dispatch(tr.setMeta('preventUpdate',true))
      active.doc=ed.getJSON()
    }
    for(const {n,doc} of batch){n.doc=doc;n.updated=Date.now()}
    save(...batch.map(x=>x.n))
    renderTree();renderCounts();selected(ed);taskList(filter)
  }})
}
// The preferences panel, keyboard/toolbar commands and approved agent writes
// all use the same live settings manager. An agent batch saves once, after
// application, then verifies both persisted state and the rendered interface.
function changePreferences(patch,store=true){
  for(const [key,value] of Object.entries(patch)){
    if(key==='sidebar'||key==='sidebarWidth')meta[key]=value
    else if(key==='focused')focused=value
    else if(key==='reading'){closePop();reading=value;ed.setEditable(!reading,false)}
    else meta.settings[key]=value
  }
  applySettings()
  if(Object.hasOwn(patch,'sidebarWidth'))library.applyWidth()
  if(Object.hasOwn(patch,'reading'))renderHeader()
  selected(ed)
  if(store)save()
  if(Object.hasOwn(patch,'aiEndpoint')||Object.hasOwn(patch,'aiModel'))refreshAI()
}
function setupCommands(){
  return createAgentRegistry({
    meta,allNotes:()=>notes,current,editor:()=>ed,openNote,versionBefore,textOf,deepText,save,
    desktop:isDesktopVault,stored:readSavedVault,
    trashClaim:()=>captureTrashPlan(meta,()=>notes),
    requestTrash:(claim,check,signal)=>requestTrashReview(meta,()=>notes,save,clearDeleted,claim,check,signal),
    layout:()=>({reading,focused}),
    apply:patch=>changePreferences(patch,false),
    refresh:()=>{
      $('#title').value=current().title
      renderTree();renderHeader();renderCounts();selected(ed)
    },
    assertWritable:()=>{
      if(saveError||$('#modal')?.hasAttribute('data-clearing'))throw Error('笔记库正在处理其他写入或保存失败，未执行更改。')
    },
    verifyVisual:()=>{
      const root=document.documentElement,s=meta.settings,classes=$('#app').classList
      return root.dataset.theme===s.theme&&root.dataset.font===s.font&&
        root.style.getPropertyValue('--base')===s.size+'px'&&
        root.style.getPropertyValue('--paper-width')===s.width+'px'&&
        root.style.getPropertyValue('--line')===String(s.line)&&
        classes.contains('no-side')===(!meta.sidebar||focused)&&classes.contains('focus')===focused&&
        classes.contains('reading')===reading&&ed.isEditable===!reading&&
        root.classList.contains('ink-hide-word-count')===(s.wordCount===false)&&
        root.classList.contains('ink-hide-backlinks')===(s.backlinks===false)
    }
  })
}
function settings(page){
  openSettings({
    registry,vaultId:()=>meta.localNamespace||meta.vaultId,
    settings:()=>meta.settings,
    update:(key,value)=>changePreferences({[key]:value}),
    updateBatch:patch=>changePreferences(patch),
    resetToolbar:()=>editorTools?.resetOrder(),
    currentId:()=>current()?.id||'',flush:()=>save(),
    archive:{
      meta:()=>meta,notes:async()=>notes,folder:activeFolder,schema:()=>ed?.schema||editorSchema,
      policy:async value=>{
        const settings=meta.settings,previous=settings.historyPolicy
        settings.historyPolicy=value
        if(await save())return
        // A failed batch remains retryable. Stage the prior policy again so
        // later edits and manual retries cannot activate a rejected change.
        if(meta.settings===settings&&settings.historyPolicy===value){
          if(previous===undefined)delete settings.historyPolicy
          else settings.historyPolicy=previous
          await save()
        }
        throw Error('历史策略尚未写盘，仍使用原设置。')
      },
      add:async({entries,folders,folderTrash})=>{
        if(!entries.length||entries.some(n=>notes.some(old=>old.id===n.id)))throw Error('无可导入笔记或编号冲突。')
        for(const f of [...folders,...entries.filter(n=>!n.trash).map(n=>n.folder)])if(!meta.folders.includes(f))meta.folders.push(f)
        if(folderTrash?.length)meta.folderTrash=[...(meta.folderTrash||[]),...folderTrash]
        notes.push(...entries)
        if(!current()&&live().length){
          meta.current=live()[0].id;meta.tabs=[meta.current];mount()
        }
        const ok=await save(...entries)
        renderTree();renderCounts()
        if(!ok)throw Error('副本尚未完全保存，请使用保存状态中的重试或应急导出，不要重复导入。')
      }
    },
    publicShare:()=>{const n=current();if(!n){toast('请先选择要分享的笔记。');return};manageShare({note:n,editor:ed,current,vault:meta.vaultId,unique:titlesFor(notes).byName.get(title(n))===n.id});document.querySelector('#share-tab-online')?.click()},
    sync:syncPage,
  },page)
}
function syncContext(){
  return {
    notes:()=>notes,folders:()=>meta.folders,vaultId:()=>meta.vaultId,flush:(...changes)=>save(...changes),
    base:key=>meta.syncBases?.[key]||{},
    setBase:(key,base)=>{meta.syncBases||={};meta.syncBases[key]=base;return save()},
    apply:async review=>{
      const changed=review.rows.map(row=>row.n)
      for(const row of review.rows){
        if(!['replace','trash'].includes(row.mode))continue
        const before=notes.find(n=>n.id===row.n.id)
        if(!before)throw Error('合并目标不存在，未执行修改。')
        const snapshot={...before,versions:[...(before.versions||[])]}
        versionBefore(snapshot,{force:true})
        row.n.versions=snapshot.versions
        row.n.lastVersion=snapshot.lastVersion
        row.n.revision=before.revision||0
      }
      const replacements=new Map(review.rows.filter(x=>x.mode==='replace'||x.mode==='trash').map(x=>[x.n.id,x.n]))
      const additions=review.rows.filter(x=>x.mode==='add'||x.mode==='copy').map(x=>x.n)
      const prospective=notes.map(n=>replacements.get(n.id)||n).concat(additions)
      if(prospective.every(n=>n.trash))throw Error('合并会移除最后一篇可打开的笔记，未执行。请先新建一篇笔记。')
      notes=prospective
      for(const folder of [...review.folders,...review.rows.filter(x=>!x.n.trash).map(x=>x.n.folder)])if(!meta.folders.includes(folder))meta.folders.push(folder)
      if(!current()||current().trash){meta.current=live()[0].id;meta.tabs=[meta.current,...meta.tabs]}
      meta.tabs=liveTabs().map(n=>n.id)
      if(current()&&!meta.tabs.includes(meta.current))meta.tabs.push(meta.current)
      const ok=await save(...changed)
      if(!ok)throw Error('同步内容未能写入本地磁盘，请立即导出 JSON 备份')
      mount()
    },
  }
}
function syncPage(root,only=""){openSync({...syncContext(),unifiedSync,pairNow:()=>pairedSync?.jump()},root,only)}
function enablePairedSync(){
 const base=syncContext()
 unifiedSync=window.InkstoneUnified.connect({
   supported:()=>!!window.inkSync?.unified,
   pick:()=>window.inkSyncPickRoot(),
   qr:text=>{
    const qr=new QRCode(0,0);qr.addData(text);qr.make()
    const canvas=document.createElement('canvas'),n=qr.getModuleCount(),ctx=canvas.getContext('2d')
    canvas.width=canvas.height=(n+8)*5;canvas.style.maxWidth='100%'
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='black'
    for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(qr.isDark(i,j))ctx.fillRect((j+4)*5,(i+4)*5,5,5)
    return canvas
   },
   ready:()=>!!ed&&!readOnlyVault()&&!pending()&&!saveError&&!applyingPair&&!ed.view.composing&&!desktopExitPending(),
   current:()=>meta.current, vault:base.vaultId,notes:base.notes,read:readAsset,put:putAsset,validate:checkedDoc,
   folderRegistry:()=>meta, bindFolder:async(name,id)=>{
     if(!meta.folders.includes(name))throw Error("原文件夹不存在，未变更。");
     window.InkstoneFolderIDs.bind(meta,name,id);if(!await save())throw Error("文件夹身份尚未保存。");
   },moveSyncedFolder:async(from,to,id)=>{
     if(!meta.folders.includes(from))throw Error("原文件夹不存在，未变更。");
     if(meta.folders.some(p=>p.startsWith(from+"/"))||notes.some(n=>!n.trash&&n.folder===from))throw Error("旧位置还有子目录或笔记，已保留，等待子项先核对。");
     if(meta.folders.includes(to)&&window.InkstoneFolderIDs.entry(meta,to).id!==undefined)throw Error("同名文件夹已存在，未合并。");
     // A note which arrived in this run can already have produced an implicit destination; never merge a distinct explicit folder.
     const mapped=window.InkstoneFolderIDs.clean(meta.folderIdentities),src=mapped.find(r=>r.path===from);
     if(src?.id&&src.id!==id||mapped.some(r=>r.path===to))throw Error("目标文件夹另有身份，未合并。");
     const next=[...mapped.filter(r=>r.path!==from),{path:to,id}];meta.folderIdentities=window.InkstoneFolderIDs.clean(next);
     meta.folders=[...new Set(meta.folders.map(x=>x===from?to:x))];meta.closedFolders=[...new Set((meta.closedFolders||[]).map(x=>x===from?to:x))];renderTree();renderCounts();
     if(!await save())throw Error("文件夹改名尚未保存。");
   },folders:base.folders,changeFolder:async(name,add,id)=>{
    const paths=meta.folders
    if(add===paths.includes(name))return
    if(!add&&(paths.some(p=>p.startsWith(name+'/'))||notes.some(n=>!n.trash&&(n.folder===name||n.folder?.startsWith(name+'/')))))throw Error("文件夹非空，未执行移除。")
    if(add){if(id)window.InkstoneFolderIDs.bind(meta,name,id);meta.folders=[...paths,name]}
    else{
     meta.folders=paths.filter(p=>p!==name)
     meta.closedFolders=(meta.closedFolders||[]).filter(p=>p!==name)
     meta.folderTrash||=[]
     meta.folderTrash.unshift({root:name,folders:[name],folderIdentities:window.InkstoneFolderIDs.take(meta,[name]),ids:[],at:Date.now()})
    }
    renderTree();renderCounts()
    if(!await save())throw Error("文件夹变更尚未保存，已暂停。")
   },
   send:async q=>{
    const r=await window.inkSync({action:'unified',vaultId:q.Local,provider:q.Provider,unified:q})
    if(!r?.ok)throw Error(r?.error||'同步操作失败。')
    return r.unified
   },
   apply:async(n,mode)=>{
    const field=$('#title'),was=field.readOnly
    applyingPair=true;field.readOnly=true;ed.setEditable(false,false)
    try{await base.apply({rows:[{mode,n}],folders:[]})}
    finally{applyingPair=false;field.readOnly=was;ed?.setEditable(!reading&&!readOnlyVault(),false)}
   }
 })
 pairedSync=attachPairedSync({
  ctx:{...base,apply:async review=>{
   const titleField=$('#title'),wasReadOnly=titleField.readOnly
   applyingPair=true
   titleField.readOnly=true
   ed?.setEditable(false,false)
   try{await base.apply(review)}
   finally{applyingPair=false;titleField.readOnly=wasReadOnly;ed?.setEditable(!reading&&!readOnlyVault(),false)}
  }},
  ackReady:{review:deltaReview,fresh:assertFresh},
  enabled:manual=>isDesktopVault()&&!readOnlyVault()&&!pending()&&!saveError&&!ed?.view?.composing&&(manual||!$('#modal').open),
  quick:true,
 })
}
function aiPage(toggle=false,explicitSelection=false){
  showAI({registry,editor:()=>ed,current,reading:()=>reading,settings:(page='ai')=>settings(page),vaultId:()=>meta.localNamespace||meta.vaultId,
    appearance:()=>publicAppearance(meta.settings),
    setAppearance:patch=>changePreferences(Object.fromEntries(appearanceKeys.filter(k=>Object.hasOwn(patch,k)).map(k=>[k,patch[k]]))),
    chooseAIModel:value=>{meta.settings.aiModel=value;save()},
    listFolders:()=>[...meta.folders],recentNotes:()=>[...meta.recent],
    noteOptions:()=>live().map(n=>({id:n.id,title:title(n),folder:n.folder,star:n.star,revision:n.revision,updated:n.updated})),
    openNote:id=>openNote(id),
    showOutline:()=>outline($('[data-act=outline]')),
    readNote:id=>note(id)?textOf(note(id)):'',
    create:(name,doc)=>newNote(name,current().folder,doc),
  },{toggle,explicitSelection})
}
async function exportNote(format){
  if(exportBusy)return toast('正在生成导出文件')
  exportBusy=true
  const n=current(),snapshot={title:n.title,tags:[...n.tags]},editor=ed
  closeModal();closePop()
  toast(format==='print'?'正在准备打印…':'正在生成导出文件…')
  try{
    const html=await exportEditorHTML(editor)
    if(format==='print')return await printFormatted(snapshot,html)
    if(format==='md')exportMarkdown(snapshot,html)
    else await exportFormatted(format,snapshot,html)
    toast('已生成导出文件')
  }catch(e){toast((format==='print'?'打印失败：':'导出失败：')+(e.message||'请重试'),true)}
  finally{exportBusy=false}
}
function help(){
  modal('砚记使用帮助',`<div class="help">
    <h3>整理笔记库</h3>
    <p>点击一篇笔记，再按住 Shift 点击另一篇，选中两者之间可见的笔记。Ctrl 点击可逐篇增减；在目录笔记上按 Ctrl + A 全选可见笔记。右键可批量移动、星标、添加标签或移到回收站；按 Esc 取消多选。</p>
    <p>标签页放不下时，可用鼠标滚轮横向滚动。在「设置 → 外观 → 标签页布局」里还可以切换为多排等宽或按标题宽度排列。</p>
    <p>点击侧栏「标签」，可勾选一个或多个标签。「任一标签」找出包含其中一个的笔记，「全部标签」只保留同时包含所选标签的笔记。点击标题下的标签也可加入或移出筛选。</p>
    <p>右键笔记或文件夹可移动、重命名、新建子文件夹。拖到文件夹中间可移入，拖到同类项目的上下边缘可排序。把文件夹拖到「笔记库」可移回根目录。双击侧栏右边界可恢复默认宽度。</p>
    <h3>折叠长文</h3>
    <p>先选中几段正文，再点击工具栏的「折叠块」，它们会被包在同一个块里。不选内容则新建空白折叠块。输入块标题后按 Enter 写正文，按 Ctrl + Enter 跳出这个块。</p>
    <p>滚动到块内任何位置，点击左侧竖线收起；点击标题左边的箭头重新展开。鼠标悬停竖线会变色。清空折叠标题后再按退格键或删除键可移除折叠并保留正文。</p>
    <h3>大纲与标题折叠</h3><p>右上角的文档大纲只列出标题 1–6。用标题左侧的箭头折叠同一层级区段，也可从大纲展开或跳转。标题区段折叠只在本次打开期间记忆，不修改正文。</p>
    <h3>颜色与字号</h3><p>选中文字，输入 8–96 的字号并按回车。用 A 改文字颜色，用荧光笔改背景，均可输入六位十六进制色值。橡皮擦可清除所选文字的格式。</p>
    <h3>笔记之间的关联</h3><p>用 [[笔记标题]] 链接另一篇笔记，底栏会汇总反向链接。标题唯一时自动绑定笔记；重名时点击双链选择目标。也可用 [[笔记标题|自定义显示名]]。改名和移动不会改变已绑定的目标。</p>
    <h3>常用快捷键</h3>
    ${[['搜索笔记','Ctrl + K'],['新建笔记','Ctrl + N'],['插入链接','Ctrl + L'],['插入折叠块','Ctrl + Alt + F'],['切换当前折叠块','Ctrl + Shift + Enter'],['切换侧栏','Ctrl + \\'],['阅读模式','Ctrl + Shift + R'],['专注模式','F9'],['撤销 / 重做','Ctrl + Z / Y'],['即时保存','Ctrl + S']].map(([a,b])=>`<div class="shortcut"><span>${a}</span><kbd>${b}</kbd></div>`).join('')}
    <h3>文件与备份</h3><p>数据仅存本机。正式写作前，请先导出完整 JSON 备份并测试导入。Markdown 导出用于交流，不是无损备份。Windows 版与浏览器版的存储相互独立。</p>
  </div>`)
}
function outline(anchor){
  return showDocumentOutline(anchor,{editor:()=>ed,settings:()=>meta.settings,configure:()=>settings('outline'),reveal})
}
function removeNotes(targets,at=Date.now()){
  const changes=[...targets]
  for(const n of targets){n.trash=true;n.deleted=at;n.updated=at}
  meta.tabs=liveTabs().map(n=>n.id)
  resetFilter()
  if(current()?.trash){
    let next=note(meta.tabs.at(-1))||live()[0]
    if(!next){
      const folder=meta.folders.includes(current().folder)?current().folder:meta.folders[0]||'未分类'
      next=makeNote('',folder);notes.push(next);changes.push(next)
    }
    meta.current=next.id
    if(!meta.tabs.includes(next.id))meta.tabs.push(next.id)
    expandPath(meta,next.folder);mount()
  }else{renderTree();renderHeader();renderCounts()}
  save(...changes);toast('已移到回收站，可随时恢复')
}
async function clearDeleted(targets,workspace){
  if(!current())throw Error('请先新建或恢复一篇笔记，再清空回收站。')
  const removed=new Set(targets.map(t=>t.id))
  const warning=await clearStoredTrash(meta,targets,markSaved,workspace)
  notes=notes.filter(n=>!removed.has(n.id))
  for(const stack of [past,future])for(let i=stack.length-1;i>=0;i--)if(removed.has(stack[i]))stack.splice(i,1)
  for(const id of removed){scrolls.delete(id);headingSessions.delete(id)}
  renderTree();renderHeader();renderCounts()
  return warning
}
function versions(){
  const n=current()
  modal('版本历史',`<p class="subtle">每隔约 ${historyPolicy().minutes} 分钟的首次修改前保留快照，最多 ${historyPolicy().limit} 个。恢复时新建副本，不覆盖原文。${n.historyWarning?esc(n.historyWarning):''}</p>${n.versions.map((v,i)=>`<button class="result" data-act="recover" data-index="${i}">${icon('History')}<div><strong>${esc(timeStr(v.at))} · ${esc(v.title)}</strong><small>${esc(deepText(v.doc).slice(0,80))}</small></div>${icon('Copy')}</button>`).join('')||'<p class="empty">暂无历史版本</p>'}`)
}
function backupMenu(wholeLibrary=false){
  modal('备份与导入',`<p class="subtle">笔记保存在当前设备，不会上传到服务器。清理应用数据或更换电脑前请先导出 JSON。</p>
  ${backupItems(!wholeLibrary&&!!current())}
  <hr><p class="subtle">JSON 备份包含正文、样式、折叠状态、图片、标签与历史快照，按副本导入，不覆盖已有笔记。Markdown 导入只识别常用格式，外部图片与相对路径附件不会下载或自动复制；不导入插件。Markdown 导出无法保留所有排版。</p>`)
}
async function handleFiles(files){
  if(!files.length)return
  try{
    let {entries,folders,settings:appearance}=await importFiles(files,activeFolder())
    if(!entries.length)return toast('没有可导入的笔记')
    const existing=new Set(live().map(title))
    let changed=0
    for(const n of entries){
      if(n.trash)continue
      let i=1,base=title(n)
      if(existing.has(base))changed++
      while(existing.has(title(n)))n.title=base.slice(0,120)+'（导入 '+i+++'）'
      existing.add(title(n))
    }
    form('确认导入',`<p>将新增 ${entries.length} 篇笔记，其中 ${entries.filter(n=>n.trash).length} 篇在回收站。原有笔记不会被覆盖。</p>
    <p class="subtle">${changed?'同名笔记 '+changed+' 篇已追加后缀，原有标题链接不会自动改写。':''}请检查 Markdown 的图片和格式。</p>
    ${appearance?'<label class="check-field"><input type="checkbox" name="appearance">同时采用备份中的主题和排版设置</label>':''}
    <div class="preview-list">${entries.slice(0,25).map(n=>`<p>${esc(n.folder)} / ${esc(title(n))}</p>`).join('')}${entries.length>25?'…':''}</div>`,'确认导入',async data=>{
      const owner=meta.vaultId
      try{entries=await compactAssets(entries)}
      catch(e){toast('导入取消，未添加笔记：'+e.message,true);return}
      if(owner!==meta.vaultId)return toast('当前库已切换，未导入。',true)
      for(const f of folders)if(!meta.folders.includes(f))meta.folders.push(f)
      if(data.has('appearance')&&appearance){Object.assign(meta.settings,appearance);applySettings();selected(ed)}
      for(const n of entries)if(!n.trash&&!meta.folders.includes(n.folder))meta.folders.push(n.folder)
      notes.push(...entries)
      const first=entries.find(n=>!n.trash)
      if(first)openNote(first.id,true,{changed:entries})
      else{save(...entries);renderTree()}
      toast('已添加 '+entries.length+' 篇笔记')
    })
  }catch(e){toast('导入未完成：'+e.message,true)}
}

let templateTarget
function showTemplates(){
 if(reading||readOnlyVault()||!ed?.isEditable||!current())return toast('请先切换到可编辑的笔记，再插入模板。',true)
 if(ed.view.composing)return toast('请先完成输入，再选择模板。')
 const owner=()=>meta.localNamespace||meta.vaultId
 const target=templateTarget={editor:ed,id:current().id,doc:ed.state.doc,end:templateSelectionEnd(ed),namespace:owner()}
 const valid=()=>templateTarget===target&&!reading&&!readOnlyVault()&&target.namespace===owner()&&target.editor===ed&&target.id===current()?.id&&ed.state.doc===target.doc
 return showTemplateLibrary({namespace:target.namespace,valid,builtins:templates.slice(1),insert:html=>{
  if(!html||!valid())return toast('笔记或编辑状态已变化，请重新选择模板。',true)
  templateTarget=null;closeModal()
  try{
   if(insertTemplateBlocks(ed,target,parseHTML(html)))toast('已将模板插入当前笔记')
   else toast('当前位置不支持模板。请将光标放到普通段落后重试。',true)
  }catch{toast('当前笔记结构不支持此位置，未插入模板。',true)}
 }})
}

function dispatch(action,el){
  // An overflowed picker needs a stable anchor after the temporary palette closes.
  if(el?.hasAttribute('data-overflow')){
    closePop()
    el=$('#toolbar [data-tool=insert]')
  }
  if(editorTools?.handle(action,el))return
  const n=current()
  const d=el?.dataset||{}
  const folder=meta.folders[+d.f]
  const q=()=>ed.chain().focus()
  const formats={bold:'toggleBold',italic:'toggleItalic',underline:'toggleUnderline',strike:'toggleStrike',bulletList:'toggleBulletList',orderedList:'toggleOrderedList',taskList:'toggleTaskList',blockquote:'toggleBlockquote',code:'toggleCode',codeBlock:'toggleCodeBlock',rule:'setHorizontalRule',clear:'unsetAllMarks',undo:'undo',redo:'redo',paragraph:'setParagraph',rowAfter:'addRowAfter',columnAfter:'addColumnAfter',removeRow:'deleteRow',removeColumn:'deleteColumn',removeTable:'deleteTable'}
  if(Object.hasOwn(formats,action)){
    closePop()
    if(reading)return
    if(!q()[formats[action]]().run())toast('这个位置不支持该操作')
    selected(ed);return
  }
  if(el?.closest('#popup')&&!['swatch','apply-custom','clear-color','table'].includes(action))closePop()
  switch(action){
    case 'close':return closeModal()
    case 'sidebar':{
      if(workspace.drawer(el?el.id==='expand-side':!workspace.open,()=>{
        if(focused||!meta.sidebar)changePreferences({sidebar:true,focused:false})
      }))return
      const showing=!meta.sidebar||focused
      changePreferences({sidebar:showing,focused:false})
      if(el)(showing?$('.side-primary [data-act=sidebar]'):$('#expand-side')).focus({preventScroll:true})
      return
    }
    case 'zoom-out':return workspace.zoom(-10)
    case 'zoom-in':return workspace.zoom(10)
    case 'show-title':$('#paper').scrollTop=0;$('#title').focus({preventScroll:true});return
    case 'focus':return changePreferences({focused:!focused},false)
    case 'read':return changePreferences({reading:!reading},false)
    case 'settings':return settings(el?.id==='display'?'editor':undefined)
    case 'save-health':return $('#save-state').click()
    case 'settings-ai':return settings('ai')
    case 'settings-files':return settings('files')
    case 'ai':return aiPage(!!el?.matches('.ai-trigger'))
    case 'ai-selection':return aiPage(false,true)
    case 'sync':return settings('sync')
    case 'theme':return changePreferences({theme:isDark()?'light':'dark'})
    case 'search':return finder()
    case 'help':return help()
    case 'back':return back(past,future)
    case 'forward':return back(future,past)
    case 'all':resetFilter();renderTree();return
    case 'stars':mode=mode==='stars'?'all':'stars';tagFilter.reset();renderTree();return
    case 'new':return library.newNoteForm(activeFolder())
    case 'new-in':return library.newNoteForm(folder)
    case 'open':return openNote(d.id)
    case 'close-tab':{
      const idx=meta.tabs.indexOf(d.id)
      if(idx<0||meta.tabs.length===1)return
      meta.tabs.splice(idx,1)
      if(n.id===d.id)openNote(meta.tabs[Math.min(idx,meta.tabs.length-1)])
      else{renderHeader();save()}
      return
    }
    case 'daily':return openToday()
    case 'tasks':return taskList()
    case 'star':n.star=!n.star;renderTree();renderHeader();save(n);return
    case 'tree-toggle':resetFilter();meta.closedFolders=meta.closedFolders.length?[]:[...meta.folders];renderTree();save();return
    case 'toggle-folder':
      if(mode!=='all'){resetFilter();meta.closedFolders=[]}
      if(meta.closedFolders.includes(folder))meta.closedFolders=meta.closedFolders.filter(f=>f!==folder);else meta.closedFolders.push(folder)
      renderTree();save();return
    case 'folder':return library.folderForm()
    case 'templates':return showTemplates()
    case 'tags':return library.editTags(n)
    case 'tag-list':return tagFilter.open()
    case 'clear-tag':resetFilter();closeModal();renderTree();return
    case 'filter-tag':return tagFilter.toggle(d.tag)
    case 'move':return library.chooseDestination(n,n.folder)
    case 'copy':return newNote(copyTitle(n),n.folder,structuredClone(n.doc),[...n.tags])
    case 'delete':return library.trash(n)
    case 'trash':return library.trashList()
    case 'restore-folder':return library.restoreFolder(+d.batch)
    case 'restore':{
      const target=notes.find(x=>x.id===d.id&&x.trash)
      if(!target)return
      if(!meta.folders.includes(target.folder))meta.folders.push(target.folder)
      target.trash=false;delete target.deleted;save(target);openNote(target.id);toast('已恢复笔记');return
    }
    case 'versions':return versions()
    case 'recover':{
      const v=n.versions[+d.index]
      return newNote(copyTitle(v,'（历史副本）'),n.folder,structuredClone(v.doc),[...n.tags])
    }
    case 'backlinks':return listNotes('反向链接',linksTo(n))
    case 'outline':return outline(el)
    case 'more':return library.moreMenu(el)
    case 'style':return pop(el,row('paragraph','正文','Text')+[1,2,3].map(i=>row('heading','标题 '+i,'Heading'+i,'data-level="'+i+'"')).join('')+'<hr>'+row('blockquote','引用','Quote')+row('codeBlock','代码块','SquareCode'))
    case 'heading':if(!ed?.isEditable)return;q().toggleHeading({level:+d.level}).run();selected(ed);return
    case 'sizes':return pop(el,row('size','默认字号','Type','data-value=""')+'<hr><div class="size-grid">'+[10,12,14,15,16,17,18,20,22,24,28,32,36,42,48,56,64,72].map(v=>`<button data-act="size" data-value="${v}">${v}</button>`).join('')+'</div>','sizes')
    case 'size':return setSize(d.value)
    case 'color':case 'background':return colorPicker(el,action)
    case 'swatch':return applyColor(d.swatch)
    case 'apply-custom':{
      const hex=$('#color-hex').value.trim()
      if(!/^#[0-9a-f]{6}$/i.test(hex))return toast('请输入 # 开头的六位颜色值')
      return applyColor(hex)
    }
    case 'clear-color':return applyColor(null)
    case 'fold':return insertFold(ed)
    case 'collapse-all':return foldAll(ed,true)
    case 'expand-all':return foldAll(ed,false)
    case 'link':return finder(true)
    case 'wiki-insert':case 'wiki-text':{
      const target=action==='wiki-insert'?title(note(d.id)):$('#query').value.trim().slice(0,140)
      const linked=action==='wiki-insert',text='[['+(linked?wikiName(target):target)+']]'
      closeModal();q().insertContent({type:'text',text,...(linked?{marks:[wikiTarget(d.id)]}:{})}).run();return
    }
    case 'url-insert':{
      const url=$('#query').value.trim()
      try{if(!['http:','https:'].includes(new URL(url).protocol))throw Error()}catch{return toast('网址格式不正确')}
      closeModal()
      if(ed.state.selection.empty)q().insertContent({type:'text',text:url,marks:[{type:'link',attrs:{href:url}}]}).run()
      else q().setLink({href:url}).run()
      return
    }
    case 'copy-url':navigator.clipboard.writeText(d.url).then(()=>{closeModal();toast('已复制网址')},()=>toast('无法访问剪贴板，请手动选中网址复制'));return
    case 'image':closePop();return pickAsset('picture')
    case 'attachment':closePop();return pickAsset('attachments')
    case 'table':
      if(!ed.isActive('table')){closePop();q().insertTable({rows:3,cols:3,withHeaderRow:true}).run();return}
      return pop($('#toolbar [data-act=table]'),row('rowAfter','在下方插入行','Rows3')+row('columnAfter','在右侧插入列','Columns3')+'<hr>'+row('removeRow','删除当前行','Minus')+row('removeColumn','删除当前列','Minus')+row('removeTable','删除表格','Trash2','data-danger'))
    case 'share-note':return manageShare({note:n,editor:ed,current,vault:meta.vaultId,unique:!!n&&titlesFor(notes).byName.get(title(n))===n.id})
    case 'export':return exportNote('md')
    case 'export-formats':return modal('导出这篇笔记',exportItems())
    case 'export-docx':return exportNote('docx')
    case 'export-html':return exportNote('html')
    case 'export-pdf':return exportNote('pdf')
    case 'print':return exportNote('print')
    case 'archive-settings':return settings('export')
    case 'backup-menu':return backupMenu(!!el?.closest('#settings-content'))
    case 'backup':closeModal();return backup(meta,notes).catch(e=>toast('备份未生成：'+e.message,true))
    case 'import':closeModal();$('#files').click();return
  }
}
function events(){
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('#popup,[data-act]'))closePop()
  })
  document.addEventListener('mousedown',e=>{
    if(e.target.closest('#toolbar button,#popup button,.ai-trigger,[data-act=templates]'))e.preventDefault()
  })
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-act]')
    if(!b){
      if(e.target===$('#modal')&&!e.target.hasAttribute('data-clearing')){
        const r=e.target.getBoundingClientRect()
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal()
      }
      return
    }
    if(b.closest('#toolbar')&&(!ed||ed.view.composing))return
    if(!b.closest('#popup')&&!['style','color','background','table','sizes','more','outline','insert'].includes(b.dataset.act))closePop()
    if(['editor-paste','editor-paste-plain'].includes(b.dataset.act)&&!e.isTrusted)return
    dispatch(b.dataset.act,b)
  })
  $('#paper').addEventListener('scroll',()=>{
    const popup=$('#popup')
    if(popup.hidden)return
    // The outline is anchored to the fixed header. Programmatic scrolling
    // (including a shortened paper after folding) must not dismiss it.
    const outline=$('.ink-outline',popup)
    if(outline)outline.dispatchEvent(new Event('ink-paper-scroll'))
    else closePop()
  },{passive:true})
  window.addEventListener('resize',closePop)
  $('#title').oninput=e=>{
    const n=current();versionBefore(n);n.title=e.target.value;n.updated=Date.now()
    renderTree();renderHeader();renderCounts();save(n)
  }
  $('#title').onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();ed.commands.focus('start')}
  }
  const fs=$('#font-size')
  fs.addEventListener('focus',()=>fs.select())
  fs.addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();e.stopPropagation();setSize(fs.value)}
    if(e.key==='Escape'){ed.commands.focus();selected(ed)}
  })
  fs.addEventListener('change',()=>{if(document.activeElement===fs||document.activeElement===document.body)setSize(fs.value)})
  $('#files').onchange=e=>{const files=[...e.target.files];e.target.value='';handleFiles(files)}
  $('#picture').onchange=e=>{const file=e.target.files[0],where=takePlacement('picture');e.target.value='';if(file)addImage(file,where)}
  $('#attachments').onchange=e=>{
    const files=[...e.target.files],where=takePlacement('attachments');e.target.value=''
    if(files.length&&where){if(where.editor!==ed||reading)return toast('已切换笔记，没有插入附件');attachFiles(ed,files,where)}
  }
  for(const input of ['picture','attachments'])$('#'+input).addEventListener('cancel',()=>filePlacement.delete(input))
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.defaultPrevented||$('#modal').open||e.target.closest?.('#ink-copilot'))return
    if(e.key==='Escape'){
      if(!$('#popup').hidden)closePop(true);else if(focused)dispatch('focus');else if(reading)dispatch('read')
      return
    }
    if(e.key==='F9'&&ed){e.preventDefault();dispatch('focus');return}
    if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)&&!e.ctrlKey){e.preventDefault();dispatch(e.key==='ArrowLeft'?'back':'forward');return}
    if(e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){
      const quick={Digit1:'all',Digit2:'stars',Digit3:'daily',Digit4:'tasks',Digit5:'tag-list',KeyT:'templates'}[e.code]
      if(quick){e.preventDefault();dispatch(quick);return}
    }
    if(!e.ctrlKey&&!e.metaKey)return
    const key=e.key.toLowerCase()
    if(e.altKey){
      if(key==='f'&&!reading&&ed){e.preventDefault();insertFold(ed)}
      return
    }
    const a=e.shiftKey?(key==='r'?'read':''):{k:'search',n:'new',l:'link','\\':'sidebar',s:'save',p:'print'}[key]
    if(!a||reading&&a==='link')return
    if(!ed&&['read','link','print'].includes(a)){e.preventDefault();return}
    e.preventDefault()
    if(a==='save'){retrySaves().then(ok=>{if(ok&&!saveError&&!pending())toast('已保存在本机');else $('#save-state').click()});return}
    dispatch(a)
  })
  window.addEventListener('dragover',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault()})
  window.addEventListener('drop',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault()})
  window.addEventListener('beforeunload',e=>{if(pending()){e.preventDefault();e.returnValue=''}})
}
async function init(){
  const saved=await openVault()
  if(saved.rescue)return showRescue(saved.rescue)
  const first=!saved.meta
  ;({meta,notes}=first?firstVault():saved)
  if(first)prepareNotes(meta,notes)
  const startup=startupNote(live(),meta.settings.startup)
  if(startup)meta.current=startup.id
  reading=meta.settings.startReading===true
  if(!current()||current().trash)meta.current=live()[0]?.id
  meta.tabs=liveTabs().map(n=>n.id)
  if(current()&&!meta.tabs.includes(meta.current))meta.tabs.push(meta.current)
  $('#app').innerHTML=layout();$('#app').className=''
  workspace=setupWorkspace(meta.localNamespace||meta.vaultId)
  setupDesktopFrame()
  setupStatusSync()
  enablePairedSync()
  $('#modal').addEventListener('close',()=>{if(!$('#modal').open)templateTarget=null})
  editorTools=setupEditorTools({getEditor:()=>ed,getOrder:()=>meta.settings.toolbarOrder,getHidden:()=>meta.settings.toolbarHidden,
    getMore:()=>meta.settings.toolbarMore,saveMore:keys=>{if(keys)meta.settings.toolbarMore=keys;else delete meta.settings.toolbarMore;save()},
    setSize,
    saveHidden:hidden=>{if(hidden?.length)meta.settings.toolbarHidden=hidden;else delete meta.settings.toolbarHidden;save()},
    saveOrder:order=>{if(order)meta.settings.toolbarOrder=order;else delete meta.settings.toolbarOrder;save()}
  })
  configureAI({endpoint:meta.settings.aiEndpoint||'https://api.openai.com/v1',model:meta.settings.aiModel||''})
  library=setupLibrary({meta,allNotes:()=>notes,note,current,newNote,openNote,save,
    renderTree,renderHeader,renderCounts,resetFilter,removeNotes,clearDeleted,dispatch,versionBefore})
  meta.vaultId||=uid()
  markSaved=setupSaveUI(()=>({meta,notes}),bad=>{saveError=bad})
  registry=setupCommands()
  configureHistory(meta.settings.historyPolicy,msg=>toast(msg,true))
  events();mount()
  startArchiveTimer()
  if(first)await save(...notes)
}
installThemedControls()
installSlimScrollbars()
init().catch(error=>{
  console.error(error)
  $('#app').innerHTML=`<div class="startup-error"><h2>未能打开本机笔记库</h2><p>${esc(error.message)}</p><button class="primary" id="retry">重新打开</button></div>`
  $('#retry').onclick=()=>location.reload()
}).finally(desktopReady)

