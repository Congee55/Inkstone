import {wikiName} from './doc-identity.js'
// Use UTF-16 offsets matching ProseMirror and JavaScript. A replacement
// is permitted within one text run, never through a mark or embedded object.
const editable = new Set(['paragraph','heading','foldTitle'])
export const noteRevision=n=>Number.isSafeInteger(n.revision)&&n.revision>0?n.revision:n.updated
const badSplit=(s,i)=>i>0&&i<s.length&&s.charCodeAt(i)>=0xDC00&&s.charCodeAt(i)<=0xDFFF&&s.charCodeAt(i-1)>=0xD800&&s.charCodeAt(i-1)<=0xDBFF
export function noteBlocks(n,offset=0,limit=12){
 const items=[],visited=new Set()
 let total=0
 function walk(v){
  if(!v||!Array.isArray(v.content))return
  const id=v.attrs?.blockId
  if(id&&!visited.has(id)&&editable.has(v.type)){
   visited.add(id)
   if(total>=offset&&items.length<limit){
    let start=0,truncated=false
    const runs=[]
    for(const atom of v.content){
     if(start>=4000||runs.length>=64){truncated=true;break}
     if(atom.type!=='text'){start++;continue}
     const text=atom.text||''
     let length=Math.min(4000-start,text.length)
     // A long single text node still has a readable prefix. Never cut an
     // emoji in half or shift the UTF-16 offsets used by the write guard.
     if(badSplit(text,length))length--
     if(length)runs.push({start,end:start+length,text:text.slice(0,length)})
     if(length<text.length){truncated=true;break}
     start+=length
    }
    items.push({blockId:id,type:v.type,runs,truncated})
   }
   total++
  }
  for(const child of v.content)walk(child)
 }
 walk(n.doc)
 return {id:n.id,revision:noteRevision(n),items,nextOffset:offset+limit<total?offset+limit:null,offsetUnit:'UTF-16'}
}
export function replaceBlockText(ed,n,args){
 if(!ed.isEditable||n.id!==args.id||noteRevision(n)!==args.expectedRevision)throw Error('笔记修订已变化或不可编辑；请重新读取。')
 const {start,end,expectedText,replacement}=args
 if(start>=end||expectedText.length!==end-start||/[\r\n\u0000]/.test(replacement)||!replacement.trim()||replacement===expectedText)throw Error('请选择一段可编辑的单行文字并提供非空改写。')
 let hits=[]
 const {doc,schema,tr}=ed.state
 doc.descendants((node,pos)=>{
  if(node.attrs.blockId!==args.blockId||!editable.has(node.type.name))return
  hits.push([node,pos]);return false
 })
 if(hits.length!==1)throw Error('找不到唯一可编辑的块，未写入。')
 const [block,pos]=hits[0]
 let replacementRange
 block.forEach((leaf,i)=>{
  const text=leaf.text
  if(!leaf.isText||start<i||end>i+text.length)return
  const from=start-i,to=end-i
  if(text.slice(from,to)===expectedText&&!badSplit(text,from)&&!badSplit(text,to)&&!leaf.marks.some(m=>['code','wikiTarget'].includes(m.type.name))){
   replacementRange=[leaf,pos+1+start,pos+1+end]
  }
 })
 if(!replacementRange)throw Error('目标文字已改变，或跨越不同格式、代码、双链或附件。请分段读取后重试。')
 const [leaf,from,to]=replacementRange
 tr.replaceWith(from,to,schema.text(replacement,leaf.marks))
 tr.doc.check()
 return {tr,doc:tr.doc.toJSON(),before:expectedText,after:replacement}
}
export function linkedReferences(doc){
 const ids=new Set(),missingTitles=new Set()
 function collect(n){
  if(n.type==='text'){
   const m=n.marks?.find(x=>x.type==='wikiTarget'&&x.attrs?.targetId)
   if(m)ids.add(m.attrs.targetId)
   else for(const match of (n.text||'').matchAll(/\[\[([^\[\]\n\r]{1,140})\]\]/g))missingTitles.add(match[1].split('|',1)[0].trim())
  }
  for(const child of n.content||[])collect(child)
 }
 collect(doc)
 return {ids,missingTitles}
}
export function linkParagraph(n,title){
 const safe=wikiName(title)
 return {type:'paragraph',content:[{type:'text',text:'[['+safe+']]',marks:[{type:'wikiTarget',attrs:{targetId:n.id,label:''}}]}]}
}
