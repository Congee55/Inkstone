// Windows: the trusted host shows the file picker, and returns a short-lived
// handle, never a path. Transfer chunks rather than megabyte-sized RPC strings.
// Browser/offline builds retain their own HTML input fallback.
import {modal,closeModal,esc,toast} from './ui.js'

const MiB=1024*1024
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
// WebView may discard an RPC response on navigation. Limit every wait so
// this toolbar can always be used again. The first call includes human time
// in the dialog; subsequent calls only transfer metadata or a small chunk.
async function bounded(action,ms){
 let timer
 try{
  return await Promise.race([action(),new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('文件选择器长时间没有响应，请重试或使用备用选择器。')),ms)
  })])
 }finally{clearTimeout(timer)}
}
let choosing=false
export const hasNativePicker=()=>['inkAssetPick','inkAssetInfo','inkAssetChunk','inkAssetRelease'].every(key=>typeof globalThis[key]==='function')

async function readNative(ticket,kind){
 let status
 const deadline=Date.now()+90000
 do{
  if(Date.now()>deadline)throw Error('读取超时。请确认文件已下载到本机，然后重试。')
  status=await bounded(()=>globalThis.inkAssetInfo(ticket),15000)
  if(status?.state==='pending')await pause(80)
 }while(status?.state==='pending')
 if(status?.state==='cancelled')return []
 if(status?.state!=='ready')throw Error(status?.error||'无法读取所选文件。')
 const entries=status.files
 if(!Array.isArray(entries)||!entries.length||entries.length>(kind==='image'?1:10))throw Error('所选文件数量不正确。')
 const files=[]
 let total=0
 for(const [index,info] of entries.entries()){
  if(!info||!Number.isInteger(info.size)||info.size<0||info.size>(kind==='image'?15:64)*MiB||
     typeof info.name!=='string'||!info.name||/[\\/]/.test(info.name)||(total+=info.size)>80*MiB)throw Error('所选文件超出限制或信息无效。')
  const segments=[]
  for(let offset=0;offset<info.size;){
   const part=await bounded(()=>globalThis.inkAssetChunk(ticket,index,offset),15000)
   if(typeof part!=='string'||!part.length||part.length>MiB)throw Error('文件传输未完成，请重试。')
   const raw=atob(part)
   if(!raw.length||offset+raw.length>info.size)throw Error('文件数据不完整，请重试。')
   const b=new Uint8Array(raw.length)
   for(let i=0;i<raw.length;i++)b[i]=raw.charCodeAt(i)
   segments.push(b);offset+=b.length
  }
  files.push(new File(segments,info.name,{type:'application/octet-stream'}))
 }
 return files
}

export async function nativePickAssets(kind,fallback){
 if(choosing){toast('已有一个文件选择窗口，请先完成选择。');return []}
 choosing=true
 let ticket
 try{
  ticket=await bounded(()=>globalThis.inkAssetPick(kind),5*60*1000)
  if(!ticket)throw Error('没有收到系统文件选择器的响应。')
  return await readNative(ticket,kind)
 }catch(err){
  const msg=String(err?.message||err||'读取失败。').slice(0,250)
  const accept=kind==='image'?'accept=".png,.jpg,.jpeg,.webp,.gif"':'multiple'
  // An actual visible file input works even on a runtime that ignores a
  // programmatic showPicker()/click() on a hidden input.
  const d=modal('未能插入'+(kind==='image'?'图片':'附件'),'<p class="wrappable">'+esc(msg)+'</p><p class="subtle">可以改用下方的备用选择器，或关闭窗口后把文件拖到正文里。</p><label>使用备用选择器<input id="asset-retry" type="file" '+accept+'></label><footer><button type="button" data-act="close" class="neutral">取消</button></footer>')
  d.querySelector('#asset-retry').onchange=e=>{
   const files=Array.from(e.target.files||[])
   if(files.length){closeModal();fallback(files)}
  }
  return []
 }finally{
  choosing=false
  if(ticket)bounded(()=>globalThis.inkAssetRelease(ticket),2000).catch(()=>{/* Host expires abandoned selections. */})
 }
}
