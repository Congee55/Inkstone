import {Extension,Mark} from '@tiptap/core'
import {Plugin} from '@tiptap/pm/state'
import {Slice} from '@tiptap/pm/model'
import {Mapping} from '@tiptap/pm/transform'
import {uid,title,toast} from './ui.js'
import {assetVaultId,compactAssets,hasAssetVault} from './asset-store.js'

// Every address is (noteId, blockId), including cells, paragraphs in cells and
// nested folds. Derive IDs only on legacy import. Live edits use random IDs;
// a deleted paragraph's address must not be reused by the next insertion.
const types=['paragraph','heading','table','tableRow','tableCell','tableHeader',
 'codeBlock','foldBlock','foldTitle','image','attachment','taskItem','listItem',
 'blockquote','bulletList','orderedList','taskList','horizontalRule']
const blocks=new Set(types)
const idPattern=/^[a-z0-9][a-z0-9_-]{0,79}$/
const validId=id=>typeof id==='string'&&idPattern.test(id)
export const newBlockId=()=> 'b-'+uid()
const validMark=m=>m?.type==='wikiTarget'&&validId(m.attrs?.targetId)&&typeof m.attrs.label==='string'&&m.attrs.label.length<=140&&!/[\[\]\r\n]/.test(m.attrs.label)
export const wikiTarget=(targetId,label='')=>({type:'wikiTarget',attrs:{targetId,label}})
export const wikiName=name=>String(name).replace(/[\[\]|\r\n]/g,' ').trim().slice(0,140)||'无标题笔记'
export function wikiMatches(text){
 return Array.from(text.matchAll(/\[\[([^\[\]\r\n|]{1,140})(?:\|([^\[\]\r\n]{1,140}))?\]\]/g),m=>({
  key:m[1].trim(),label:(m[2]||'').trim(),from:m.index,to:m.index+m[0].length,raw:m[0]
 })).filter(m=>m.key)
}
function legacyId(noteId,path,salt=0){
 // Stable across clients, locales, object key order, and clock differences.
 const s=noteId+'/'+path+'/'+salt
 let a=2166136261,b=2246822507
 for(let i=0;i<s.length;i++){
  const c=s.charCodeAt(i)
  a=Math.imul(a^c,16777619);b=Math.imul(b^c,3266489909)
 }
 return 'b-'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')
}
export function makeTitleIndex(notes=[]){
 const byId=new Map(),byName=new Map()
 for(const n of notes){
  if(!n||n.trash||!n.id)continue
  const key=title(n)
  byId.set(n.id,n)
  byName.set(key,byName.has(key)?null:n.id)
 }
 return {byId,byName}
}
const indexes=new WeakMap()
export function invalidateTitles(notes){if(notes)indexes.delete(notes)}
export function titlesFor(notes=[]){
 if(notes.byName)return notes
 let old=indexes.get(notes)
 if(!old||old.count!==notes.length){
  old={count:notes.length,...makeTitleIndex(notes)}
  indexes.set(notes,old)
 }
 return old
}
function walk(n,visit,path='0'){
 if(!n)return
 visit(n,path)
 if(Array.isArray(n.content))n.content.forEach((c,i)=>walk(c,visit,path+'_'+i))
}
function bindLegacy(parent,index){
 const children=parent.content||[]
 if(!children.some(n=>n.type==='text'))return
 const text=children.map(n=>n.type==='text'?n.text:'\ufffc').join('')
 if(!text.includes('[['))return
 const matches=wikiMatches(text).filter(m=>index.byName.get(m.key))
 if(!matches.length)return
 let pos=0;const out=[]
 for(const n of children){
  const start=pos
  pos+=n.type==='text'?n.text.length:1
  if(n.type!=='text'||n.marks?.some(m=>['wikiTarget','link','code'].includes(m.type))){out.push(n);continue}
  let cursor=start
  for(const m of matches){
   if(m.from>=pos)break
   if(m.to<=start)continue
   const a=Math.max(m.from,start),b=Math.min(m.to,pos)
   if(cursor<a)out.push({...n,text:n.text.slice(cursor-start,a-start)})
   out.push({...n,text:n.text.slice(a-start,b-start),marks:[...(n.marks||[]),wikiTarget(index.byName.get(m.key),m.label)]})
   cursor=b
  }
  if(cursor===start)out.push(n)
  else if(cursor<pos)out.push({...n,text:n.text.slice(cursor-start)})
 }
 parent.content=out
}
function normalizeDoc(doc,id,index,legacy){
 const used=new Set()
 walk(doc,(n,path)=>{
  if(blocks.has(n.type)){
   n.attrs={...n.attrs}
   let block=n.attrs.blockId
   if(!validId(block)||used.has(block)){
    let attempt=0
    do{block=legacy?legacyId(id,path,attempt++):newBlockId()}while(used.has(block))
    n.attrs.blockId=block
   }
   used.add(block)
  }
  if(index&&['paragraph','heading','foldTitle'].includes(n.type))bindLegacy(n,index)
 })
}
// Memory-only normalization may not cause a write simply by opening a note.
// A user-initiated v2 sync can explicitly commit exactly those old documents.
const upgrades=new WeakMap()
export const needsIdentityCommit=n=>upgrades.has(n)&&upgrades.get(n)===(n.revision||0)
export function normalizeNote(n,notes=[]){
 if(!n?.doc||Number(n.schemaVersion)>2)return n
 const legacy=n.schemaVersion!==2
 if(legacy)upgrades.set(n,n.revision||0)
 const index=titlesFor(notes)
 normalizeDoc(n.doc,n.id,index,legacy)
 if(legacy)for(const v of n.versions||[])if(v.doc)normalizeDoc(v.doc,n.id,index,true)
 n.schemaVersion=2
 return n
}
export function remapDocument(doc,idMap=new Map()){
 const result=structuredClone(doc)
 walk(result,n=>{
  if(blocks.has(n.type)){n.attrs={...n.attrs};n.attrs.blockId=newBlockId();if(n.type==="image"||n.type==="attachment")n.attrs.attachmentUuid=n.attrs.blockId.slice(2)}
  for(const mark of n.marks||[])if(validMark(mark)&&idMap.has(mark.attrs.targetId))mark.attrs.targetId=idMap.get(mark.attrs.targetId)
 })
 return result
}
export function visibleDocument(doc,notes){
 const index=titlesFor(notes)
 // The mark's targetId is the authority; title text is a presentation cache.
 // Never rewrite siblings or invalidate history simply because a note reopened.
 let changed=false
 function view(n){
  if(n.type==='text'){
   const mark=n.marks?.find(validMark)
   if(!mark)return n
   const target=index.byId.get(mark.attrs.targetId),m=wikiMatches(n.text)[0]
   if(!target||!m||m.raw!==n.text)return n
   const label=mark.attrs.label
   const text='[['+wikiName(title(target))+(label?'|'+label:'')+']]'
   if(text!==n.text){changed=true;return {...n,text}}
  }
  if(!n.content)return n
  const content=n.content.map(view)
  return content.some((x,i)=>x!==n.content[i])?{...n,content}:n
 }
 const result=view(doc)
 return changed?result:doc
}
const refs=new WeakMap()
export function linkRefs(doc){
 if(!doc)return {ids:new Set(),names:new Set()}
 let old=refs.get(doc)
 if(old)return old
 const ids=new Set(),names=new Set()
 walk(doc,n=>{
  if(n.type==='text'){
   const mark=n.marks?.find(validMark)
   if(mark)ids.add(mark.attrs.targetId)
  }
  if(['paragraph','heading','foldTitle'].includes(n.type)){
   const text=(n.content||[]).map(c=>c.type==='text'&&!c.marks?.some(validMark)?c.text:'\ufffc').join('')
   for(const m of wikiMatches(text))names.add(m.key)
  }
 })
 old={ids,names}
 refs.set(doc,old)
 return old
}
export function backlinks(notes,target){
 const unique=titlesFor(notes).byName.get(title(target))===target.id
 return notes.filter(n=>{
  if(n.id===target.id||n.trash)return false
  const r=linkRefs(n.doc)
  return r.ids.has(target.id)||unique&&r.names.has(title(target))
 })
}
export function validateWikiMark(m){
 return !!m&&validMark({type:m.type?.name||m.type,attrs:m.attrs})
}
export const WikiTarget=Mark.create({
 name:'wikiTarget',inclusive:false,keepOnSplit:false,exitable:true,
 addAttributes(){return {targetId:{default:'',rendered:false},label:{default:'',rendered:false}}},
 // HTML is not trusted to assert an internal ID. Same-window transfers use
 // the ephemeral opaque token below, never HTML supplied by other software.
 parseHTML:()=>[],
 renderHTML:()=>['span',{'data-ink-wiki':''},0]
})

export function ensureBlockIds(tr,owners=new Map()){
 const ids=new Set(),changes=[]
 tr.doc.descendants((n,pos)=>{
  if(!blocks.has(n.type.name))return
  const id=n.attrs.blockId
  if(!validId(id)||ids.has(id)||(owners.has(id)&&owners.get(id)!==pos)){
   const value=newBlockId()
   changes.push([pos,value]);ids.add(value)
  }else ids.add(id)
 })
 for(const [pos,id] of changes){tr.setNodeAttribute(pos,'blockId',id);const n=tr.doc.nodeAt(pos);if(n?.type.name==='image'||n?.type.name==='attachment')tr.setNodeAttribute(pos,'attachmentUuid',id.slice(2))}
 return tr
}
function retainedOwners(oldState,state,transactions){
 const owners=new Map(),mapping=new Mapping()
 for(const t of transactions)mapping.appendMapping(t.mapping)
 oldState.doc.descendants((node,pos)=>{
  const id=node.attrs.blockId
  if(!id)return
  const mapped=mapping.map(pos,1)
  if(mapped<state.doc.content.size&&state.doc.nodeAt(mapped)?.attrs.blockId===id)owners.set(id,mapped)
 })
 return owners
}
function bindVisibleLinks(tr,getIndex){
 if(!getIndex)return
 const mark=tr.doc.type.schema.marks.wikiTarget
 const ranges=[]
 tr.doc.descendants((node,pos)=>{
  if(!node.isTextblock||node.type.name==='codeBlock'||!node.type.allowsMarkType(mark))return
  const text=node.textBetween(0,node.content.size,'','\ufffc')
  if(!text.includes('[[')&&!node.rangeHasMark(0,node.content.size,mark))return false
  const matches=wikiMatches(text)
  const spans=[]
  node.forEach((child,offset)=>{
   const old=mark.isInSet(child.marks)
   if(old)spans.push({start:offset,end:offset+child.nodeSize,old})
  })
  for(const span of spans){
   if(!matches.some(m=>m.from<=span.start&&m.to>=span.end)){
    ranges.push({from:pos+1+span.start,to:pos+1+span.end,remove:true})
   }
  }
  for(const m of matches){
   const from=pos+1+m.from,to=pos+1+m.to
   let token=spans.find(x=>x.start<=m.from&&x.end>m.from)?.old
   if(token&&spans.some(x=>x.end===m.to&&x.old.eq(token))&&token.attrs.label===m.label)continue
   const id=token?.attrs.targetId||getIndex().byName.get(m.key)
   if(!id)continue
   ranges.push({from,to,mark:mark.create({targetId:id,label:m.label})})
  }
  return false
 })
 for(const {from,to,remove,mark:m} of ranges){
  if(remove)tr.removeMark(from,to,mark)
  else tr.addMark(from,to,m)
 }
}
export const Identity=Extension.create({
 name:'inkIdentity',
 addGlobalAttributes(){return [{types,attributes:{blockId:{default:null,rendered:false,keepOnSplit:false}}},{types:['image','attachment'],attributes:{attachmentUuid:{default:null,rendered:false,keepOnSplit:false}}}]},
 addProseMirrorPlugins(){
  const editor=this.editor
  return [new Plugin({
   appendTransaction(transactions,oldState,state){
    if(!transactions.some(t=>t.docChanged)||!editor.isEditable)return null
    const tr=ensureBlockIds(state.tr,retainedOwners(oldState,state,transactions))
    // The command registry normalizes and verifies its own snapshots.
    if(!transactions.some(t=>t.getMeta('preventUpdate')))bindVisibleLinks(tr,editor.options.inkTitleIndex)
    return tr.docChanged?tr:null
   }
  })]
 }
})

// Only the last real selection in this window and vault may recover note
// identities or attachment references. Async clipboard APIs omit the custom
// type used by Ctrl+C/V. Match the complete HTML and an opaque random nonce
// across the two paths. Never deserialize IDs or assets from external HTML.
let clipboard
const custom='application/x-inkstone-fragment'
export function captureSlice(view,explicitSlice){
 const selection=view.state.selection
 if(!explicitSlice&&selection.empty)return null
 const slice=explicitSlice||selection.content(),data=slice.toJSON()
 if(!data?.content)return null
 const {dom,text}=view.serializeForClipboard(slice)
 const token=uid(),vault=assetVaultId()
 dom.firstElementChild?.setAttribute('data-inkstone-clip',token)
 const html=dom.innerHTML
 return {token,text,html,retain(cut){clipboard={token,vault,data,cut,html}}}
}
export function writeSlice(view,event){
 const data=event.clipboardData
 if(!data||!event.isTrusted)return false
 const payload=captureSlice(view)
 if(!payload)return false
 event.preventDefault()
 data.clearData()
 data.setData('text/html',payload.html)
 data.setData('text/plain',payload.text)
 data.setData(custom,payload.token)
 const cut=event.type==='cut'&&view.editable
 payload.retain(cut)
 if(cut)view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent','cut'))
 return true
}
export function pasteRetained(view,html,token){
 if(!clipboard||view.isDestroyed||!view.editable||clipboard.vault!==assetVaultId())return false
 if(clipboard.token!==token){
  if(!html?.includes('data-inkstone-clip="'+clipboard.token+'"'))return false
  // Chromium wraps HTML from ClipboardItem when delivering a paste event.
  const body=html.trim().replace(/^<html><head><\/head><body>([\s\S]*)<\/body><\/html>$/i,'$1')
  if(body!==clipboard.html)return false
 }
 const json=clipboard.cut?clipboard.data:remapDocument(clipboard.data)
 const data=Slice.fromJSON(view.state.schema,json)
 view.dispatch(view.state.tr.replaceSelection(data).scrollIntoView().setMeta('uiEvent','paste').setMeta('paste',true))
 clipboard.cut=false
 return true
}
export function pasteSlice(view,event,slice){
 const data=event.clipboardData
 if(data&&pasteRetained(view,data.getData('text/html'),data.getData(custom)))return true
 if(!hasAssetVault()||!slice?.content?.size||event.clipboardData?.files?.length)return false
 let image=false
 slice.content.descendants(n=>{if(n.type.name==='image'&&n.attrs.src)image=true})
 if(!image)return false
 const initial=view.state.doc,selection=view.state.selection
 compactAssets(slice.toJSON()).then(json=>{
  if(view.isDestroyed||view.state.doc!==initial||!view.state.selection.eq(selection))throw Error('位置已变化，请重新粘贴')
  view.dispatch(view.state.tr.replaceSelection(Slice.fromJSON(view.state.schema,json)).scrollIntoView().setMeta('uiEvent','paste').setMeta('paste',true))
 }).catch(e=>toast('粘贴图片失败：'+e.message,true))
 return true
}
