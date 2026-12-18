import {saveWriter} from './save-queue.js'
export const DESKTOP_WRITE_COALESCE_MS=90
const env=globalThis
export const isDesktopVault=()=>typeof env.inkVaultIndex==='function'
export function requireDesktopVaultBridge(){
  if(env.chrome?.webview && !isDesktopVault())throw Error('无法连接砚记的本机存储。桌面版不会退回到另一份浏览器笔记库。')
}
async function call(name,...args){
  const action=env[name]
  if(typeof action!=='function')throw Error('仅 Windows 桌面版支持直接访问笔记库文件夹')
  try{return await action(...args)}catch(e){throw e instanceof Error?e:new Error(String(e))}
}
export const desktopVaultIndex=()=>call('inkVaultIndex')
export const desktopReadNote=id=>call(typeof env.inkVaultReadRefs==='function'?'inkVaultReadRefs':'inkVaultRead',id)
export const desktopFingerprint=id=>typeof env.inkVaultFingerprint==='function'?call('inkVaultFingerprint',id):Promise.resolve(undefined)
export const desktopWriteVault=(meta,notes,guard={})=>call('inkVaultWrite',{meta,notes,...guard})
export const vaultInfo=(id='')=>call('inkVaultInfo',id)
export const chooseVaultFolder=async()=>(await call('inkVaultChoose'))||null
export const openVaultDirectory=kind=>call('inkVaultOpen',kind)
let moving=false
let queue=saveWriter({write:desktopWriteVault,delay:DESKTOP_WRITE_COALESCE_MS})
export function bindDesktopWriter(write,notify){
 if(queue.busy())throw Error('当前库的修改还未落盘，不能改用其他存储。')
 queue=saveWriter({write,notify,delay:DESKTOP_WRITE_COALESCE_MS})
}
export const desktopBusy=()=>moving||queue.busy()
export const desktopFailure=()=>queue.failed()
export const queueDesktopWrite=(meta,notes)=>queue.put(meta,notes)
export const drainDesktopWrites=(manual=false)=>queue.drain(manual)
const drain=()=>drainDesktopWrites(false)
export async function moveVault(path){
  if(moving)throw Error('笔记库正在复制中')
  moving=true
  try{await drain();return await call('inkVaultMove',path)}
  finally{moving=false}
}

// A destructive revision cannot be coalesced with an earlier note save. Commit
// on the native side first and check the actual file index before updating IDB.
export async function desktopClearTrash(request){
  if(moving)throw Error('笔记库正在复制中，请稍后重试。')
  if(typeof env.inkVaultClearTrash!=='function')throw Error('当前桌面程序不支持清空回收站，请更新后重试。')
  await drain()
  let problem
  try{await call('inkVaultClearTrash',request)}catch(e){problem=e}
  let index
  try{index=await desktopVaultIndex()}catch{}
  const {meta,ids}=index||{}
  if(meta?.vaultId===request.vaultId&&Array.isArray(ids)){
    const files=new Set(ids)
    if(meta.serial===request.serial+1&&!meta.folderTrash?.length&&files.has(meta.current)&&request.targets.every(t=>!files.has(t.id)))return
    if(meta.serial===request.serial&&request.targets.every(t=>files.has(t.id)))throw problem||Error('磁盘回读确认回收站尚未清空。')
  }
  throw Object.assign(Error('无法核实磁盘上的清空结果。请先备份并重新打开笔记库，再核对回收站。'),{uncertain:true})
}

