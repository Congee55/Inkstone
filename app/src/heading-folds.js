import {Extension} from '@tiptap/core'
import {Plugin,PluginKey,TextSelection} from '@tiptap/pm/state'
import {Decoration,DecorationSet} from '@tiptap/pm/view'
import {icon} from './ui.js'

const key=new PluginKey('ink-heading-sections')
const memo=new WeakMap(),emptyBranches=new WeakSet()
const level=n=>Number.isInteger(n)&&n>=1&&n<=6?n:6
export function headingPrefs(s={}){
  return {enabled:s.headingFolding!==false,foldDepth:level(s.headingFoldDepth),outlineDepth:level(s.outlineDepth)}
}
export function headingIndex(doc){
  if(memo.has(doc))return memo.get(doc)
  const items=[]
  function walk(parent,start){
    if(emptyBranches.has(parent))return
    const before=items.length,stack=[]
    parent.forEach((node,offset)=>{
      const at=start+offset
      if(node.type.name==='heading'){
        const depth=level(node.attrs.level)
        while(stack.length&&stack.at(-1).level>=depth)stack.pop().to=at
        const e={node,id:node.attrs.blockId||'p'+at,pos:at,level:depth,from:at+node.nodeSize,to:0}
        items.push(e);stack.push(e)
      }else if(!node.isLeaf&&!node.isTextblock)walk(node,at+1)
    })
    const end=start+parent.content.size
    while(stack.length)stack.pop().to=end
    if(items.length===before)emptyBranches.add(parent)
  }
  walk(doc,0)
  memo.set(doc,items)
  return items
}
const canFold=(e,prefs)=>prefs.enabled&&e.level<=prefs.foldDepth&&e.from<e.to
const foldingAt=(state,pos)=>state.closed.filter(e=>e.from<=pos&&pos<e.to)

function decorate(doc,prefs,folds){
  if(!prefs.enabled)return {doc,prefs,folds,closed:[],decorations:DecorationSet.empty}
  const items=headingIndex(doc).filter(e=>canFold(e,prefs))
  const closed=items.filter(e=>folds.has(e.id)),decos=[]
  const toggle=(view,id)=>{if(!view.isDestroyed)setHeadingFold(view,id)}
  for(const e of items){
    const shut=folds.has(e.id)
    const label=e.node.textContent.trim()||'未命名标题'
    // The widget has its own accessible name; don't fold it into the heading's.
    decos.push(Decoration.node(e.pos,e.from,{class:'ink-heading-foldable'+(shut?' ink-heading-folded':''),'aria-label':label}))
    decos.push(Decoration.widget(e.pos+1,view=>{
      const b=document.createElement('button')
      b.type='button';b.className='ink-heading-toggle'
      b.dataset.inkHint=(shut?'展开':'折叠')+'标题区段'
      b.setAttribute('aria-label',b.dataset.inkHint+'：'+label.slice(0,100))
      b.setAttribute('aria-expanded',String(!shut))
      b.contentEditable='false';b.innerHTML=icon(shut?'ChevronRight':'ChevronDown',15)
      b.onmousedown=ev=>ev.preventDefault()
      b.onclick=()=>toggle(view,e.id)
      return b
    },{side:-1,key:e.id+':'+shut+':'+e.node.textContent.slice(0,100),stopEvent:()=>true}))
  }
  // These intervals are sibling-section boundaries. Where nested headings
  // overlap, cover the outer range once and retain the inner folded state.
  let covered=-1
  for(const e of closed){
    if(e.from<covered)continue
    covered=e.to
    doc.nodesBetween(e.from,e.to,(node,pos)=>{
      if(pos>=e.from&&pos+node.nodeSize<=e.to){
        decos.push(Decoration.node(pos,pos+node.nodeSize,{class:'ink-heading-hidden'}))
        return false
      }
    })
  }
  return {doc,prefs,folds,closed,decorations:DecorationSet.create(doc,decos)}
}
export function visibleHeadingState(editor,e){
  const state=key.getState(editor.state)
  const can=state&&canFold(e,state.prefs)
  return {can:Boolean(can),closed:Boolean(can&&state.folds.has(e.id))}
}
export function refreshHeadingFolds(editor){
  if(!editor||editor.isDestroyed||!key.getState(editor.state))return
  const before=key.getState(editor.state).prefs,after=editor.options.inkHeadingPrefs()
  if(before.enabled!==after.enabled||before.foldDepth!==after.foldDepth)
    editor.view.dispatch(editor.state.tr.setMeta(key,{prefs:after}).setMeta('addToHistory',false))
}
function foldTransaction(state,action){
  return state.tr.setMeta(key,action).setMeta('addToHistory',false)
}
function moveSelection(tr,entry){
  return tr.setSelection(TextSelection.create(tr.doc,entry.from-1))
}
function setHeadingFold(view,id){
  const state=view.state,current=key.getState(state)
  const e=headingIndex(state.doc).find(x=>x.id===id)
  if(!e||!canFold(e,current.prefs))return
  const collapse=!current.folds.has(e.id),{from,to}=state.selection
  const tr=foldTransaction(state,{toggle:id})
  if(collapse&&to>=e.from&&from<e.to)moveSelection(tr,e)
  view.dispatch(tr)
}
export function changeHeadingFold(editor,id){setHeadingFold(editor.view,id)}
export function collapseHeadings(editor){
  const {state,view}=editor,current=key.getState(state)
  if(!current?.prefs.enabled)return
  const entries=headingIndex(state.doc).filter(e=>canFold(e,current.prefs))
  if(!entries.length)return
  // Collapse all visible levels in one local transaction. Move the caret to
  // the outermost affected heading so selection recovery cannot reopen it.
  const tr=foldTransaction(state,{add:entries.map(e=>e.id)})
  const {from,to}=state.selection
  const enclosing=entries.find(e=>to>=e.from&&from<e.to)
  if(enclosing)moveSelection(tr,enclosing)
  view.dispatch(tr)
}
export function unfoldHeadings(editor){
  const state=key.getState(editor.state)
  if(state?.closed.length)editor.view.dispatch(foldTransaction(editor.state,{all:'open'}))
}
export function unfoldHeadingAt(editor,pos){
  const state=key.getState(editor.state)
  if(!state?.closed.length)return
  const entries=foldingAt(state,pos)
  if(entries.length)editor.view.dispatch(foldTransaction(editor.state,{remove:entries.map(e=>e.id)}))
}
function expandAhead(editor,dir){
  const {state,view}=editor,data=key.getState(state),sol=state.selection
  if(!data?.closed.length||!sol.empty||!(sol instanceof TextSelection))return false
  const p=sol.$head
  // At a block boundary, unsuppress the next/previous section before deleting
  // or merging text the user cannot see. The second key press acts normally.
  if(dir>0?p.parentOffset!==p.parent.content.size:p.parentOffset!==0)return false
  for(let d=p.depth;d>0;d--){
    const x=dir>0?p.after(d):p.before(d)-1
    const hidden=foldingAt(data,x)
    if(hidden.length){view.dispatch(foldTransaction(state,{remove:hidden.map(e=>e.id)}));return true}
    const parent=p.node(d-1),i=p.index(d-1)
    if(dir>0?i!==parent.childCount-1:i!==0)break
  }
  return false
}
export const HeadingFolds=Extension.create({
  name:'inkHeadingSections',priority:1200,
  addKeyboardShortcuts(){
    return {Backspace:()=>expandAhead(this.editor,-1),Delete:()=>expandAhead(this.editor,1)}
  },
  addProseMirrorPlugins(){
    const opts=this.editor.options,session=opts.inkHeadingSession
    if(!session)return []
    return [new Plugin({
      key,
      state:{
        init(_,state){return decorate(state.doc,opts.inkHeadingPrefs(),session.folds)},
        apply(tr,prev){
          const op=tr.getMeta(key)
          if(!tr.docChanged&&!op)return prev
          let folds=prev.folds
          if(op?.toggle||op?.remove||op?.add||op?.all){
            folds=new Set(folds)
            if(op.all==='open')folds.clear()
            for(const id of op.add||[])folds.add(id)
            if(op.toggle)folds.has(op.toggle)?folds.delete(op.toggle):folds.add(op.toggle)
            for(const id of op.remove||[])folds.delete(id)
            session.folds=folds
          }
          return decorate(tr.doc,op?.prefs||prev.prefs,folds)
        }
      },
      props:{decorations:s=>key.getState(s).decorations},
      appendTransaction(trs,_,state){
        const data=key.getState(state)
        if(!data.closed.length||!trs.some(tr=>tr.selectionSet||tr.docChanged||tr.getMeta(key)?.prefs))return null
        // Keyboard cursor movement, undo, and app navigation may enter a
        // hidden section. Reveal just its enclosing headings on demand.
        const hidden=[...foldingAt(data,state.selection.head),...foldingAt(data,state.selection.anchor)]
        return hidden.length?foldTransaction(state,{remove:hidden.map(e=>e.id)}):null
      }
    })]
  }
})
