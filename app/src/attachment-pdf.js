import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {WorkerMessageHandler} from 'pdfjs-dist/legacy/build/pdf.worker.mjs'
import {element as el} from './attachment-previews.js'

// The worker is bundled locally; previews don't fetch URLs, follow annotations,
// run document actions, or load embedded forms.
globalThis.pdfjsWorker={WorkerMessageHandler}
const maxPages=2000,maxCanvases=6
export function previewPDF(data,host,active){
 const task=getDocument({
  data,isEvalSupported:false,disableFontFace:true,useSystemFonts:true,
  disableAutoFetch:true,disableStream:true,disableRange:true,enableXfa:false,
  maxImageSize:16*1024*1024,canvasMaxAreaInBytes:32*1024*1024
 })
 const note=el('div','att-message','正在载入 PDF…')
 host.append(note)
 let closed=false,frame=0,observer,rendering,running=false,doc,width=0
 const alive=()=>!closed&&active()
 const slots=[],painted=new Set()
 let wanted=new Set()
 function remove(i){
  const paper=slots[i]
  const canvas=paper.querySelector('canvas')
  if(canvas)canvas.width=canvas.height=0
  paper.replaceChildren()
  painted.delete(i)
 }
 function ratio(page){
  const base=page.getViewport({scale:1})
  if(!(base.width>0&&base.height>0&&Number.isFinite(base.width+base.height)))throw Error()
  return Math.min(8,Math.max(.15,base.width/base.height))
 }
 function schedule(){
  if(!frame&&alive())frame=requestAnimationFrame(reconcile)
 }
 // Maintain the entire scroll range, but only keep a handful of page bitmaps.
 // Locate the first visible page with a binary search, including after jumps.
 function reconcile(){
  frame=0
  if(!alive()||!slots.length)return
  const bounds=host.getBoundingClientRect()
  const nextWidth=slots[0].clientWidth
  if(!nextWidth)return
  let start=0,end=slots.length-1
  while(start<end){
   const mid=(start+end)>>1
   if(slots[mid].getBoundingClientRect().bottom<bounds.top)start=mid+1
   else end=mid
  }
  const next=new Set([start])
  let i=start+1
  while(i<slots.length&&next.size<maxCanvases&&slots[i].getBoundingClientRect().top<bounds.bottom)next.add(i++)
  if(i<slots.length&&next.size<maxCanvases)next.add(i)
  if(start>0&&next.size<maxCanvases)next.add(start-1)
  const resized=Math.abs(width-nextWidth)>8
  width=nextWidth
  wanted=next
  for(const index of painted)if(resized||!next.has(index))remove(index)
  if(rendering&&(resized||!next.has(rendering.index)))rendering.job.cancel()
  void paint()
 }
 async function paint(){
  if(running||!alive())return
  running=true
  try{
   while(alive()){
    const index=Array.from(wanted).find(n=>!painted.has(n))
    if(index===undefined)break
    const paper=slots[index]
    let page,canvas
    try{
     page=await doc.getPage(index+1)
     if(!alive()||!wanted.has(index))continue
     const aspect=ratio(page)
     if(+paper.style.aspectRatio!==aspect){paper.style.aspectRatio=String(aspect);schedule()}
     const base=page.getViewport({scale:1})
     const pixels=Math.max(240,width*Math.min(window.devicePixelRatio||1,1.6))
     const scale=Math.min(pixels/base.width,2200/base.height,2000/base.width,Math.sqrt(2500000/base.width/base.height))
     const viewport=page.getViewport({scale})
     canvas=el('canvas','att-pdf-canvas')
     canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height))
     const job=page.render({canvasContext:canvas.getContext('2d'),viewport})
     rendering={job,index}
     await job.promise
     if(!alive()||!wanted.has(index))continue
     paper.replaceChildren(canvas)
     painted.add(index)
    }catch(error){
     if(!alive()||!wanted.has(index)||error?.name==='RenderingCancelledException')continue
     paper.replaceChildren(el('div','att-message','此页无法预览，请下载查看。'))
     painted.add(index)
    }finally{
     rendering=null
     if(canvas&&!canvas.isConnected)canvas.width=canvas.height=0
     page?.cleanup()
    }
   }
  }finally{running=false}
 }
 task.promise.then(async pdf=>{
  if(!alive())return
  doc=pdf
  const first=await doc.getPage(1)
  if(!alive())return
  const aspect=ratio(first)
  const fragment=document.createDocumentFragment()
  for(let i=0;i<Math.min(doc.numPages,maxPages);i++){
   const page=el('div','att-pdf-page'),paper=el('div','att-page-paper')
   paper.style.aspectRatio=String(aspect)
   page.dataset.page=String(i+1)
   page.setAttribute('role','group')
   page.setAttribute('aria-label','第 '+(i+1)+' 页，共 '+doc.numPages+' 页')
   page.append(paper,el('div','att-folio',(i+1)+' / '+doc.numPages))
   slots.push(paper);fragment.append(page)
  }
  if(pdf.numPages>maxPages)fragment.append(el('div','att-message','预览仅展示前 '+maxPages+' 页，请下载原件查看全文。'))
  host.replaceChildren(fragment)
  observer=new ResizeObserver(schedule);observer.observe(host)
  host.addEventListener('scroll',schedule,{passive:true})
  schedule()
 }).catch(()=>{if(alive())host.replaceChildren(el('div','att-message','此 PDF 无法预览（可能已加密或文件受损），仍可下载原件。'))})
 return ()=>{
  closed=true
  if(frame)cancelAnimationFrame(frame)
  host.removeEventListener('scroll',schedule)
  observer?.disconnect()
  rendering?.job.cancel()
  for(const i of painted)remove(i)
  task.destroy().catch(()=>{})
 }
}
