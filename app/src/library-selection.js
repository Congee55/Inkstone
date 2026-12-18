import {$,$$,icon,esc,title,form,closePop,toast} from './ui.js'
import {readOnlyVault} from './storage.js'

// Selection belongs to the visible tree, not to the editor or vault. A new
// filter/folder render invalidates it rather than silently including hidden notes.
export function setupLibrarySelection({tree,side,meta,allNotes,redraw,removeNotes,moveNotes,contextMenu,error}){
 const head=$('.tree-head',side), rows=()=>$$('.note-line',tree)
 const bar=document.createElement('div')
 bar.className='library-batch'
 bar.hidden=true
 bar.innerHTML=`<span role="status" aria-live="polite"></span>
  <button type="button" data-batch-menu aria-haspopup="menu" title="批量操作" aria-label="批量操作">${icon('Ellipsis',17)}</button>
  <button type="button" data-batch-clear title="取消多选 · Esc" aria-label="取消多选">${icon('X',16)}</button>`
 head.append(bar)
 const chosen=new Set()
 let anchor='',lead='',generation=0
 const active=()=>chosen.size>0
 function paint(list=rows()){
   generation++
   bar.hidden=!chosen.size
   head.classList.toggle('batching',active())
   tree.classList.toggle('batching',active())
   $('span',bar).textContent=active()?'已选 '+chosen.size+' 篇':''
   for(const row of list){
     if(active())row.setAttribute('aria-pressed',String(chosen.has(row.dataset.id)))
     else row.removeAttribute('aria-pressed')
   }
 }
 function clear(afterRender=false){
   if(!anchor&&!active())return
   chosen.clear();anchor=lead=''
   paint(afterRender?[]:rows())
 }
 function extend(row,e){
   const list=rows(),ids=list.map(r=>r.dataset.id),id=row.dataset.id,i=ids.indexOf(id)
   if(i<0)return
   const add=e.ctrlKey||e.metaKey
   if(!ids.includes(anchor))anchor=ids.includes(meta.current)?meta.current:id
   if(e.shiftKey){
     if(!add)chosen.clear()
     const a=ids.indexOf(anchor)
     for(const item of ids.slice(Math.min(a,i),Math.max(a,i)+1))chosen.add(item)
   }else{
     if(!active()&&id!==anchor)chosen.add(anchor)
     if(chosen.has(id))chosen.delete(id);else chosen.add(id)
     anchor=id
   }
   lead=id;paint(list);closePop()
   row.focus({preventScroll:true})
   row.scrollIntoView({block:'nearest'})
 }
 tree.addEventListener('click',e=>{
   const row=e.target.closest('.note-line')
   if(!row||!(e.shiftKey||e.ctrlKey||e.metaKey)||e.altKey)return
   e.preventDefault();e.stopPropagation()
   extend(row,e)
 })
 const preview=entries=>'<div class="preview-list">'+entries.map(n=>'<p class="wrappable">'+esc(n.folder)+' / '+esc(title(n))+'</p>').join('')+'</div><p role="alert" class="tree-error"></p>'
 function capture(id){
   if(!active())return null
   if(!chosen.has(id)){clear();return null}
   const byId=new Map(allNotes().map(n=>[n.id,n]))
   const entries=rows().filter(row=>chosen.has(row.dataset.id)).map(row=>byId.get(row.dataset.id))
   if(entries.length!==chosen.size||entries.some(n=>!n||n.trash)){clear();return null}
   const stamp=generation,owner=meta.vaultId
   const snapshot=entries.map(n=>[n,n.folder,n.revision,n.updated,n.star,n.tags.join('\n')])
   // Recheck the entire batch before applying anything. A background merge
   // or a library switch while the confirmation dialog is open cancels it.
   const valid=()=>{
     if(owner!==meta.vaultId||stamp!==generation)return false
     const live=new Set(allNotes())
     return snapshot.every(([n,f,rev,t,star,tags])=>live.has(n)&&!n.trash&&n.folder===f&&n.revision===rev&&
       n.updated===t&&n.star===star&&n.tags.join('\n')===tags)
   }
   function guard(){
     if(readOnlyVault())return error('当前笔记库为只读，未执行批量操作。')
     if(!valid())return error('所选笔记已变动，请重新选择。')
     return true
   }
   const count=entries.length
   function apply(updates){
     if(!guard())return false
     if(!updates.length)return error('所选笔记无需修改。')
     const time=Date.now()
     for(const [n,patch] of updates)Object.assign(n,patch,{updated:time})
     redraw(...updates.map(([n])=>n))
   }
   function tags(){
     form('为 '+count+' 篇笔记添加标签',`<label>保留原标签，多个标签用空格或逗号分隔<input name="tags" autofocus required maxlength="620" placeholder="项目 阅读"></label>`+preview(entries),'添加标签',data=>{
       const tags=[...new Set(data.get('tags').split(/[\s,，#]+/).filter(Boolean))]
       if(!tags.length||tags.some(t=>t.length>30))return error('请填写标签，每个标签不超过 30 个字符。')
       const updates=entries.map(n=>[n,{tags:[...new Set([...n.tags,...tags])]}])
       if(updates.some(([,p])=>p.tags.length>20))return error('每篇笔记最多 20 个标签，未更改任何笔记。')
       return apply(updates.filter(([n,p])=>n.tags.length!==p.tags.length))
     })
   }
   function trash(){
     form('移到回收站',`<p>将以下 <strong>${count} 篇笔记</strong>移到回收站？之后可在回收站恢复。</p>`+preview(entries),'移到回收站',()=>{
       if(!guard())return false
       removeNotes(entries)
     },{danger:true})
   }
   return {entries,valid,tags,trash,
     star:value=>apply(entries.filter(n=>!!n.star!==value).map(n=>[n,{star:value}])),
     move:(...args)=>guard()&&moveNotes(entries,...args)}
 }
 const pickedRow=()=>rows().find(r=>chosen.has(r.dataset.id))
 $('[data-batch-menu]',bar).onclick=e=>{
   const row=pickedRow(),rect=e.currentTarget.getBoundingClientRect()
   if(row)contextMenu(row,rect.left,rect.bottom)
 }
 $('[data-batch-clear]',bar).onclick=()=>{closePop();const row=pickedRow();clear();row?.focus({preventScroll:true})}
 // Closing a modal launched from a context menu may return focus to body
 // because its menu item no longer exists. Esc should still clear the set.
 document.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&active()&&!e.defaultPrevented&&!e.isComposing&&$('#popup').hidden&&!$('#modal').open&&
      (side.contains(e.target)||e.target===document.body)){
     e.preventDefault();clear()
   }
 })
 side.addEventListener('keydown',e=>{
   if(e.isComposing||e.defaultPrevented||e.altKey)return
   const row=e.target.closest('.note-line')
   if(!row)return
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){
     e.preventDefault();closePop()
     const list=rows()
     anchor=row.dataset.id
     for(const r of list)chosen.add(r.dataset.id)
     paint(list)
   }else if(e.key===' '&&(e.shiftKey||e.ctrlKey||e.metaKey)){
     e.preventDefault();extend(row,e)
   }else if(e.shiftKey&&['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
     e.preventDefault()
     const list=rows()
     if(!lead)anchor=row.dataset.id
     let i=list.indexOf(row)+(e.key==='ArrowUp'?-1:1)
     if(e.key==='Home')i=0
     if(e.key==='End')i=list.length-1
     if(list[i])extend(list[i],e)
   }else if(e.key==='Delete'&&active()){
     e.preventDefault()
     if(!e.shiftKey)capture(pickedRow()?.dataset.id)?.trash()
   }else if(e.key==='F2'&&active()){
     e.preventDefault();toast('请先取消多选，再重命名单篇笔记。')
   }
 })
 return {clear,capture}
}
