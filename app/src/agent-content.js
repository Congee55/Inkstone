import {readAsset} from './asset-store.js'
import {marked} from 'marked'
import {checkedDoc,cleanHTML,parseHTML} from './editor.js'
import {validLanguage} from './editor-nodes.js'
import {attachmentValid} from './attachment.js'
import {previewOffice,previewText,docExtensions,textExtensions} from './attachment-previews.js'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {esc} from './ui.js'

export function nonempty(value){
 if(!value?.trim())throw Error('需要非空内容。')
 return value.trim()
}
export function singleLine(value){
 if(/[\n\r\t]/.test(value))throw Error('名称中不能包含控制符或换行。')
 return nonempty(value)
}
export function cleanTags(tags){
 const safe=[...new Set(tags.map(x=>singleLine(x).replace(/^#/,'').trim()))]
 if(safe.length>20||safe.some(s=>!s||s.length>30||/[\s，,#]/.test(s)))throw Error('标签不能为空或带逗号，最多 20 个标签，每个最多 30 字。')
 return safe
}
const inline=(text,marks=[])=>text?[{type:'text',text,marks}]:[]
export const paragraph=(text='')=>({type:'paragraph',content:inline(text)})
export const paragraphs=text=>text.replace(/\r\n?/g,'\n').split('\n').map(s=>paragraph(s))
export const todo=text=>({type:'taskList',content:[{type:'taskItem',attrs:{checked:false},content:[paragraph(nonempty(text))]}]})
export function tableBlock(rows,header=true){
 if(!rows.length||!rows[0]?.length||rows.some(row=>row.length!==rows[0].length))throw Error('表格每行列数必须相同。')
 if(rows.flat().join('').length>36000)throw Error('请减少单次插入表格的内容。')
 return {type:'table',content:rows.map((row,index)=>({type:'tableRow',content:row.map(text=>({
  type:header&&!index?'tableHeader':'tableCell',content:[paragraph(text)]
 }))}))}
}
export function codeBlock({text,language,title=''}){
 if(language&&!validLanguage(language))throw Error('代码语言格式无效。')
 return {type:'codeBlock',attrs:{title:title?singleLine(title):'',language:language||null,wrap:false,collapsed:false},content:inline(text)}
}
export function asDocument(blocks){
 const content=[...blocks]
 if(!content.length||content.at(-1)?.type!=='paragraph')content.push(paragraph())
 return checkedDoc({type:'doc',content})
}
export function appendBlocks(n,blocks){
 const content=n.doc.content||[]
 const soleEmpty=content.length===1&&content[0].type==='paragraph'&&!content[0].content?.length
 return asDocument([...(soleEmpty?[]:content),...blocks])
}
export function markdownBlocks(text){
 // Treat raw HTML and images as inert. The import sanitizer is a second
 // boundary; no remote resource is fetched and no HTML is used as a command.
 const renderer=new marked.Renderer()
 renderer.html=token=>esc(token.text)
 renderer.image=token=>esc('[图片：'+(token.text||'未导入')+']')
 const html=marked.parse(text,{gfm:true,breaks:true,renderer,async:false})
 return checkedDoc(parseHTML(cleanHTML(html))).content||[]
}
export function walk(node,fn,path=[]){
 fn(node,path)
 node.content?.forEach((child,i)=>walk(child,fn,[...path,i]))
}
export function tasksOf(note,textOfNode){
 const items=[]
 walk(note.doc,(n,path)=>{
  if(n.type==='taskItem')items.push({index:items.length,path,text:textOfNode(n.content?.[0]).slice(0,800),done:n.attrs?.checked===true})
 })
 return items
}
export function checkedTask(note,item,done){
 const next=structuredClone(note.doc)
 let node=next
 for(const i of item.path)node=node.content[i]
 node.attrs={...node.attrs,checked:done}
 return checkedDoc(next)
}
export function selectionInfo(ed,clip){
 if(!clip||clip.ranges||!Number.isInteger(clip.from)||!Number.isInteger(clip.to)||
    clip.from<0||clip.to<=clip.from||clip.to>ed.state.doc.content.size||
    ed.state.doc.textBetween(clip.from,clip.to,'\n')!==clip.text)
  throw Error('未获得有效单段选文，请重新选择。')
 const runs=[]
 ed.state.doc.nodesBetween(clip.from,clip.to,(node,pos,parent)=>{
  if(!node.isText||parent?.type.spec.code||node.marks.some(m=>m.type.name==='code'))return
  const from=Math.max(clip.from,pos),to=Math.min(clip.to,pos+node.nodeSize)
  if(from<to)runs.push({id:runs.length,text:node.text.slice(from-pos,to-pos),from,to,marks:node.marks,parent})
 })
 return runs
}
export function transactionFor(ed,clip,kind,args){
 if(!ed.isEditable)throw Error('当前为阅读模式，请切换到编辑后再试。')
 const {schema,tr,selection}=ed.state
 let before='',after=''
 if(kind==='insert_text'||kind==='insert_link'){
  if(!selection.empty||!selection.$from.parent.inlineContent)throw Error('请先将光标置于正文的插入位置，不要选择已有内容。')
  const pos=selection.from
  if(kind==='insert_link'){
   let url
   try{url=new URL(args.url)}catch{}
   if(!url||!['http:','https:'].includes(url.protocol)||url.username||url.password||!selection.$from.parent.type.allowsMarkType(schema.marks.link))throw Error('仅支持无凭证的 HTTP(S) 链接和允许链接的插入位置。')
   tr.insert(pos,schema.text(args.text||url.href,[schema.marks.link.create({href:url.href})]))
   after=(args.text||url.href)+' → '+url.href
  }else{
   nonempty(args.text)
   if(/[\r\n]/.test(args.text))throw Error('光标插入仅支持单行；多段请使用 append_note。')
   tr.insertText(args.text,pos);after=args.text
  }
  before='插入位置：'+pos
 }else{
  const runs=selectionInfo(ed,clip)
  if(!runs.length||runs.length>256||clip.text.length>24000)throw Error('选区需要包含可编辑的普通文字，且不超过 24,000 字和 256 个格式分段。')
  before=clip.text
  if(kind==='replace_selection'){
   if((args.text!=null)===(args.changes!=null))throw Error('请给出 text 或 changes 之一。')
   if(args.text!=null&&runs.length!==1)throw Error('选区含多个富文本片段。请调用 get_selection，按返回的片段 id 使用 changes 逐项替换。')
   const changes=args.changes||[{id:0,text:args.text}]
   if(new Set(changes.map(c=>c.id)).size!==changes.length||changes.some(c=>!runs[c.id])||changes.reduce((n,c)=>n+c.text.length,0)>36000)throw Error('选区片段编号或改写长度无效。')
   for(const {id,text} of [...changes].sort((a,b)=>b.id-a.id)){
    const r=runs[id],parts=[]
    if(r.marks.some(mark=>mark.type.name==='wikiTarget'))throw Error('不能直接改写双向链接的文字。请只选择链接以外的正文。')
    nonempty(text)
    for(const [i,line] of text.replace(/\r\n?/g,'\n').split('\n').entries()){
     if(i)parts.push(schema.nodes.hardBreak.create())
     if(line)parts.push(schema.text(line,r.marks))
    }
    tr.replaceWith(r.from,r.to,parts)
   }
   after=tr.doc.textBetween(clip.from,tr.mapping.map(clip.to),'\n','\n')
  }else{
   const styles={}
   if(args.size!=null)styles.fontSize=args.size+'px'
   for(const key of ['color','backgroundColor'])if(args[key]!=null){
    if(!/^#[a-f0-9]{6}$/i.test(args[key]))throw Error('请使用六位十六进制颜色。')
    styles[key]=args[key]
   }
   for(const {marks,from,to,parent} of runs){
    if(Object.keys(styles).length&&parent.type.allowsMarkType(schema.marks.textStyle)){
     const old=schema.marks.textStyle.isInSet(marks)
     tr.addMark(from,to,schema.marks.textStyle.create({...old?.attrs,...styles}))
    }
    for(const key of ['bold','italic','underline','strike'])if(args[key]!=null&&parent.type.allowsMarkType(schema.marks[key])){
     if(args[key])tr.addMark(from,to,schema.marks[key].create())
     else tr.removeMark(from,to,schema.marks[key])
    }
   }
   after=clip.text+'\n应用格式：'+JSON.stringify(args)
  }
 }
 tr.doc.check()
 if(!tr.docChanged||tr.doc.eq(ed.state.doc))throw Error('没有可应用的变化。')
 return {tr,before,after,doc:tr.doc.toJSON()}
}

export function attachmentsOf(note){
 const items=[]
 walk(note.doc,n=>{
  if(!['attachment','image'].includes(n.type))return
  const a=n.attrs||{},file=n.type==='attachment'
  items.push({index:items.length,type:n.type,name:file?a.name:a.alt||'图片',size:file?a.size:undefined,
   mime:file?a.mime:undefined,attrs:a})
 })
 return items
}
function inertText(root){
 const parts=[]
 function visit(node){
  if(node.nodeType===3){parts.push(node.data);return}
  for(const child of node.childNodes)visit(child)
  if(['TD','TH'].includes(node.nodeName))parts.push('\t')
  else if(['TR','P','DIV','PRE','LI','BR','H1','H2','H3','H4','H5','H6'].includes(node.nodeName))parts.push('\n')
 }
 visit(root)
 return parts.join('').replace(/\n{3,}/g,'\n\n').trim()
}
async function pdfText(data,start,signal){
 const job=getDocument({data,isEvalSupported:false,disableFontFace:true,disableAutoFetch:true,disableStream:true,disableRange:true,enableXfa:false})
 const stop=()=>{job.destroy().catch(()=>{})}
 const timer=setTimeout(stop,18000)
 signal?.addEventListener('abort',stop,{once:true})
 try{
  const pdf=await job.promise
  if(start>pdf.numPages)throw Error()
  const parts=[]
  let pageNo=start
  for(;pageNo<=Math.min(pdf.numPages,start+9)&&parts.join('').length<36000;pageNo++){
   signal?.throwIfAborted()
   const page=await pdf.getPage(pageNo)
   const content=await page.getTextContent()
   parts.push('第 '+pageNo+' 页\n'+content.items.map(i=>(i.str||'')+(i.hasEOL?'\n':' ')).join(''))
   page.cleanup()
  }
  return {text:parts.join('\n'),pageCount:pdf.numPages,nextPage:pageNo<=pdf.numPages?pageNo:null}
 }finally{
  signal?.removeEventListener('abort',stop);clearTimeout(timer)
  await job.destroy().catch(()=>{})
 }
}
export async function extractFile(item,kind,{startPage=1,offset=0,limit=12000},signal){
 if(item.type!=='attachment'||!attachmentValid(item.attrs))throw Error('仅支持已附加的有效文档。')
 const ext=item.name.split('.').pop().toLowerCase()
 const extList={read_pdf:['pdf'],read_word:['docx','odt'],read_excel:['xlsx','ods','csv','tsv']}
 if(extList[kind]&&!extList[kind].includes(ext))throw Error('附件类型与工具不符。')
 if(!textExtensions.has(ext)&&!docExtensions.has(ext)&&ext!=='pdf')throw Error('目前仅支持文本、PDF（可提取文字）、Office Open XML 和 OpenDocument。')
 signal?.throwIfAborted()
 try{
  const data=await readAsset(item.attrs)
  let result
  if(ext==='pdf')result=await pdfText(data,startPage,signal)
  else{
   const host=document.createElement('div')
   if(docExtensions.has(ext))previewOffice(data,ext,host)
   else previewText(data,ext,host)
   result={text:inertText(host),previewLimited:!!host.querySelector('.att-message')}
  }
  const {text,...info}=result
  return {...info,offset,text:text.slice(offset,offset+limit),nextOffset:offset+limit<text.length?offset+limit:null}
 }catch{throw Error('文档内容无法提取、已加密、被取消或超时。不会尝试运行文件。')}
}

