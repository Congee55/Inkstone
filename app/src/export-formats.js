import DOMPurify from 'dompurify'
import html2canvas from 'html2canvas'
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, ImageRun,
  Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun,
  UnderlineType, WidthType
} from 'docx'
import {download, esc, title} from './ui.js'

const MIME={
  html:'text/html;charset=utf-8',
  docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf:'application/pdf'
}
const FONT='Microsoft YaHei'
const IMAGE=/^data:image\/(?:png|jpeg|webp|gif);base64,[\da-z+/=\s]+$/i
const TAGS='article section div details summary p br strong b em i u s strike del sub sup a code pre blockquote hr h1 h2 h3 h4 h5 h6 span mark table thead tbody tfoot tr th td ul li ol img figure figcaption'.split(' ')
const ATTRS='style alt title href src colspan rowspan start width height open data-fold data-fold-title data-collapsed data-type data-checked data-language data-code-title data-title data-image-crop data-image-align data-cell-background data-attachment data-attachment-name data-name data-file-name'.split(' ')
const headings=[HeadingLevel.HEADING_1,HeadingLevel.HEADING_2,HeadingLevel.HEADING_3,HeadingLevel.HEADING_4,HeadingLevel.HEADING_5,HeadingLevel.HEADING_6]
const px=s=>/^\d+(?:\.\d+)?(?:px)?$/i.test(String(s??''))?Math.max(1,Math.min(1200,parseFloat(s))):null
const colorValid=c=>typeof c==='string'&&/^(?:#[0-9a-f]{3,8}|rgba?\([\d., %/]+\)|[a-z]{3,20})$/i.test(c)&&CSS.supports('color',c)
const element=(tag,cls,content)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(content)n.textContent=content;return n}
function validLink(raw){
  try{
    const u=new URL(raw)
    return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password
  }catch{return false}
}
function sanitizeContent(html){
  const f=DOMPurify.sanitize(String(html??''),{ALLOWED_TAGS:TAGS,ALLOWED_ATTR:ATTRS,ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,RETURN_DOM_FRAGMENT:true})
  for(const n of f.querySelectorAll('td[data-cell-background],th[data-cell-background]')){
    if(!n.style.backgroundColor&&colorValid(n.dataset.cellBackground))n.style.backgroundColor=n.dataset.cellBackground
  }
  for(const n of f.querySelectorAll('[style]')){
    const s=n.style
    const vals={
      color:s.color,
      backgroundColor:s.backgroundColor,
      fontSize:s.fontSize,
      width:s.width,
      height:s.height,
      textAlign:s.textAlign
    }
    n.removeAttribute('style')
    for(const p of ['color','backgroundColor'])if(colorValid(vals[p]))n.style[p]=vals[p]
    const size=px(vals.fontSize)
    if(size)n.style.fontSize=Math.min(96,Math.max(8,size))+'px'
    if(n.matches('img'))for(const p of ['width','height']){
      const v=px(vals[p])||px(n.getAttribute(p))
      if(v)n.style[p]=v+'px'
    }
    if(['left','center','right','justify'].includes(vals.textAlign))n.style.textAlign=vals.textAlign
  }
  for(const a of f.querySelectorAll('a')){
    if(!validLink(a.getAttribute('href')))a.replaceWith(...a.childNodes)
    else {a.target='_blank';a.rel='noopener noreferrer'}
  }
  for(const n of f.querySelectorAll('img')){
    if(!IMAGE.test(n.getAttribute('src')||''))n.replaceWith(element('span','asset-label','[图片：'+(n.alt||'未包含')+']'))
    else{
      const w=px(n.getAttribute('width')),h=px(n.getAttribute('height'))
      if(w&&!n.style.width)n.style.width=w+'px'
      if(h&&!n.style.height)n.style.height=h+'px'
      n.removeAttribute('width');n.removeAttribute('height')
    }
  }
  for(const n of f.querySelectorAll('[data-attachment], [data-type="attachment"]')){
    const label=n.dataset.attachmentName||n.dataset.fileName||n.dataset.name||n.getAttribute('title')||n.textContent.trim()||'附件'
    n.replaceWith(element('p','asset-label','附件：'+label))
  }
  for(const n of f.querySelectorAll('li[data-type="taskItem"],li[data-checked]')){
    const body=n.querySelector(':scope > div')||n
    const first=body.querySelector(':scope > p')||body
    first.prepend(element('span','task-mark',n.dataset.checked==='true'?'☑ ':'☐ '))
    n.classList.add('export-task')
  }
  for(const n of f.querySelectorAll('section[data-fold]')){
    const d=element('details','export-fold')
    d.open=n.dataset.collapsed!=='true'
    const caption=n.querySelector(':scope > [data-fold-title]')
    const s=element('summary','',caption?'':'折叠块')
    if(caption){s.append(...caption.childNodes);caption.remove()}
    d.append(s,...n.childNodes);n.replaceWith(d)
  }
  for(const n of f.querySelectorAll('pre')){
    n.classList.add('export-code')
    const cap=n.getAttribute('data-code-title')||n.getAttribute('data-title')||n.getAttribute('title')
    if(cap&&!n.previousElementSibling?.classList.contains('code-caption')){
      n.before(element('p','code-caption',cap))
    }
  }
  return f
}
const styles=prefix=>{
  const s=(tag)=>prefix+' '+tag
  return `${prefix}{box-sizing:border-box;background:white;color:#202530;font:16px/1.52 "Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",Arial,sans-serif;text-align:left;overflow-wrap:anywhere;text-wrap:wrap}
${prefix} *,${prefix} *::before,${prefix} *::after{box-sizing:border-box}
${s('.export-title')}{margin:0 0 11px;color:#25203d;font-size:31px;font-weight:720;line-height:1.25}
${s('.export-tags')}{margin:0 0 19px;color:#625672;font-size:13px}
${s('p')}{margin:0 0 12px;white-space:pre-wrap}
${s('h1')},${s('h2')},${s('h3')},${s('h4')},${s('h5')},${s('h6')}{color:#27233b;line-height:1.32;margin:19px 0 9px;text-wrap:wrap}
${s('h1')}{font-size:26px}${s('h2')}{font-size:23px}${s('h3')}{font-size:21px}${s('h4')}{font-size:19px}${s('h5')}{font-size:17px}${s('h6')}{font-size:16px}
${s('a')}{color:#634ea2;text-decoration:underline}
${s('blockquote')}{margin:13px 0;padding:6px 13px;border-left:3px solid #b4a2de;background:#f7f5fc}
${s('blockquote p:last-child')},${s('td p:last-child')},${s('th p:last-child')}{margin-bottom:0}
${s('pre')}{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 Consolas,"Microsoft YaHei UI","Noto Sans Mono",monospace;background:#f5f4fa;padding:11px 13px;margin:9px 0 13px;border-radius:5px}
${s('code')}{font-family:Consolas,"Microsoft YaHei UI","Noto Sans Mono",monospace}
${s(':not(pre)>code')}{color:#543d76;background:#f5effa;border-radius:3px;padding:1px 3px}
${s('.code-caption')}{margin:12px 0 -5px;color:#534267;font-weight:700}
${s('table')}{border-collapse:collapse;width:100%;table-layout:fixed;margin:11px 0 15px}
${s('th')},${s('td')}{border:1px solid #c9c1d3;padding:5px 7px;vertical-align:top;overflow-wrap:anywhere}
${s('th')}{background:#ede8f7;font-weight:700;text-align:left}
${s('ul')},${s('ol')}{margin:5px 0 12px;padding-left:24px}
${s('li')}{margin:3px 0}${s('li p')}{margin:0}${s('.export-task')}{list-style:none;margin-left:-12px}
${s('img')}{display:block;max-width:100%;height:auto;max-height:825px;object-fit:contain;margin:9px auto}
${s('img[data-image-align=left]')}{margin-left:0;margin-right:auto}
${s('img[data-image-align=right]')}{margin-left:auto;margin-right:0}
${s('figure')}{margin:10px 0}
${s('.export-fold')},${s('details')}{margin:10px 0;padding:8px 12px 2px;border:1px solid #d4cbe8;border-radius:5px}
${s('summary')},${s('.export-fold-title')}{color:#51397b;font-weight:700;break-after:avoid}
${s('summary')}{cursor:pointer;margin-bottom:6px}
${s('.export-fold-title')}{margin:0 0 8px;padding-left:9px;border-left:2px solid #b4a2de}
${s('details[open] > summary')}{margin-bottom:8px}
${s('.asset-label')}{color:#615274}
${s('hr')}{border:0;border-top:1px solid #d6cfdf;margin:17px 0}
${s('mark')}{background-color:#ffee9e}
`
}
export function makeContent(note,html,{expand=false}={}){
  const root=element('article','inkstone-export-sheet')
  root.append(element('h1','export-title',title(note)))
  if(Array.isArray(note.tags)&&note.tags.length)root.append(element('p','export-tags',note.tags.map(x=>'#'+x).join('  ')))
  root.append(sanitizeContent(html))
  if(expand)for(const el of root.querySelectorAll('details')){
    // A static document does not need disclosure controls. Native details
    // markers can render as stray list numbers in a raster PDF, and closed
    // content is invisible when a print engine lays it out.
    const block=element('div','export-fold')
    const caption=el.querySelector(':scope > summary')
    if(caption){
      const staticTitle=element('p','export-fold-title')
      staticTitle.append(...caption.childNodes)
      caption.replaceWith(staticTitle)
    }
    block.append(...el.childNodes)
    el.replaceWith(block)
  }
  return root
}
async function applyImageCrops(root){
  for(const n of root.querySelectorAll('img[data-image-crop]')){
    const coordinates=(n.dataset.imageCrop||'').split(',').map(Number)
    n.removeAttribute('data-image-crop')
    if(coordinates.length!==4||coordinates.some(v=>!Number.isFinite(v)||v<0||v>1))continue
    let [x,y,w,h]=coordinates
    w=Math.min(w,1-x);h=Math.min(h,1-y)
    if(w<=0||h<=0)continue
    try{
      const img=new Image()
      img.src=n.getAttribute('src')
      await img.decode()
      const sw=img.naturalWidth*w,sh=img.naturalHeight*h
      const k=Math.min(1,1800/sw,1800/sh)
      const c=document.createElement('canvas')
      c.width=Math.max(1,Math.round(sw*k));c.height=Math.max(1,Math.round(sh*k))
      c.getContext('2d').drawImage(img,img.naturalWidth*x,img.naturalHeight*y,sw,sh,0,0,c.width,c.height)
      n.src=c.toDataURL('image/png')
      n.style.height=''
      c.width=c.height=1
    }catch{}
  }
}
export async function exportHTML(note,html){
  const content=makeContent(note,html)
  await applyImageCrops(content)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'"><title>${esc(title(note))}</title><style>html{background:#f6f4f9}body{margin:0}${styles('.inkstone-export-sheet')}.inkstone-export-sheet{margin:30px auto;width:min(94%,840px);padding:clamp(18px,4.2vw,48px);border:1px solid #e2dce9;border-radius:10px}@media print{html{background:white}.inkstone-export-sheet{border:0;margin:0;padding:0;width:auto}.inkstone-export-sheet details::details-content{content-visibility:visible;display:block}tr,img{break-inside:avoid}}</style></head><body>${content.outerHTML}</body></html>`
}
const rgbaCanvas=()=>document.createElement('canvas').getContext('2d')
function hexColor(c){
  if(!c||!colorValid(c)||c==='transparent')return undefined
  const ctx=rgbaCanvas()
  if(!ctx)return undefined
  ctx.fillStyle=c
  const v=ctx.fillStyle
  if(/^#[a-f0-9]{6}$/i.test(v))return v.slice(1).toUpperCase()
  const match=/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(v)
  if(!match)return undefined
  const a=match[4]==null?1:Number(match[4])
  if(!a)return undefined
  return match.slice(1,4).map(i=>Math.round(Number(i)*a+255*(1-a)).toString(16).padStart(2,'0')).join('').toUpperCase()
}
const wordText=(value,options={})=>new TextRun({text:value,...options})
function inlineStyle(n,options={}){
  const o={...options}
  const tag=n.tagName
  if(['B','STRONG','TH'].includes(tag))o.bold=true
  if(['I','EM'].includes(tag))o.italics=true
  if(tag==='U')o.underline={type:UnderlineType.SINGLE}
  if(['S','DEL','STRIKE'].includes(tag))o.strike=true
  if(tag==='SUP')o.superScript=true
  if(tag==='SUB')o.subScript=true
  if(tag==='CODE')o.font='Consolas'
  const c=hexColor(n.style?.color),bg=hexColor(n.style?.backgroundColor),size=px(n.style?.fontSize)
  if(c)o.color=c
  if(bg||tag==='MARK')o.shading={type:ShadingType.CLEAR,fill:bg||'FFEE9E'}
  if(size)o.size=Math.round(size*1.5)
  return o
}
function extractImage(n){
  return new Promise((resolve)=>{
    const img=new Image()
    const error=()=>resolve(null)
    img.onerror=error
    img.onload=()=>{
      try{
        const rawWidth=img.naturalWidth,rawHeight=img.naturalHeight
        if(!rawWidth||!rawHeight)return error()
        const scale=Math.min(1,1700/rawWidth,1700/rawHeight)
        const canvas=document.createElement('canvas')
        canvas.width=Math.max(1,Math.round(rawWidth*scale));canvas.height=Math.max(1,Math.round(rawHeight*scale))
        const context=canvas.getContext('2d')
        context.drawImage(img,0,0,canvas.width,canvas.height)
        const data=Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),x=>x.charCodeAt(0))
        const reqW=px(n.style.width)||rawWidth,reqH=px(n.style.height)||reqW*rawHeight/rawWidth
        const factor=Math.min(1,620/reqW,700/reqH)
        const width=Math.max(1,Math.round(reqW*factor))
        const height=Math.max(1,Math.round(reqH*factor))
        resolve({data,width,height})
      }catch{error()}
    }
    img.src=n.getAttribute('src')
  })
}
function wordInline(n,options,images){
  if(n.nodeType===3)return n.data?[wordText(n.data,options)]:[]
  if(n.nodeType!==1)return []
  if(n.matches('br'))return [new TextRun({break:1,...options})]
  if(n.matches('img')){
    const picture=images.get(n)
    if(!picture)return [wordText('[图片：'+(n.alt||'无法读取')+']',options)]
    return [new ImageRun({type:'png',data:picture.data,transformation:{width:picture.width,height:picture.height},altText:{title:n.alt||'图片',description:n.alt||'',name:n.alt||'图片'}})]
  }
  const own=inlineStyle(n,options)
  const content=Array.from(n.childNodes).flatMap(child=>wordInline(child,own,images))
  if(n.matches('a[href]')&&content.length)return [new ExternalHyperlink({link:n.href,children:content})]
  return content
}
function para(children,more={}){
  return new Paragraph({children,spacing:{after:140,line:324},...more})
}
function wordBlocks(container,images,ctx={}){
  const chunks=[]
  let inline=[],prefix=ctx.prefix||''
  const emit=(children,more={})=>{
    if(prefix){children=[wordText(prefix),...children];prefix=''}
    chunks.push(para(children,more))
  }
  const flush=()=>{if(inline.length){emit(inline);inline=[]}}
  const ind=ctx.indent?{indent:{left:ctx.indent}}:{}
  for(const n of container.childNodes){
    if(n.nodeType===3){
      if(n.data.trim()||inline.length)inline.push(...wordInline(n,{},images))
      continue
    }
    if(n.nodeType!==1)continue
    if(n.matches('p,h1,h2,h3,h4,h5,h6,summary,figcaption')){
      flush()
      const lvl=/^H[1-6]$/.test(n.tagName)?+n.tagName.slice(1):0
      const titleOpts=n.classList.contains('export-title')?{heading:HeadingLevel.TITLE}:lvl?{heading:headings[lvl-1]}:{}
      const emphasis=n.matches('summary,.code-caption,.export-fold-title')?{bold:true,color:'51397B'}:n.matches('.export-tags,.asset-label')?{color:'655378'}:{}
      const alignment=({center:AlignmentType.CENTER,right:AlignmentType.RIGHT,left:AlignmentType.LEFT,justify:AlignmentType.JUSTIFIED})[n.style.textAlign]
      const children=Array.from(n.childNodes).flatMap(c=>wordInline(c,inlineStyle(n,emphasis),images))
      emit(children,{...ind,...titleOpts,...(alignment?{alignment}:{})})
    }else if(n.matches('pre')){
      flush()
      const content=n.textContent.replace(/\r\n?/g,'\n').split('\n')
      for(const line of content)chunks.push(para([wordText(line,{font:'Consolas',size:20})],{...ind,shading:{type:ShadingType.CLEAR,fill:'F5F4FA'},spacing:{after:0,line:258}}))
    }else if(n.matches('ul,ol')){
      flush()
      const ordered=n.tagName==='OL'
      const start=parseInt(n.getAttribute('start'))||1
      Array.from(n.querySelectorAll(':scope > li')).forEach((li,i)=>{
        const mark=li.classList.contains('export-task')?'':ordered?(start+i)+'.  ':'•  '
        chunks.push(...wordBlocks(li,images,{...ctx,indent:(ctx.indent||0)+290,prefix:mark}))
      })
    }else if(n.matches('table')){
      flush()
      const rows=Array.from(n.querySelectorAll(':scope > tr,:scope > thead > tr,:scope > tbody > tr,:scope > tfoot > tr'))
      const size=Math.max(1,...rows.map(tr=>Array.from(tr.cells).reduce((sum,c)=>sum+c.colSpan,0)))
      const tableRows=rows.filter(tr=>tr.cells.length).map(tr=>new TableRow({children:Array.from(tr.cells).map(td=>{
        const sub=wordBlocks(td,images)
        return new TableCell({
          children:sub.length?sub:[para([])],
          width:{size:Math.round(100*td.colSpan/size),type:WidthType.PERCENTAGE},
          columnSpan:td.colSpan,rowSpan:td.rowSpan||1,
          ...((hexColor(td.style.backgroundColor)||td.tagName==='TH')?{shading:{type:ShadingType.CLEAR,fill:hexColor(td.style.backgroundColor)||'EDE8F7'}}:{})
        })
      })}))
      if(tableRows.length)chunks.push(new Table({width:{size:100,type:WidthType.PERCENTAGE},rows:tableRows}))
    }else if(n.matches('img')){
      flush();chunks.push(para(wordInline(n,{},images),{...ind,alignment:({left:AlignmentType.LEFT,right:AlignmentType.RIGHT})[n.dataset.imageAlign]||AlignmentType.CENTER}))
    }else if(n.matches('hr')){
      flush();chunks.push(para([],{border:{bottom:{style:BorderStyle.SINGLE,color:'D6CFDF',size:6,space:1}},...ind}))
    }else if(n.matches('blockquote')){
      flush();chunks.push(...wordBlocks(n,images,{...ctx,indent:(ctx.indent||0)+330}))
    }else if(n.matches('section,article,div,details,figure')){
      flush()
      if(prefix){chunks.push(...wordBlocks(n,images,{...ctx,prefix}));prefix=''}
      else chunks.push(...wordBlocks(n,images,{...ctx,prefix:''}))
    }else inline.push(...wordInline(n,{},images))
  }
  flush()
  return chunks
}
async function exportDocx(note,html){
  const root=makeContent(note,html,{expand:true})
  await applyImageCrops(root)
  const images=new Map()
  // Sequential image conversion bounds peak memory for large notes.
  for(const n of root.querySelectorAll('img'))images.set(n,await extractImage(n))
  const font={ascii:FONT,hAnsi:FONT,eastAsia:FONT,cs:FONT}
  const d=new Document({
    title:title(note),creator:'砚记',description:'砚记本地笔记',
    styles:{default:{document:{run:{font,size:22,color:'202530'},paragraph:{spacing:{after:140,line:324}}}}},
    sections:[{properties:{page:{size:{width:11906,height:16838},margin:{top:1000,bottom:1000,left:1000,right:1000}}},children:wordBlocks(root,images)}]
  })
  return await Packer.toBlob(d)
}

const PDF_W=595.28,PDF_H=841.89,MX=41,MY=42
const DRAW_W=PDF_W-2*MX
const CSS_W=Math.round(DRAW_W*4/3)
const CSS_H=Math.floor((PDF_H-2*MY)*CSS_W/DRAW_W)
const enc=new TextEncoder()
function pdfBytes(pages,name){
  const chunks=[],offsets=[0]
  let position=0
  const add=(x)=>{
    const a=typeof x==='string'?enc.encode(x):x
    chunks.push(a);position+=a.length
  }
  const begin=i=>{offsets[i]=position;add(i+' 0 obj\n')}
  const end=()=>add('\nendobj\n')
  const ids=pages.map((_,i)=>4+i*3)
  const titleUTF='FEFF'+Array.from({length:name.length},(_,i)=>name.charCodeAt(i).toString(16).padStart(4,'0')).join('')
  add('%PDF-1.4\n');add(Uint8Array.of(37,226,227,207,211,10))
  begin(1);add('<< /Type /Catalog /Pages 2 0 R >>');end()
  begin(2);add('<< /Type /Pages /Count '+pages.length+' /Kids ['+ids.map(i=>i+' 0 R').join(' ')+'] >>');end()
  begin(3);add('<< /Title <'+titleUTF+'> /Creator (Inkstone) >>');end()
  const num=n=>n.toFixed(2)
  pages.forEach((p,i)=>{
    const id=ids[i],h=p.cssHeight*DRAW_W/CSS_W
    begin(id);add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+num(PDF_W)+' '+num(PDF_H)+'] /Resources << /XObject << /Im1 '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');end()
    begin(id+1);add('<< /Type /XObject /Subtype /Image /Width '+p.width+' /Height '+p.height+' /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /Length '+p.bytes.length+' >>\nstream\n');add(p.bytes);add('\nendstream');end()
    const draws='q\n'+num(DRAW_W)+' 0 0 '+num(h)+' '+MX+' '+num(PDF_H-MY-h)+' cm\n/Im1 Do\nQ\n'
    begin(id+2);add('<< /Length '+draws.length+' >>\nstream\n'+draws+'endstream');end()
  })
  const ref=position
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n')
  for(const n of offsets.slice(1))add(String(n).padStart(10,'0')+' 00000 n \n')
  add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R /Info 3 0 R >>\nstartxref\n'+ref+'\n%%EOF\n')
  return new Blob(chunks,{type:MIME.pdf})
}
function getBreaks(root){
  const top=root.getBoundingClientRect().top, height=Math.ceil(root.getBoundingClientRect().height)
  const lines=[],prefer=new Set([height]),avoid=[]
  const doc=root.ownerDocument
  const range=doc.createRange()
  const walker=doc.createTreeWalker(root,NodeFilter.SHOW_TEXT)
  let n
  while((n=walker.nextNode())){
    if(!n.data.trim())continue
    range.selectNodeContents(n)
    for(const r of range.getClientRects())if(r.height>0)lines.push([r.top-top,r.bottom-top])
  }
  for(const el of root.querySelectorAll('h1,h2,h3,h4,h5,h6,p,pre,blockquote,li,tr,img,figure,hr')){
    const r=el.getBoundingClientRect(),t=r.top-top,b=r.bottom-top
    if(r.height>0){
      prefer.add(Math.ceil(b+1))
      if(el.matches('tr,img'))avoid.push([t,b])
      if(el.matches('h1,h2,h3,h4,h5,h6,.export-fold-title,.code-caption')&&el.nextElementSibling){
        const next=el.nextElementSibling.getBoundingClientRect()
        if(next.height>0)avoid.push([t,Math.max(b,next.top-top+Math.min(16,next.height))])
      }
    }
  }
  const blocked=[]
  for(const [lo,hi] of [...lines,...avoid.filter(([lo,hi])=>hi-lo<CSS_H-6)].sort((a,b)=>a[0]-b[0])){
    const prev=blocked.at(-1)
    if(prev&&prev[1]>=lo-0.45)prev[1]=Math.max(prev[1],hi+0.45)
    else blocked.push([lo-0.45,hi+0.45])
  }
  const bad=y=>{
    let a=0,b=blocked.length
    while(a<b){
      const m=(a+b)>>>1
      if(blocked[m][1]<=y)a=m+1
      else b=m
    }
    return a<blocked.length&&blocked[a][0]<y
  }
  const result=[]
  const sorted=[...prefer].sort((a,b)=>b-a)
  let y=0
  while(y<height){
    const ideal=Math.min(height,y+CSS_H)
    let next=ideal
    if(ideal<height){
      // Prefer an intact paragraph/row near the bottom, then a line gap.
      const p=sorted.find(c=>c<=ideal&&c>ideal-105&&!bad(c))
      if(p)next=p
      else while(next>ideal-100&&bad(next))next--
      if(bad(next))next=ideal
    }
    if(next<=y)next=ideal
    result.push({y,height:next-y});y=next
  }
  return result
}
function canvasJPEG(canvas){
  return new Promise((resolve,reject)=>{
    canvas.toBlob(async b=>{
      if(!b){reject(Error('PDF 页面无法编码'));return}
      try {resolve(new Uint8Array(await b.arrayBuffer()))}catch(e){reject(e)}
    },'image/jpeg',.95)
  })
}
const pause=()=>new Promise(resolve=>setTimeout(resolve,0))
// About:blank inherits the current origin and CSP. Only the sanitized
// document and explicit export styles enter this isolated layout context.
// In particular, html2canvas never clones the main app/editor per page.
function renderFrame(root,name){
  const frame=element('iframe')
  frame.dataset.inkExportFrame='pdf'
  frame.setAttribute('aria-hidden','true')
  frame.tabIndex=-1
  Object.assign(frame.style,{position:'fixed',left:'-10000px',top:'0',border:'0',width:CSS_W+'px',height:'900px',pointerEvents:'none'})
  document.body.append(frame)
  try{
    const doc=frame.contentDocument
    if(!doc?.head||!doc.body)throw Error('无法创建独立导出版面')
    doc.documentElement.lang='zh-CN'
    doc.title=name
    const css=doc.createElement('style')
    css.textContent='html,body{margin:0;background:white;color-scheme:light}'+styles('.inkstone-export-sheet')+
      '.inkstone-export-sheet{display:flow-root;margin:0;padding:0 0 1px;width:'+CSS_W+'px;font-variant-ligatures:none}'
    doc.head.append(css);doc.body.replaceChildren(root)
    return frame
  }catch(e){frame.remove();throw e}
}
async function readyToRender(root){
  await Promise.all(Array.from(root.querySelectorAll('img')).map(n=>n.decode().catch(()=>{
    n.replaceWith(element('span','asset-label','[图片：'+(n.alt||'无法读取')+']'))
  })))
  await root.ownerDocument.fonts?.ready
}
let pendingPrint
export async function printFormatted(note,html){
  const root=makeContent(note,html,{expand:true})
  await applyImageCrops(root)
  await readyToRender(root)
  pendingPrint?.()
  // WebView2 prints the top-level document. Keep that established entry
  // point, while stopping the layout rules of the live workspace at its
  // screen/print boundary. The snapshot has no keyboard or mouse controls.
  const stage=element('div')
  stage.id='inkstone-print-sheet'
  stage.setAttribute('aria-hidden','true')
  const css=element('style'),s='#inkstone-print-sheet'
  css.textContent=s+'{display:none!important}@media print{'+
    'body:has(>'+s+') > :not('+s+'){display:none!important}'+
    s+'{display:block!important;color-scheme:light}'+styles(s+' > article')+
    s+' :is(h1,h2,h3,h4,h5,h6,.code-caption,.export-fold-title){break-after:avoid}'+
    s+' :is(tr,img){break-inside:avoid}'+
    s+' *{print-color-adjust:exact;-webkit-print-color-adjust:exact}}'
  stage.append(css,root)
  let timer
  const dispose=()=>{
    clearTimeout(timer)
    removeEventListener('afterprint',dispose)
    stage.remove()
    if(pendingPrint===dispose)pendingPrint=null
  }
  pendingPrint=dispose
  try{
    document.body.append(stage)
    addEventListener('afterprint',dispose,{once:true})
    // A host can ignore print requests. Don't keep an unused snapshot forever.
    timer=setTimeout(dispose,120000)
    window.print()
  }catch(e){dispose();throw e}
}
async function exportPdf(note,html){
  if(typeof document.createElement('canvas').getContext!=='function')throw Error('此浏览器不支持 PDF 导出')
  const name=title(note),root=makeContent(note,html,{expand:true})
  await applyImageCrops(root)
  const frame=renderFrame(root,name)
  try{
    await readyToRender(root)
    const slices=getBreaks(root)
    if(slices.length>150)throw Error('单篇超过 150 页，请分段导出，或使用打印另存为 PDF')
    const pages=[]
    for(const s of slices){
      await pause()
      const canvas=await html2canvas(root,{
        width:CSS_W,height:s.height,y:s.y,x:0,scale:2,backgroundColor:'#fff',
        windowWidth:Math.max(CSS_W,880),windowHeight:900,scrollX:0,scrollY:0,
        logging:false,allowTaint:false,useCORS:false,removeContainer:true
      })
      try{
        if(!canvas.width||!canvas.height)throw Error('PDF 页面为空')
        pages.push({width:canvas.width,height:canvas.height,cssHeight:s.height,bytes:await canvasJPEG(canvas)})
      }finally{canvas.width=canvas.height=1}
    }
    return pdfBytes(pages,name)
  }finally{frame.remove()}
}
export async function exportFormatted(format,note,html){
  if(!Object.hasOwn(MIME,format))throw Error('未知文档格式')
  const result=format==='html'?await exportHTML(note,html):format==='docx'?await exportDocx(note,html):await exportPdf(note,html)
  download(title(note)+'.'+format,result,MIME[format])
}
