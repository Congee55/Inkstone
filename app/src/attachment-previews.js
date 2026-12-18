// Build previews from a strictly limited set of text and XML parts. This module
// never opens external relationships, caches document URLs, or writes to disk.
import {unzipSync} from 'fflate'

export function element(tag,klass,text){
 const e=document.createElement(tag)
 if(klass)e.className=klass
 if(text!=null)e.textContent=String(text)
 return e
}
const el=element
const MiB=1024*1024
const textLimit=512*1024,maxRows=1200,maxCols=60,maxCells=15000,maxText=550000
const truncation='已显示部分内容，请下载原件查看完整文件。'
export const textExtensions=new Set(('txt csv tsv md markdown json jsonl log yaml yml ini toml cfg conf xml xhtml html htm css scss less svg srt vtt sql js jsx ts tsx mjs cjs py pyw ipynb java c cpp cc cxx h hpp cs go rs swift kt kts php rb sh bat cmd ps1 lua r tex vue dart scala properties rst org diff patch gradle dockerfile gitignore').split(' '))
export const docExtensions=new Set(['docx','xlsx','pptx','odt','ods','odp'])
const zeroTail=/\x00+$/
function decode(data,partial=false){
 let encoding=data[0]===255&&data[1]===254?'utf-16le':data[0]===254&&data[1]===255?'utf-16be':'utf-8'
 try{
  const text=new TextDecoder(encoding,{fatal:true}).decode(data,{stream:partial})
  return {text,encoding}
 }catch{
  if(encoding!=='utf-8')throw Error('文本编码无法读取')
  try{return {text:new TextDecoder('gb18030',{fatal:true}).decode(data,{stream:partial}),encoding:'gb18030'}}
  catch{throw Error('不支持该文本编码，请转为 UTF-8 后重试')}
 }
}
export function previewText(data,kind,host){
 const cut=data.length>textLimit,{text,encoding}=decode(data.subarray(0,textLimit),cut)
 if(/\x00/.test(text.replace(zeroTail,'')))throw Error('这不是可识别的文本文件')
 if(encoding!=='utf-8')host.append(el('div','att-hint',encoding.toUpperCase()+' · 只读预览'))
 if(kind==='csv'||kind==='tsv'){
  const table=tableWriter(host)
  csv(text,kind==='tsv'?'\t':',',table)
  table.finish(cut)
 }else if(['html','htm','xhtml'].includes(kind)){
  previewHTML(text,host)
  if(cut)host.append(el('div','att-message',truncation))
 }else{
  // Including SVG and source files. Raw text stays inert.
  host.append(el('pre','att-text',text))
  if(cut)host.append(el('div','att-message',truncation))
 }
}
// Do not feed the uploaded HTML or its attributes to a DOM parser, even in
// an inert template. Keep text and a fixed set of literal layout tags only.
const htmlLayout=new Set('p h1 h2 h3 h4 h5 h6 br hr pre code ul ol li b strong i em del s sub sup blockquote table thead tbody tr td th div section article'.split(' '))
const htmlSkip=new Set('title script style noscript template iframe object svg math audio video canvas textarea select'.split(' '))
function htmlTextLayout(text){
 const out=[]
 let i=0,tags=0,lower
 while(i<text.length){
  const start=text.indexOf('<',i)
  if(start<0){out.push(text.slice(i));break}
  out.push(text.slice(i,start))
  i=start+1
  if(text.startsWith('!--',i)){
   const stop=text.indexOf('-->',i+3)
   i=stop<0?text.length:stop+3
   continue
  }
  const close=text[i]==='/'
  if(close)i++
  if(i>=text.length||!/[A-Za-z!?]/.test(text[i])){
   out.push(close?'&lt;/':'&lt;');continue
  }
  const begin=i
  while(i<text.length&&!/[\s/>]/.test(text[i]))i++
  const name=text.slice(begin,i).toLowerCase()
  // Discard the complete attribute list, including quoted > signs.
  let quote=''
  while(i<text.length){
   const c=text[i++]
   if(quote){if(c===quote)quote=''}
   else if(c==='"'||c==="'")quote=c
   else if(c==='>')break
  }
  if(text[i-1]!=='>')break
  if(!close&&htmlSkip.has(name)&&text[i-2]!=='/'){
   lower??=text.replace(/[A-Z]/g,c=>c.toLowerCase())
   const end=lower.indexOf('</'+name,i)
   i=end<0?text.length:end
   continue
  }
  if(htmlLayout.has(name)){
   if(++tags>14000)break
   out.push((close?'</':'<')+name+'>')
  }
 }
 const template=document.createElement('template')
 template.innerHTML=out.join('')
 for(const node of template.content.querySelectorAll('*')){
  if(!htmlLayout.has(node.localName)||node.attributes.length)throw Error('无法安全提取 HTML 正文')
 }
 return {fragment:template.content,short:tags>14000}
}
// Return the already verified inert DOM fragment to other text consumers.
export function previewHTMLFragment(raw){
 return htmlTextLayout(String(raw).slice(0,textLimit)).fragment
}
function previewHTML(text,host){
 const paper=el('div','att-doc-page att-html-page')
 const {fragment,short}=htmlTextLayout(text)
 paper.append(fragment)
 if(short)paper.append(el('div','att-message',truncation))
 if(!paper.textContent.trim())paper.append(el('div','att-message','没有可直接显示的正文，可切换至源码。'))
 const hint=el('div','att-hint att-html-toolbar'),label=el('span',null,'静态正文 · 已停用脚本和外部资源')
 const toggle=el('button','att-toggle','查看源码')
 toggle.type='button'
 const source=el('pre','att-text',text)
 let raw=false
 toggle.onclick=()=>{
  raw=!raw
  label.textContent=raw?'HTML 源码 · 只读预览':'静态正文 · 已停用脚本和外部资源'
  toggle.textContent=raw?'查看正文':'查看源码'
  if(raw)paper.replaceWith(source)
  else source.replaceWith(paper)
  host.scrollTop=0
 }
 hint.append(label,toggle);host.append(hint,paper)
}
function columnName(i){
 let name=''
 for(i++;i>0;i=Math.floor((i-1)/26))name=String.fromCharCode(65+(i-1)%26)+name
 return name
}
function tableWriter(host,shared={cells:0,chars:0,rows:0}){
 const root=el('div','att-grid-scroll'),table=el('table','att-grid'),head=el('thead'),body=el('tbody')
 let width=0,ended=false,cut=false
 const push=(cells,number)=>{
  if(ended)return false
  const n=Math.max(1,Math.min(maxCols,cells.length))
  if(++shared.rows>maxRows||shared.cells+n>maxCells||shared.chars>=maxText){ended=true;return false}
  width=Math.max(width,n)
  shared.cells+=n
  const row=el('tr'),th=el('th',null,number);th.scope='row';row.append(th)
  for(let i=0;i<n;i++){
   let value=String(cells[i]??'')
   if(value.length>9000){value=value.slice(0,9000)+'…';cut=true}
   shared.chars+=value.length
   row.append(el('td',null,value))
  }
  if(cells.length>maxCols)cut=true
  body.append(row);return true
 }
 function finish(short=false){
  const row=el('tr');row.append(el('th',null,'#'))
  for(let i=0;i<width;i++)row.append(el('th',null,columnName(i)))
  head.append(row);table.append(head,body);root.append(table)
  if(width)host.append(root)
  if(ended||cut||short)host.append(el('div','att-message',truncation))
  else if(!width)host.append(el('div','att-message','未找到可显示的单元格。'))
 }
 return {push,finish}
}
function csv(text,sep,writer){
 let row=[],value='',quoted=false,n=0
 if(sep===','&&/^sep=.\r?\n/i.test(text)){sep=text[4];text=text.slice(text.indexOf('\n')+1)}
 function field(){if(row.length<=maxCols)row.push(value);value=''}
 for(let i=0;i<text.length;i++){
  const c=text[i]
  if(quoted){
   if(c!=='"')value+=c
   else if(text[i+1]==='"'){value+='"';i++}
   else quoted=false
  }else if(c==='"'&&!value)quoted=true
  else if(c===sep)field()
  else if(c==='\n'||c==='\r'){
   if(c==='\r'&&text[i+1]==='\n')i++
   field();if(!writer.push(row,++n))return
   row=[]
  }else value+=c
 }
 if(row.length||value){field();writer.push(row,++n)}
}
const paths={
 docx:/^word\/document\.xml$/,
 pptx:/^ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/slide\d{1,5}\.xml)$/,
 xlsx:/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d{1,5}\.xml)$/,
 odt:/^content\.xml$/,ods:/^content\.xml$/,odp:/^content\.xml$/
}
const child=(e,name)=>Array.from(e?.children||[]).find(v=>v.localName===name)
const all=(e,name)=>Array.from(e?.getElementsByTagNameNS('*',name)||[])
const attr=(e,name)=>Array.from(e?.attributes||[]).find(a=>a.localName===name)?.value
function xmlParts(b,kind){
 const valid=paths[kind]
 let count=0,entries=0,total=0,tags=0
 const files=unzipSync(b,{filter:f=>{
  if(++count>5000)throw Error('文件包含过多组成部分')
  if(!valid.test(f.name))return false
  if(++entries>320||f.originalSize>5*MiB||f.size>5*MiB||(total+=f.originalSize)>10*MiB||!Number.isSafeInteger(total)||f.compression===0&&f.size!==f.originalSize)throw Error('文档超出预览上限，可下载原件查看')
  return true
 }})
 function read(name){
  const data=files[name]
  if(!data)return null
  const {text}=decode(data)
  if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text))throw Error('文档包含不受支持的 XML 声明')
  for(let i=0;i<text.length;i++)if(text.charCodeAt(i)===60&&++tags>180000)throw Error('文档结构较复杂，请下载原件查看')
  const doc=new DOMParser().parseFromString(text,'application/xml')
  if(doc.querySelector('parsererror')||doc.doctype)throw Error('文档格式无效')
  return doc.documentElement
 }
 return {read,files:Object.keys(files)}
}
function docxPreview(xml,host){
 const body=child(xml,'body')
 if(!body)throw Error('找不到文档正文')
 let remaining=16000
 function build(e,depth=0){
  if(--remaining<=0||depth>30)return null
  const next=(p,omit)=>{
   for(const n of e.children){
    if(remaining<=0)break
    if(n.localName!==omit){const item=build(n,depth+1);if(item)p.append(item)}
   }
   return p
  }
  switch(e.localName){
   case 'p':{
    const style=attr(child(child(e,'pPr'),'pStyle'),'val')
    const h=/^Heading([1-6])$/i.exec(style||'')
    const p=next(el(h?'h'+h[1]:'p'),'pPr')
    if(!p.textContent)p.append(el('br'))
    return p
   }
   case 'r':{
    const span=el('span'),props=child(e,'rPr')
    if(child(props,'b'))span.style.fontWeight='700'
    if(child(props,'i'))span.style.fontStyle='italic'
    return next(span,'rPr')
   }
   case 't':return document.createTextNode(e.textContent)
   case 'tab':return document.createTextNode('    ')
   case 'br':return el('br')
   case 'tbl':case 'tr':case 'tc':case 'hyperlink':
    return next(el(({tbl:'table',tr:'tr',tc:'td',hyperlink:'span'})[e.localName]))
   default:return null
  }
 }
 const page=el('div','att-doc-page')
 for(const e of body.children){
  const item=build(e);if(item)page.append(item)
  if(remaining<=0)break
 }
 if(remaining<=0)page.append(el('p',null,truncation))
 if(!page.textContent.trim())page.append(el('p',null,'此预览未提取到文本。'))
 host.append(page)
}
function packageOrder(parts,slides){
 const base=slides?'ppt':'xl',name=slides?'presentation.xml':'workbook.xml'
 const index=parts.read(base+'/'+name),rels=parts.read(base+'/_rels/'+name+'.rels')
 const dir=slides?'slides':'worksheets'
 const files=parts.files.filter(x=>x.startsWith(base+'/'+dir+'/')).sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0]))
 const targets=new Map()
 for(const rel of all(rels,'Relationship')){
  if(rel.getAttribute('TargetMode')==='External')continue
  const target=rel.getAttribute('Target')||''
  const path=target[0]==='/'?target.slice(1):base+'/'+target
  if(files.includes(path))targets.set(rel.getAttribute('Id'),path)
 }
 const list=all(index,slides?'sldId':'sheet'),seen=new Set(),items=[]
 for(const [i,n] of list.entries()){
  if(['hidden','veryHidden'].includes(n.getAttribute('state')))continue
  const relID=Array.from(n.attributes).find(a=>a.localName==='id'&&a.prefix)?.value
  const file=targets.get(relID)||(!rels?files[i]:null)
  if(!file||seen.has(file))continue
  seen.add(file);items.push({file,label:n.getAttribute('name')})
 }
 if(!list.length)return files.map(file=>({file}))
 return items
}
function sheetTitle(host,text){host.append(el('div','att-section-title',text))}
function stringsOf(node){return all(node,'t').filter(t=>t.parentNode?.localName!=='rPh').map(t=>t.textContent).join('')}
function xlsxPreview(parts,host){
 const strings=all(parts.read('xl/sharedStrings.xml'),'si').map(stringsOf),budget={cells:0,chars:0,rows:0}
 const items=packageOrder(parts,false)
 if(!items.length)throw Error('找不到可见工作表')
 host.append(el('div','att-hint','显示已保存的单元格值，不运行公式。日期和数字格式可能与原件不同。'))
 for(const [index,{file,label}] of items.entries()){
  if(budget.rows>=maxRows||budget.cells>=maxCells||budget.chars>=maxText)break
  const sheet=parts.read(file),writer=tableWriter(host,budget)
  sheetTitle(host,label||'工作表 '+(index+1))
  let cut=false,number=0
  for(const row of all(child(sheet,'sheetData'),'row')){
   number=Number(row.getAttribute('r'))||number+1
   if(row.getAttribute('hidden')==='1')continue
   const values=[]
   for(const c of row.children){
    if(c.localName!=='c')continue
    const ref=c.getAttribute('r')?.match(/^([A-Z]{1,3})\d+$/)
    let col=ref?0:values.length
    if(ref){for(const ch of ref[1])col=col*26+ch.charCodeAt(0)-64;col--}
    if(col>=maxCols){cut=true;continue}
    const type=c.getAttribute('t'),value=child(c,'v')?.textContent??''
    values[col]=type==='inlineStr'?stringsOf(child(c,'is')):type==='s'?(strings[parseInt(value,10)]??''):
      type==='b'?(value==='1'?'TRUE':'FALSE'):!value&&child(c,'f')?'未缓存':value
   }
   if(!writer.push(values,number))break
  }
  writer.finish(cut)
 }
}
function slide(host,index,lines){
 const page=el('div','att-slide')
 page.append(el('div','att-slide-number','第 '+index+' 张'))
 if(!lines.length)page.append(el('div','att-message','本页无可提取的文字。'))
 else for(const [i,text] of lines.entries())page.append(el(i?'p':'h3',null,text))
 host.append(page)
}
function presentation(parts,host,openFormat){
 const records=openFormat?all(parts.read('content.xml'),'page'):packageOrder(parts,true)
 if(!records.length)throw Error('找不到可见幻灯片')
 host.append(el('div','att-hint','幻灯片文字预览 · 不含图片、图表和动画'))
 let blocks=0,size=0,shown=0
 for(const item of records){
  const xml=openFormat?item:parts.read(item.file)
  if(!xml||xml.getAttribute('show')==='0'||attr(xml,'visibility')==='hidden')continue
  const lines=[]
  for(const p of all(xml,'p')){
   if(!openFormat&&p.prefix==='p')continue
   const value=(openFormat?p.textContent:stringsOf(p)).trim()
   if(!value)continue
   if(++blocks>6000||(size+=value.length)>maxText){host.append(el('div','att-message',truncation));return}
   lines.push(value)
  }
  slide(host,++shown,lines)
  if(shown>=300){host.append(el('div','att-message',truncation));return}
 }
 if(!shown)throw Error('无可见幻灯片')
}
function odtPreview(parts,host){
 const text=child(child(parts.read('content.xml'),'body'),'text')
 if(!text)throw Error('找不到文档正文')
 const section=el('div','att-doc-page')
 let n=0,size=0
 for(const node of text.getElementsByTagName('*')){
  if(!['h','p'].includes(node.localName))continue
  if(++n>6000||(size+=node.textContent.length)>maxText){section.append(el('div','att-message',truncation));break}
  section.append(el(node.localName==='h'?'h3':'p',null,node.textContent))
 }
 if(!n)section.append(el('div','att-message','文档内未找到文字。'))
 host.append(section)
}
function odsPreview(parts,host){
 const doc=parts.read('content.xml'),budget={cells:0,chars:0,rows:0}
 const sheets=all(doc,'table')
 if(!sheets.length)throw Error('找不到工作表')
 for(const [i,sheet] of sheets.entries()){
  if(i>=50||budget.rows>=maxRows||budget.cells>=maxCells||budget.chars>=maxText){host.append(el('div','att-message',truncation));break}
  sheetTitle(host,attr(sheet,'name')||'工作表 '+(i+1))
  const writer=tableWriter(host,budget)
  let rowNum=0,cut=false
  for(const row of all(sheet,'table-row')){
   const cells=[],repeat=Number(attr(row,'number-rows-repeated'))||1
   for(const c of row.children){
    if(!['covered-table-cell','table-cell'].includes(c.localName))continue
    const value=c.textContent.trim()||attr(c,'value')||''
    const count=Math.min(maxCols+1,Number(attr(c,'number-columns-repeated'))||1)
    for(let j=0;j<count&&cells.length<=maxCols;j++)cells.push(value)
    if(cells.length>maxCols){cut=true;break}
   }
   if(!cells.some(Boolean)){rowNum+=repeat;continue}
   for(let j=0;j<Math.min(maxRows,repeat);j++)if(!writer.push(cells,++rowNum))break
   if(budget.rows>maxRows||budget.cells>=maxCells||budget.chars>=maxText){cut=true;break}
  }
  writer.finish(cut)
 }
}
export function previewOffice(data,kind,host){
 const parts=xmlParts(data,kind)
 if(kind==='docx')return docxPreview(parts.read('word/document.xml'),host)
 if(kind==='xlsx')return xlsxPreview(parts,host)
 if(kind==='pptx'||kind==='odp')return presentation(parts,host,kind==='odp')
 if(kind==='odt')return odtPreview(parts,host)
 if(kind==='ods')return odsPreview(parts,host)
}
