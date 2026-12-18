// Spreadsheet attachments produce only bounded plain text. No formula engine,
// external relationships, active content, embedded charts or original bytes.
const MiB=1024*1024, maxPart=2*MiB,maxExpanded=6*MiB
const maxSheets=12,maxRows=400,maxCols=48,maxCells=5000,maxChars=12500
const utf8=()=>new TextDecoder('utf-8',{fatal:true})
const partsRe=/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,88}\.xml)$/
const sheetNS=new Set(['http://schemas.openxmlformats.org/spreadsheetml/2006/main','http://purl.oclc.org/ooxml/spreadsheetml/main'])
const relNS=new Set(['http://schemas.openxmlformats.org/officeDocument/2006/relationships','http://purl.oclc.org/ooxml/officeDocument/relationships'])
const packageNS=new Set(['http://schemas.openxmlformats.org/package/2006/relationships','http://purl.oclc.org/ooxml/package/relationships'])
const fail=()=>Error('无法读取 Excel：.xlsx 格式无效、加密或含不支持的内容。')
const budget=()=>Error('Excel 超过本机读取范围（12 张可见工作表、400 行、48 列、5,000 个单元格或 12,500 字）。请按需另存或拆分。')
const child=(node,name)=>[...(node?.children||[])].find(x=>x.localName===name&&x.namespaceURI===node.namespaceURI)
const children=(node,name)=>[...(node?.children||[])].filter(x=>x.localName===name&&x.namespaceURI===node.namespaceURI)
const isTrue=x=>x==='1'||x==='true'
const crcTable=Uint32Array.from({length:256},(_,i)=>{
 for(let j=0;j<8;j++)i=(i>>>1)^((i&1)?0xedb88320:0)
 return i>>>0
})
function crc32(data){
 let value=0xffffffff
 for(const v of data)value=(value>>>8)^crcTable[(value^v)&255]
 return (value^0xffffffff)>>>0
}
function packageParts(bytes){
 const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
 const u16=i=>dv.getUint16(i,true),u32=i=>dv.getUint32(i,true)
 let end=bytes.length-22
 while(end>=Math.max(0,bytes.length-65557)&&!(u32(end)===0x06054b50&&end+22+u16(end+20)===bytes.length))end--
 if(end<Math.max(0,bytes.length-65557)||u16(end+4)||u16(end+6))throw fail()
 const count=u16(end+10),size=u32(end+12),start=u32(end+16),files=new Map()
 if(count<1||count>1024||u16(end+8)!==count||start+size!==end)throw budget()
 let cursor=start,total=0
 for(let i=0;i<count;i++){
  if(cursor+46>end||u32(cursor)!==0x02014b50)throw fail()
  const flag=u16(cursor+8),method=u16(cursor+10),crc=u32(cursor+16),compressed=u32(cursor+20),raw=u32(cursor+24)
  const length=u16(cursor+28),next=cursor+46+length+u16(cursor+30)+u16(cursor+32),offset=u32(cursor+42)
  if(!length||next>end||u16(cursor+34))throw fail()
  const name=utf8().decode(bytes.subarray(cursor+46,cursor+46+length))
  cursor=next
  if(/(?:^|\/)(?:vbaProject|vbaData)\./i.test(name))throw fail()
  if(!partsRe.test(name))continue
  if(files.has(name)||(flag&~0x080e)||![0,8].includes(method)||!raw||!compressed||offset+30>start||u32(offset)!==0x04034b50||
     u16(offset+6)!==flag||u16(offset+8)!==method||u16(offset+26)!==length||
     (!(flag&8)&&(u32(offset+14)!==crc||u32(offset+18)!==compressed||u32(offset+22)!==raw)))throw fail()
  if(raw>maxPart||compressed>maxPart||(total+=raw)>maxExpanded||files.size>=128)throw budget()
  const data=offset+30+length+u16(offset+28)
  if(data+compressed>start||utf8().decode(bytes.subarray(offset+30,offset+30+length))!==name||
     (method===0&&compressed!==raw))throw fail()
  files.set(name,{start:offset,end:data+compressed,compressed:bytes.subarray(data,data+compressed),method,raw,crc})
 }
 if(cursor!==end)throw fail()
 const ranges=[...files.values()].sort((a,b)=>a.start-b.start)
 for(let i=1;i<ranges.length;i++)if(ranges[i-1].end>ranges[i].start)throw fail()
 return files
}
async function inflated(part,signal){
 signal?.throwIfAborted()
 if(!part.method){
  if(crc32(part.compressed)!==part.crc)throw fail()
  return part.compressed
 }
 const dest=new Uint8Array(part.raw)
 let offset=0,written=0
 // Keep the amount presented to the browser decoder at a time small; abort
 // immediately if actual output exceeds the declared, already bounded length.
 const source=new ReadableStream({pull(controller){
  signal?.throwIfAborted()
  const end=Math.min(offset+2048,part.compressed.length)
  if(end===offset){controller.close();return}
  controller.enqueue(part.compressed.subarray(offset,end));offset=end
 }})
 let decoder
 try{decoder=new DecompressionStream('deflate-raw')}catch{
  throw Error('Excel 需要支持解压的 WebView2。请更新 WebView2 或将表格另存为 UTF-8 CSV/TSV。')
 }
 const reader=source.pipeThrough(decoder).getReader()
 const stop=()=>{reader.cancel().catch(()=>{})}
 signal?.addEventListener('abort',stop,{once:true})
 try{
  for(;;){
   signal?.throwIfAborted()
   const {value,done}=await reader.read()
   if(done)break
   if(written+value.length>dest.length)throw budget()
   dest.set(value,written);written+=value.length
  }
  signal?.throwIfAborted()
  if(written!==dest.length||crc32(dest)!==part.crc)throw fail()
  return dest
 }finally{
  signal?.removeEventListener('abort',stop)
  await reader.cancel().catch(()=>{})
  reader.releaseLock()
 }
}
function xmlReader(parts,signal){
 let tags=0
 return async function xml(name,rootName,namespaces,optional=false){
  const part=parts.get(name)
  if(!part&&optional)return null
  if(!part)throw fail()
  const text=utf8().decode(await inflated(part,signal))
  if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text))throw fail()
  for(let i=0;i<text.length;i++)if(text.charCodeAt(i)===60&&++tags>60000)throw budget()
  const doc=new DOMParser().parseFromString(text,'application/xml')
  const root=doc.documentElement
  if(doc.doctype||doc.querySelector('parsererror')||root.localName!==rootName||!namespaces.has(root.namespaceURI))throw fail()
  return root
 }
}
function rich(node){
 const value=child(node,'t')?.textContent
 return value??children(node,'r').map(r=>child(r,'t')?.textContent||'').join('')
}
const cleanField=text=>text.replace(/\r\n?|[\t\n]/g,' ').trim()
function column(value){
 if(!value)return null
 const m=/^([A-Z]{1,3})[1-9][0-9]{0,6}$/.exec(value)
 if(!m)throw fail()
 let n=0
 for(const c of m[1])n=n*26+c.charCodeAt(0)-64
 if(n>16384)throw fail()
 return n
}
export async function xlsxAIText(bytes,signal){
 try{
  const parts=packageParts(bytes),xml=xmlReader(parts,signal)
  const workbook=await xml('xl/workbook.xml','workbook',sheetNS)
  const relationFile=await xml('xl/_rels/workbook.xml.rels','Relationships',packageNS)
  const relations=new Map()
  for(const row of children(relationFile,'Relationship')){
   const id=row.getAttribute('Id')
   if(!id||relations.has(id))throw fail()
   relations.set(id,row)
  }
  const sheets=children(child(workbook,'sheets'),'sheet').filter(x=>!x.hasAttribute('state')||x.getAttribute('state')==='visible')
  if(sheets.length>maxSheets)throw budget()
  if(!sheets.length)throw Error('Excel 没有可读取的可见工作表。')
  const shared=await xml('xl/sharedStrings.xml','sst',sheetNS,true)
  const strings=children(shared,'si')
  if(strings.length>16000)throw budget()
  let chars=0,rows=0,cells=0
  const lines=[],seen=new Set(),usedStrings=new Map()
  function put(line){
   chars+=line.length+(lines.length?1:0)
   if(chars>maxChars)throw budget()
   lines.push(line)
  }
  for(const [index,sheet] of sheets.entries()){
   const id=[...sheet.attributes].find(a=>a.localName==='id'&&relNS.has(a.namespaceURI))?.value
   const relation=relations.get(id),type=relation?.getAttribute('Type')||''
   if([...relNS].some(ns=>type===ns+'/chartsheet'))continue
   if(![...relNS].some(ns=>type===ns+'/worksheet'))throw fail()
   const target=relation.getAttribute('Target')||'',mode=relation.getAttribute('TargetMode')
   const part=target.startsWith('/')?target.slice(1):'xl/'+target
   if((mode&&mode!=='Internal')||!part.startsWith('xl/worksheets/')||!partsRe.test(part)||seen.has(part))throw fail()
   seen.add(part)
   const grid=await xml(part,'worksheet',sheetNS),hidden=[]
   for(const range of children(child(grid,'cols'),'col')){
    const width=range.getAttribute('width')
    if(!isTrue(range.getAttribute('hidden'))&&!(width!==null&&Number(width)===0))continue
    const min=Number(range.getAttribute('min')),max=Number(range.getAttribute('max'))
    if(!Number.isInteger(min)||!Number.isInteger(max)||min<1||max>16384||min>max||hidden.length>=128)throw fail()
    hidden.push([min,max])
   }
   const defaultHidden=isTrue(child(grid,'sheetFormatPr')?.getAttribute('zeroHeight'))
   let isContent=false
   let rowNumber=0
   for(const row of children(child(grid,'sheetData'),'row')){
    signal?.throwIfAborted()
    const label=row.getAttribute('r')
    rowNumber=label===null?rowNumber+1:Number(label)
    if(!Number.isInteger(rowNumber)||rowNumber<1||rowNumber>1048576)throw fail()
    const height=row.getAttribute('ht')
    if(isTrue(row.getAttribute('hidden'))||(height!==null&&Number(height)===0)||(defaultHidden&&!(Number(height)>0)))continue
    if(++rows>maxRows)throw budget()
    const values=[]
    let col=0
    for(const cell of children(row,'c')){
     col=column(cell.getAttribute('r'))??col+1
     if(hidden.some(([min,max])=>min<=col&&col<=max))continue
     if(++cells>maxCells)throw budget()
     const t=cell.getAttribute('t'),value=child(cell,'v')?.textContent??''
     // Formula text is never included; use only the saved display value.
     if(child(cell,'f')&&!value)continue
     let text=value
     if(t==='inlineStr')text=child(cell,'f')?value:rich(child(cell,'is'))
     else if(t==='s'&&value){
      if(!/^\d+$/.test(value)||!strings[Number(value)])throw fail()
      const pos=Number(value)
      if(!usedStrings.has(pos))usedStrings.set(pos,rich(strings[pos]))
      text=usedStrings.get(pos)
     }
     else if(t==='b'&&value)text=value==='1'?'TRUE':value==='0'?'FALSE':value
     text=cleanField(text)
     if(!text)continue
     if(col>maxCols||text.length>maxChars)throw budget()
     values[col-1]=text
    }
    if(!values.length)continue
    if(!isContent){put('工作表：'+(cleanField(sheet.getAttribute('name')||'')||String(index+1)));isContent=true}
    put('第 '+rowNumber+' 行\t'+values.join('\t'))
   }
  }
  if(!lines.length)throw Error('Excel 没有可读取的可见单元格值。')
  return lines.join('\n')
 }catch(err){
  signal?.throwIfAborted()
  if(/^(?:Excel |无法读取 Excel)/.test(err?.message||''))throw err
  throw fail()
 }
}
