// History is local to a note. The old 900k serialized-document threshold
// counted base64 payloads and silently discarded perfectly small documents.
// Count UTF-8 metadata and text only: inline assets exist transiently until
// the storage layer materializes their immutable references.
const MiB=1024*1024
const encoder=new TextEncoder()
const issued=new WeakSet()
const defaultPolicy={minutes:2,limit:6,days:90,budget:16}
const limits={minutes:[1,60],limit:[1,30],days:[1,3650],budget:[1,48]}
let policy={...defaultPolicy}, notify=()=>{}
export function configureHistory(settings={},onWarning){
  policy={...defaultPolicy}
  for(const [k,[a,b]] of Object.entries(limits)){
    const v=settings?.[k]
    if(Number.isSafeInteger(v)&&v>=a&&v<=b)policy[k]=v
  }
  if(onWarning)notify=onWarning
  return {...policy}
}
export const historyPolicy=()=>({...policy})
function weight(value){
  return encoder.encode(JSON.stringify(value,(key,v)=>{
    if(key==='data'&&typeof v==='string')return '[asset]'
    if(key==='src'&&typeof v==='string'&&v.startsWith('data:image/'))return '[image]'
    return v
  })).byteLength
}
export function warnHistoryLimit(note){
  if(!note?.doc||issued.has(note))return
  if(weight(note.doc)>policy.budget*MiB){
    issued.add(note)
    notify('这篇笔记超过单篇历史预算。请先在「设置 → 数据与存储 → 备份与交换」备份，或提高历史预算。',note)
  }
}
export function versionBefore(note,{force=false}={}){
  if(!note?.doc)return false
  const now=Date.now()
  note.versions ||= []
  if(!force&&now-(note.lastVersion||0)<policy.minutes*60000)return false
  const old=note.versions[0]
  if(old?.title===note.title&&JSON.stringify(old.doc)===JSON.stringify(note.doc))return false
  const next={at:Number(note.updated)||now,title:note.title||'',doc:note.doc}
  let used=weight(next)
  if(used>policy.budget*MiB){
    note.historyWarning='本次快照超过单篇历史预算，旧版本未移除。请先导出 ZIP 备份。'
    if(!issued.has(note)){issued.add(note);notify(note.historyWarning,note)}
    note.lastVersion=now
    return false
  }
  delete note.historyWarning
  issued.delete(note)
  const records=[next]
  for(const entry of note.versions){
    if(records.length>=policy.limit)break
    if(!entry.doc||now-entry.at>policy.days*86400000)continue
    const size=weight(entry)
    if(used+size>policy.budget*MiB)break
    used+=size;records.push(entry)
  }
  note.versions=records
  note.lastVersion=now
  return true
}
