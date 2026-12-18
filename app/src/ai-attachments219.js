import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import './attachment-pdf.js'
import {xlsxAIText} from './ai-sheet222.js'
import {previewHTMLFragment,previewOffice} from './attachment-previews.js'

const MiB=1024*1024,maxText=12500,maxPages=20,maxImage=2*MiB,maxDocument=8*MiB,maxPlain=384*1024
const imageMIME=Object.freeze({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'})
export const aiFileAccept='.txt,.md,.markdown,.csv,.tsv,.json,.log,.yaml,.yml,.ini,.toml,.xml,.srt,.vtt,.css,.js,.ts,.py,.sql,.docx,.xlsx,.pdf,.html,.htm,.png,.jpg,.jpeg,.webp'
const extSet=new Set(aiFileAccept.split(',').map(v=>v.slice(1)))
const decoder=()=>new TextDecoder('utf-8',{fatal:true})
const block=new Set('P H1 H2 H3 H4 H5 H6 BR HR PRE LI BLOCKQUOTE TABLE TR DIV SECTION ARTICLE'.split(' '))
function extract(root){
 const parts=[]
 function walk(node){
  if(node.nodeType===3){parts.push(node.textContent);return}
  for(const n of node.childNodes)walk(n)
  if(block.has(node.nodeName))parts.push('\n')
  else if(node.nodeName==='TD'||node.nodeName==='TH')parts.push('\t')
 }
 walk(root)
 return parts.join('')
}
function validateText(raw){
 const text=raw.replace(/\r\n?/g,'\n').trim()
 if(!text||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))throw Error('文件没有可读取的正文，或包含非文本控制字符。')
 if(text.length>maxText)throw Error('文件正文超过 12,500 字。请手动选择片段或拆分文件。')
 return text
}
function textFrom(data,extension){
 let text
 try{text=decoder().decode(data)}catch{throw Error('请先把文本文件保存为 UTF-8。')}
 return validateText(['html','htm'].includes(extension)?extract(previewHTMLFragment(text)):text)
}
const readASCII=(data,start,end)=>String.fromCharCode(...data.subarray(start,end))
function docxFrom(data){
 if(readASCII(data,0,4)!=='PK\x03\x04')throw Error('这不是有效的 Word .docx 文件。')
 const host=document.createElement('div')
 try{previewOffice(data,'docx',host)}catch{throw Error('无法读取 .docx 正文：文件无效、加密或超过解包限制。')}
 if(host.querySelector('.att-message,.att-cut')||host.textContent.includes('已显示部分内容'))throw Error('Word 文档超过正文提取范围，请拆分后重试。')
 return validateText(extract(host))
}
async function pdfFrom(data,signal){
 if(!/^%PDF-[12]\.[0-9]/.test(readASCII(data,0,8)))throw Error('这不是有效的 PDF 文件。')
 const task=getDocument({data,isEvalSupported:false,disableFontFace:true,useSystemFonts:false,useWorkerFetch:false,
  disableAutoFetch:true,disableStream:true,disableRange:true,enableXfa:false,maxImageSize:1,stopAtErrors:true})
 let cleanup
 const destroy=()=>cleanup??=task.destroy().catch(()=>{})
 signal?.addEventListener('abort',destroy,{once:true})
 try{
  const pdf=await task.promise
  signal?.throwIfAborted()
  if(pdf.numPages>maxPages)throw Error('PDF 超过 20 页，请拆分后重试。')
  let text=''
  for(let i=1;i<=pdf.numPages;i++){
   signal?.throwIfAborted()
   const page=await pdf.getPage(i),reader=page.streamTextContent().getReader()
   try{
    for(;;){
     signal?.throwIfAborted()
     const {value,done}=await reader.read()
     if(done)break
     for(const item of value.items){
      if(typeof item.str!=='string')continue
      text+=item.str+(item.hasEOL?'\n':' ')
      if(text.length>maxText)throw Error('PDF 正文超过 12,500 字，请拆分后重试。')
     }
    }
   }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
   text+='\n'
   page.cleanup()
  }
  if(!text.trim())throw Error('PDF 没有可提取文字。扫描件需先 OCR；不会发送页面图像。')
  return validateText(text)
 }catch(e){
  signal?.throwIfAborted()
  if(e?.name==='PasswordException')throw Error('PDF 已加密，请先在本机解密后再选择。')
  if(!/^PDF |^文件/.test(e?.message||''))throw Error('无法提取 PDF 文字：文件无效或不支持。')
  throw e
 }finally{signal?.removeEventListener('abort',destroy);await destroy()}
}
function imageSize(data,extension){
 const v=new DataView(data.buffer,data.byteOffset,data.byteLength)
 if(extension==='png'){
  if(data.length>=33&&v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a&&v.getUint32(8)===13&&readASCII(data,12,16)==='IHDR')
   return [v.getUint32(16),v.getUint32(20)]
 }else if(extension==='webp'){
  if(data.length>=30&&readASCII(data,0,4)==='RIFF'&&v.getUint32(4,true)+8===data.length&&readASCII(data,8,12)==='WEBP'){
   const type=readASCII(data,12,16)
   if(type==='VP8X'&&(data[20]&0x02)===0&&v.getUint32(16,true)===10){
    const u24=i=>data[i]+256*data[i+1]+65536*data[i+2]+1
    return [u24(24),u24(27)]
   }
   if(type==='VP8 '&&data[23]===0x9d&&data[24]===1&&data[25]===0x2a)return [v.getUint16(26,true)&0x3fff,v.getUint16(28,true)&0x3fff]
   if(type==='VP8L'&&data[20]===0x2f){
    const n=v.getUint32(21,true)
    return [(n&0x3fff)+1,((n>>>14)&0x3fff)+1]
   }
  }
 }else if(data.length>=12&&data[0]===0xff&&data[1]===0xd8){
  for(let i=2;i+4<data.length;){
   if(data[i++]!==0xff)break
   while(data[i]===0xff)i++
   const marker=data[i++]
   if(marker===0xda||marker===0xd9||i+2>data.length)break
   const len=v.getUint16(i)
   if(len<2||i+len>data.length)break
   if(len>=8&&[0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))return [v.getUint16(i+5),v.getUint16(i+3)]
   i+=len
  }
 }
 throw Error('图片扩展名与实际格式不符、图片已损坏，或为暂不支持的动态 WebP。')
}
async function imageFrom(data,extension,mime,signal){
 if(mime&&mime!=='application/octet-stream'&&mime!==imageMIME[extension])throw Error('图片类型与扩展名不一致。')
 const [width,height]=imageSize(data,extension)
 if(!width||!height||width>4096||height>4096||width*height>12e6)throw Error('图片尺寸过大（最长边 4,096 像素且不超过 1,200 万像素）。')
 let bitmap
 const canvas=document.createElement('canvas')
 try{
  try{bitmap=await createImageBitmap(new Blob([data],{type:imageMIME[extension]}))}
  catch{signal?.throwIfAborted();throw Error('图片已损坏或不能解码。')}
  signal?.throwIfAborted()
  if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>12e6||Math.max(bitmap.width,bitmap.height)>4096)throw Error('解码图片尺寸超限。')
  const ratio=Math.min(1,1536/Math.max(bitmap.width,bitmap.height))
  canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio))
  const context=canvas.getContext('2d',{alpha:false})
  if(!context)throw Error('无法转换图片。')
  context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height)
  context.drawImage(bitmap,0,0,canvas.width,canvas.height)
  // Do not use the original bytes. Orientation has already been applied by
  // the decoder; a fresh JPEG does not carry the original EXIF or text chunks.
  const result=canvas.toDataURL('image/jpeg',.86)
  if(!/^data:image\/jpeg;base64,/.test(result)||result.length>1_400_000)throw Error('转换后图片仍过大，请缩小后重试。')
  return result
 }finally{bitmap?.close();canvas.width=canvas.height=0}
}
export async function readAIFile(file,signal){
 signal?.throwIfAborted()
 if(!(file instanceof File))throw Error('请明确选择一个本机文件。')
 const extension=file.name.toLowerCase().split('.').at(-1)
 if(['xls','xlsm','xlsb'].includes(extension))throw Error('不支持 .xls、.xlsm 或 .xlsb。请另存为无宏的 .xlsx 或 UTF-8 CSV/TSV。')
 if(extension==='doc')throw Error('不支持旧版 .doc。请用 Word 另存为 .docx。')
 if(!file.name.includes('.')||!extSet.has(extension)||!file.size)throw Error('文件为空或格式不支持。')
 const image=Object.hasOwn(imageMIME,extension),doc=['docx','pdf','xlsx'].includes(extension)
 if(file.size>(image?maxImage:doc?maxDocument:maxPlain))throw Error('文件过大：图片最多 2 MiB，PDF、DOCX 或 XLSX 8 MiB，文本 384 KiB。')
 const data=new Uint8Array(await file.arrayBuffer())
 signal?.throwIfAborted()
 const label=(image?'图片 · ':'文件 · ')+file.name.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,100)
 if(image)return {kind:'image',label,dataURL:await imageFrom(data,extension,file.type,signal)}
 const text=extension==='pdf'?await pdfFrom(data,signal):extension==='docx'?docxFrom(data):extension==='xlsx'?validateText(await xlsxAIText(data,signal)):textFrom(data,extension)
 signal?.throwIfAborted()
 return {kind:'file',label,text}
}
