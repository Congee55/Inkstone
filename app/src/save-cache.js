// Desktop outbox markers and the associated note/metadata are committed in
// the same strict transaction. Acknowledging a native write is a second,
// conditional transaction: a late acknowledgement cannot erase a newer row.
const req=r=>new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)})
const complete=t=>new Promise((ok,fail)=>{t.oncomplete=()=>ok();t.onabort=()=>fail(t.error||Error('本机缓存事务未完成'));t.onerror=()=>{}})
const clone=x=>structuredClone(x)
function tx(db,names,run){
 const t=db.transaction(names,'readwrite',{durability:'strict'})
 const done=complete(t)
 try{run(t)}catch(e){try{t.abort()}catch{};return done.catch(()=>{}).then(()=>{throw e})}
 return done
}
export function localValue(key){try{return JSON.parse(localStorage.getItem(key))}catch{return null}}
export function setLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}}
export async function readLegacy(name='inkstone.notes.1',draftKey='inkstone.pending.1'){
 // Never create an old database or remove its notes/drafts as a migration side effect.
 if(indexedDB.databases&&!(await indexedDB.databases()).some(x=>x.name===name))return null
 const r=indexedDB.open(name)
 let absent=false
 r.onupgradeneeded=()=>{absent=true;r.transaction.abort()}
 const legacy=await req(r).catch(e=>{if(!absent)throw e})
 if(!legacy)return null
 try{
  const t=legacy.transaction(['state','notes'])
  let [meta,notes]=await Promise.all([req(t.objectStore('state').get('vault')),req(t.objectStore('notes').getAll())])
  const draft=localValue(draftKey)
  if(draft?.meta?.serial>(meta?.serial||0)&&draft.meta.vaultId===meta?.vaultId&&Array.isArray(draft.notes)){
   const merged=new Map(notes.map(n=>[n.id,n]))
   for(const n of draft.notes)merged.set(n.id,n)
   meta=draft.meta;notes=[...merged.values()]
  }
  if(!meta&&!notes.length)return null
  return {meta,notes}
 }finally{legacy.close()}
}
export async function openCache(name){
 const request=indexedDB.open(name,1)
 request.onupgradeneeded=()=>{
  const store=request.result
  store.createObjectStore('state')
  store.createObjectStore('notes',{keyPath:'id'})
  store.createObjectStore('outbox',{keyPath:'id'})
 }
 const db=await req(request)
 db.onversionchange=()=>db.close()
 const draftKey='inkstone.pending.2.'+name
 const removeDraft=ticket=>{
  try{
   const draft=localValue(draftKey)
   if(draft?.meta?.serial<=ticket)localStorage.removeItem(draftKey)
  }catch{}
 }
 const read=async()=>{
  const t=db.transaction(['state','outbox'])
  const state=t.objectStore('state')
  const [meta,head,flight,dirty,trashIntent]=await Promise.all([req(state.get('vault')),req(state.get('head')),
   req(state.get('flight')),req(t.objectStore('outbox').getAll()),req(state.get('trashIntent'))])
  return {meta,head,flight,dirty,trashIntent}
 }
 const ids=()=>req(db.transaction('notes').objectStore('notes').getAllKeys())
 const rows=ids=>{
  const store=db.transaction('notes').objectStore('notes')
  return ids?Promise.all(ids.map(id=>req(store.get(id)))):req(store.getAll())
 }
 // A write staging failure must never evict dirty data already on disk.
 const stage=(meta,notes,desktop,hashes,head)=>tx(db,['state','notes','outbox'],t=>{
  const state=t.objectStore('state')
  state.put(meta,'vault')
  if(head)state.put(head,'head')
  for(const note of notes){
   t.objectStore('notes').put(note)
   if(desktop)t.objectStore('outbox').put({id:note.id,ticket:meta.serial,revision:note.revision,baseHash:hashes?.get(note.id)})
  }
 })
 const markFlight=flight=>tx(db,['state'],t=>t.objectStore('state').put(flight,'flight'))
 const acknowledge=(head,ids,hashes)=>tx(db,['state','outbox'],t=>{
  const state=t.objectStore('state')
  state.put(head,'head')
  state.delete('flight')
  const store=t.objectStore('outbox')
  for(const id of ids){
   const row=store.get(id)
   row.onsuccess=()=>{
    const v=row.result
    if(!v)return
    if(v.ticket<=head.serial)store.delete(id)
    else if(hashes.has(id))store.put({...v,baseHash:hashes.get(id)})
   }
  }
 })
 const baseline=(meta,head,notes)=>tx(db,['state','notes','outbox'],t=>{
  const s=t.objectStore('state')
  s.put(meta,'vault');s.put(head,'head');s.delete('flight')
  for(const n of notes)t.objectStore('notes').put(n)
 })
 // Commit a recovery receipt *before* the separate native trash journal.
 // A strict prune transaction either consumes this receipt or retains it intact.
 const recordTrash=intent=>tx(db,['state'],t=>{
  const state=t.objectStore('state')
  if(intent)state.put(intent,'trashIntent')
  else state.delete('trashIntent')
 })
 const pruneTrash=(next,targets,head)=>tx(db,['state','notes','outbox'],t=>{
  const state=t.objectStore('state'),notes=t.objectStore('notes')
  state.put(next,'vault')
  state.delete('trashIntent')
  if(head)state.put(head,'head')
  for(const target of targets){
   const read=notes.get(target.id)
   read.onsuccess=()=>{
    const n=read.result
    if(n&&(n.trash!==true||(n.updated??0)!==target.updated||(n.deleted??0)!==target.deleted)){t.abort();return}
    if(!n&&!head){t.abort();return}
    // Queue both removals within this transaction. An abort while a
    // request is being scheduled must reject the transaction, not escape
    // as an uncaught browser event after the native commit.
    try{
     t.objectStore('outbox').delete(target.id)
     notes.delete(target.id)
    }catch{try{t.abort()}catch{}}
   }
  }
 })
 // Small synchronous fallback for an immediate process close. The authoritative
 // outbox above is not size-limited and is written even if this buffer is full.
 function draft(meta,notes,head,hashes){
  try{
   const data=JSON.stringify({meta,notes,head,hashes:Object.fromEntries(notes.map(n=>[n.id,hashes.get(n.id)]))})
   if(data.length<1_600_000)localStorage.setItem(draftKey,data)
  }catch{}
 }
 return {read,ids,rows,stage,baseline,draft,readDraft:()=>clone(localValue(draftKey)),removeDraft,markFlight,acknowledge,recordTrash,pruneTrash,db}
}
