import {inlineAssets,assertInlineSource,hasAssetVault,putAsset} from './asset-store.js'
import {remapDocument,normalizeNote,validateWikiMark} from './doc-identity.js'
import {typographySettings,publicAppearance,sliderChoices} from './notebook-prefs.js'
import {marked} from 'marked'
import TurndownService from 'turndown'
import {gfm} from 'turndown-plugin-gfm'
import {parseHTML,checkedDoc,cleanHTML} from './editor.js'
import {makeNote} from './seed.js'
import {esc,download,title,dateKey} from './ui.js'
export const md=new TurndownService({headingStyle:'atx',bulletListMarker:'-',codeBlockStyle:'fenced',emDelimiter:'*'})
md.use(gfm)
md.addRule('scripts',{filter:['sup','sub'],replacement:(c,n)=>'<'+n.localName+'>'+c+'</'+n.localName+'>'})
md.addRule('style',{filter:n=>n.nodeName==='SPAN'&&n.hasAttribute('style'),replacement:(c,n)=>'<span style="'+esc(n.getAttribute('style'))+'">'+c+'</span>'})
md.addRule('fold',{filter:n=>n.nodeName==='SECTION'&&n.hasAttribute('data-fold'),replacement:(_c,n)=>{
  const heading=n.firstElementChild
  const body=Array.from(n.children).slice(1).map(el=>el.outerHTML).join('\n')
  return '\n\n<details data-collapsed="'+(n.dataset.collapsed==='true')+'"'+(n.dataset.collapsed==='true'?'':' open')+'>\n<summary>'+heading.innerHTML+'</summary>\n\n'+md.turndown(body)+'\n\n</details>\n\n'
}})
md.addRule('task',{filter:n=>n.nodeName==='LI'&&n.dataset.type==='taskItem',replacement:(c,n)=>'\n- ['+(n.dataset.checked==='true'?'x':' ')+'] '+c.trim()+'\n'})
export function exportMarkdown(n,html){
  const text='# '+title(n)+'\n\n'+md.turndown(html).replace(/\\\[\\\[([^\n]+?)\\\]\\\]/g,'[[$1]]')+'\n'
  download(title(n)+'.md',text,'text/markdown;charset=utf-8')
}
// v1 clients reject unknown ProseMirror marks. Store an inert extension
// alongside the text for v2 copy import and leave readable [[title]] in v1.
function compatLinks(node,restore=false){
 if(node?.type==='text'){
  if(restore&&validateWikiMark(node.inkWikiTarget)){
   node.marks=[...(node.marks||[]).filter(m=>m.type!=='wikiTarget'),node.inkWikiTarget]
   delete node.inkWikiTarget
  }else if(!restore&&node.marks?.some(m=>m.type==='wikiTarget')){
   node.inkWikiTarget=node.marks.find(m=>m.type==='wikiTarget')
   node.marks=node.marks.filter(m=>m.type!=='wikiTarget')
   if(!node.marks.length)delete node.marks
  }
 }
 for(const child of node?.content||[])compatLinks(child,restore)
 return node
}
export async function backup(meta,notes){
 const selected=notes.map(({id,title,folder,doc,tags,star,trash,created,updated,deleted,versions=[]})=>({
  id,title,folder,doc,tags,star,trash,created,updated,deleted,versions:versions.map(({at,title,doc})=>({at,title,doc}))
 }))
 const bundle={kind:'inkstone-vault',version:1,exportedAt:new Date().toISOString(),folders:[...meta.folders],settings:publicAppearance(meta.settings),notes:await inlineAssets(selected)}
 for(const n of bundle.notes){
  compatLinks(n.doc)
  n.versions.forEach(v=>compatLinks(v.doc))
 }
 download('砚记备份-'+dateKey()+'-'+String(new Date().getHours()).padStart(2,'0')+String(new Date().getMinutes()).padStart(2,'0')+'.json',JSON.stringify(bundle),'application/json')
}
function safe(s,max=100){return typeof s==='string'?s.slice(0,max).trim():''}
function fromBackup(raw){
  if(raw.kind!=='inkstone-vault'||raw.version!==1||!Array.isArray(raw.notes))throw Error('不是砚记 v1 备份')
  assertInlineSource(raw.notes)
  const ids=new Map()
  const items=raw.notes.map(n=>{
    const note=makeNote(safe(n.title,140),safe(n.folder)||'导入笔记',checkedDoc(compatLinks(n.doc,true)),Array.isArray(n.tags)?n.tags.map(t=>safe(t,30)).filter(Boolean).slice(0,20):[])
    note.star=!!n.star;note.trash=!!n.trash
    for(const k of ['created','updated','deleted'])if(Number.isFinite(n[k]))note[k]=n[k]
    const versions=Array.isArray(n.versions)?n.versions:[]
    if(versions.length>30)throw Error('版本数量超过支持范围，未截断或修改备份')
    note.versions=versions.map(v=>({at:Number(v.at)||Date.now(),title:safe(v.title,140),doc:checkedDoc(compatLinks(v.doc,true))}))
    if(n.id){
     if(ids.has(n.id))throw Error('备份中的笔记 ID 重复，无法安全重映射')
     ids.set(n.id,note.id)
    }
    return note
  })
  for(const n of items){
   n.doc=remapDocument(n.doc,ids)
   for(const v of n.versions)v.doc=remapDocument(v.doc,ids)
   normalizeNote(n,items)
  }
  return items
}
export async function importFiles(files,folder){
  const incoming=[],folders=new Set()
  let settings=null
  for(const f of files){
    const text=(await f.text()).replace(/^\uFEFF/,'')
    if(/\.json$/i.test(f.name)){
      const raw=JSON.parse(text)
      incoming.push(...fromBackup(raw))
      if(Array.isArray(raw.folders))raw.folders.map(x=>safe(x,100)).filter(Boolean).forEach(f=>folders.add(f))
      if(files.length===1&&raw.settings){
        const {theme,font,size,line,width}=raw.settings
        if(['light','dark','system'].includes(theme)&&['sans','serif','mono'].includes(font)&&Number.isInteger(size)&&size>=12&&size<=30&&sliderChoices('line').includes(line)&&sliderChoices('width').includes(width))settings={theme,font,size,line,width,...typographySettings(raw.settings)}
      }
      continue
    }
    if(!/\.(?:txt|md|markdown)$/i.test(f.name))throw Error('请选择 Markdown、TXT 或砚记 JSON 备份')
    let name=f.name.replace(/\.(?:md|markdown|txt)$/i,'')
    let html
    if(/\.txt$/i.test(f.name))html=text.split(/\r?\n/).map(s=>'<p>'+esc(s)+'</p>').join('')
    else{
      const m=text.match(/^#\s+([^\n]+)\r?\n/)
      if(m)name=m[1].trim()
      html=marked.parse(m?text.slice(m[0].length):text,{gfm:true,breaks:true})
    }
    incoming.push(makeNote(name.slice(0,140),folder,parseHTML(cleanHTML(html))))
  }
  return {entries:incoming,folders:[...folders],settings}
}
export async function readImage(file){
  if(file.size>15*1024*1024)throw Error('请使用小于 15 MB 的图片')
  const head=new Uint8Array(await file.slice(0,16).arrayBuffer())
  const word=(i,n)=>String.fromCharCode(...head.slice(i,i+n))
  const png=head.length>=8&&[137,80,78,71,13,10,26,10].every((x,i)=>head[i]===x)
  const type=png?'image/png':head[0]===255&&head[1]===216&&head[2]===255?'image/jpeg':
    /^GIF8[79]a$/.test(word(0,6))?'image/gif':word(0,4)==='RIFF'&&word(8,4)==='WEBP'?'image/webp':''
  if(!type)throw Error('请选择有效的 PNG、JPG、WebP 或 GIF 图片')
  // Some Windows pickers leave File.type blank or return a generic MIME.
  const blob=file.type!==type?new Blob([file],{type}):file
  const data=await new Promise((ok,fail)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=()=>fail(Error('无法读取图片'));reader.readAsDataURL(blob)})
  const img=new Image();img.src=data
  await img.decode().catch(()=>{throw Error('无法解码这张图片')})
  const alt=(file.name||'图片').slice(0,120)
  if(hasAssetVault())return {...await putAsset(new Uint8Array(await file.arrayBuffer()),type,{image:true}),src:null,alt}
  return {src:data,alt}
}
