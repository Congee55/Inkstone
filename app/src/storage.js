import {uid} from './ui.js'
import {storedDoc} from './editor.js'
import {setAssetVault,compactAssets} from './asset-store.js'
import {normalizeNote} from './doc-identity.js'
import {reasonText,classifySaveError} from './save-queue.js'
import {openCache,readLegacy,localValue,setLocal} from './save-cache.js'
import {
 isDesktopVault,requireDesktopVaultBridge,desktopVaultIndex,desktopReadNote,desktopWriteVault,
 desktopFingerprint,queueDesktopWrite,desktopClearTrash,bindDesktopWriter,drainDesktopWrites,desktopFailure
} from './vault-desktop.js'
export {versionBefore} from './backup-history.js'

const WEB='inkstone.notes.2.web', LAST='inkstone.last-desktop-cache.2'
let cache,dbName,serial=0,lastStored=0,clearing=null,uncertain=false,rescue=false
let head={serial:0},lane=Promise.resolve(),cacheFailure=null,stageFailed=null
let currentState={phase:'opening'},listener=null,recovered=false,unrecorded=null
const hashes=new Map(),unstaged=new Map()
const timings={indexMs:0,bodyMs:0,writeMs:0,cacheMs:0,bootMs:0}
export const vaultCacheName=()=>dbName
export const readOnlyVault=()=>rescue||uncertain
export const pending=()=>!rescue&&(!!clearing||lastStored<serial||!!cacheFailure||uncertain)
export const hasSaveError=()=>!!cacheFailure||!!desktopFailure()||uncertain
export const saveStatus=()=>({...currentState,serial,lastStored,timings:{...timings},recovered})
export function observeSave(fn){listener=fn;fn(saveStatus())}
function publish(next){
 currentState=next
 if(listener)listener(saveStatus())
}
function exclusive(fn){
 const run=lane.then(fn)
 lane=run.catch(()=>{})
 return run
}
function writerState(s){
 if(s.phase==='saved'&&s.ticket<serial)return
 if(s.elapsed!=null)timings.writeMs=s.elapsed
 if(!cacheFailure)publish(s)
}
const validID=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)
const safeNote=(n,id=n?.id)=>n&&validID(id)&&id===n.id&&typeof n.title==='string'&&n.doc?.type==='doc'&&
 (!n.schemaVersion||Number.isInteger(n.schemaVersion)&&n.schemaVersion>=1&&n.schemaVersion<=2)&&
 (n.revision==null||Number.isSafeInteger(n.revision)&&n.revision>=0)&&
 (!n.doc.content||Array.isArray(n.doc.content))&&(!n.versions||Array.isArray(n.versions))&&
 (!n.tags||Array.isArray(n.tags)&&n.tags.every(t=>typeof t==='string'))&&(!n.folder||typeof n.folder==='string')
// Never let Tiptap silently substitute an empty paragraph for unrecognized
// input, including a damaged history snapshot. Use the app's real schema on
// load, *not* import-only styling restrictions or a scan on every keystroke.
// Keep the original JSON separate from this check so rescue can export it.
function readableStructure(n){
 try{
  storedDoc(n.doc)
  for(const v of n.versions||[])storedDoc(v.doc)
  return true
 }catch{return false}
}
function usableAppMeta(meta){
 const strings=v=>Array.isArray(v)&&v.every(x=>typeof x==='string')
 return meta?.settings&&typeof meta.settings==='object'&&!Array.isArray(meta.settings)&&
  strings(meta.tabs)&&strings(meta.recent)&&strings(meta.folders)&&strings(meta.closedFolders)
}
const usableAppNote=n=>typeof n.folder==='string'&&Array.isArray(n.tags)&&Array.isArray(n.versions)
function usableAppIndex(meta,notes){
 if(!usableAppMeta(meta)||!notes.length||!notes.every(usableAppNote))return false
 if(notes.some(n=>!n.trash))return true
 // The editor can present an empty shelf, but an absent inventory is NOT
 // an empty library: the native integrity guard and snapshotDisk still reject it.
 // All remaining documents must be explicit, intact trash records and there
 // must not be any reference to a possibly missing active document.
 const ids=new Set(notes.map(n=>n.id))
 return (meta.current==null||meta.current==='')&&!meta.tabs.length&&
  notes.every(n=>n.trash===true&&Number.isSafeInteger(n.deleted)&&n.deleted>0)&&
  meta.recent.every(id=>ids.has(id))&&
  (!meta.noteOrder||Array.isArray(meta.noteOrder)&&meta.noteOrder.every(id=>ids.has(id)))&&
  (!meta.folderTrash||Array.isArray(meta.folderTrash)&&meta.folderTrash.every(g=>
    typeof g?.root==='string'&&Array.isArray(g.folders)&&g.folders.every(f=>typeof f==='string')&&
    Array.isArray(g.ids)&&g.ids.every(id=>ids.has(id))))
}
const baseline=disk=>({vaultId:disk.meta?.vaultId,serial:disk.meta?.serial||0,metaHash:disk.baseline?.metaHash})
function issue(code,path,message){return {code,path,message}}
const conflict=()=>Object.assign(Error(reasonText.conflict),{code:'conflict'})
function assertHead(disk,expected){
 const observed=baseline(disk)
 if(disk.readOnly||disk.issues?.length||expected.serial!==observed.serial||
    (expected.vaultId&&observed.vaultId&&expected.vaultId!==observed.vaultId)||
    (expected.metaHash&&expected.metaHash!==observed.metaHash))throw conflict()
}
function updateHead(next){
 head=next;lastStored=next.serial
}
function initHead(meta){
 serial=Number(meta?.serial)||0
 if(!isDesktopVault())lastStored=serial
}
function validateIndex(x){
 return Number.isSafeInteger(x?.serial)&&x.serial>0&&validID(x.vaultId)
}
function safeFailure(e,phase='failed'){
 const reason=classifySaveError(e)
 return {phase,reason,error:Error(reasonText[reason])}
}
async function snapshotDisk(disk){
 const notes=[],issues=[...(disk.issues||[])]
 const ids=Array.isArray(disk.ids)?disk.ids:[]
 const start=performance.now()
 for(let i=0;i<ids.length;i+=6){
  const part=ids.slice(i,i+6)
  const batch=await Promise.allSettled(part.map(desktopReadNote))
  for(const [k,row] of batch.entries()){
   const id=part[k]
   if(row.status==='fulfilled'&&safeNote(row.value,id)){
    notes.push(row.value)
    if(!readableStructure(row.value))issues.push({...issue('structure','notes/'+id+'.json','正文或历史结构异常，已保留原文供单独导出。'),noteId:id})
   }else if(!issues.some(x=>x.noteId===id)){
    issues.push({...issue('note','notes/'+id+'.json',row.value?.schemaVersion>2?'格式版本过高，不支持写入':'正文或引用异常，原文件保留'),noteId:id})
   }
  }
 }
 timings.bodyMs=Math.round(performance.now()-start)
 if(!notes.length&&disk.meta)issues.push(issue('empty','notes/','没有找到可打开的正文，未新建或覆盖笔记。'))
 return {notes,issues}
}
function setVault(meta){
 if(validID(meta?.vaultId))setAssetVault(meta.vaultId)
}
export function prepareNotes(meta,notes){
 meta.vaultId||=uid();setVault(meta)
 for(const n of notes)normalizeNote(n,notes)
}
async function rescueState(disk,state,read,extra=[],legacy){
 rescue=true
 const selected=read||await snapshotDisk(disk)
 const issues=[...selected.issues,...extra]
 let cached=[]
 if(cache)try{cached=await cache.rows()}catch{if(!issues.some(x=>x.code==='cache'))issues.push(issue('cache','IndexedDB','无法打开本机缓存，未修改。'))}
 const draft=cache?.readDraft()
 const sources=[{name:'磁盘可读副本',kind:'disk',meta:disk.meta,notes:selected.notes},
   {name:'本机缓存副本（可能含未落盘修改）',kind:'cache',meta:state?.meta,notes:cached.filter(n=>safeNote(n))}]
 if(Array.isArray(draft?.notes)&&draft.notes.length&&(!state?.meta||draft.meta?.serial>state.meta.serial||issues.some(x=>x.code==='draft')))
  sources.push({name:'关闭前暂存的草稿',kind:'draft',meta:draft.meta,notes:draft.notes.filter(n=>safeNote(n))})
 if(legacy?.notes?.length)sources.push({name:'旧版缓存（仅供核对）',kind:'legacy',meta:legacy.meta,notes:legacy.notes.filter(n=>safeNote(n))})
 if(disk.readOnly&&disk.cacheId)setAssetVault('rescue-'+disk.cacheId)
 else setVault(disk.meta||state?.meta)
 return {meta:disk.meta,notes:selected.notes,rescue:{issues,sources:sources.filter(x=>x.notes.length)}}
}

// Cache writes and receipt updates share a serial lane. Callers never hold it
// while waiting for the bridge. This makes edits during native I/O independent.
async function acknowledge(meta,notes,result){
 const next={vaultId:meta.vaultId,serial:meta.serial,metaHash:result?.metaHash}
 if(result?.serial!=null&&result.serial!==meta.serial)throw conflict()
 const ids=notes.map(n=>n.id)
 await exclusive(async()=>{
  for(const id of ids){
   const hash=result?.hashes?.[id]
   if(typeof hash==='string')hashes.set(id,hash)
   else hashes.delete(id)
  }
  await cache.acknowledge(next,ids,hashes)
  updateHead(next)
 })
}
function matchedFlight(disk,flight){
 return !!(flight&&disk.meta?.vaultId===flight.vaultId&&disk.meta.serial===flight.serial&&
  flight.saveId&&disk.meta.saveId===flight.saveId&&!disk.readOnly&&!disk.issues?.length)
}
// A serial and client nonce alone cannot detect an external JSON edit that
// retained the revision. Compare canonical hashes of the exact pending patch
// only when reconciling a lost acknowledgement, including after a restart.
async function receiptHash(value){
 const json=JSON.stringify(value,(_,x)=>!x||typeof x!=='object'||Array.isArray(x)?x:
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])))
 const sum=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json))
 return Array.from(new Uint8Array(sum),x=>x.toString(16).padStart(2,'0')).join('')
}
async function flightReceipt(disk,flight){
 if(await receiptHash(disk.meta)!==flight.metaDigest)throw conflict()
 const values={}
 for(const id of flight.ids){
  const actual=await desktopReadNote(id)
  if(!safeNote(actual,id)||actual.revision!==flight.revisions[id]||await receiptHash(actual)!==flight.digests[id])throw conflict()
  const fp=await desktopFingerprint(id)
  if(fp!==undefined)values[id]=fp
 }
 return {...baseline(disk),hashes:values}
}
async function commitDisk(meta,notes){
 if(readOnlyVault())throw conflict()
 if(unrecorded){
  await acknowledge(unrecorded.meta,unrecorded.notes,unrecorded.result)
  unrecorded=null
  if(meta.serial===head.serial)return
 }
 const digests={}
 for(const n of notes)digests[n.id]=await receiptHash(n)
 const flight={serial:meta.serial,vaultId:meta.vaultId,saveId:meta.saveId,ids:notes.map(n=>n.id),
  digests,metaDigest:await receiptHash(meta),
  revisions:Object.fromEntries(notes.map(n=>[n.id,n.revision]))}
 await exclusive(()=>cache.markFlight(flight))
 const guard={baseSerial:head.serial,baseHash:head.metaHash,
  baseHashes:Object.fromEntries(notes.filter(n=>hashes.has(n.id)).map(n=>[n.id,hashes.get(n.id)]))}
 let result
 try{
  result=await desktopWriteVault(meta,notes,guard)
  if(typeof globalThis.inkVaultFingerprint==='function'&&(!result||result.serial!==meta.serial||!result.metaHash))throw Error('未收到本机写盘确认')
 }catch(error){
  // The native journal may have been applied before an RPC was interrupted.
  // Resolve only our own exact write; never advance to somebody else's serial.
  let disk
  try{disk=await desktopVaultIndex()}catch{}
  if(!disk||!matchedFlight(disk,flight))throw error
  result=await flightReceipt(disk,flight)
 }
 try{await acknowledge(meta,notes,result)}
 catch(err){unrecorded={meta,notes,result};throw err}
}
async function recoverDraft(state,disk){
 const draft=cache.readDraft()
 if(!draft?.meta||!Array.isArray(draft.notes))return state
 const {meta,notes}=draft
 if(!validateIndex(meta)||notes.some(n=>!safeNote(n)||!readableStructure(n))||
    state.meta&&state.meta.vaultId!==meta.vaultId||disk?.meta&&disk.meta.vaultId!==meta.vaultId)throw conflict()
 if(state.meta&&meta.serial<=state.meta.serial){
  // A second window or an independently restored cache can have the same
  // serial with a different saveId or payload. Do not discard either copy.
  if(meta.serial===state.meta.serial){
   if(await receiptHash(meta)!==await receiptHash(state.meta))throw conflict()
   const existing=await cache.rows(notes.map(n=>n.id))
   if(await receiptHash(notes)!==await receiptHash(existing))throw conflict()
  }
  cache.removeDraft(state.meta.serial)
  return state
 }
 const base=state.head||draft.head||{serial:0}
 const fingerprints=new Map(Object.entries(draft.hashes||{}))
 for(const row of state.dirty)if(row.baseHash!=null)fingerprints.set(row.id,row.baseHash)
 await cache.stage(meta,notes,!!disk,fingerprints,base)
 cache.removeDraft(meta.serial)
 recovered=true
 return cache.read()
}
async function recoverChanges(disk,state){
 const {meta,flight}=state
 if(!meta||!validateIndex(meta))throw conflict()
 if(matchedFlight(disk,flight)){
  const reply=await flightReceipt(disk,flight)
  await acknowledge(disk.meta,flight.ids.map(id=>({id})),reply)
  state=await cache.read()
 }
 if(!state.head||state.head.serial>meta.serial)throw conflict()
 assertHead(disk,state.head)
 updateHead(state.head)
 if(meta.serial===head.serial){
  if(state.dirty.length)throw conflict()
  return null
 }
 const changes=await cache.rows(state.dirty.map(n=>n.id))
 for(const [i,n] of changes.entries()){
  const row=state.dirty[i]
  if(!safeNote(n,row.id)||!readableStructure(n)||row.revision!==n.revision||row.ticket>meta.serial||
    (disk.cacheId||meta.current)&&!usableAppNote(n))throw conflict()
  if(row.baseHash!=null)hashes.set(n.id,row.baseHash)
 }
 recovered=true
 const operation=queueDesktopWrite(structuredClone(meta),changes)
 await drainDesktopWrites().catch(()=>{})
 try{await operation}catch(e){if(classifySaveError(e)==='conflict')throw e}
 return {meta,changes}
}
async function getLegacy(){
 const existing=await readLegacy()
 if(existing&&!validateIndex(existing.meta))throw Error('旧版缓存索引无效，未自动覆盖。')
 return existing
}
async function copyLegacy(legacy,native){
 let {meta,notes}=legacy
 if(!validateIndex(meta)||!notes.length||notes.some(n=>!safeNote(n)||!readableStructure(n)))throw Error('旧版缓存内容不完整，未覆盖。')
 setVault(meta)
 notes=await compactAssets(notes)
 prepareNotes(meta,notes)
 meta.saveId=uid()
 if(native)for(const n of notes)hashes.set(n.id,'')
 await cache.stage(meta,notes,native,hashes,{serial:0})
 return {meta,notes}
}
async function loadBrowser(state){
 if(!state.meta){
  const old=await getLegacy()
  if(old){
   try{return await copyLegacy(old,false)}
   catch{return rescueState({ids:[]},state,null,[issue('legacy','旧版缓存','旧版缓存无法完整迁移，请先核对并导出原始内容。')],old)}
  }
  return {meta:undefined,notes:[]}
 }
 const notes=await cache.rows()
 const issues=notes.filter(n=>!safeNote(n)||!readableStructure(n)).map(n=>issue('structure','IndexedDB/'+(n?.id||'未知编号'),'正文或历史结构异常，未交给编辑器改写。'))
 if(issues.length||!validateIndex(state.meta)||!notes.length||(state.meta.current||!notes.some(n=>!n.trash))&&!usableAppIndex(state.meta,notes))
  return rescueState({ids:[]},state,null,issues.length?issues:[issue('cache','IndexedDB','缓存存在损坏或过高版本。')])
 prepareNotes(state.meta,notes)
 return {meta:state.meta,notes}
}

async function loadDesktop(disk,state){
 if(disk.readOnly||disk.source==='rescue'||disk.issues?.length||
    !Array.isArray(disk.ids)||!disk.meta&&disk.ids?.length||disk.meta&&!validateIndex(disk.meta))
  return rescueState(disk,state,null,disk.issues?.length?[]:[issue('metadata','.inkstone-state.json','库状态或写入日志异常。')])
 if(state.meta&&disk.meta&&state.meta.vaultId!==disk.meta.vaultId)
  return rescueState(disk,state,null,[issue('identity','.inkstone-state.json','缓存与磁盘的库编号不同。')])
 if(!state.meta&&!disk.meta){
  // Compatibility path for a browser-only legacy library. A real v2 desktop
  // bridge supplies a cacheId, so a restored or moved library never silently
  // inherits the offline browser's independent data.
  const old=disk.cacheId?await getLegacy():await readLegacy(WEB,'inkstone.pending.2.'+WEB)||await getLegacy()
  if(!old)return {meta:undefined,notes:[]}
  if(disk.cacheId)return rescueState(disk,state,null,[issue('legacy','旧版缓存','磁盘没有可核对的库身份。请先导出旧版缓存，不会将其混入新库。')],old)
  await copyLegacy(old,true)
  state=await cache.read()
 }
 if(disk.meta?.inkstoneMigrating)return rescueState(disk,state,null,[issue('migration','.inkstone-state.json','旧版搬迁尚未完成，请先确认旧版完整副本。')])
 // Restoring a ZIP creates a separate lineage with the original vaultId.
 // A newer v1 cache of the source is not a pending write to the restored copy.
 if(!state.meta&&disk.meta&&!/^restored-[0-9a-f]{24}$/.test(disk.meta.localNamespace||'')){
  const old=await getLegacy().catch(()=>null)
  if(old?.meta.vaultId===disk.meta.vaultId&&old.meta.serial>disk.meta.serial)
   return rescueState(disk,state,null,[issue('legacy','旧版缓存','旧缓存存在比磁盘更新的内容，须先独立导出核对。')],old)
 }
 setVault(disk.meta||state.meta)
 updateHead(baseline(disk))
 const loaded=await snapshotDisk(disk)
 if(typeof globalThis.inkVaultObservedHashes==='function'){
  const observed=await globalThis.inkVaultObservedHashes()
  for(const [id,hash] of Object.entries(observed||{}))hashes.set(id,hash)
 }
 if(state.meta){
  const knownIDs=new Set([...disk.ids,...state.dirty.map(n=>n.id)])
  for(const id of await cache.ids())if(!knownIDs.has(id)){
   loaded.issues.push({...issue('missing','notes/'+id+'.json','磁盘缺少缓存中已有的笔记，未当作同步删除。'),noteId:id})
  }
 }
 if(loaded.issues.length)return rescueState(disk,state,loaded)
 const dirty=state.meta&&(state.dirty.length||state.flight||state.meta.serial>(state.head?.serial??0))
 let result=disk.meta
 if(dirty){
  if((disk.cacheId||state.meta.current)&&(!usableAppMeta(state.meta)||disk.meta&&!usableAppIndex(disk.meta,loaded.notes)))
   return rescueState(disk,state,loaded,[issue('metadata','待写队列','索引结构异常，已停止自动恢复。')])
  initHead(state.meta)
  let recover
  try{recover=await recoverChanges(disk,state)}
  catch{return rescueState(disk,state,loaded,[issue('conflict','待写队列','缓存基线与磁盘不符，两个版本均已保留。')])}
  if(recover){
   const merged=new Map(loaded.notes.map(n=>[n.id,n]))
   for(const n of recover.changes)merged.set(n.id,n)
   loaded.notes=[...merged.values()]
   result=recover.meta
  }
 }else if(state.meta&&(!disk.meta||state.meta.serial>disk.meta.serial)){
  return rescueState(disk,state,loaded,[issue('conflict','磁盘','磁盘数据缺失或早于已确认的缓存，未将其覆盖。')])
 }
 if(!result||!loaded.notes.length)return rescueState(disk,state,loaded,[issue('empty','notes/','正文缺失。')])
 if((disk.cacheId||result.current||!loaded.notes.some(n=>!n.trash))&&!usableAppIndex(result,loaded.notes))return rescueState(disk,state,loaded,[issue('metadata','.inkstone-state.json','元数据结构损坏，无法安全编辑。')])
 prepareNotes(result,loaded.notes)
 if(!dirty){
  const fresh=!state.meta||state.head?.serial!==head.serial||head.metaHash!==state.head?.metaHash
  // Do not wipe the cache or rewrite every note on each launch.
  if(fresh)await cache.baseline(result,head,loaded.notes)
 }
 return {meta:result,notes:loaded.notes}
}

export async function openVault(){
 const start=performance.now()
 requireDesktopVaultBridge()
 const desktop=isDesktopVault()
 let disk
 if(desktop){
  try{disk=await desktopVaultIndex();if(!disk)throw Error('无法读取笔记库索引')}
  catch{disk={ids:[],readOnly:true,cacheId:localValue(LAST)||'',issues:[issue('offline','本机磁盘','无法访问磁盘或索引，请检查笔记库位置。')]}}
  bindDesktopWriter(commitDisk,writerState)
 }
 timings.indexMs=Math.round(performance.now()-start)
 dbName=desktop?'inkstone.notes.2.desktop.'+(disk.cacheId||'default'):WEB
 if(navigator.locks){
  // A freshly closed WebView may not have released its lease yet. Queue
  // briefly instead of racing it. No writer may continue without the lease.
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),400)
  const ready=await new Promise((resolve,reject)=>{
   navigator.locks.request(dbName,{signal:controller.signal},async lock=>{
    resolve(!!lock)
    if(lock)await new Promise(()=>{})
   }).catch(e=>{if(e.name==='AbortError')resolve(false);else reject(e)})
  }).finally(()=>clearTimeout(timer))
  if(!ready)throw Error('笔记库已在另一个窗口打开。请先关闭原窗口，再重新打开这里。')
 }
 let state
 try{
  cache=await openCache(dbName)
  state=await cache.read()
 }catch{
  if(!desktop)throw Error('无法读取浏览器笔记缓存。请检查存储权限，勿清除已有应用数据。')
  return rescueState(disk,null,null,[issue('cache','IndexedDB','本机缓存暂时不可用，未改写磁盘。请先导出可读内容并检查存储权限。')])
 }
 if(!state.meta&&(state.head||state.flight||state.dirty.length||state.trashIntent||(await cache.ids()).length)){
  return rescueState(disk||{ids:[]},state,null,[issue('cache','IndexedDB','本机缓存索引缺失，已保留可读记录，未重新初始化。')])
 }
 if(!disk?.readOnly&&!disk?.issues?.length){
  if(state.trashIntent){
   try{state=await reconcileTrash(disk,state)}
   catch{return rescueState(disk||{ids:[]},state,null,[issue('trash','回收站','无法核实上次清空结果，磁盘和缓存均已保留。')])}
  }
  try{state=await recoverDraft(state,disk)}
  catch{return rescueState(disk||{ids:[]},state,null,[issue('draft','草稿','草稿与已有版本不符，已保留待核对内容。')])}
 }
 const actual=desktop?await loadDesktop(disk,state):await loadBrowser(state)
 if(desktop&&disk.cacheId&&!rescue)setLocal(LAST,disk.cacheId)
 initHead(actual.meta)
 timings.bootMs=Math.round(performance.now()-start)
 if(!pending())publish({phase:rescue?'rescue':actual.meta?'saved':'pending'})
 return actual
}

function stage(meta,notes){
 const native=isDesktopVault(),ticket=meta.serial
 return exclusive(async()=>{
  const start=performance.now()
  const changed=new Map(stageFailed?.notes||[])
  for(const n of notes)changed.set(n.id,n)
  const updates=[...changed.values()]
  try{
   if(native)for(const n of updates)if(!hashes.has(n.id)){
    const hash=await desktopFingerprint(n.id)
    if(hash!==undefined)hashes.set(n.id,hash)
   }
   await cache.stage(meta,updates,native,hashes,head)
   stageFailed=null;cacheFailure=null;timings.cacheMs=Math.round(performance.now()-start)
   for(const n of updates)if(unstaged.get(n.id)?.ticket<=ticket)unstaged.delete(n.id)
   cache.removeDraft(ticket)
   if(native){
    if(!desktopFailure())publish({phase:'cached',ticket,count:updates.length})
    return {write:queueDesktopWrite(meta,updates).then(()=>true,e=>{return {error:e}})}
   }
   lastStored=ticket
   if(ticket===serial)publish({phase:'saved'})
   return {}
  }catch(e){
   stageFailed={meta,notes:changed}
   cacheFailure=e;publish({...safeFailure(e),phase:'cache-failed'})
   throw e
  }
 })
}
export function persist(meta,notes,onResult=()=>{},allNotes=notes){
 if(clearing)return clearing.then(removed=>{
  if(notes.some(n=>removed.has(n.id)))return false
  return persist(meta,notes,onResult,allNotes)
 })
 if(readOnlyVault()){onResult('failed',Error('当前库仅供只读核对。'));return Promise.resolve(false)}
 meta.vaultId||=uid()
 if(head.vaultId&&head.vaultId!==meta.vaultId){onResult('failed',conflict());return Promise.resolve(false)}
 setVault(meta)
 const ticket=++serial
 meta.serial=ticket;meta.saveId=uid()
 onResult('pending')
 if(!hasSaveError())publish({phase:'pending',ticket})
 try{
  for(const n of notes){
   if(!safeNote(n))throw Error('正文版本无效，未写入。')
   normalizeNote(n,allNotes)
   n.revision=(Number.isSafeInteger(n.revision)?n.revision:0)+1
  }
  const next=structuredClone(meta),snapshot=structuredClone(notes)
  for(const n of snapshot)unstaged.set(n.id,{ticket,note:n})
  cache.draft(next,[...unstaged.values()].map(x=>x.note),head,hashes)
  return stage(next,snapshot).then(async result=>{
   const receipt=result.write?await result.write:true
   if(receipt?.error)throw receipt.error
   if(ticket===serial&&!pending())onResult('saved')
   return true
  }).catch(err=>{onResult('failed',err);return false})
 }catch(err){
  uncertain=true;cacheFailure=err;publish(safeFailure(err));onResult('failed',err)
  return Promise.resolve(false)
 }
}
export async function flushSaves(manual=false){
 if(readOnlyVault())return false
 try{
  await lane
  if(cacheFailure&&manual&&stageFailed){
   const result=await stage(stageFailed.meta,[...stageFailed.notes.values()])
   if(result.write)result.write.catch(()=>{})
  }
  if(cacheFailure)return false
  if(isDesktopVault())await drainDesktopWrites(manual)
  await lane
  if(pending())return false
  publish({phase:'saved'});return true
 }catch{return false}
}
export const retrySaves=()=>flushSaves(true)

function pruneTrash(meta,ids,revision){
 for(const key of ['recent','noteOrder','tabs'])if(Array.isArray(meta[key]))meta[key]=meta[key].filter(id=>!ids.has(id))
 meta.serial=revision;meta.folderTrash=[]
}
// If the process exits after a native clear, consume only its exact signed-off
// scope in the renderer cache. Never reissue the destructive command, infer a
// deletion from a missing file alone, or discard a pending edit.
async function reconcileTrash(disk,state){
 const {meta,head:prior,trashIntent:intent}=state
 const {targets,before,after}=intent
 if(!disk||!Array.isArray(disk.ids)||!validateIndex(meta)||!prior||prior.serial!==meta.serial||
    prior.vaultId!==meta.vaultId||state.dirty.length||state.flight||!Array.isArray(targets)||
    cache.readDraft()?.meta?.serial>meta.serial||await receiptHash(meta)!==before)throw conflict()
 const ids=new Set(targets.map(t=>t.id)),actual=new Set(disk.ids),cached=await cache.ids()
 if(ids.size!==targets.length||ids.has(meta.current)||targets.some(t=>!validID(t.id))||
    !ids.size&&!meta.folderTrash?.length||actual.size!==disk.ids.length)throw conflict()
 const expected=structuredClone(meta)
 pruneTrash(expected,ids,meta.serial+1)
 if(await receiptHash(expected)!==after)throw conflict()
 const digest=await receiptHash(disk.meta)
 if(digest===before){
  // No commit: the native journal either rolled back or never started.
  assertHead(disk,prior)
  if(cached.length!==actual.size||cached.some(id=>!actual.has(id)))throw conflict()
  await cache.recordTrash(null)
 }else{
  if(digest!==after||actual.size+ids.size!==cached.length||
     targets.some(t=>actual.has(t.id))||cached.some(id=>!ids.has(id)&&!actual.has(id)))throw conflict()
  await cache.pruneTrash(disk.meta,targets,baseline(disk))
 }
 recovered=true
 return cache.read()
}
async function clearCachedTrash(next,targets){
 let committed
 if(isDesktopVault()){
  const disk=await desktopVaultIndex()
  if(disk.readOnly||disk.issues?.length||disk.meta?.vaultId!==next.vaultId||disk.meta?.serial!==next.serial||
     await receiptHash(disk.meta)!==await receiptHash(next))throw conflict()
  committed=baseline(disk)
 }
 await cache.pruneTrash(next,targets,committed)
 if(committed)updateHead(committed)
 for(const t of targets)hashes.delete(t.id)
}

// The browser backing store uses a single strict transaction. On desktop,
// commit the guarded native journal *first*: after an interrupted clear, the
// newer disk serial must win over an old browser cache on the next launch.
export async function clearStoredTrash(meta,targets,onResult,workspace=''){
  if(readOnlyVault()||pending()||meta.serial!==serial)throw Error('笔记尚未保存完成或处于只读状态，未清空回收站。')
  const ids=new Set(targets.map(t=>t.id)),batches=meta.folderTrash?.length||0
  if((!ids.size&&!batches)||ids.size!==targets.length||ids.has(meta.current))throw Error('回收站已变化，请重新核对。')
  const revision=serial+1,next=structuredClone(meta)
  pruneTrash(next,ids,revision)
  let unlock,nativeCommitted=false,removed=new Set(),warning=''
  clearing=new Promise(ok=>unlock=ok)
  onResult('pending')
  try{
    if(isDesktopVault()){
      const intent={targets,before:await receiptHash(meta),after:await receiptHash(next)}
      await cache.recordTrash(intent)
      try{await desktopClearTrash({vaultId:meta.vaultId,serial,batches,targets,...(workspace?{workspace}:{})})}
      catch(e){
        if(!e.uncertain)try{await cache.recordTrash(null)}catch{uncertain=true}
        throw e
      }
      nativeCommitted=true
    }
    try{await clearCachedTrash(next,targets)}
    catch(e){
      if(!nativeCommitted)throw Error('本机缓存写入失败或笔记已变化，回收站未清空。')
      // Do not resurrect stale cached records by allowing a subsequent save.
      warning='磁盘上的回收站已清空，但本机缓存更新失败。请先重启砚记，确认重新载入后再编辑。'
      uncertain=true
    }
    serial=lastStored=revision
    pruneTrash(meta,ids,revision)
    removed=ids
    cache.removeDraft(revision)
    onResult(warning?'failed':'saved',warning?Error(warning):undefined)
    return warning
  }catch(err){
    if(err.uncertain)uncertain=true
    onResult(uncertain?'failed':'saved',err)
    throw err
  }finally{
    clearing=null
    unlock(removed)
  }
}

// Internal read-after-write verification. Never send the raw metadata or
// document records to an AI provider: the command layer compares selected
// fields locally and returns only an allowlisted receipt.
export async function readSavedVault(ids=[]){
  if(isDesktopVault()){
    const {meta}=await desktopVaultIndex()
    const notes=[]
    for(const id of ids)notes.push(await desktopReadNote(id))
    return {meta,notes}
  }
  const [state,notes]=await Promise.all([cache.read(),cache.rows(ids)])
  return {meta:state.meta,notes}
}
