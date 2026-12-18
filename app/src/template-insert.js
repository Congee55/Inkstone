import {Fragment} from '@tiptap/pm/model'
import {Selection} from '@tiptap/pm/state'
import {closeHistory} from '@tiptap/pm/history'
import {remapDocument,newBlockId} from './doc-identity.js'

export function templateSelectionEnd(editor){
 const {state,view}=editor
 const selection=view.dom.ownerDocument.getSelection()
 if(selection?.rangeCount){
  const r=selection.getRangeAt(0)
  if(view.dom.contains(r.endContainer)){
   try{
    const pos=view.posAtDOM(r.endContainer,r.endOffset)
    if(Number.isInteger(pos)&&pos>=0&&pos<=state.doc.content.size)return pos
   }catch{}
  }
 }
 return state.selection.to
}

// Never let replaceRange fit the template by silently discarding surrounding
// nodes. Explicitly split the textblock at the retained caret / selection end,
// preserving the old block id, all marks and both sides of the selected text.
export function insertTemplateBlocks(editor,snapshot,template){
 if(!editor?.isEditable||editor.isDestroyed||editor.state.doc!==snapshot.doc||editor.view.composing)return false
 const {doc,end}=snapshot
 if(!Number.isInteger(end)||end<0||end>doc.content.size)return false
 const $end=doc.resolve(end),block=$end.parent
 const nodes=remapDocument(template).content.map(n=>editor.schema.nodeFromJSON(n))
 if(!nodes.length)return false
 let from=end,to=end,at=end
 if(block.isTextblock){
  if(!['paragraph','heading'].includes(block.type.name))return false
  const offset=$end.parentOffset
  from=$end.before();to=$end.after();at=from
  if(offset>0){
   const before=block.cut(0,offset)
   nodes.unshift(before);at+=before.nodeSize
  }
  if(offset<block.content.size){
   const tail=block.cut(offset)
   nodes.push(offset?block.type.create({...block.attrs,blockId:newBlockId()},tail.content,block.marks):tail)
  }
 }else if(!$end.parent.canReplace($end.index(),$end.index(),Fragment.fromArray(nodes)))return false
 const content=Fragment.fromArray(nodes)
 const start=doc.resolve(from),finish=doc.resolve(to)
 if(!start.sameParent(finish)||!start.parent.canReplace(start.index(),finish.index(),content))return false
 const tr=closeHistory(editor.state.tr.replaceWith(from,to,content))
 tr.doc.check()
 tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at+1,tr.doc.content.size))))
 editor.view.dispatch(tr.scrollIntoView())
 editor.view.dispatch(closeHistory(editor.state.tr))
 editor.view.focus()
 return true
}
