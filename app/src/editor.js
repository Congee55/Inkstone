import {HeadingFolds,unfoldHeadingAt} from './heading-folds.js'
import {Identity,WikiTarget,validateWikiMark,wikiMatches,writeSlice,pasteSlice} from './doc-identity.js'
import {validRef} from './asset-store.js'
import {Editor,Extension,Mark,Node,generateJSON,getSchema} from '@tiptap/core'
import {StarterKit} from '@tiptap/starter-kit'
import {Placeholder} from '@tiptap/extension-placeholder'
import {TaskList,TaskItem} from '@tiptap/extension-list'
import {TableKit} from '@tiptap/extension-table'
import {TextStyle,Color,BackgroundColor,FontSize} from '@tiptap/extension-text-style'
import {TextSelection,NodeSelection,Selection,Plugin} from '@tiptap/pm/state'
import {Decoration,DecorationSet} from '@tiptap/pm/view'
import {Mapping} from '@tiptap/pm/transform'
import {Fragment,DOMSerializer} from '@tiptap/pm/model'
import DOMPurify from 'dompurify'
import {icon,toast,esc,$} from './ui.js'
import {HEADINGS,InkCode,LocalImage,CellAppearance,isImage,parseCrop,imageWidth,validLanguage,validCodeRows,validCellColor} from './editor-nodes.js'
import {Attachment,attachmentValid} from './attachment.js'
export {isImage} from './editor-nodes.js'

const FoldTitle=Node.create({
  name:'foldTitle',content:'inline*',defining:true,selectable:false,
  parseHTML:()=>[{tag:'div[data-fold-title]'}, {tag:'summary'}],
  renderHTML:()=>['div',{'data-fold-title':'',class:'fold-title'},0],
  addKeyboardShortcuts(){
    return {Enter:()=>{
      const {state,view}=this.editor
      const {$from}=state.selection
      if ($from.parent.type.name!=='foldTitle') return false
      const start=$from.before()-1,node=state.doc.nodeAt(start)
      const at=$from.after()
      const tr=state.tr
      if(node.attrs.collapsed) tr.setNodeMarkup(start,undefined,{...node.attrs,collapsed:false})
      const trailing=$from.parent.content.cut($from.parentOffset)
      let dest=at
      if(trailing.size){
        tr.delete($from.pos,$from.end());dest-=trailing.size
        tr.insert(dest,state.schema.nodes.paragraph.create(null,trailing))
      }else if(node.child(1)?.type.name!=='paragraph'||node.child(1)?.content.size){
        tr.insert(at,state.schema.nodes.paragraph.create())
      }
      tr.setSelection(TextSelection.near(tr.doc.resolve(dest+1)))
      view.dispatch(tr.scrollIntoView());return true
    }}
  }
})

export function activeFold(state){
  const {selection}=state
  if(selection instanceof NodeSelection&&selection.node.type.name==='foldBlock')return {node:selection.node,pos:selection.from}
  const {$from,to}=selection
  for(let d=$from.depth;d>=1;d--){
    const node=$from.node(d)
    if(node.type.name==='foldBlock'&&to<=$from.end(d))return {node,pos:$from.before(d)}
  }
}
export function selectFold(editor,pos=activeFold(editor.state)?.pos){
  if(!editor.isEditable||typeof pos!=='number')return false
  const {state,view}=editor
  if(state.doc.nodeAt(pos)?.type.name!=='foldBlock')return false
  view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc,pos)).scrollIntoView())
  view.focus();return true
}
function unwrapEmptyTitle(state,{pos,node}){
  const body=node.content.cut(node.firstChild.nodeSize)
  const tr=state.tr.replaceWith(pos,pos+node.nodeSize,body)
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos,tr.doc.content.size)),1))
  return tr.scrollIntoView()
}
const FoldKeys=Extension.create({
  name:'foldEditingKeys',priority:1400,
  addProseMirrorPlugins(){
    return [new Plugin({
      appendTransaction(transactions,oldState,state){
        if(!transactions.some(tr=>tr.docChanged))return null
        const selection=oldState.selection
        if(selection.$from.parent.type.name!=='foldTitle'||!selection.$from.parent.content.size)return null
        const former=activeFold(oldState)
        if(!former)return null
        const map=new Mapping()
        for(const tr of transactions)map.appendMapping(tr.mapping)
        const loc=map.mapResult(former.pos,1)
        if(loc.deleted)return null
        const fold=state.doc.nodeAt(loc.pos)
        if(fold?.type.name!=='foldBlock'||fold.firstChild.content.size)return null
        return unwrapEmptyTitle(state,{pos:loc.pos,node:fold})
      }
    })]
  },
  addKeyboardShortcuts(){
    const del=()=>{
      const editor=this.editor,{state,view}=editor,{selection}=state
      if(!editor.isEditable)return false
      if(selection instanceof NodeSelection&&selection.node.type.name==='foldBlock'){
        view.dispatch(state.tr.deleteSelection().scrollIntoView());return true
      }
      const {$from,$to}=selection
      if($from.parent.type.name!=='foldTitle'||$from.parent!==$to.parent)return false
      if($from.parent.content.size&&($from.parentOffset!==0||$to.parentOffset!==$to.parent.content.size))return false
      const range=activeFold(state)
      if(!range)return false
      view.dispatch(unwrapEmptyTitle(state,range));return true
    }
    return {Backspace:del,Delete:del,'Mod-Shift-a':()=>selectFold(this.editor)}
  }
})
function setCollapsed(editor,pos,collapsed,element){
  const {state,view}=editor,node=state.doc.nodeAt(pos)
  if(node?.type.name!=='foldBlock')return
  const scroller=$('#paper'),port=scroller.getBoundingClientRect()
  const titleHidden=element && element.getBoundingClientRect().top<port.top+6
  const tr=state.tr.setNodeMarkup(pos,undefined,{...node.attrs,collapsed}).setMeta('addToHistory',false)
  const {from,to}=state.selection
  if(collapsed && (to>pos+1+node.firstChild.nodeSize && from<pos+node.nodeSize-1)){
    tr.setSelection(TextSelection.create(tr.doc,pos+2))
  }
  view.dispatch(tr)
  if(collapsed&&titleHidden){
    // Preserve the visible context: the same block's title replaces the long text.
    const align=()=>{
      const el=view.nodeDOM(pos)
      if(el?.isConnected)scroller.scrollTop+=el.getBoundingClientRect().top-port.top-28
    }
    align();requestAnimationFrame(align)
  }
}
const FoldBlock=Node.create({
  name:'foldBlock',group:'block',content:'foldTitle block+',defining:true,isolating:true,
  addAttributes(){return {collapsed:{default:false,parseHTML:el=>el.getAttribute('data-collapsed')==='true',renderHTML:attrs=>({'data-collapsed':String(!!attrs.collapsed)})}}},
  parseHTML(){return [{tag:'section[data-fold]'},{tag:'details'}]},
  renderHTML({HTMLAttributes}){return ['section',{'data-fold':'',...HTMLAttributes},0]},
  addNodeView(){
    return ({editor,node,getPos})=>{
      const dom=document.createElement('section'),contentDOM=document.createElement('div')
      dom.className='fold-block';dom.dataset.fold=''
      contentDOM.className='fold-content'
      const rail=document.createElement('button')
      rail.type='button';rail.className='fold-rail';rail.contentEditable='false'
      rail.innerHTML=`<span class="rail-chevron">${icon('ChevronDown',17)}</span><span class="rail-line"></span><span class="rail-hint">${icon('ChevronsDownUp',14)}</span>`
      const select=document.createElement('button')
      select.type='button';select.className='fold-select';select.contentEditable='false'
      select.title='选择整个折叠块 · 选中后可按 Delete 删除'
      select.setAttribute('aria-label','选择整个折叠块')
      select.innerHTML=icon('Expand',15)
      select.addEventListener('mousedown',e=>e.preventDefault())
      select.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const pos=getPos();if(typeof pos==='number')selectFold(editor,pos)})
      const update=n=>{
        if(n.type.name!=='foldBlock')return false
        const collapsed=!!n.attrs.collapsed
        dom.dataset.collapsed=String(collapsed)
        rail.setAttribute('aria-expanded',String(!collapsed))
        rail.setAttribute('aria-label',(collapsed?'展开':'收起')+'折叠块：'+(n.firstChild.textContent.slice(0,60)||'未命名'))
        rail.title=collapsed?'展开此块':'点击左侧任意位置，收起整块'
        return true
      }
      rail.addEventListener('mousedown',e=>e.preventDefault())
      rail.addEventListener('pointermove',e=>{
        rail.style.setProperty('--hover-y',Math.max(12,Math.round(e.clientY-rail.getBoundingClientRect().top))+'px')
      })
      rail.addEventListener('click',e=>{
        e.preventDefault(); e.stopPropagation()
        const pos=getPos()
        if(typeof pos==='number')setCollapsed(editor,pos,dom.dataset.collapsed!=='true',dom)
      })
      dom.append(rail,contentDOM,select);update(node)
      const control=n=>rail.contains(n)||select.contains(n)
      return {dom,contentDOM,update,stopEvent:e=>control(e.target),
        selectNode:()=>dom.classList.add('ProseMirror-selectednode'),
        deselectNode:()=>dom.classList.remove('ProseMirror-selectednode'),
        ignoreMutation:m=>m.type!=='selection'&&(m.target===dom||control(m.target))}
    }
  },
  addKeyboardShortcuts(){
    return {
      'Mod-Alt-f':()=>insertFold(this.editor),
      'Mod-Shift-Enter':()=>{const a=activeFold(this.editor.state);if(!a)return false;setCollapsed(this.editor,a.pos,!a.node.attrs.collapsed,this.editor.view.nodeDOM(a.pos));return true},
      'Mod-Enter':()=>{
        const {state,view}=this.editor,a=activeFold(state)
        if(!a||this.editor.isActive('codeBlock'))return false
        const end=a.pos+a.node.nodeSize
        const tr=state.tr,following=state.doc.nodeAt(end)
        if(following?.type.name!=='paragraph'||following.content.size)tr.insert(end,state.schema.nodes.paragraph.create())
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc,end+1)).scrollIntoView())
        return true
      }
    }
  }
})

export function insertFold(editor){
  if(!editor.isEditable)return false
  const {state,view}=editor,{schema,tr}=state
  const {empty,$from,$to}=state.selection
  const title=schema.nodes.foldTitle.create(null,schema.text('折叠块标题'))
  let start,end,content
  if(!empty){
    const range=$from.blockRange($to)
    if(!range||!range.parent.canReplaceWith(range.startIndex,range.endIndex,schema.nodes.foldBlock)){
      toast('请选择同一层级的完整段落');return false
    }
    start=range.start;end=range.end
    content=state.doc.slice(start,end).content
  }else{
    const a=activeFold(state)
    if($from.parent.type.name==='foldTitle'&&a){
      start=end=a.pos+a.node.nodeSize
    }else if($from.parent.isTextblock){
      start=$from.parent.content.size?$from.after():$from.before()
      end=$from.after()
    }else{start=end=$from.pos}
    content=Fragment.from(schema.nodes.paragraph.create())
  }
  try{
    const fold=schema.nodes.foldBlock.createChecked({collapsed:false},Fragment.from(title).append(content))
    tr.replaceWith(start,end,fold)
    let placed=start
    if(tr.doc.nodeAt(placed)?.type.name!=='foldBlock'){
      placed=-1;tr.doc.descendants((n,p)=>{if(n===fold)placed=p})
      if(placed===-1)throw Error('不能在这里创建折叠块')
    }
    tr.setSelection(TextSelection.create(tr.doc,placed+2,placed+2+title.content.size))
    view.dispatch(tr.scrollIntoView());view.focus();return true
  }catch{toast('请在普通段落中插入折叠块');return false}
}
export function unwrapFold(editor){
  const {view,state}=editor,a=activeFold(state)
  if(!a)return toast('请将光标放到要取消折叠的块内')
  const first=state.schema.nodes.paragraph.create(null,a.node.firstChild.content)
  const content=Fragment.from(first).append(a.node.content.cut(a.node.firstChild.nodeSize))
  view.dispatch(state.tr.replaceWith(a.pos,a.pos+a.node.nodeSize,content).scrollIntoView());view.focus()
}
export function foldAll(editor,collapsed){
  const {state,view}=editor,tr=state.tr
  let total=0,selection
  state.doc.descendants((node,pos)=>{
    if(node.type.name!=='foldBlock')return
    total++
    if(!!node.attrs.collapsed!==collapsed)tr.setNodeMarkup(pos,undefined,{...node.attrs,collapsed})
    if(collapsed&&selection==null&&state.selection.from>pos+1&&state.selection.from<pos+node.nodeSize)selection=pos+2
  })
  if(selection!=null)tr.setSelection(TextSelection.create(tr.doc,selection))
  if(!total)return toast('当前笔记没有折叠块')
  view.dispatch(tr.setMeta('addToHistory',false));$('#paper').scrollTop=0
}
export function reveal(editor,pos){
  if(pos<0||pos>=editor.state.doc.content.size)return
  unfoldHeadingAt(editor,pos)
  const {view,state}=editor
  const tr=state.tr,$pos=state.doc.resolve(pos)
  for(let i=1;i<=$pos.depth;i++){
    if($pos.node(i).type.name==='foldBlock'&&$pos.node(i).attrs.collapsed)
      tr.setNodeMarkup($pos.before(i),undefined,{...$pos.node(i).attrs,collapsed:false})
  }
  if(tr.docChanged)view.dispatch(tr.setMeta('addToHistory',false))
  requestAnimationFrame(()=>view.nodeDOM(pos)?.scrollIntoView({block:'center',behavior:'smooth'}))
}
const Wiki=Extension.create({
  name:'wikilinks',
  addProseMirrorPlugins(){
    function decorations(doc){
      const spans=[]
      doc.descendants((node,pos)=>{
        if(!node.isTextblock||node.type.name==='codeBlock')return
        const t=node.textBetween(0,node.content.size,'','\ufffc')
        for(const m of wikiMatches(t)){
          const start=pos+1+m.from,end=pos+1+m.to
          const target=node.childAfter(m.from).node?.marks.find(x=>x.type.name==='wikiTarget')?.attrs.targetId||''
          spans.push(Decoration.inline(start,end,{class:'wiki-link','data-wiki':m.key,'data-wiki-target':target,
            'data-wiki-label':m.label,'data-wiki-start':String(start),'data-wiki-end':String(end),'data-ink-hint':'打开笔记：'+m.key}))
        }
        return false
      })
      return DecorationSet.create(doc,spans)
    }
    return [new Plugin({
      state:{init:(_,s)=>decorations(s.doc),apply:(tr,old)=>tr.docChanged?decorations(tr.doc):old},
      props:{
        decorations(s){return this.getState(s)},
        // Change the live presentation only. Keep the mark's title intact in
        // ProseMirror, HTML/Markdown exports and the clipboard. Do not touch
        // editable DOM in pointerover handlers (that can start a transaction).
        markViews:{link(mark,view,inline){
          if(!mark.attrs.title)return
          const spec=DOMSerializer.renderSpec(view.dom.ownerDocument,mark.type.spec.toDOM(mark,inline))
          const a=spec.dom
          if(a.title){
            a.dataset.inkHint=a.title
            a.setAttribute('aria-description',a.title)
            a.removeAttribute('title')
          }
          return spec
        }}
      }
    })]
  }
})
// A shared exclusion group makes switching from x² to x₂ atomic, including at a caret.
const scriptMark=(name,tag,align)=>Mark.create({
  name,group:'textScript',excludes:'textScript',keepOnSplit:false,
  parseHTML:()=>[{tag},{style:'vertical-align='+align}],
  renderHTML:()=>[tag,0],
})
const extensions=[
  StarterKit.configure({heading:{levels:HEADINGS},codeBlock:false,link:{openOnClick:false,autolink:false,linkOnPaste:false,HTMLAttributes:{rel:'noopener noreferrer',target:'_blank'}}}),
  scriptMark('superscript','sup','super'),scriptMark('subscript','sub','sub'),
  TextStyle, Color, BackgroundColor, FontSize, HeadingFolds, FoldTitle, FoldBlock, FoldKeys, Wiki, WikiTarget, Identity, LocalImage, InkCode, Attachment, CellAppearance,
  TaskList, TaskItem.configure({nested:true,a11y:{checkboxLabel:(_node,checked)=>checked?'标记未完成':'标记完成'}}),
  TableKit.configure({table:{resizable:true,renderWrapper:true,allowTableNodeSelection:true,cellMinWidth:56}}),
  Placeholder.configure({placeholder:({node})=>node.type.name==='foldTitle'?'输入折叠块标题':node.type.name==='paragraph'?'写点什么…':'',includeChildren:true})
]
export const schema=getSchema(extensions)
export const parseHTML=html=>generateJSON(html,extensions)
export async function exportEditorHTML(editor){
  const {inlineAssets}=await import('./asset-store.js')
  const inlined=await inlineAssets(editor.getJSON(),{imagesOnly:true})
  const holder=document.createElement('div')
  holder.append(DOMSerializer.fromSchema(schema).serializeFragment(schema.nodeFromJSON(inlined).content))
  return holder.innerHTML
}
// An existing vault needs structurally valid documents before mounting Tiptap.
// Keep this separate from the stricter content policy for new imports.
export function storedDoc(raw){
  const doc=schema.nodeFromJSON(raw);doc.check()
  if(doc.type.name!=='doc')throw Error('不是砚记笔记')
  return doc
}
export function checkedDoc(raw){
  const doc=storedDoc(raw)
  doc.descendants(n=>{
    if(n.type.name==='image'){
      if(n.attrs.assetId?!validRef(n.attrs,true):!isImage(n.attrs.src))throw Error('图片必须是有效的本地图片或本库资源引用')
      if((n.attrs.crop&&!parseCrop(n.attrs.crop))||(n.attrs.width&&!imageWidth(n.attrs.width))||!['left','center','right'].includes(n.attrs.imageAlign))throw Error('图片尺寸或裁剪无效')
    }
    if(n.type.name==='attachment'&&!attachmentValid(n.attrs))throw Error('附件元数据或大小无效')
    if(n.type.name==='heading'&&!HEADINGS.includes(n.attrs.level))throw Error('不支持的标题级别')
    if(n.type.name==='codeBlock'&&((n.attrs.language&&!validLanguage(n.attrs.language))||typeof n.attrs.title!=='string'||n.attrs.title.length>120||typeof n.attrs.wrap!=='boolean'||typeof n.attrs.collapsed!=='boolean'||!validCodeRows(n.attrs.maxRows)))throw Error('代码块属性无效')
    if(['tableCell','tableHeader'].includes(n.type.name)&&n.attrs.background&&!validCellColor(n.attrs.background))throw Error('表格填充色无效')
    for(const m of n.marks){
      if(m.type.name==='wikiTarget'&&!validateWikiMark(m))throw Error('笔记链接标识或显示名称无效')
      if(m.type.name==='link'&&!/^https?:\/\//i.test(m.attrs.href))throw Error('仅允许 HTTP(S) 链接')
      if(m.type.name==='textStyle'){
        const {fontSize,color,backgroundColor}=m.attrs
        if(fontSize&&!/^(?:[89]|[1-8]\d|9[0-6])px$/.test(fontSize))throw Error('字号无效')
        if([color,backgroundColor].some(c=>c&&!validColor(c)))throw Error('颜色无效')
      }
    }
  })
  return doc.toJSON()
}
function validColor(c){return typeof c==='string'&&/^(?:#[0-9a-f]{3,8}|rgba?\([\d., %/]+\)|[a-z]{3,20})$/i.test(c)&&CSS.supports('color',c)}
export function cleanHTML(html){
  const clean=DOMPurify.sanitize(html,{
    ALLOWED_TAGS:'p br strong b em i u s strike del sub sup a code pre blockquote hr h1 h2 h3 h4 h5 h6 div span mark details summary section table thead tbody tr th td ul li ol img input label'.split(' '),
    ALLOWED_ATTR:'style alt title href src width class colspan rowspan colwidth align start type checked data-fold data-fold-title data-collapsed data-checked data-type data-code-title data-code-collapsed data-code-wrap data-code-rows data-image-crop data-image-align data-cell-background'.split(' '),
    ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,RETURN_DOM_FRAGMENT:true
  })
  for(const el of clean.querySelectorAll('[style]')){
    const st=el.style
    const c=st.color,b=st.backgroundColor,f=st.fontSize,a=st.textAlign,v=st.verticalAlign
    el.removeAttribute('style')
    if(v==='super'||v==='sub')el.style.verticalAlign=v
    if(validColor(c))el.style.color=c
    if(validColor(b))el.style.backgroundColor=b
    if(['left','center','right'].includes(a))el.style.textAlign=a
    if(/^\d+px$/.test(f))el.style.fontSize=Math.min(96,Math.max(8,parseInt(f)))+'px'
  }
  for(const el of clean.querySelectorAll('[class]')){
    const lang=el.tagName==='CODE'?[...el.classList].find(c=>c.startsWith('language-')&&validLanguage(c.slice(9))):null
    if(lang)el.setAttribute('class',lang)
    else el.removeAttribute('class')
  }
  for(const m of clean.querySelectorAll('mark')){
    const span=document.createElement('span');span.style.backgroundColor=m.style.backgroundColor||'#ffebb0'
    span.append(...m.childNodes);m.replaceWith(span)
  }
  for(const a of clean.querySelectorAll('a'))if(!/^https?:\/\//i.test(a.getAttribute('href')||''))a.replaceWith(...a.childNodes)
  for(const img of clean.querySelectorAll('img')){
    if(!isImage(img.getAttribute('src')))img.replaceWith(document.createTextNode('[图片：'+(img.alt||img.getAttribute('src')||'未导入')+']'))
  }
  for(const li of clean.querySelectorAll('li')){
    const cb=li.querySelector(':scope > input[type="checkbox"],:scope > p > input[type="checkbox"],:scope > label > input[type="checkbox"]')
    if(cb){
      li.dataset.type='taskItem';li.dataset.checked=String(cb.hasAttribute('checked'))
      li.parentElement.dataset.type='taskList';cb.remove()
    }
  }
  clean.querySelectorAll('input,label').forEach(e=>e.remove())
  for(const li of clean.querySelectorAll('ul[data-type="taskList"] > li'))li.dataset.type='taskItem'
  const temp=document.createElement('div');temp.append(clean);return temp.innerHTML
}
export function makeEditor(el,doc,opts){
  return new Editor({
    element:el,extensions,content:doc,injectCSS:false,editable:opts.editable,inkTitleIndex:opts.titleIndex,
    inkHeadingSession:opts.headingSession,inkHeadingPrefs:opts.headingPrefs,
    editorProps:{
      attributes:{'aria-label':'笔记正文',role:'textbox','aria-multiline':'true',spellcheck:'false'},
      transformPastedHTML:cleanHTML,
      handleDOMEvents:{copy:writeSlice,cut:writeSlice},
      handlePaste(view,event,slice){
        if(pasteSlice(view,event,slice))return true
        const files=[...(event.clipboardData?.files||[])]
        if(!files.length)return false
        if(opts.onFiles){event.preventDefault();opts.onFiles(files);return true}
        const f=files.find(f=>f.type.startsWith('image/'));if(f&&opts.onImage){opts.onImage(f);return true}return false
      },
      handleDrop(view,event,slice,moved){
        if(moved)return false
        const files=[...(event.dataTransfer?.files||[])]
        if(!files.length)return false
        event.preventDefault()
        if(opts.onFiles){
          const pos=view.posAtCoords({left:event.clientX,top:event.clientY})?.pos??null
          opts.onFiles(files,pos);return true
        }
        if(files[0].type.startsWith('image/'))opts.onImage?.(files[0])
        else toast('请从工具栏的文件附件按钮插入文件')
        return true
      },
      handleClick(view,pos,event){
        const el=event.target.closest('[data-wiki],a')
        if(!el)return false
        event.preventDefault()
        if(el.dataset.wiki)opts.onWiki(el.dataset.wiki,{targetId:el.dataset.wikiTarget,label:el.dataset.wikiLabel,
          from:Number(el.dataset.wikiStart),to:Number(el.dataset.wikiEnd)})
        else if(el.getAttribute('href'))opts.onLink(el.getAttribute('href'))
        return true
      }
    },
    onUpdate:({editor})=>opts.changed(editor),
    onSelectionUpdate:({editor})=>opts.selected(editor),
    onTransaction:({editor,transaction})=>{if(transaction.storedMarksSet)opts.selected(editor)}
  })
}

