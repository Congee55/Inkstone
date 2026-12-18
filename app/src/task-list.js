import {modal,toast,esc,title,icon} from './ui.js'

// Stable document order, including nested items. Keep unselected descendants
// and supplementary blocks when removing only their parent task.
export function rewriteTasks(doc,indices,action){
 let index=0,matched=0
 function visit(node){
  if(node.type==='taskList'){
   const out=[]
   let group=[]
   function flush(){
    if(group.length)out.push({...node,content:group})
    group=[]
   }
   for(const item of node.content||[]){
    if(item.type!=='taskItem')throw Error('任务结构已变化')
    const selected=indices.has(index++)
    if(selected)matched++
    const content=item.content.flatMap(visit)
    if(selected&&action==='delete'){
     flush()
     out.push(...content.slice(1))
    }else group.push({...item,content,...(selected?{attrs:{...item.attrs,checked:action==='complete'}}:{})})
   }
   flush()
   return out
  }
  if(!node.content)return [node]
  const content=node.content.flatMap(visit)
  if(!content.length)content.push({type:'paragraph'})
  return [{...node,content}]
 }
 const next=visit(doc)[0]
 if(matched!==indices.size)throw Error('任务结构已变化，请重新打开清单。')
 return next
}

export function openTasks({notes,deepText,jump,apply,done=false}){
 const all=[]
 for(const note of notes){
  let index=0
  function visit(node){
   if(node.type==='taskItem')all.push({note,doc:note.doc,index:index++,updated:note.updated,
    label:deepText(node.content?.[0]).trim()||'未命名任务',done:!!node.attrs?.checked})
   node.content?.forEach(visit)
  }
  visit(note.doc)
 }
 const dialog=modal('任务清单','<section class="task-view"></section>','tasks-dialog')
 const root=dialog.querySelector('.task-view')
 const selected=new Set()
 let visible,anchor=-1
 const find=s=>root.querySelector(s)
 function draw(){
  selected.clear();anchor=-1
  visible=all.filter(x=>x.done===done)
  root.innerHTML=`<div class="task-filters">${['未完成','已完成'].map((s,i)=>`<button data-filter="${i}" aria-pressed="${done===!!i}">${s} <small>${all.filter(x=>x.done===!!i).length}</small></button>`).join('')}</div>
   <div class="task-bar"><small aria-live="polite"></small><button data-change>${done?'标为未完成':'标为完成'}</button><button data-remove>删除</button></div>
   <div class="task-rows">${visible.map(({note,index,label},i)=>`<button class="menu-row" data-task="${i}" data-index="${index}" aria-pressed="false">${icon(done?'CircleCheck':'Square',16)}<span>${esc(label)}</span><small>${esc(title(note))}</small></button>`).join('')||'<p class="empty">暂无'+(done?'已完成':'未完成')+'任务</p>'}</div>
   <button class="task-menu" hidden></button><div class="task-review" hidden></div>`
  root.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{done=!!+b.dataset.filter;draw()})
  find('[data-change]').onclick=()=>commit(done?'reopen':'complete')
  find('[data-remove]').onclick=review
  find('.task-menu').onclick=review
  update()
 }
 function update(){
  for(const b of root.querySelectorAll('[data-task]'))b.setAttribute('aria-pressed',String(selected.has(+b.dataset.task)))
  find('.task-bar small').textContent=selected.size?'已选 '+selected.size+' 项':'点击回到原文 · Ctrl 多选 · Shift 连选'
  find('[data-remove]').hidden=find('[data-change]').hidden=!selected.size
 }
 const chosen=()=>visible.filter((_,i)=>selected.has(i))
 function review(){
  if(!selected.size)return
  const rows=chosen()
  const box=find('.task-review')
  find('.task-menu').hidden=true
  box.innerHTML=`<strong>删除这 ${rows.length} 项任务？</strong><p>将从下列笔记移除任务，保留未选中的子任务。</p>
   <ul>${rows.map(r=>`<li>${esc(title(r.note))} · 第 ${r.index+1} 项 · ${esc(r.label)}</li>`).join('')}</ul>
   <footer><button class="neutral">取消</button><button class="danger">确认删除 ${rows.length} 项</button></footer>`
  box.hidden=false
  find('.task-rows').hidden=find('.task-bar').hidden=find('.task-filters').hidden=true
  find('.neutral').onclick=()=>{box.hidden=true;find('.task-rows').hidden=find('.task-bar').hidden=find('.task-filters').hidden=false}
  find('.danger').onclick=()=>commit('delete')
  find('.neutral').focus()
 }
 function commit(action){
  const changes=new Map()
  for(const x of chosen()){
   if(!changes.has(x.note))changes.set(x.note,{...x,indices:new Set()})
   changes.get(x.note).indices.add(x.index)
  }
  if(!changes.size)return
  try{apply([...changes.values()],action,done)}catch(e){toast(e.message,true)}
 }
 root.onpointerdown=e=>{if(!e.target.closest('.task-menu'))find('.task-menu').hidden=true}
 root.onclick=e=>{
  const b=e.target.closest('[data-task]')
  if(!b)return
  const i=+b.dataset.task,multi=e.ctrlKey||e.metaKey
  if(e.shiftKey){
   if(!multi)selected.clear()
   if(anchor<0)anchor=i
   for(let k=Math.min(anchor,i);k<=Math.max(anchor,i);k++)selected.add(k)
  }else if(multi){
   if(selected.has(i))selected.delete(i);else selected.add(i)
   anchor=i
  }else return jump(visible[i])
  update()
 }
 root.oncontextmenu=e=>{
  const b=e.target.closest('[data-task]')
  if(!b)return
  e.preventDefault()
  const i=+b.dataset.task
  if(!selected.has(i)){selected.clear();selected.add(i);anchor=i}
  update()
  const menu=find('.task-menu')
  menu.textContent='删除所选 '+selected.size+' 项'
  menu.hidden=false
  const rect=dialog.getBoundingClientRect()
  menu.style.left=Math.max(0,Math.min(rect.width-menu.offsetWidth-4,e.clientX-rect.left))+'px'
  menu.style.top=Math.max(0,Math.min(rect.height-menu.offsetHeight-4,e.clientY-rect.top))+'px'
  menu.focus({preventScroll:true})
 }
 root.onkeydown=e=>{
  if(!find('.task-review').hidden)return
  if(e.key==='Escape'&&!find('.task-menu').hidden){e.preventDefault();find('.task-menu').hidden=true}
  if(e.key==='Delete'&&selected.size){e.preventDefault();review()}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){e.preventDefault();visible.forEach((_,i)=>selected.add(i));update()}
 }
 draw()
}
