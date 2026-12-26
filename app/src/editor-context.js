import {captureSlice,pasteRetained} from './doc-identity.js'
import {selectionFormat} from './selection-format.js'
import {$,$$,icon,btn,closePop,toast} from './ui.js'
import {TextSelection,NodeSelection,Selection} from '@tiptap/pm/state'
import {CellSelection} from '@tiptap/pm/tables'
import {contextualNode} from './editor-nodes.js'
import {menuBranches} from './menu-branches.js'

const clamp=(v,min,max)=>Math.max(min,Math.min(v,max))
const clipEnds=(part,whole)=>part.bottom>whole.top&&part.top<whole.bottom&&part.right>whole.left&&part.left<whole.right
const modals=()=>$('#modal')?.open
const inEditor=(target,editor)=>target instanceof HTMLElement&&editor?.view?.dom?.contains(target)&&
  !target.closest('.att-preview,.att-actions,.ink-code-header,.fold-rail,.fold-select,.ink-image-resize,.ink-heading-toggle')
const matches=(a,b)=>a&&b&&a.editor===b.editor&&a.doc===b.doc&&a.selection.eq(b.selection)
const snapshot=editor=>editor&&!editor.isDestroyed?{editor,doc:editor.state.doc,selection:editor.state.selection}:null

export function editorMiniHTML(ed,hiddenTools=[]){
  const {active}=selectionFormat(ed.state)
  const hidden=new Set(Array.isArray(hiddenTools)?hiddenTools:[])
  const groups=[
    [['bold','选中文字加粗','Bold'],['italic','选中文字斜体','Italic'],['underline','选中文字下划线','Underline']],
    [['sizes','字号','AArrowUp','font'],['color','文字颜色','Palette'],['background','文字背景色','Highlighter']],
    [['editor-copy-selection','复制选中文字','Copy'],['ai-selection','用 AI 处理选区','Sparkles']]
  ]
  return groups.map(group=>group.filter(([act,,,key])=>!hidden.has(key||act)).map(([act,label,glyph])=>
    btn(act,label,glyph,['bold','italic','underline'].includes(act)?'aria-pressed="'+Boolean(active[act])+'"':'',16)
  ).join('')).filter(Boolean).join('<span class="mini-divider" aria-hidden="true"></span>')
}

function sameContent(ed,initial){
  return !ed.isDestroyed&&ed.state.doc===initial.doc&&ed.state.selection.eq(initial.selection)
}
export async function copyEditorSelection(ed,{cut=false,isCurrent=()=>true}={}){
  const initial=snapshot(ed)
  if(!initial||initial.selection.empty)return false
  const {view}=ed
  let copied=false,complete=false
  try{
    const payload=captureSlice(view)
    if(!payload)return false
    const {html,text}=payload
    if(navigator.clipboard?.write&&globalThis.ClipboardItem){
      const types={'text/plain':new Blob([text],{type:'text/plain'}),'text/html':new Blob([html],{type:'text/html'})}
      await navigator.clipboard.write([new ClipboardItem(types)])
      payload.retain(cut&&isCurrent()&&sameContent(ed,initial)&&ed.isEditable)
      complete=true
    }else if(!cut&&text&&navigator.clipboard?.writeText)await navigator.clipboard.writeText(text)
    else throw Error('无剪贴板 API')
    copied=true
  }catch{
    try{
      if(isCurrent()&&sameContent(ed,initial)){view.focus();copied=document.execCommand('copy')}
    }catch{}
  }
  if(!copied){toast('无法写入剪贴板，请按 Ctrl + C 复制');return false}
  if(cut&&!complete){toast('无法确认格式已完整复制，未删除原文。请按 Ctrl + X 剪切。');return false}
  if(cut&&isCurrent()&&sameContent(ed,initial)&&ed.isEditable){
    ed.commands.deleteSelection();view.focus();toast('已剪切')
  }else if(cut)toast('已复制，选区变化后未删除')
  else toast('已复制')
  return true
}
export async function pasteEditorClipboard(ed,{plain=false,isCurrent=()=>true}={}){
  const initial=snapshot(ed)
  if(!initial||!ed.isEditable)return false
  const current=()=>isCurrent()&&sameContent(ed,initial)&&ed.isEditable
  try{
    if(typeof window.inkPasteCurrent==='function'){
      if(navigator.userActivation?.isActive===false||!document.hasFocus())return false
      const item=await window.inkPasteCurrent(plain)
      if(!current()||!document.hasFocus())return false
      ed.view.focus()
      if(!plain&&item.html)return pasteRetained(ed.view,item.html)||ed.view.pasteHTML(item.html)
      if(!plain&&item.png){
        if(item.png.length>20*1024*1024)throw Error()
        const bytes=Uint8Array.from(atob(item.png),c=>c.charCodeAt(0))
        const dt=new DataTransfer()
        dt.items.add(new File([bytes],'剪贴板图片.png',{type:'image/png'}))
        return !ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}))
      }
      if(item.text)return ed.view.pasteText(item.text)
      toast('当前格式不支持菜单粘贴，请按 Ctrl + V')
      return false
    }
    if(!navigator.clipboard)throw Error()
    if(!plain&&navigator.clipboard.read){
      const items=await navigator.clipboard.read()
      for(const it of items){
        if(!current())return false
        // Prefer the rich clipboard entry; ProseMirror invokes the app's HTML sanitizer.
        if(it.types.includes('text/html')){
          const html=await (await it.getType('text/html')).text()
          if(html&&current()){ed.view.focus();return pasteRetained(ed.view,html)||ed.view.pasteHTML(html)}
        }
        const imageType=it.types.find(t=>['image/png','image/jpeg','image/webp','image/gif'].includes(t))
        if(imageType){
          const blob=await it.getType(imageType)
          if(!current())return false
          if(blob.size>15*1024*1024){toast('剪贴板图片不超过 15 MB');return false}
          const file=new File([blob],'剪贴板图片.'+imageType.split('/')[1],{type:imageType})
          const dt=new DataTransfer();dt.items.add(file)
          ed.view.focus();ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}))
          return true
        }
        if(it.types.includes('text/plain')){
          const value=await (await it.getType('text/plain')).text()
          if(value&&current()){ed.view.focus();return ed.view.pasteText(value)}
        }
      }
    }
    const value=await navigator.clipboard.readText()
    if(!current())return false
    if(value){ed.view.focus();return ed.view.pasteText(value)}
    toast('剪贴板中没有可粘贴的内容')
  }catch{
    if(current()){ed.view.focus();toast('无法读取剪贴板，请按 Ctrl + V 粘贴')}
  }
  return false
}

function contextPosition(ed,e){
  const {view,state}=ed,{doc,selection}=state
  const t=e.target
  const leaf=t.closest('figure.ink-image,section.attachment-card')
  let hit
  try{hit=view.posAtCoords({left:e.clientX,top:e.clientY})}catch{}
  if(leaf){
    // Leaf node views map their outer position via the actual parent index; do
    // not infer it from the browser's right-click caret, which can be adjacent.
    const parent=leaf.parentNode,type=leaf.matches('figure.ink-image')?'image':'attachment'
    let guesses=[hit?.inside,hit?.pos,hit?.pos-1]
    try{guesses.unshift(view.posAtDOM(parent,Array.prototype.indexOf.call(parent.childNodes,leaf)))}catch{}
    const at=guesses.find(p=>Number.isInteger(p)&&p>=0&&p<doc.content.size&&doc.nodeAt(p)?.type.name===type&&view.nodeDOM(p)===leaf)
    return Number.isInteger(at)?NodeSelection.create(doc,at):selection
  }
  const cell=t.closest('td,th')
  if(selection instanceof CellSelection&&cell?.classList.contains('selectedCell'))return selection
  if(selection instanceof NodeSelection&&view.nodeDOM(selection.from)?.contains(t))return selection
  if(selection instanceof TextSelection&&!selection.empty&&hit?.pos>=selection.from&&hit?.pos<=selection.to)return selection
  if(cell){
    try{
      const p=view.posAtDOM(cell,0),near=Selection.near(doc.resolve(hit?.pos??p),1)
      const isSame=near.$from.depth&&view.domAtPos(near.from)?.node?.parentElement?.closest?.('td,th')===cell
      return isSame?near:Selection.near(doc.resolve(p),1)
    }catch{}
  }
  if(Number.isInteger(hit?.pos))return Selection.near(doc.resolve(hit.pos),1)
  return selection
}

export function setupEditorContext({getEditor,renderMenu,renderBranch,getHidden=()=>[]}){
  const shell=$('#editor'),paper=$('#paper')
  const mini=document.createElement('div'),menu=document.createElement('div')
  mini.id='editor-mini';mini.className='editor-floating';mini.hidden=true;mini.setAttribute('role','toolbar')
  mini.setAttribute('aria-label','选中文字格式')
  menu.id='editor-menu';menu.className='editor-floating';menu.hidden=true;menu.setAttribute('role','menu')
  menu.setAttribute('aria-label','右键编辑菜单')
  document.body.append(mini,menu)
  let editor,draw=0,suppressed=null,selecting=null,rightStart=null,snapshotMenu=null
  let aKeyboardMenu=false,miniHTML=''
  const branches=menuBranches(menu,{id:'editor-submenu',render:b=>renderBranch(getEditor(),b.dataset.act),
    valid:()=>matches(snapshotMenu,snapshot(getEditor()))})
  menu.addEventListener('scroll',branches.align,{passive:true})
  const suppress=()=>{suppressed=snapshot(getEditor());mini.hidden=true}
  function hideMenu(restore=false){
    if(menu.hidden)return
    branches.close()
    const wasKeyboard=aKeyboardMenu
    menu.hidden=true;menu.innerHTML=''
    snapshotMenu=null;aKeyboardMenu=false
    if((restore||wasKeyboard)&&getEditor()?.isEditable)getEditor().view.focus()
  }
  function dismiss(restore=false){
    suppress()
    hideMenu(restore)
  }
  function paint(ed){
    const cur=snapshot(ed)
    if(!ed?.isEditable||selecting||modals()||!menu.hidden||!$('#popup').hidden||!cur||
        !(cur.selection instanceof TextSelection)||cur.selection.empty||matches(cur,suppressed)||
        contextualNode(ed,['codeBlock'])||!selectionFormat(ed.state).hasText){
      mini.hidden=true;return
    }
    // Resolve the visible first and last edge of the range in the editor. The
    // panel is fixed and never changes the note's measured document position.
    const sc=paper.getBoundingClientRect()
    const {view}=ed
    let start,end
    try{start=view.coordsAtPos(cur.selection.from,1);end=view.coordsAtPos(cur.selection.to,-1)}catch{mini.hidden=true;return}
    const useHead=cur.selection.head===cur.selection.from?start:end
    const edge=clipEnds(start,sc)?start:clipEnds(end,sc)?end:clipEnds(useHead,sc)?useHead:null
    if(!edge){mini.hidden=true;return}
    const html=editorMiniHTML(ed,getHidden())
    if(html!==miniHTML){mini.innerHTML=html;miniHTML=html}
    if(!html){mini.hidden=true;return}
    const left=Math.max(8,sc.left+5),right=Math.min(sc.right-5,innerWidth-9)
    if(right-left<40){mini.hidden=true;return}
    mini.style.setProperty('--mini-cap',right-left+'px')
    mini.hidden=false
    const w=mini.offsetWidth,h=mini.offsetHeight
    const y=edge.top-h-8>=sc.top+4?edge.top-h-8:Math.min(sc.bottom-h-5,Math.max(start.bottom,end.bottom)+8)
    mini.style.left=clamp(edge.left-16,left,right-w)+'px'
    mini.style.top=clamp(y,sc.top+4,sc.bottom-h-4)+'px'
  }
  function sync(ed=getEditor()){
    if(ed!==editor){
      closePop();mini.hidden=true;hideMenu();suppressed=null;rightStart=null;editor=ed
    }
    if(!ed?.isEditable){mini.hidden=true;hideMenu();return}
    if(snapshotMenu&&!matches(snapshotMenu,snapshot(ed)))hideMenu()
    cancelAnimationFrame(draw)
    draw=requestAnimationFrame(()=>paint(ed))
  }
  function placeMenu(ed,x,y,keyboard,tableOnly=false){
    suppress();hideMenu();closePop()
    const out=renderMenu(ed,tableOnly)
    if(!out)return
    menu.innerHTML=out.html;menu.dataset.kind=out.kind
    menu.setAttribute('aria-label',tableOnly?'编辑表格':'右键编辑菜单')
    menu.hidden=false;menu.scrollTop=0
    snapshotMenu=snapshot(ed);aKeyboardMenu=keyboard
    const h=menu.offsetHeight
    branches.place(x,({table:230,image:246,codeBlock:288})[out.kind]||194)
    menu.style.top=clamp(y+h+8>innerHeight?y-h:y,8,innerHeight-h-8)+'px'
    if(keyboard)menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true})
  }
  function openTableMenu(anchor){
    const ed=getEditor(),r=anchor.getBoundingClientRect()
    if(ed?.isEditable)placeMenu(ed,r.left,r.bottom+6,document.activeElement===anchor,true)
  }
  function trigger(e){
    const ed=getEditor()
    // Preserve the ordinary browser behavior anywhere outside the editable
    // note. In particular, the title, outline and sidebar are not note text.
    if(menu.contains(e.target)||mini.contains(e.target)){e.preventDefault();return}
    if(!ed?.isEditable||!inEditor(e.target,ed)||modals()){dismiss();return}
    e.preventDefault();e.stopPropagation()
    const before=rightStart
    rightStart=null
    if(before&&before.editor===ed&&before.doc===ed.state.doc&&!ed.state.selection.eq(before.selection))
      ed.view.dispatch(ed.state.tr.setSelection(before.selection))
    const chosen=contextPosition(ed,e)
    if(!ed.state.selection.eq(chosen))ed.view.dispatch(ed.state.tr.setSelection(chosen))
    ed.view.focus()
    placeMenu(ed,e.clientX,e.clientY,false)
  }
  // Snapshot the native selection *before* the secondary mouse button can
  // move a text caret or discard a ProseMirror cell range.
  shell.addEventListener('pointerdown',e=>{
    const ed=getEditor()
    if(!ed?.isEditable||!inEditor(e.target,ed))return
    if(e.button===2){rightStart=snapshot(ed);return}
    rightStart=null
    if(e.button===0){selecting={id:e.pointerId,x:e.clientX,y:e.clientY};mini.hidden=true;hideMenu()}
  },true)
  shell.addEventListener('mousedown',e=>{if(e.button===2&&inEditor(e.target,getEditor()))e.preventDefault()},true)
  const release=e=>{
    if(!selecting||e.pointerId!==selecting.id)return
    const started=selecting;selecting=null
    if(e.type==='pointercancel')return
    if(Math.hypot(e.clientX-started.x,e.clientY-started.y)>3)suppressed=null
    sync()
  }
  document.addEventListener('pointerup',release,true)
  document.addEventListener('pointercancel',release,true)
  document.addEventListener('contextmenu',trigger,true)
  document.addEventListener('pointerdown',e=>{
    const ed=getEditor()
    if(menu.contains(e.target)||mini.contains(e.target)||e.target.closest('#popup'))return
    if(inEditor(e.target,ed)){
      if(e.button===0)suppress()
      if(e.button===2){mini.hidden=true;hideMenu()}
      return
    }
    dismiss()
  },true)
  for(const el of [menu,mini]){
    el.addEventListener('mousedown',e=>{if(e.target.closest('button'))e.preventDefault()})
    // Branch clicks are handled above; only a leaf dismisses both menus.
    el.addEventListener('click',e=>{
      const b=e.target.closest('button:not(:disabled)')
      if(!b)return
      const previous=snapshotMenu
      setTimeout(()=>{
        if(el===menu&&snapshotMenu&&previous!==snapshotMenu)return
        const popupOpen=!$('#popup').hidden
        if(el===menu){aKeyboardMenu=false;hideMenu();if(!popupOpen&&!modals()&&b.dataset.act!=='ai-selection')getEditor()?.view.focus()}
        else{mini.hidden=true;if(popupOpen)suppressed=snapshot(getEditor())}
      },0)
    })
  }
  menu.addEventListener('input',e=>{
    if(e.target.id!=='code-height-rows')return
    const label=e.target.valueAsNumber?e.target.value+' 行':'不限高'
    menu.querySelector('#code-height-value').value=label
    e.target.setAttribute('aria-valuetext',label)
  })
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||modals())return
    const ed=getEditor(),keyboard=e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey
    if(keyboard&&ed?.isEditable&&(inEditor(e.target,ed)||menu.contains(e.target))){
      e.preventDefault();e.stopPropagation()
      let r
      try{r=ed.view.coordsAtPos(ed.state.selection.head)}catch{r=paper.getBoundingClientRect()}
      placeMenu(ed,r.left,r.bottom+4,true);return
    }
    const ownsKeys=!menu.hidden&&(menu.contains(e.target)||inEditor(e.target,ed)||e.target===document.body)
    if(ownsKeys&&branches.keydown(e))return
    if(e.key==='Escape'&&(!menu.hidden||!mini.hidden)){
      e.preventDefault();e.stopPropagation();dismiss(true);return
    }
    if(ownsKeys&&e.key==='Tab'){e.preventDefault();e.stopPropagation();dismiss(true)}
  },true)
  paper.addEventListener('scroll',()=>dismiss(),{passive:true})
  window.addEventListener('resize',()=>dismiss())
  window.addEventListener('blur',()=>{
    selecting=null
    if(document.activeElement?.id!=='cell-custom-color')dismiss()
  })
  return {sync,dismiss,openTableMenu}
}

