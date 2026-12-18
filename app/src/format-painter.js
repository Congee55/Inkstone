import {AllSelection,TextSelection} from '@tiptap/pm/state'
import {CellSelection} from '@tiptap/pm/tables'
import {closeHistory} from '@tiptap/pm/history'
import {toast,closePop} from './ui.js'

// The brush carries marks, not a slice of the document. Never copy a link,
// target ID, block type, task state, attachment, code, or any text itself.
const paintable=new Set(['textStyle','bold','italic','underline','strike','subscript','superscript'])
function visitText(state,visit){
  const {doc,selection}=state
  if(selection.empty||!(selection instanceof TextSelection||selection instanceof AllSelection||selection instanceof CellSelection))return
  for(const {$from,$to} of selection.ranges){
    let done=false
    doc.nodesBetween($from.pos,$to.pos,(node,pos,parent)=>{
      if(done||node.type.spec.code||node.isAtom&&!node.isText)return false
      if(!node.isText||node.marks.some(m=>m.type.spec.code))return
      const from=Math.max(pos,$from.pos),to=Math.min(pos+node.nodeSize,$to.pos)
      if(from<to)done=visit(node,from,to,parent)===true
    })
    if(done)return
  }
}
function copyFormat(state){
  let styles
  visitText(state,(node,from,to)=>{
    if(!state.doc.textBetween(from,to).trim())return
    styles=node.marks.filter(mark=>paintable.has(mark.type.name))
    return true
  })
  // An empty array is valid: copying normal text clears visual styling.
  return styles
}
function paint(ed,styles){
  const {state,view}=ed,tr=state.tr
  let eligible=false
  visitText(state,(node,from,to,parent)=>{
    const kept=node.marks.filter(mark=>!paintable.has(mark.type.name))
    const allowed=styles.filter(mark=>parent.type.allowsMarkType(mark.type)&&
      kept.every(k=>!k.type.excludes(mark.type)&&!mark.type.excludes(k.type)))
    if(styles.length&&!allowed.length)return
    eligible=true
    for(const mark of node.marks){
      if(paintable.has(mark.type.name)&&!mark.isInSet(allowed))tr.removeMark(from,to,mark)
    }
    for(const mark of allowed)if(!mark.isInSet(node.marks))tr.addMark(from,to,mark)
  })
  if(!eligible){toast('请选择可设置格式的正文，或按 Esc 取消');return false}
  if(tr.docChanged&&!tr.doc.eq(state.doc)){
    // One selection, one history event; don't coalesce with adjacent typing.
    view.dispatch(closeHistory(tr))
    toast('已应用文字格式 · Ctrl + Z 撤销')
  }else toast('选区格式已一致')
  return true
}

export function setupFormatPainter({getEditor,bar,context}){
  const button=bar.querySelector('[data-tool=formatPainter]')
  let source=null,pointer=null,frame=0
  function sync(ed=getEditor()){
    if(!source)return
    if(ed!==source.editor||ed.isDestroyed||!ed.isEditable||ed.state.doc!==source.doc)cancel()
    else context.dismiss()
  }
  function setActive(active){
    button.classList.toggle('active',active)
    button.setAttribute('aria-pressed',String(active))
    bar.querySelector('[data-tool=insert]').classList.toggle('brush-in-more',active&&button.hidden)
  }
  function cancel(){
    if(!source)return
    cancelAnimationFrame(frame);frame=0
    source.dom.classList.remove('ink-painting')
    source=null;pointer=null;setActive(false)
  }
  function toggle(){
    if(source){cancel();toast('已取消格式刷');return}
    const ed=getEditor()
    if(!ed?.isEditable||ed.isDestroyed||ed.view.composing)return
    const styles=copyFormat(ed.state)
    if(!styles){toast('请先选中要复制格式的文字');return}
    closePop();context.dismiss()
    source={editor:ed,doc:ed.state.doc,selection:ed.state.selection,dom:ed.view.dom,styles}
    setActive(true)
    source.dom.classList.add('ink-painting')
    ed.view.focus()
    toast('已复制文字格式，拖选目标文字或选中后按 Enter · Esc 取消')
  }
  function applyAfterSelection(explicit=false){
    const captured=source
    cancelAnimationFrame(frame)
    // Wait until the browser has committed the final selection, never paint
    // the transient ranges reported on each intermediate pointermove.
    frame=requestAnimationFrame(()=>{
      frame=0
      const ed=getEditor()
      sync(ed)
      if(!source||captured!==source||ed.view.composing||!ed.view.hasFocus())return
      if(ed.state.selection.empty||ed.state.selection.eq(source.selection)){
        if(explicit)toast('请重新选择要套用格式的文字，或按 Esc 取消')
        return
      }
      if(paint(ed,source.styles)){cancel();context.dismiss()}
    })
  }
  const isField=el=>el.closest?.('button,input,textarea,select,[contenteditable=false]')
  document.addEventListener('focusin',e=>{
    if(!source||e.target.closest('[data-act=formatPainter],#toolbar [data-act=insert]'))return
    if(!source.dom.contains(e.target)||isField(e.target))cancel()
  },true)
  document.addEventListener('pointerdown',e=>{
    if(!source)return
    if(e.target.closest('[data-act=formatPainter],#toolbar [data-act=insert]'))return
    if(e.button!==0||!source.dom.contains(e.target)||isField(e.target)){cancel();return}
    pointer=e.pointerId
  },true)
  document.addEventListener('pointerup',e=>{
    if(!source||pointer!==e.pointerId)return
    pointer=null;applyAfterSelection()
  },true)
  document.addEventListener('pointercancel',e=>{if(pointer===e.pointerId)cancel()},true)
  document.addEventListener('keydown',e=>{
    if(e.isComposing)return
    if(source&&e.key==='Escape'){
      e.preventDefault();e.stopPropagation();cancel();context.dismiss();toast('已取消格式刷');return
    }
    if(e.defaultPrevented||!e.target.closest?.('#editor .ProseMirror')||isField(e.target))return
    if((e.ctrlKey||e.metaKey)&&e.altKey&&!e.shiftKey&&e.code==='KeyP'){
      e.preventDefault();e.stopPropagation();toggle();return
    }
    if(!source)return
    if(e.key==='Enter'){
      e.preventDefault();e.stopPropagation();applyAfterSelection(true)
    }else if(e.key==='Tab'||e.key==='ContextMenu')cancel()
  },true)
  window.addEventListener('blur',cancel)
  return {toggle,sync}
}
