import {$,$$,row,esc,title,toast,modal,closeModal} from './ui.js'
import {backup} from './files.js'
import {isDesktopVault,vaultInfo} from './vault-desktop.js'

function snapshot(meta,notes){
  const batches=meta.folderTrash||[],folders=[...new Set(batches.flatMap(b=>b.folders||[]))]
  const removed=notes.filter(n=>n.trash===true).sort((a,b)=>a.id.localeCompare(b.id))
  const targets=removed.map(n=>({id:n.id,updated:n.updated??0,deleted:n.deleted??0}))
  const signature=JSON.stringify([meta.vaultId,batches,targets,removed.map(n=>[n.folder,n.title,n.revision??0])])
  const summary=removed.length+' 篇笔记、'+folders.length+' 个文件夹'
  return {batches,folders,removed,targets,signature,summary,vault:meta.vaultId}
}
async function location(meta){
  if(!isDesktopVault())return {label:'本机浏览器笔记库 · '+meta.vaultId,workspace:''}
  // An OS error can contain an absolute location. Do not propagate it back
  // through a failed Agent request, although the UI can show a valid path.
  let info
  try{info=await vaultInfo()}catch{throw Error('未能确认当前笔记库位置，未清空回收站。')}
  const {root,workspace}=info||{}
  if(typeof root!=='string'||!root||typeof workspace!=='string'||!/^[a-f0-9]{64}$/.test(workspace))
    throw Error('未能确认当前笔记库位置，未清空回收站。')
  return {label:root,workspace}
}
// Bound to the scope at the start of this task. Neither the model nor its
// transport can supply a target, library path, confirmation phrase or receipt.
export async function captureTrashPlan(meta,allNotes){
  const state=snapshot(meta,allNotes())
  if(!allNotes().some(n=>!n.trash)||!state.batches.length&&!state.removed.length)return null
  const where=await location(meta)
  if(snapshot(meta,allNotes()).signature!==state.signature)return null
  return {...state,...where}
}
function requireCurrent(meta,allNotes,state){
  if(meta.vaultId!==state.vault||snapshot(meta,allNotes()).signature!==state.signature||
    !allNotes().some(n=>!n.trash))throw Error('回收站或笔记库已变化，请关闭确认后重新核对。')
}
export async function requestTrashReview(meta,allNotes,save,clearDeleted,state,assertTask,signal){
  if(!state||signal?.aborted)throw Error('没有可核对的清空计划，未执行。')
  if(document.querySelector('#modal[open]'))throw Error('已有弹窗打开，请关闭后重新发起任务。')
  requireCurrent(meta,allNotes,state)
  const where=await location(meta)
  if(where.workspace!==state.workspace||where.label!==state.label)throw Error('当前笔记库已切换，未执行。')
  requireCurrent(meta,allNotes,state)
  await assertTask()
  requireCurrent(meta,allNotes,state)
  if(document.querySelector('#modal[open]'))throw Error('已有弹窗打开，请关闭后重新发起任务。')
  return new Promise((resolve,reject)=>review(meta,allNotes,save,clearDeleted,state,{
    cancel:()=>reject(Error('未手动确认清空，回收站未变更。')),
    assertTask,signal,resolve,agent:true
  }))
}
// Same human, phrase and durable storage protocol for both entry points.
// The model receives no title-list, machine path, backup path or deletion API.
function review(meta,allNotes,save,clearDeleted,state,{agent=false,cancel,back,resolve,assertTask,signal}){
  const files=state.folders.map(f=>'文件夹 · '+f).concat(state.removed.map(n=>n.folder+' / '+title(n)))
  const m=modal('确认清空回收站？',`
    <p>${agent?'智能体发起了清空请求。只有你手动输入确认词并点击按钮才会删除。':''}</p>
    <p class="trash-location"><strong>当前笔记库：</strong><code>${esc(state.label)}</code></p>
    <p>将从本机笔记库永久删除 <strong>${state.summary}</strong>，包括这些笔记的历史版本。<strong>此操作无法撤销。</strong></p>
    <details><summary>查看即将删除的内容</summary><div class="preview-list wrappable">${files.map(f=>'<p>'+esc(f)+'</p>').join('')}</div></details>
    <p class="subtle">不会删除独立的附件文件、已有备份或远端副本。之后从旧快照导入或同步，可能重新出现这些笔记。</p>
    <button type="button" class="neutral" id="backup-trash">先导出完整备份</button>
    <label>输入「清空」确认永久删除<input type="text" id="trash-phrase" autocomplete="off" maxlength="2" autofocus></label>
    <p role="alert" class="tree-error"></p>
    <footer><button type="button" id="cancel-trash" class="neutral">取消</button>
      <button type="button" id="confirm-trash" class="danger" disabled>永久删除</button></footer>`,'trash-confirm')
  const field=$('#trash-phrase',m),confirm=$('#confirm-trash',m),error=$('.tree-error',m)
  let armed=false,settled=false,busy=false
  const isOurs=()=>m.open&&field.isConnected&&m.classList.contains('trash-confirm')
  function finish(ok,warning){
    if(settled)return
    settled=true
    replacement.disconnect()
    m.removeEventListener('close',closed)
    signal?.removeEventListener('abort',abort)
    if(ok)resolve?.({notes:state.removed.length,folders:state.folders.length,warning:!!warning})
    else cancel?.()
  }
  // closeModal() clears the shared contents synchronously; the close event
  // can arrive after a replacement dialog, so don't act on the new contents.
  const closed=()=>{if(!isOurs()&&!busy)finish(false)}
  const abort=()=>{
    if(busy)return
    if(isOurs())closeModal()
    finish(false)
  }
  const replacement=new MutationObserver(closed)
  replacement.observe(m,{childList:true})
  m.addEventListener('close',closed)
  signal?.addEventListener('abort',abort,{once:true})
  if(signal?.aborted){abort();return}
  $('#cancel-trash',m).onclick=()=>{
    if(!isOurs()||busy)return
    closeModal();finish(false);back?.()
  }
  $('#backup-trash',m).onclick=async()=>{
    try{
      requireCurrent(meta,allNotes,state)
      await backup({...meta,folders:[...new Set([...meta.folders,...state.folders])]},allNotes())
    }catch{if(isOurs())error.textContent='未能生成备份，建议取消清空并检查本机存储。'}
  }
  field.oninput=e=>{armed=e.isTrusted&&field.value==='清空';confirm.disabled=!armed}
  confirm.onclick=async event=>{
    if(!event.isTrusted||!isOurs()||!armed||field.value!=='清空'||busy||signal?.aborted)return
    const hold=e=>e.preventDefault()
    busy=true
    m.addEventListener('cancel',hold)
    m.setAttribute('data-clearing','')
    const controls=$$('button,input',m)
    for(const control of controls)control.disabled=true
    confirm.textContent='清空中…'
    let warning,committed=false
    const check=async()=>{
      if(!isOurs()||signal?.aborted)throw Error('清空确认已取消，未执行。')
      if(assertTask)await assertTask()
      if(!isOurs()||signal?.aborted)throw Error('清空确认已取消，未执行。')
      requireCurrent(meta,allNotes,state)
    }
    try{
      await check()
      if(!await save())throw Error('还有笔记未保存，请先备份，未清空回收站。')
      const where=await location(meta)
      if(where.workspace!==state.workspace||where.label!==state.label)throw Error('当前笔记库已切换，未执行。')
      await check()
      warning=await clearDeleted(state.targets,state.workspace)
      committed=true
    }catch(err){
      if(isOurs()){
        error.textContent=err.message||'清空失败，请检查本机存储后重试。'
        for(const control of controls)control.disabled=false
        armed=false;confirm.textContent='永久删除';confirm.disabled=true;field.value='';field.focus()
      }
      return
    }finally{
      busy=false
      m.removeAttribute('data-clearing')
      m.removeEventListener('cancel',hold)
      if(!committed){if(signal?.aborted)abort();else closed()}
    }
    finish(true,warning)
    if(isOurs())closeModal()
    if(warning)modal('需要重新打开砚记','<p>'+esc(warning)+'</p>')
    else toast('已清空回收站：'+state.summary)
  }
}
export function showTrash(meta,allNotes,save,clearDeleted){
  const state=snapshot(meta,allNotes())
  const groups=state.batches.map((g,i)=>row('restore-folder',g.root,'Folder','data-batch="'+i+'"','整组恢复')).join('')
  const singles=state.removed.map(n=>row('restore',title(n),'ArchiveRestore','data-id="'+esc(n.id)+'"',n.folder)).join('')
  if(!groups&&!singles)return modal('回收站','<p class="empty">回收站是空的</p>')
  const m=modal('回收站',`
    <div class="trash-summary"><span class="subtle">${state.summary}</span><button type="button" id="clear-trash">清空回收站</button></div>
    <p class="subtle">点击条目可恢复。回收站不会自动清空。</p>
    <div class="trash-entries">${groups}${groups&&singles?'<hr>':''}${singles}</div>`,'trash-list')
  const clear=$('#clear-trash',m)
  if(!allNotes().some(n=>!n.trash)){
    clear.disabled=true
    $('.trash-summary + p',m).textContent='请先新建或恢复一篇笔记，再清空回收站。'
    return
  }
  clear.onclick=async e=>{
    if(!e.isTrusted||!m.open||clear.disabled)return
    clear.disabled=true
    try{
      requireCurrent(meta,allNotes,state)
      const where=await location(meta)
      if(!clear.isConnected||!m.open)return
      requireCurrent(meta,allNotes,state)
      review(meta,allNotes,save,clearDeleted,{...state,...where},{back:()=>showTrash(meta,allNotes,save,clearDeleted)})
    }catch(err){
      if(clear.isConnected){clear.disabled=false;toast(err.message,true)}
    }
  }
}
