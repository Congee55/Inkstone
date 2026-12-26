import {newBlockId} from './doc-identity.js'
import {Fragment} from '@tiptap/pm/model'
import {NodeSelection,Selection} from '@tiptap/pm/state'
import {toast} from './ui.js'

// Opening a long note and scrolling without clicking in it leaves the editor's
// initial caret at the top. Never use that invisible, unfocused caret by default.
function visibleSelection(editor,selection){
 const {view,state:{doc}}=editor,paper=view.dom.closest('#paper')
 if(!paper||view.hasFocus()||!selection.empty)return selection
 const box=paper.getBoundingClientRect()
 try{
  const caret=view.coordsAtPos(selection.head)
  if(caret.bottom>box.top&&caret.top<box.bottom)return selection
  if(paper.scrollTop+paper.clientHeight>=paper.scrollHeight-3)return Selection.atEnd(doc)
  const page=view.dom.getBoundingClientRect()
  const pos=view.posAtCoords({left:page.left+Math.min(60,page.width/3),top:box.top+box.height*.48})?.pos
  if(Number.isInteger(pos))return Selection.near(doc.resolve(pos))
 }catch{/* A missing DOM coordinate is not a reason to discard the file. */}
 return selection
}
export function rememberAssetPlacement(editor,position=null,{visible=false}={}){
 if(!editor?.isEditable||editor.isDestroyed)return null
 const {doc,selection}=editor.state
 const target=Number.isInteger(position)&&position>=0&&position<=doc.content.size?
   Selection.near(doc.resolve(position)):visible?visibleSelection(editor,selection):selection
 return {editor,doc,selection:target}
}

// ProseMirror's scrollIntoView alone can be skipped when the file chooser had
// focus. Keep the actual inserted block visible, even after an image is laid out.
function revealAsset(editor,point){
 const {view}=editor,block=view.nodeDOM(point),paper=view.dom.closest('#paper')
 if(!block?.isConnected||!paper)return
 const align=()=>{
  if(editor.isDestroyed||!block.isConnected||!paper.isConnected)return
  const r=block.getBoundingClientRect(),box=paper.getBoundingClientRect()
  if(r.top<box.top+4||r.bottom>box.bottom-4){
   const inset=Math.max(8,Math.min(72,(box.height-r.height)/2))
   paper.scrollTop+=r.top-box.top-inset
  }
 }
 align()
 const img=block.querySelector('img')
 if(img&&(!img.complete||!img.getAttribute('src')))img.addEventListener('load',align,{once:true})
 requestAnimationFrame(align)
}

// File dialogs and decoding can outlive a selection. Add an asset block after
// the containing paragraph/block, never over the original text or table cells.
export function placeAssetNodes(editor, jsonNodes, retained){
 if(!editor?.isEditable||editor.isDestroyed||retained&&retained.editor!==editor)return false
 const {state,view}=editor
 if(retained&&retained.doc!==state.doc)throw Error('正文在读取文件时已改变，请重新选择插入位置。')
 const selected=retained?.selection||state.selection
 const nodes=jsonNodes.map(raw=>{const blockId=raw.attrs.blockId||newBlockId();return state.schema.nodeFromJSON({...raw,attrs:{...raw.attrs,blockId,...(["image","attachment"].includes(raw.type)?{attachmentUuid:raw.attrs.attachmentUuid||blockId.slice(2)}:{})}})})
 if(!nodes.length||nodes.some(n=>!n.isBlock))return false
 nodes.forEach(n=>n.check())
 const fragment=Fragment.fromArray(nodes)
 const root=state.doc
 let point=null
 const end=selected.$to
 if(selected instanceof NodeSelection||end.depth===0){
  const i=end.index()
  if(end.parent.canReplace(i,i,fragment))point=selected.to
 }
 if(point===null){
  let depth=end.depth
  for(let d=1;d<=end.depth;d++){
   const n=end.node(d)
   if(n.type.name==='table'||n.type.name==='foldBlock'&&n.attrs.collapsed){depth=d;break}
  }
  for(let d=depth;d>0;d--){
   const parent=end.node(d-1),idx=end.index(d-1)+1
   if(parent.canReplace(idx,idx,fragment)){point=end.after(d);break}
  }
 }
 if(point===null){
  if(!root.canReplace(root.childCount,root.childCount,fragment))return false
  point=root.content.size
 }
 const tr=state.tr.insert(point,fragment)
 if(tr.doc.eq(root))return false
 tr.setSelection(NodeSelection.create(tr.doc,point))
 view.dispatch(tr.scrollIntoView())
 if(editor.isDestroyed||!editor.state.doc.nodeAt(point)?.eq(nodes[0]))return false
 view.focus()
 revealAsset(editor,point)
 if(!document.querySelector('#save-state.failed')){
  const first=nodes[0]
  const name=Array.from(first.attrs.alt||first.attrs.name||'未命名')
  const short=name.length>34?name.slice(0,21).join('')+'…'+name.slice(-10).join(''):name.join('')
  const what=first.type.name==='image'?'图片：'+short:nodes.length>1?nodes.length+' 个附件':'附件：'+short
  toast('已插入'+what)
 }
 return true
}
