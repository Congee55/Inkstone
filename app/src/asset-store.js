// One content store per vault. There is no arbitrary path or network API.
// Image nodes and attachment cards contain the content hash, not a blob URL.
const MB=1024*1024, PART=192*1024
const imageType=/^image\/(png|jpeg|gif|webp)$/
const MIME=/^[a-zA-Z0-9_.+-]+\/[a-zA-Z0-9_.+-]+$/
const ext=new Map(Object.entries({
 'image/jpeg':'jpg','image/png':'png','image/gif':'gif','image/webp':'webp','image/bmp':'bmp','image/avif':'avif',
 'application/pdf':'pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx',
 'application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx','application/msword':'doc',
 'text/plain':'txt','text/markdown':'md','text/csv':'csv','audio/mpeg':'mp3','audio/wav':'wav','video/mp4':'mp4'
}))
const suffix=mime=>ext.get(mime.toLowerCase())||'bin'
let vault='',database
const writing=new Map(),reading=new Map()
const native=()=>typeof globalThis.inkVaultAsset==='function'
// Unmounted editors (e.g. HTML import) and v1 host bridges use their original
// embedded form. The live v2 desktop must never silently fall back to IDB.
export const hasAssetVault=()=>!!vault&&(native()||typeof globalThis.inkVaultIndex!=='function')
export const assetVaultId=()=>vault
export function setAssetVault(id){
 if(id&&!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id))throw Error('资源所属库编号无效')
 vault=id||''
}
function same(id){if(!id||id!==vault)throw Error('当前库已改变，取消附件读写')}
export const validRef=(a,image=false)=>!!a&&typeof a.assetId==='string'&&/^[0-9a-f]{64}\.[a-z0-9]{2,6}$/.test(a.assetId)
 &&typeof a.mime==='string'&&a.mime.length<160&&MIME.test(a.mime)&&a.assetId.endsWith('.'+suffix(a.mime))
 &&Number.isSafeInteger(a.size)&&a.size>=0&&a.size<=(image?15:64)*MB&&(!image||imageType.test(a.mime))
 &&!a.src&&!a.data&&!a.inkstoneDiskFile&&!a.inkstoneDiskMime
export function base64(b){
 let out=''
 for(let i=0;i<b.length;i+=32768)out+=String.fromCharCode(...b.subarray(i,i+32768))
 return btoa(out)
}
function decode(data){
 if(typeof data!=='string'||data.length>21*MB)throw Error('附件原件大小或编码无效')
 const s=atob(data),b=new Uint8Array(s.length)
 for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i)
 return b
}
async function hash(bytes){
 if(!globalThis.crypto?.subtle)throw Error('当前环境不支持 SHA-256，无法安全保存或读取附件')
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
 return Array.from(digest,v=>v.toString(16).padStart(2,'0')).join('')
}
function db(){
 if(!database)database=new Promise((ok,fail)=>{
  const op=indexedDB.open('inkstone.assets.2',1)
  op.onupgradeneeded=()=>op.result.createObjectStore('originals')
  op.onblocked=()=>fail(Error('附件存储被其他窗口占用'))
  op.onerror=()=>fail(op.error)
  op.onsuccess=()=>{op.result.onversionchange=()=>{op.result.close();database=null};ok(op.result)}
 }).catch(e=>{database=null;throw e})
 return database
}
async function browserBlob(key,bytes){
 const d=await db()
 return new Promise((ok,fail)=>{
  const tx=d.transaction('originals',bytes?'readwrite':'readonly',bytes?{durability:'strict'}:undefined)
  const store=tx.objectStore('originals')
  const req=store.get(key)
  req.onsuccess=()=>{
   if(bytes&&req.result===undefined)store.add(new Blob([bytes]),key)
  }
  tx.oncomplete=()=>ok(req.result)
  tx.onabort=()=>fail(tx.error||Error('附件写入中断'))
  tx.onerror=()=>{}
 })
}
const scope=(vaultId,{assetId,mime,size},op)=>({op,vaultId,assetId,mime,size,image:imageType.test(mime)})
async function transfer(v,ref,bytes){
 const request=scope(v,ref,bytes?'put':'read')
 const result=bytes||new Uint8Array(ref.size)
 let offset=0
 try{
  do{
   same(v)
   const data=bytes?base64(bytes.subarray(offset,offset+PART)):''
   const reply=await globalThis.inkVaultAsset({...request,offset,data})
   if(bytes){
    if(offset+PART>=ref.size&&reply!==ref.assetId)throw Error('原件保存结果未通过校验')
   }else{
    const part=decode(reply)
    if(part.length!==Math.min(PART,ref.size-offset))throw Error('附件分片不完整')
    result.set(part,offset)
   }
   offset+=PART
  }while(offset<ref.size)
  return result
 }catch(error){
  try{await globalThis.inkVaultAsset({...request,op:'release'})}catch{}
  throw Error(String(error?.message||error))
 }
}
async function verified(bytes,a){
 if(bytes.length!==a.size||await hash(bytes)!==a.assetId.slice(0,64))throw Error('附件原件长度或 SHA-256 不符，未使用错误副本')
 return bytes
}
export async function putAsset(input,mime,{image=imageType.test(mime)}={}){
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input)
 const v=vault
 if(!hasAssetVault())throw Error('没有可用的资源库')
 if(typeof mime!=='string'||!MIME.test(mime)||mime.length>=160||bytes.length>(image?15:64)*MB)throw Error('附件类型或大小无效')
 const assetId=await hash(bytes)+'.'+suffix(mime), key=v+':'+assetId
 const ref={assetId,mime,size:bytes.length}
 same(v)
 if(!validRef(ref,image))throw Error('无效的附件引用')
 if(!writing.has(key))writing.set(key,(async()=>{
  if(native())await transfer(v,ref,bytes)
  else {
   const previous=await browserBlob(key,bytes)
   if(previous)await verified(new Uint8Array(await previous.arrayBuffer()),ref)
  }
 })().finally(()=>writing.delete(key)))
 await writing.get(key)
 same(v)
 return ref
}
export async function readAsset(a){
 if(!a?.assetId){
  if(typeof a?.src==='string'&&/^data:image\/(png|jpeg|gif|webp);base64,/i.test(a.src))return decode(a.src.slice(a.src.indexOf(',')+1))
  if(typeof a?.data==='string'){
   const b=decode(a.data)
   if(b.length===a.size&&b.length<=10*MB)return b
  }
  throw Error('缺少附件原件')
 }
 const v=vault,key=v+':'+a.assetId
 if(!hasAssetVault()||!validRef(a,imageType.test(a.mime)))throw Error('附件引用无效或不属于此库')
 if(!reading.has(key))reading.set(key,(async()=>{
  if(native())return verified(await transfer(v,a),a)
  const original=await browserBlob(key)
  if(!(original instanceof Blob))throw Error('找不到原件：'+a.assetId)
  return verified(new Uint8Array(await original.arrayBuffer()),a)
 })().finally(()=>reading.delete(key)))
 // A PDF parser may transfer/detach its input. Never share an ArrayBuffer.
 const b=await reading.get(key)
 same(v)
 if(b.length!==a.size)throw Error('附件引用长度不一致')
 return b.slice()
}
export async function readAssetRange(a,offset,length){
 if(!Number.isInteger(offset)||!Number.isInteger(length)||offset<0||length<0||offset+length>a.size)throw Error('附件读取范围错误')
 return (await readAsset(a)).slice(offset,offset+length)
}
export async function imageData(a){
 if(!a.assetId)return a.src
 if(!validRef(a,true))throw Error('图片引用无效')
 return 'data:'+a.mime+';base64,'+base64(await readAsset(a))
}
export async function imageSource(a){
 if(!a.assetId)return a.src
 if(!validRef(a,true))throw Error('图片引用无效')
 // Avoid object URL churn for tiny inline icons. Neither representation
 // is ever written into the document or an editor transaction.
 if(a.size<256*1024)return imageData(a)
 return URL.createObjectURL(new Blob([await readAsset(a)],{type:a.mime}))
}
export const releaseSource=url=>{if(typeof url==='string'&&url.startsWith('blob:'))URL.revokeObjectURL(url)}

function collect(value,out=[]){
 if(!value||typeof value!=='object')return out
 if(Array.isArray(value)){for(const child of value)collect(child,out);return out}
 if((value.type==='image'||value.type==='attachment')&&value.attrs)out.push(value)
 for(const key of ['doc','content','versions','notes'])collect(value[key],out)
 return out
}
export function assertInlineSource(value){
 for(const {attrs:a} of collect(value))if(a.assetId||a.inkstoneDiskFile||a.inkstoneDiskMime)throw Error('外部文件不能直接引用本机资源，请导入带原件的备份')
}
export async function compactAssets(value){
 if(!hasAssetVault())return value
 const items=collect(value)
 if(!items.some(n=>!n.attrs.assetId))return value
 const result=structuredClone(value)
 for(const n of collect(result)){
  const a=n.attrs,image=n.type==='image'
  if(a.assetId){if(!validRef(a,image))throw Error('附件元数据无效');continue}
  const bytes=await readAsset(a)
  const mime=image?a.src.slice(5,a.src.indexOf(';')).toLowerCase():a.mime
  const ref=await putAsset(bytes,mime,{image})
  Object.assign(a,ref)
  if(image)a.src=null
  else a.data=''
 }
 return result
}
export async function inlineAssets(value,{missing,imagesOnly=false}={}){
 const result=structuredClone(value)
 for(const n of collect(result)){
  const a=n.attrs,image=n.type==='image'
  if(!a.assetId||imagesOnly&&!image)continue
  try{
   if(!validRef(a,image))throw Error('无效的引用')
   if(image){a.src=await imageData(a);delete a.size;delete a.mime}
   else a.data=base64(await readAsset(a))
   delete a.assetId
  }catch(e){
   const detail={assetId:a.assetId,name:a.name||a.alt||'图片',error:e.message}
   if(!Array.isArray(missing))throw Error('未能导出「'+detail.name+'」：'+e.message)
   missing.push(detail)
  }
 }
 return result
}
