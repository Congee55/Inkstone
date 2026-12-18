import {zipSync,strToU8} from 'fflate'
import {DOMSerializer} from '@tiptap/pm/model'
import {marked} from 'marked'
import {md,readImage} from './files.js'
import {makeNote} from './seed.js'
import {checkedDoc,parseHTML,cleanHTML} from './editor.js'
import {title,uid,esc} from './ui.js'
import {putAsset,readAsset,compactAssets} from './asset-store.js'
import {boundedUnzip} from './backup-archive.js'

const MB=1024*1024,maxTotal=256*MB
const reserved=/^(?:con|prn|aux|nul|com\d|lpt\d)(?:$|\.)/i
function fileName(t){
  const clean=Array.from(t.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').normalize('NFC')).slice(0,72).join('').trim().replace(/[ .]+$/g,'')||'无标题笔记'
  return reserved.test(clean)?'_'+clean:clean
}
const text=s=>String(s||'').replace(/[\r\n]/g,' ').replace(/[\\[\]]/g,'\\$&').replace(/</g,'&lt;').replace(/>/g,'&gt;')
const yamlOf=n=>['---','title: '+JSON.stringify(n.title),'folder: '+JSON.stringify(n.folder),'tags: '+JSON.stringify(n.tags),'star: '+JSON.stringify(!!n.star),'---',''].join('\n')
const placeholder=()=>'InkstoneResource'+uid().replace(/-/g,'').padStart(32,'0')
function resourcePath(id){return 'assets/'+id}
export async function exportMarkdownFolder(notes,schema,{yaml=true}={}){
 const out=Object.create(null),names=new Set()
 let total=0
 const add=(path,bytes)=>{
  if(!Object.hasOwn(out,path)){
   total+=bytes.length
   if(total>maxTotal||Object.keys(out).length>=10000)throw Error('导出内容超过 256 MiB 或文件数过多，请选择部分笔记后重试。')
   out[path]=bytes
  }
 }
 for(const original of notes){
  if(original.trash)continue
  const n=await compactAssets({...original,versions:[]}),doc=schema.nodeFromJSON(n.doc)
  const embeds=new Map(),nodes=DOMSerializer.nodesFromSchema(schema)
  const insert=image=>node=>{
   const key=placeholder();embeds.set(key,{image,attrs:node.attrs})
   return ['p',{},key]
  }
  nodes.image=insert(true);nodes.attachment=insert(false)
  const container=document.createElement('div')
  container.append(new DOMSerializer(nodes,DOMSerializer.marksFromSchema(schema)).serializeFragment(doc.content))
  let body=md.turndown(container.innerHTML).replace(/\\\[\\\[([^\n]+?)\\\]\\\]/g,'[[$1]]')
  for(const [key,{attrs:a,image}] of embeds){
   if(!body.includes(key))throw Error('检测到不能转换的嵌套附件，请用 ZIP 无损备份。')
   const path=resourcePath(a.assetId)
   if(!Object.hasOwn(out,path))add(path,await readAsset(a))
   const label=image?a.alt||'图片':a.name||'附件'
   body=body.replaceAll(key,()=> (image?'!':'')+'['+text(label)+']('+path+')')
  }
  const base=fileName(title(n));let next=base,i=1
  while(names.has(next.toLocaleLowerCase()))next=base+' ('+(++i)+')'
  names.add(next.toLocaleLowerCase())
  add(next+'.md',strToU8((yaml?yamlOf(n):'')+'# '+text(title(n))+'\n\n'+body+'\n'))
 }
 if(!names.size)throw Error('没有可导出的活动笔记。')
 return out
}
export const markdownZip=files=>zipSync(files,{level:3})
export function validExchangePath(name){
 return typeof name==='string'&&name.length>0&&name.length<=800&&
  name.split('/').every(p=>!!p&&p!=='.'&&p!=='..'&&!reserved.test(p)&&!/[\\:\x00-\x1f]/.test(p)&&!/[ .]$/.test(p)&&!['__proto__','prototype','constructor'].includes(p))
}
export function markdownZipFiles(data){
 return boundedUnzip(data,name=>{
  if(name.endsWith('/')&&validExchangePath(name.slice(0,-1)))return 0
  return validExchangePath(name)?15*MB:-1
 })
}
export async function readMarkdownDirectory(files){
 // The browser grants File objects, never arbitrary paths. No link in a
 // document can cause a second picker, filesystem read, network fetch or URL.
 const out=Object.create(null)
 let total=0,base
 for(const file of files){
  const [root,...parts]=String(file.webkitRelativePath||'').split('/')
  const path=parts.join('/')
  base||=root
  if(!root||root!==base||!validExchangePath(path)||Object.hasOwn(out,path))throw Error('文件路径不安全或重名。')
  total+=file.size
  if(file.size>15*MB||total>maxTotal||Object.keys(out).length>=10000)throw Error('Markdown 目录包含过大文件或数量过多。')
  // Only the File objects referenced by the selected Markdown documents will be read.
  out[path]=file
 }
 return out
}
const bytesOf=async value=>value instanceof Uint8Array?value:new Uint8Array(await value.arrayBuffer())
function parseYaml(text){
 // Strict subset only: four known scalar/list keys, JSON strings or simple
 // scalars. No executable constructors, interpolation, aliases or include.
 if(!text.startsWith('---\n'))return {body:text,fields:{}}
 const end=text.indexOf('\n---\n',4)
 if(end<0||end>16384)return {body:text,fields:{}}
 const fields=Object.create(null)
 for(const line of text.slice(4,end).split('\n')){
  if(!line.trim()||line.startsWith('#'))continue
  const m=line.match(/^(title|folder|tags|star):\s*(.*)$/)
  if(!m)continue
  const [,k,v]=m
  if(Object.hasOwn(fields,k))throw Error('YAML 元数据字段重复。')
  if(/^[!&*|>]/.test(v))throw Error('不支持 YAML 指令或别名。')
  try{fields[k]=JSON.parse(v)}catch{
   if(k==='title'||k==='folder')fields[k]=v
   else throw Error('YAML 标签请使用 JSON 字符串列表。')
  }
 }
 if(fields.title!=null&&typeof fields.title!=='string'||
    fields.folder!=null&&(!validExchangePath(fields.folder)||fields.folder.length>100)||
    fields.tags!=null&&(!Array.isArray(fields.tags)||fields.tags.length>20||fields.tags.some(t=>typeof t!=='string'||!t||t.length>30))||
    fields.star!=null&&typeof fields.star!=='boolean')throw Error('YAML 标题、文件夹、标签或星标字段无效。')
 return {body:text.slice(end+5),fields}
}
function localTarget(from,url){
 let path
 try{path=decodeURIComponent(url.split(/[?#]/)[0])}catch{throw Error('Markdown 资源路径编码无效。')}
 if(!path||path.startsWith('/')||path.startsWith('\\')||/^[a-z]+:/i.test(path))throw Error('Markdown 资源不是允许的相对路径。')
 const stack=from.split('/').slice(0,-1)
 for(const part of path.split('/')){
  if(part==='.')continue
  if(part==='..'){
   if(!stack.length)throw Error('Markdown 资源路径超出所选目录。')
   stack.pop()
  }else stack.push(part)
 }
 path=stack.join('/')
 if(!validExchangePath(path))throw Error('Markdown 资源路径无效。')
 return path
}
const mimeMap={
 txt:'text/plain',md:'text/markdown',csv:'text/csv',pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',
 bmp:'image/bmp',webp:'image/webp',gif:'image/gif',mp3:'audio/mpeg',mp4:'video/mp4',wav:'audio/wav',
 doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'
}
async function asNode({image,path,label},files){
 const bytes=await bytesOf(files[path])
 if(bytes.length>(image?15:10)*MB)throw Error('相对资源超过允许的大小：'+path)
 const file=path.split('/').at(-1)
 const visible=(label||file).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim().slice(0,140)||'附件'
 if(image){
  const validated=await readImage(new File([bytes],file))
  return {type:'image',attrs:{...validated,alt:visible.slice(0,120)}}
 }
 const mime=mimeMap[file.split('.').at(-1).toLowerCase()]||'application/octet-stream'
 return {type:'attachment',attrs:{...await putAsset(bytes,mime,{image:false}),name:visible,open:false}}
}
function substitute(node,marks){
 if(!node.content)return [node]
 if(!['paragraph','heading'].includes(node.type)){
  return [{...node,content:node.content.flatMap(c=>substitute(c,marks))}]
 }
 const out=[];let pending=[]
 const flush=()=>{if(pending.length){out.push({...node,content:pending});pending=[]}}
 for(const c of node.content){
  if(c.type!=='text'){pending.push(c);continue}
  let offset=0
  for(const m of c.text.matchAll(/InkstoneResource[a-f0-9]{32}/g)){
   if(!marks.has(m[0]))continue
   if(m.index>offset)pending.push({...c,text:c.text.slice(offset,m.index)})
   flush();out.push(marks.get(m[0]));offset=m.index+m[0].length
  }
  if(offset<c.text.length)pending.push({...c,text:c.text.slice(offset)})
 }
 flush();return out.length?out:[node]
}
export function markdownCount(files){return Object.keys(files).filter(p=>/\.(?:md|markdown)$/i.test(p)&&!p.startsWith('assets/')).length}
export async function importMarkdownFolder(files,defaultFolder){
 const entries=[],folders=new Set()
 const plans=[]
 for(const path of Object.keys(files)){
  if(path.endsWith('/'))continue
  if(!validExchangePath(path))throw Error('不安全的 Markdown 路径。')
  if(!/\.(md|markdown)$/i.test(path)||path.startsWith('assets/'))continue
  const raw=new TextDecoder('utf8',{fatal:true}).decode(await bytesOf(files[path])).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
  const {body,fields}=parseYaml(raw),header=body.match(/^#\s+([^\n]+)\n/)
  const title=(fields.title??header?.[1]??path.split('/').at(-1).replace(/\.(md|markdown)$/i,'')).slice(0,140)
  const folder=fields.folder||defaultFolder,markers=new Map()
  const render=new marked.Renderer()
  const ordinary=render.link
  function asset(tok,image,that){
   if(/^(?:https?:|data:|#|mailto:)/i.test(tok.href))return image?esc('[外部图片未下载：'+tok.text+']'):ordinary.call(that,tok)
   const target=localTarget(path,tok.href)
   if(!Object.hasOwn(files,target))throw Error('目录缺少资源：'+target)
   if(!image&&/\.(md|markdown)$/i.test(target)&&!target.startsWith('assets/'))return esc('[['+target.split('/').at(-1).replace(/\.(md|markdown)$/i,'')+']]')
   const marker=placeholder()
   markers.set(marker,{path:target,label:tok.text,image})
   return marker
  }
  render.image=function(t){return asset(t,true,this)}
  render.link=function(t){return asset(t,false,this)}
  const html=marked.parse(header?body.slice(header[0].length):body,{renderer:render,gfm:true,breaks:true,async:false})
  const doc=parseHTML(cleanHTML(html))
  plans.push({title,folder,fields,markers,doc})
 }
 if(!plans.length)throw Error('所选目录没有 Markdown 笔记。')
 for(const {title,folder,fields,markers,doc} of plans){
  const nodes=new Map()
  for(const [key,resource] of markers)nodes.set(key,await asNode(resource,files))
  const rich=checkedDoc(substitute(doc,nodes)[0])
  const n=makeNote(title,folder,rich,fields.tags||[])
  n.star=fields.star===true
  entries.push(n)
  const parts=folder.split('/')
  for(let i=1;i<=parts.length;i++)folders.add(parts.slice(0,i).join('/'))
 }
 return {entries,folders:[...folders],folderTrash:[]}
}
