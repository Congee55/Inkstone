import { $, $$, icon, btn, row, esc, title, copyTitle, toast, form, modal, pop, closePop, closeModal } from './ui.js'
import {menuBranches} from './menu-branches.js'
import {setupLibrarySelection} from './library-selection.js'
import {moreItems,exportItems,backupItems} from './layout.js'
import {showTrash} from './trash-dialog.js'

// Tree paths are logical, not OS paths. Keep the same strings in old vaults, sync and backups.
const parentOf=path=>path.slice(0,Math.max(0,path.lastIndexOf('/')))
const baseOf=path=>parentOf(path)?path.slice(path.lastIndexOf('/')+1)||path:path
const join=(parent,child)=>parent?`${parent}/${child}`:child
const within=(path,root)=>path===root||path.startsWith(root+'/')
const copyPath=(path,from,to)=>within(path,from)?to+path.slice(from.length):path
export function expandPath(meta,path){
  meta.closedFolders=meta.closedFolders.filter(f=>!within(path,f))
}
function ensureFolders(meta,notes){
  const known=new Set(meta.folders)
  // Imports and restores may name a leaf but omit some of its ancestors.
  for(const n of notes)if(n.folder)known.add(n.folder)
  for(const f of known){const p=parentOf(f);if(p)known.add(p)}
  meta.folders=[...known]
}
function orderedNotes(meta,notes){
  const order=new Map((meta.noteOrder||[]).map((id,i)=>[id,i]))
  return [...notes].sort((a,b)=>(order.get(a.id)??-1)-(order.get(b.id)??-1)||b.created-a.created)
}
export function libraryHTML(meta,all,listing,mode){
  ensureFolders(meta,all)
  const children=new Map(),leaves=new Map(),closed=new Set(meta.closedFolders)
  function add(map,key,item){if(!map.has(key))map.set(key,[]);map.get(key).push(item)}
  meta.folders.forEach((f,i)=>add(children,parentOf(f),i))
  for(const n of orderedNotes(meta,listing))add(leaves,n.folder,n)
  function item(n){
    return `<button data-act="open" data-id="${esc(n.id)}" class="note-line${n.id===meta.current?' selected':''}" ${n.id===meta.current?'aria-current="page"':''} draggable="true" aria-haspopup="menu" title="${esc(title(n))}"><span>${esc(title(n))}</span>${n.star?icon('Star',12):''}</button>`
  }
  function branch(i,depth){
    const f=meta.folders[i],entries=leaves.get(f)||[]
    const folded=mode==='all'&&closed.has(f)
    const subs=(children.get(f)||[]).map(j=>branch(j,depth+1))
    const total=entries.length+subs.reduce((sum,s)=>sum+s.total,0)
    if(!total&&mode!=='all')return {html:'',total}
    const html=`<section class="group">
      <div class="folder-line" data-f="${i}" draggable="true">
        <button data-act="toggle-folder" data-f="${i}" aria-haspopup="menu" aria-expanded="${!folded}" title="${esc(f)}">${icon(folded?'ChevronRight':'ChevronDown',13)}${icon(folded?'Folder':'FolderOpen',16)}<span>${esc(baseOf(f))}</span></button>
        <span class="group-count">${total}</span>
        <div class="folder-tools">${btn('new-in','在此新建笔记','Plus','data-f="'+i+'"',14)}</div>
      </div>
      ${folded?'':`<div class="leaves${depth>=4?' deep':''}">${subs.map(s=>s.html).join('')}${entries.map(item).join('')}</div>`}
    </section>`
    return {html,total}
  }
  return (children.get('')||[]).map(i=>branch(i,0).html).join('')||'<p class="small-empty">这里还没有笔记</p>'
}
function setupWidth(meta,save){
  const side=$('#sidebar'),app=$('#app'),bar=document.createElement('div')
  bar.id='side-resizer'
  bar.tabIndex=0
  bar.title='拖动调整侧栏宽度，双击恢复默认'
  for(const [key,value] of Object.entries({role:'separator','aria-label':'调整侧栏宽度','aria-controls':'sidebar','aria-orientation':'vertical','aria-valuemin':184}))bar.setAttribute(key,value)
  side.append(bar)
  const max=()=>Math.min(520,Math.max(184,app.clientWidth-(app.clientWidth<=690?36:440)))
  const clamp=x=>Math.max(184,Math.min(max(),Math.round(x)))
  let drag=null
  function apply(width){
    side.style.width=Number.isFinite(width)?clamp(width)+'px':''
    if(side.offsetWidth>max())side.style.width=max()+'px'
    bar.setAttribute('aria-valuenow',side.offsetWidth||clamp(width||260))
    bar.setAttribute('aria-valuemax',max())
  }
  function commit(width){
    if(width)meta.sidebarWidth=clamp(width)
    else delete meta.sidebarWidth
    apply(meta.sidebarWidth);save()
  }
  new ResizeObserver(()=>{if(!drag)apply(meta.sidebarWidth)}).observe(app)
  new MutationObserver(()=>{if(!drag)apply(meta.sidebarWidth)}).observe(app,{attributes:true,attributeFilter:['class']})
  apply(meta.sidebarWidth)
  bar.onpointerdown=e=>{
    if(e.button!==0||drag)return
    e.preventDefault();closePop()
    drag={id:e.pointerId,x:e.clientX,width:side.offsetWidth}
    bar.setPointerCapture(e.pointerId)
    document.body.classList.add('side-resizing')
  }
  bar.onpointermove=e=>{if(drag?.id===e.pointerId)apply(drag.width+e.clientX-drag.x)}
  function end(e){
    if(drag?.id!==e.pointerId)return
    const width=drag.width+e.clientX-drag.x,changed=e.type==='pointerup'&&e.clientX!==drag.x
    drag=null
    document.body.classList.remove('side-resizing')
    if(changed)commit(width);else apply(meta.sidebarWidth)
  }
  bar.onpointerup=bar.onpointercancel=bar.onlostpointercapture=end
  bar.ondblclick=()=>commit()
  bar.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')commit(side.offsetWidth+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?40:10))
    else if(e.key==='Home')commit(184)
    else if(e.key==='End')commit(max())
    else if(e.key==='Enter')commit()
    else return
    e.preventDefault()
  }
  return ()=>apply(meta.sidebarWidth)
}

export function setupLibrary({meta,allNotes,note,current,newNote,openNote,save,renderTree,renderHeader,renderCounts,resetFilter,removeNotes,clearDeleted,dispatch,versionBefore}){

  const applyWidth=setupWidth(meta,save)
  const side=$('#sidebar'),tree=$('#tree'),scroll=$('.aside-scroll',side)
  const live=()=>allNotes().filter(n=>!n.trash)
  const redraw=(...changes)=>{renderTree();renderHeader();renderCounts();save(...changes)}
  function showRow(f,n){
    const target=n?$$('.note-line',tree).find(el=>el.dataset.id===n.id):$(`.folder-line[data-f="${meta.folders.indexOf(f)}"]`,tree)
    target?.scrollIntoView({block:'nearest'})
  }
  function error(message){
    const el=$('#modal[open] .tree-error')
    if(el)el.textContent=message
    else toast(message)
    return false
  }
  const errors='<p role="alert" class="tree-error"></p>'
  function pathValid(path){
    if(!path||path.length>100)return error('含上级名称的完整路径不能超过 100 个字符。')
    if(path.split('/').some(p=>!p||p==='.'||p==='..'||/[\\\x00-\x1f]/.test(p)))return error('不能使用空名称、点路径、斜杠或反斜杠。')
    return true
  }
  // Validate the whole subtree first. Avoid cycles, merging siblings or silently
  // truncating nested paths during sync and backup round trips.
  function moveFolder(from,parent,{name=baseOf(from),anchor='',after=false}={}){
    if(!meta.folders.includes(from)||(parent&&!meta.folders.includes(parent)))return error('找不到文件夹，请重新选择。')
    if(within(parent,from)||within(anchor,from))return error('不能把文件夹移到自身或它的子文件夹。')
    const to=join(parent,name),rewrite=p=>copyPath(p,from,to)
    const changed=allNotes().filter(n=>within(n.folder,from)&&n.folder!==rewrite(n.folder))
    const branch=meta.folders.filter(f=>within(f,from)),others=meta.folders.filter(f=>!within(f,from))
    if(to!==from){
      if(!branch.map(rewrite).every(pathValid)||!changed.every(n=>pathValid(rewrite(n.folder))))return false
      if(others.some(f=>within(f,to)))return error('目标位置已有同名文件夹，请更换名称。')
    }
    window.InkstoneFolderIDs.move(meta,branch,rewrite);window.InkstoneFolderIDs.remapTrash(meta.folderTrash,rewrite)
    if(anchor||parent!==parentOf(from)){
      const at=anchor?others.indexOf(anchor)+(after?1:0):others.length
      others.splice(at,0,...branch.map(rewrite))
      meta.folders=others
    }else meta.folders=meta.folders.map(rewrite)
    meta.closedFolders=meta.closedFolders.map(rewrite)
    for(const n of changed){n.folder=rewrite(n.folder);n.updated=Date.now()}
    for(const batch of meta.folderTrash||[]){
      batch.root=rewrite(batch.root);batch.folders=batch.folders.map(rewrite)
    }
    resetFilter();expandPath(meta,parent);redraw(...changed);showRow(to)
    return true
  }
  function protectFolderComposition(field){
    let composing=false
    field.addEventListener('compositionstart',()=>{composing=true})
    field.addEventListener('compositionend',()=>{composing=false})
    field.addEventListener('blur',()=>{composing=false})
    field.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&(composing||e.isComposing||e.keyCode===229)){
        e.preventDefault();e.stopImmediatePropagation()
      }
    },true)
    field.form?.addEventListener('submit',e=>{
      if(composing){e.preventDefault();e.stopImmediatePropagation()}
    },true)
  }
  function folderForm(parent='',original=''){
    const heading=original?'重命名文件夹':parent?'新建子文件夹':'新建文件夹'
    const m=form(heading,`<p class="subtle wrappable">位置：笔记库${parent?' / '+esc(parent):''}</p>
      <label>文件夹名称<input name="folder" autofocus required maxlength="100" value="${esc(baseOf(original))}" placeholder="输入名称"></label>${errors}`,original?'保存':'创建',data=>{
      const name=data.get('folder').trim(),path=join(parent,name)
      if(!name||name.includes('/')||name.includes('\\'))return error('请填写名称，不要包含斜杠或反斜杠。')
      if(!pathValid(path))return false
      if(original)return moveFolder(original,parent,{name})
      if(meta.folders.includes(path))return error('此处已存在同名文件夹。')
      window.InkstoneFolderIDs.create(meta,path);meta.folders.push(path);resetFilter();expandPath(meta,path);redraw();showRow(path)
    })
    protectFolderComposition($('input[name=folder]',m))
    $('input',m).select()
  }
  function moveNotes(entries,target,anchor,after){
    const ids=new Set(entries.map(n=>n.id))
    const order=orderedNotes(meta,allNotes()).filter(x=>!ids.has(x.id))
    if(!meta.folders.includes(target)||anchor&&(!order.includes(anchor)||anchor.folder!==target||anchor.trash))return error('找不到笔记或目标文件夹。')
    const index=anchor?order.indexOf(anchor)+(after?1:0):order.findIndex(x=>x.folder===target)
    order.splice(index<0?0:index,0,...entries)
    meta.noteOrder=order.map(x=>x.id)
    const changed=entries.filter(n=>n.folder!==target),now=Date.now()
    for(const n of changed){n.folder=target;n.updated=now}
    resetFilter();expandPath(meta,target);redraw(...changed);showRow(target,entries[0])
    return true
  }
  function moveNote(n,...args){
    return note(n.id)===n?moveNotes([n],...args):error('找不到笔记。')
  }
  const selection=setupLibrarySelection({tree,side,meta,allNotes,redraw,removeNotes,moveNotes,contextMenu,error})
  function destination(n,f,batch){
    const where=batch?batch.entries.every(x=>x.folder===f)?f:null:n?n.folder:parentOf(f)
    const options=(n?[]:['']).concat(meta.folders.filter(p=>n||!within(p,f)))
    const html=options.map((p,i)=>
      `<button type="button" class="menu-row tree-destination" data-target="${i}" title="${esc(p||'笔记库根目录')}"${p===where?' disabled':''}>${icon(p===where?'Check':'Folder')}<span>${esc(p||'笔记库根目录')}</span>${p===where?'<small>当前位置</small>':''}</button>`).join('')
    return {html,setup(root){
      for(const b of $$('.tree-destination',root))b.onclick=e=>{
        e.stopPropagation()
        if(n&&!batch&&(note(n.id)!==n||n.folder!==where))return error('笔记已变动，请重新选择。')
        const to=options[+b.dataset.target]
        if(batch?batch.move(to):n?moveNote(n,to):moveFolder(f,to)){
          if(root.closest('#modal'))closeModal()
          else closePop()
        }
      }
    }}
  }
  function chooseDestination(n,f){
    const choice=destination(n,f)
    const source=n?`<p class="subtle wrappable">当前文件夹：<span class="move-current-folder">${esc(n.folder||'根目录')}</span></p>`:''
    const m=modal(n?'移动笔记':'移动文件夹',`<p class="subtle wrappable">${esc(n?title(n):f)} →</p>${source}${errors}`+choice.html)
    choice.setup(m)
  }


  function newNoteForm(preferred=''){
    const unclassified='未分类', folders=[...new Set([unclassified,...meta.folders.filter(Boolean)])]
    const option=(value,label,selected=false)=>'<option value="'+esc(value)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>'
    const options=folders.map(p=>option(p,p,p===(folders.includes(preferred)?preferred:unclassified))).join('')
    const parents=option('','笔记库根目录',true)+folders.filter(p=>p!==unclassified).map(p=>option(p,p)).join('')
    const m=form('新建笔记',
      '<fieldset class="note-create-modes"><legend class="sr-only">保存方式</legend>'+
      '<label><input type="radio" name="mode" value="existing" checked>'+icon('Folder',17)+'使用已有文件夹</label>'+
      '<label><input type="radio" name="mode" value="create">'+icon('FolderPlus',17)+'新建文件夹</label></fieldset>'+
      '<div class="note-create-fields" data-create-existing><label>保存到<select name="target" autofocus>'+options+'</select></label></div>'+
      '<div class="note-create-fields" data-create-folder hidden><label>上级文件夹<select name="parent" disabled>'+parents+'</select></label>'+
      '<label>文件夹名称<input name="folderName" disabled maxlength="100" placeholder="输入新文件夹名称" autocomplete="off"></label></div>'+
      errors,'新建笔记',data=>{
        if(data.get('mode')!=='create'){
          const selected=data.get('target')
          if(selected!==unclassified&&!meta.folders.includes(selected))return error('这个文件夹已移除，请重新选择。')
          if(typeof selected!=='string'||!selected)return error('请选择保存位置。')
          newNote('',selected);return true
        }
        const name=String(data.get('folderName')||'').trim(),parent=String(data.get('parent')||'')
        if(parent&&!meta.folders.includes(parent))return error('上级文件夹已移除，请重新选择。')
        if(!name||/[\/\\]/.test(name))return error('请填写名称，不要包含斜杠或反斜杠。')
        const path=join(parent,name)
        if(!pathValid(path))return false
        if(path===unclassified||meta.folders.some(f=>f===path||within(f,path)))return error('此处已存在同名文件夹。')
        // newNote persists the folder and first note in the same save.
        newNote('',path);return true
      },{cls:'note-create-dialog'})
    protectFolderComposition($('input[name=folderName]',m))
    for(const input of $$('input[name=mode]',m))input.addEventListener('change',()=>{
      const create=input.value==='create'&&input.checked
      $('[data-create-existing]',m).hidden=create
      $('[data-create-folder]',m).hidden=!create
      $('select[name=target]',m).disabled=create
      $('select[name=parent]',m).disabled=!create
      const name=$('input[name=folderName]',m)
      name.disabled=!create
      $('.tree-error',m).textContent=''
      if(create)name.focus({preventScroll:true})
    })
    return m
  }

  function renameNote(n){
    const m=form('重命名笔记',`<label>笔记标题<input name="name" autofocus maxlength="140" value="${esc(n.title)}" placeholder="无标题笔记"></label><p class="subtle">已绑定的双链会随标题更新，显示别名保留。</p>`,'保存',data=>{
      const name=data.get('name').trim()
      if(name===n.title)return
      versionBefore(n);n.title=name;n.updated=Date.now()
      if(n===current())$('#title').value=name
      redraw(n)
    })
    $('input',m).select()
  }
  function editTags(n){
    form('编辑标签',`<label>用空格或逗号分隔<input autofocus name="tags" maxlength="300" value="${esc(n.tags.join(' '))}" placeholder="项目 阅读 复盘"></label>`,'保存',data=>{
      n.tags=[...new Set(data.get('tags').split(/[\s,，#]+/).filter(Boolean).map(t=>t.slice(0,30)))].slice(0,20)
      n.updated=Date.now();redraw(n)
    })
  }
  async function copyText(value,kind){
    try{await navigator.clipboard.writeText(value);toast('已复制'+kind)}
    catch{
      const field=value.includes('\n')
        ?`<textarea class="tree-copy" readonly autofocus rows="6">${esc(value)}</textarea>`
        :`<input class="tree-copy" readonly autofocus value="${esc(value)}">`
      const m=modal('复制'+kind,'<p class="subtle">请按 Ctrl + C 复制</p>'+field)
      $('.tree-copy',m).select()
    }
  }
  function trash(n,f){
    if(n)return form('移到回收站',`<p class="wrappable">将「${esc(title(n))}」移到回收站？你可以随时恢复。</p>`,'移到回收站',()=>removeNotes([n]),{danger:true})
    const paths=meta.folders.filter(p=>within(p,f)),targets=live().filter(x=>within(x.folder,f))
    return form('将文件夹移到回收站',`<p class="wrappable">将「${esc(f)}」及其中的 ${paths.length-1} 个子文件夹、${targets.length} 篇笔记移到回收站？可以整组恢复。</p>`,'移到回收站',()=>{
      const at=Date.now()
      meta.folderTrash||=[]
      meta.folderTrash.unshift({root:f,folders:paths,folderIdentities:window.InkstoneFolderIDs.take(meta,paths),ids:targets.map(n=>n.id),at})
      meta.folders=meta.folders.filter(p=>!within(p,f))
      meta.closedFolders=meta.closedFolders.filter(p=>!within(p,f))
      removeNotes(targets,at)
    },{danger:true})
  }
  function trashList(){
    return showTrash(meta,allNotes,save,clearDeleted)
  }
  function restoreFolder(i){
    const g=meta.folderTrash?.[i]
    if(!g)return
    const ids=new Set(g.ids),entries=allNotes().filter(n=>n.trash&&n.deleted===g.at&&ids.has(n.id))
    try{window.InkstoneFolderIDs.restore(meta,g.folders,g.folderIdentities)}catch(e){return error(e.message)}
    for(const n of entries){n.trash=false;delete n.deleted}
    meta.folderTrash.splice(i,1)
    meta.folders=[...new Set([...meta.folders,...g.folders])]
    resetFilter();expandPath(meta,g.root)
    if(!current()&&entries.length)openNote(entries[0].id,true,{changed:entries})
    else redraw(...entries)
    closeModal();showRow(g.root)
    toast('已恢复文件夹和 '+entries.length+' 篇笔记')
  }
  function toggleBranch(f){
    const children=meta.folders.filter(p=>within(p,f)),open=meta.closedFolders.includes(f)
    resetFilter();expandPath(meta,f)
    meta.closedFolders=meta.closedFolders.filter(p=>!within(p,f))
    if(!open)meta.closedFolders.push(...children)
    renderTree();save()
  }
  // Right-click never changes the active note; actions use the clicked row.
  let menuScrollTop=0
  function libraryBranches(p,target,n,f,x,batch){
    const root=p.firstElementChild
    const key=b=>b.dataset.treeAction||b.dataset.act
    const valid=()=>batch?batch.valid():n?note(n.id)===n&&n.folder===f:!f||meta.folders.includes(f)
    for(const b of $$(':scope > button',root)){
      b.setAttribute('role','menuitem')
      if(!['move','export','export-formats','backup-menu'].includes(key(b)))continue
      b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false')
      b.insertAdjacentHTML('beforeend',icon('ChevronRight',14))
    }
    const branches=menuBranches(root,{id:'library-submenu',frame:p,valid,render:b=>{
      const choice=key(b)==='move'?destination(n,f,batch):key(b)==='backup-menu'?{
        html:backupItems(!!n)+'<div class="pop-title">完整备份包含回收站和历史快照。导入时会添加副本。</div>'
      }:{html:exportItems()}
      return {html:choice.html,setup(child){
        choice.setup?.(child)
        for(const item of $$('button',child)){
          item.setAttribute('role','menuitem')
          if(!item.dataset.act)continue
          item.onclick=e=>{
            e.stopPropagation()
            closePop()
            if(!valid())return toast('笔记已变动，请重新选择。')
            if(n&&n!==current())openNote(n.id)
            dispatch(item.dataset.act)
          }
        }
      }}
    }})
    if(x!=null)branches.place(x,252)
    root.onscroll=branches.align
    root.onkeydown=e=>{
      if(branches.keydown(e))return
      if(e.key!=='Escape'&&e.key!=='Tab')return
      e.preventDefault();e.stopPropagation()
      closePop()
      ;(target.matches('button')?target:$('button',target))?.focus({preventScroll:true})
    }
    $('button',root)?.focus({preventScroll:true})
  }
  function moreMenu(anchor){
    const p=pop(anchor,'<div role="menu" aria-label="更多操作">' +moreItems(!!current())+'</div>','library-menu note-menu')
    if(p){
      const r=anchor.getBoundingClientRect()
      p.style.left=Math.max(8,Math.min(innerWidth-p.offsetWidth-8,r.right-p.offsetWidth))+'px'
      libraryBranches(p,anchor,current(),current()?.folder,null)
    }
  }
  function contextMenu(target,x,y){
    const n=target.matches('.note-line')?note(target.dataset.id):null
    const f=n?n.folder:meta.folders[+target.dataset.f]
    const batch=selection.capture(n?.id)
    const actions=[]
    function option(key,label,name,callback,danger=false){
      const html=`<button type="button" role="menuitem" class="menu-row" data-tree-action="${key}"${danger?' data-danger':''}>${icon(name,16)}<span>${esc(label)}</span></button>`
      actions.push({html,callback})
    }
    const divider=()=>actions.push({html:'<hr>'})
    if(batch){
      const {entries}=batch
      option('move','移动 '+entries.length+' 篇笔记到','MoveRight')
      if(entries.some(x=>!x.star))option('star','加入星标','Star',()=>batch.star(true))
      if(entries.some(x=>x.star))option('unstar','取消星标','Star',()=>batch.star(false))
      option('tags','添加标签','Tags',batch.tags)
      option('copy-path','复制库内路径','ListTree',()=>copyText(entries.map(x=>join(x.folder,title(x))).join('\n'),'库内路径'))
      divider()
      option('trash','移到回收站','Trash2',batch.trash,true)
    }else if(n){
      option('open','打开笔记','FileText',()=>openNote(n.id))
      option('duplicate','创建副本','Copy',()=>newNote(copyTitle(n),f,structuredClone(n.doc),[...n.tags]))
      option('move','移动笔记到','MoveRight')
      option('star',n.star?'取消星标':'加入星标','Star',()=>{n.star=!n.star;n.updated=Date.now();redraw(n)})
      option('tags','编辑标签','Tags',()=>editTags(n))
      divider()
      option('copy-link','复制双链','Link2',()=>copyText(`[[${title(n)}]]`,'双链'))
      option('copy-path','复制库内路径','ListTree',()=>copyText(join(f,title(n)),'库内路径'))
      option('export','导出为','FileDown')
      divider()
      option('rename','重命名笔记','Pencil',()=>renameNote(n))
      option('trash','移到回收站','Trash2',()=>trash(n,f),true)
    }else if(f){
      option('new','新建笔记','FilePlus2',()=>newNoteForm(f))
      option('subfolder','新建子文件夹','FolderPlus',()=>folderForm(f))
      divider()
      option('move','移动文件夹到','MoveRight')
      option('toggle',meta.closedFolders.includes(f)?'展开所有子项':'收起所有子项','ListTree',()=>toggleBranch(f))
      option('copy-path','复制库内路径','Copy',()=>copyText(f,'库内路径'))
      divider()
      option('rename','重命名文件夹','Pencil',()=>folderForm(parentOf(f),f))
      option('trash','移到回收站','Trash2',()=>trash(null,f),true)
    }else{
      option('folder','新建文件夹','FolderPlus',()=>folderForm())
      option('toggle',meta.closedFolders.length?'展开全部文件夹':'收起全部文件夹','ListTree',()=>dispatch('tree-toggle'))
    }
    closePop()
    const p=pop({dataset:{},getBoundingClientRect:()=>({left:x,top:y,bottom:y})},`<div role="menu" aria-label="${batch?'批量操作':n?'笔记操作':'文件夹操作'}">${actions.map(a=>a.html).join('')}</div>`,'library-menu')
    p.style.top=Math.max(8,Math.min(innerHeight-p.offsetHeight-8,y))+'px'
    menuScrollTop=scroll.scrollTop
    const items=actions.filter(a=>a.html!=='<hr>')
    $$('button',p).forEach((b,i)=>{
      if(items[i].callback)b.onclick=e=>{e.stopPropagation();closePop();items[i].callback()}
    })
    libraryBranches(p,target,n,f,x,batch)
  }
  side.addEventListener('contextmenu',e=>{
    const target=e.target.closest('.note-line,.folder-line,.tree-head,#tree')
    if(!target)return
    e.preventDefault()
    contextMenu(target,e.clientX,e.clientY)
  })
  side.addEventListener('keydown',e=>{
    const target=e.target.closest('.note-line,.folder-line')
    if(!target||e.isComposing||e.defaultPrevented)return
    if(e.key==='F2'){
      const f=meta.folders[+target.dataset.f]
      if(f)folderForm(parentOf(f),f)
      else renameNote(note(target.dataset.id))
    }else if((e.key==='F10'&&e.shiftKey)||e.key==='ContextMenu'){
      const r=target.getBoundingClientRect()
      contextMenu(target,r.left+20,r.bottom)
    }else return
    e.preventDefault()
  })
  scroll.addEventListener('scroll',()=>{
    if(scroll.scrollTop!==menuScrollTop&&$('#popup.library-menu'))closePop()
  },{passive:true})


  // Accept only a drag started by this tree; no note text or path goes into
  // dataTransfer. The center nests; the edges insert above/below a sibling.
  let dragging=null,marked=null
  const head=$('.tree-head',side),headLabel=$('span',head)
  function mark(el,kind){
    if(marked)delete marked.dataset.drop
    marked=el
    if(marked)marked.dataset.drop=kind
  }
  function finish(){
    if(!dragging)return
    dragging.el.classList.remove('moving')
    dragging=null;mark(null);side.classList.remove('folder-drag')
    headLabel.textContent='笔记库'
  }
  tree.addEventListener('dragstart',e=>{
    const el=e.target.closest('.note-line,.folder-line')
    if(!el||!e.dataTransfer)return
    const n=el.matches('.note-line')?note(el.dataset.id):null
    const f=n?n.folder:meta.folders[+el.dataset.f]
    if(!f)return
    closePop();dragging={el,n,f,batch:selection.capture(n?.id)}
    e.dataTransfer.effectAllowed='move'
    e.dataTransfer.setData('application/x-inkstone-tree',n?'note':'folder')
    el.classList.add('moving')
    if(!n){side.classList.add('folder-drag');headLabel.textContent='移到笔记库根目录'}
  })
  function dropTarget(e){
    const el=e.target.closest('.folder-line,.note-line,.tree-head')
    if(!el||el===dragging.el)return null
    if(el===head)return dragging.n?null:{el,to:'',kind:'inside'}
    const n=el.matches('.note-line')?note(el.dataset.id):null
    const f=n?n.folder:meta.folders[+el.dataset.f]
    if(!f||(!dragging.n&&within(f,dragging.f)))return null
    const rect=el.getBoundingClientRect(),ratio=(e.clientY-rect.top)/rect.height
    if(n&&dragging.batch?.entries.includes(n))return null
    if(dragging.n&&n)return {el,to:f,n,kind:ratio<.5?'before':'after'}
    if(!dragging.n&&!n&&(ratio<.23||ratio>.77)){
      return {el,to:parentOf(f),anchor:f,kind:ratio<.5?'before':'after'}
    }
    return {el,to:f,kind:'inside'}
  }
  side.addEventListener('dragover',e=>{
    if(!dragging)return
    e.preventDefault()
    const target=dropTarget(e)
    e.dataTransfer.dropEffect=target?'move':'none'
    mark(target?.el,target?.kind)
    const r=scroll.getBoundingClientRect()
    if(e.clientY<r.top+26)scroll.scrollTop-=12
    if(e.clientY>r.bottom-26)scroll.scrollTop+=12
  })
  side.addEventListener('dragleave',e=>{if(dragging&&!side.contains(e.relatedTarget))mark(null)})
  side.addEventListener('drop',e=>{
    if(!dragging)return
    e.preventDefault();e.stopPropagation()
    const target=dropTarget(e),{n,f,batch}=dragging
    finish()
    if(!target)return
    const after=target.kind==='after'
    if(batch)batch.move(target.to,target.n,after)
    else if(n)moveNote(n,target.to,target.n,after)
    else if(target.anchor||parentOf(f)!==target.to)moveFolder(f,target.to,{anchor:target.anchor,after})
  })
  document.addEventListener('dragend',finish)
  document.addEventListener('drop',finish)
  return {selection,applyWidth,folderForm,newNoteForm,moveNote,chooseDestination,editTags,trash,trashList,restoreFolder,moreMenu}

}
