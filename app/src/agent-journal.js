import {uid} from './ui.js'
import {closeHistory} from '@tiptap/pm/history'
import {readSettings,verifyPersistedSettings,writableSettings,describeSetting} from './agent-settings.js'

export function equal(a,b){
 if(a===b)return true
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
 const keys=Object.keys(a)
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]))
}
export function noteSnapshot(n){
 const {id,title,doc,created,updated,folder,trash,star,tags}=n
 return {id,title,doc,created,updated,folder,trash:!!trash,star:!!star,tags:[...tags],...(trash?{deleted:n.deleted}:{} )}
}
export const navSnapshot=meta=>({current:meta.current,tabs:[...meta.tabs]})
export function capture(app,target){
 const now={}
 if(target.settings)now.settings=readSettings(app,Object.keys(target.settings))
 if(target.folders)now.folders=[...app.meta.folders]
 if(target.nav)now.nav=navSnapshot(app.meta)
 if(target.notes)now.notes=target.notes.map(({id})=>{
  const n=app.allNotes().find(n=>n.id===id)
  return n?noteSnapshot(n):{id,absent:true}
 })
 return now
}
export function checkSnapshot(app,want){
 if(!equal(capture(app,want),want))throw Error('笔记、目录、标签页或设置已变化，未覆盖新内容。请重新读取并确认。')
}
function afterCanApply(app,target){
 const notes=target.notes||[]
 if(notes.some(n=>n.absent))throw Error('无法直接移除笔记。')
 const noteAfter=id=>notes.find(n=>n.id===id)||app.allNotes().find(n=>n.id===id)
 const nav=target.nav||navSnapshot(app.meta)
 if(!nav.tabs.includes(nav.current)||nav.tabs.some(id=>!noteAfter(id)||noteAfter(id).trash))throw Error('标签页已变化，不能安全恢复。')
 const folders=target.folders||app.meta.folders
 if(notes.some(n=>!n.trash&&!folders.includes(n.folder)))throw Error('笔记所属文件夹已变化，无法安全还原。')
 if(target.folders){
  for(const n of app.allNotes()){
   const future=notes.find(m=>m.id===n.id)||n
   if(!future.trash&&!folders.includes(future.folder))throw Error('该文件夹内已有其他笔记，无法撤销。')
  }
 }
 if(target.settings)writableSettings(target.settings)
}
async function commit(app,to,tr){
 app.assertWritable?.()
 afterCanApply(app,to)
 const {meta}=app
 const activeBefore=app.current(),ed=app.editor()
 if(ed.view.composing)throw Error('正在输入文字，请完成输入后重试。')
 const changeActive=to.notes?.find(n=>n.id===activeBefore.id&&!n.trash&&!equal(n.doc,activeBefore.doc))
 let changeTr
 if(changeActive){
  if(!ed.isEditable)throw Error('请先退出阅读模式，再修改当前笔记。')
  if(tr&&tr.before!==ed.state.doc)throw Error('编辑器在确认期间已变化，未覆盖新内容。')
  const doc=ed.schema.nodeFromJSON(changeActive.doc)
  doc.check()
  changeTr=tr||closeHistory(ed.state.tr).replaceWith(0,ed.state.doc.content.size,doc.content)
  if(!changeTr.doc.eq(doc))throw Error('编辑器不能无损完成此次操作，已取消。')
 }
 // All stale checks precede this synchronous in-memory transaction. There is
 // no await between approval validation and updating the editor/model.
 const checkpoints=new Map()
 const existing=new Map(app.allNotes().map(n=>[n.id,n]))
 for(const data of to.notes||[]){
  const actual=existing.get(data.id)
  if(!actual||equal(data.doc,actual.doc)&&data.title===actual.title)continue
  const copy={...actual,versions:[...(actual.versions||[])]}
  app.versionBefore(copy,{force:true})
  if(copy.historyWarning)throw Error('操作前的恢复快照超过预算。请先备份或提高该笔记的历史预算；未修改正文。')
  checkpoints.set(data.id,copy)
 }
 const affected=[]
 if(to.folders)meta.folders=[...to.folders]
 for(const data of to.notes||[]){
  let actual=existing.get(data.id)
  if(!actual){
   actual={versions:[]}
   app.allNotes().push(actual)
  }
  const checkpoint=checkpoints.get(data.id)
  if(checkpoint){
   actual.versions=checkpoint.versions
   actual.lastVersion=checkpoint.lastVersion
   delete actual.historyWarning
  }
  Object.assign(actual,data,{tags:[...data.tags]})
  if(!data.trash)delete actual.deleted
  affected.push(actual)
 }
 if(changeTr){
  // The state above is committed once below, including any other notes. Do
  // not issue an unverified second autosave from Tiptap's onUpdate.
  ed.view.dispatch(closeHistory(changeTr).setMeta('preventUpdate',true).setMeta('addToHistory',false))
  ed.view.dispatch(closeHistory(ed.state.tr))
 }
 if(to.settings)app.apply(to.settings)
 if(to.nav){
  meta.tabs=[...to.nav.tabs]
  if(meta.current!==to.nav.current)app.openNote(to.nav.current)
 }
 app.refresh()
 const verified=await app.save(...affected)
 if(!verified)throw Error('本地存储报告保存失败，请立即备份，未确认任务成功。')
 const disk=await app.stored(affected.map(n=>n.id))
 if(!disk?.meta||disk.meta.vaultId!==meta.vaultId||disk.meta.localNamespace!==meta.localNamespace||
    to.settings&&!verifyPersistedSettings(disk.meta,to.settings)||
    to.folders&&!equal(to.folders,disk.meta.folders)||
    to.nav&&!equal(to.nav,navSnapshot(disk.meta))||
    to.notes&&!equal(to.notes,disk.notes.map(noteSnapshot)))throw Error('写入后回读不一致，请核对当前内容。')
 checkSnapshot(app,to)
 if(to.settings&&!app.verifyVisual(to.settings))throw Error('界面未同步更新，不能确认修改成功。')
 if(to.notes?.some(n=>n.id===meta.current)&&!app.editor().state.doc.eq(app.editor().schema.nodeFromJSON(app.current().doc)))throw Error('编辑器与本地笔记不一致，不能确认修改成功。')
}
// Combine consecutive edits to one resource without replaying intermediate
// states. Full note snapshots are memory-only; permanent deletion must not
// leave a hidden second note database behind.
function merge(snapshots){
 const combined={},byId=new Map()
 for(const s of snapshots){
  if(s.settings)combined.settings={...combined.settings,...s.settings}
  if(s.folders)combined.folders=s.folders
  if(s.nav)combined.nav=s.nav
  for(const n of s.notes||[])byId.set(n.id,n)
 }
 if(byId.size)combined.notes=[...byId.values()]
 return combined
}
const MAX_WEIGHT=80*1024*1024, MAX_ENTRIES=120
const operationInfo=({taskId,operationId,at,command,title,summary,status})=>({taskId,operationId,at,command,title,summary,status,canUndo:status==='applied'})
function weightOf(entry){
 return JSON.stringify(entry.before).length+JSON.stringify(entry.after).length
}
export function actionJournal(app){
 const entries=[],name='inkstone.agent.preferences.1.'+(app.meta.localNamespace||app.meta.vaultId)
 let busy=false
 function remember(){
  // Only settings-only tasks with no transient settings are resumable after
  // restart. Never persist note text, titles, tool inputs or user prompts.
  try{
   const skip=new Set(entries.filter(e=>e.before.notes||e.before.folders||e.before.nav||!e.before.settings||
    Object.keys(e.before.settings).some(k=>describeSetting(app,k).session)).map(e=>e.taskId))
   const rows=entries.filter(e=>!skip.has(e.taskId)).map(e=>({...operationInfo(e),before:e.before.settings,after:e.after.settings}))
   localStorage.setItem(name,JSON.stringify(rows))
  }catch{}
 }
 try{
  const data=JSON.parse(localStorage.getItem(name)||'[]')
  if(Array.isArray(data))for(const row of data.slice(-MAX_ENTRIES)){
   const {before,after,taskId,operationId,at,command,status}=row
   if(typeof taskId!=='string'||typeof operationId!=='string'||!Number.isSafeInteger(at)||
    !['update_setting','batch_update_settings','reset_setting','update_layout','switch_theme','toggle_sidebar','toggle_focus_mode','set_editor_width'].includes(command)||
    !['applied','undone'].includes(status))continue
   writableSettings(before);writableSettings(after)
   if(!equal(Object.keys(before).sort(),Object.keys(after).sort())||Object.keys(before).some(k=>describeSetting(app,k).session))continue
   const entry={taskId,operationId,at,command,status,before:{settings:before},after:{settings:after},
    title:'调整设置',summary:Object.keys(after).map(k=>describeSetting(app,k).label).join('、')}
   entry.weight=weightOf(entry)
   entries.push(entry)
  }
 }catch{}
 const history=(allowed=()=>true)=>entries.filter(allowed).map(operationInfo).reverse()
 async function exclusive(fn){
  if(busy)throw Error('另一项写入正在进行，请稍后重试。')
  busy=true
  try{return await fn()}finally{busy=false}
 }
 function reserve(entry){
  const same=entries.filter(e=>e.taskId===entry.taskId)
  if(same.length>=MAX_ENTRIES||same.reduce((n,e)=>n+e.weight,entry.weight)>MAX_WEIGHT)
   throw Error('本任务需要的撤销快照过大，未执行新操作。请拆分任务。')
  let weight=entries.reduce((n,e)=>n+e.weight,entry.weight)
  while(entries.length>=MAX_ENTRIES||weight>MAX_WEIGHT){
   const oldest=entries.find(e=>e.taskId!==entry.taskId)
   if(!oldest)break
   for(let i=entries.length-1;i>=0;i--)if(entries[i].taskId===oldest.taskId)weight-=entries.splice(i,1)[0].weight
  }
 }
 function run(action,validate){
  return exclusive(async()=>{
   validate()
   checkSnapshot(app,action.before)
   const {taskId,command,before,after,summary,title}=action
   const rollback={...before}
   // Revert creation by moving ONLY this unchanged new note to trash.
   if(before.notes)rollback.notes=before.notes.map(n=>n.absent?{...after.notes.find(a=>a.id===n.id),trash:true,deleted:Date.now()}:n)
   const record={taskId,operationId:uid(),command,summary,title,at:Date.now(),status:'applied',before:rollback,after}
   record.weight=weightOf(record)
   reserve(record)
   try{await commit(app,after,action.tr)}
   catch(err){
    // A rejected write should not remain as an untracked edit. Roll back only
    // when the actual state still exactly matches this transaction.
    if(equal(capture(app,after),after)){
     try{await commit(app,rollback)}catch{throw Error('保存核验及恢复未全部完成。请立即导出备份并核对本地文件。')}
     throw Error('写入未通过校验，已还原此次更改。')
    }
    throw err
   }
   entries.push(record);remember()
   return {operationId:record.operationId,taskId,changed:true,verified:true}
  })
 }
 function prepareUndo({taskId,operationId}={},redo=false,allowed=()=>true){
  const status=redo?'undone':'applied'
  const target=[...entries].reverse().find(e=>e.status===status&&(!taskId||taskId===e.taskId)&&(!operationId||e.operationId===operationId))
  if(!target)throw Error(redo?'当前没有可以重做的操作。':'当前没有可安全撤销的操作。')
  const batch=entries.filter(e=>e.taskId===target.taskId&&e.status===status&&(!operationId||operationId===e.operationId))
  if(!batch.every(allowed))throw Error('历史任务涉及本轮范围以外的数据或未启用的工具，不能执行。')
  const last=merge(batch.map(e=>e.after)),first=merge([...batch].reverse().map(e=>e.before))
  const before=redo?first:last,after=redo?last:first
  checkSnapshot(app,before)
  afterCanApply(app,after)
  const labels=batch.map(e=>e.summary).join('\n')
  return {before,after,summary:(redo?'重做':'撤销')+batch.length+' 项已确认操作',
   from:redo?'改动前的状态':labels,to:redo?labels:'恢复改动前的状态；新建笔记会移入回收站。',
   perform:validate=>exclusive(async()=>{
    validate()
    if(batch.some(e=>!entries.includes(e)||e.status!==status||!allowed(e)))throw Error('操作记录或授权范围已改变。')
    checkSnapshot(app,before)
    try{await commit(app,after)}
    catch(err){
     if(equal(capture(app,after),after))await commit(app,before)
     throw err
    }
    batch.forEach(e=>e.status=redo?'applied':'undone')
    remember()
    return {taskId:target.taskId,verified:true,changed:true,count:batch.length,operationIds:batch.map(e=>e.operationId)}
   })}
 }
 return {history,run,prepareUndo,undo:taskId=>prepareUndo({taskId}).perform(()=>{})}
}
