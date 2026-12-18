import {$, $$, icon, esc, pop, closePop} from './ui.js'
import {headingIndex,headingPrefs,visibleHeadingState,changeHeadingFold,collapseHeadings,unfoldHeadings} from './heading-folds.js'

function tree(items){
  const roots=[],stack=[]
  for(const heading of items){
    const entry={...heading,children:[]}
    while(stack.length&&stack.at(-1).level>=entry.level)stack.pop()
    ;(stack.at(-1)?.children||roots).push(entry)
    stack.push(entry)
  }
  return roots
}
const lastJump=new WeakMap()
// Prefer the caret while editing. After scrolling away from it, open at the
// first visible text rather than scrolling the outline back to an old cursor.
function readingPosition(ed){
  const head=ed.state.selection.head,paper=$('#paper')
  if(!paper)return head
  const area=paper.getBoundingClientRect()
  // Jumping scrolls to the heading without disturbing a selection in the
  // document. Keep that destination highlighted while it is still in view.
  const jump=lastJump.get(ed)
  if(jump){
    if(jump.doc===ed.state.doc&&jump.selection===ed.state.selection){
      const rect=ed.view.nodeDOM(jump.pos)?.getBoundingClientRect()
      if(rect?.bottom>area.top&&rect.top<area.bottom)return jump.pos
    }
    lastJump.delete(ed)
  }
  const doc=ed.view.dom.getBoundingClientRect()
  const caret=ed.view.coordsAtPos(head)
  if(caret.bottom>area.top&&caret.top<area.bottom)return head
  return ed.view.posAtCoords({left:doc.left+6,top:Math.max(doc.top,area.top)+6})?.pos??head
}
function currentHeading(ed,items){
  const pos=readingPosition(ed)
  // The index is ordered by document position. Most lookups stop at the
  // immediately preceding heading. A heading inside a container can end early.
  let low=0,high=items.length
  while(low<high){
    const mid=(low+high)>>>1
    if(items[mid].pos<=pos)low=mid+1;else high=mid
  }
  for(let i=low-1;i>=0;i--)if(pos<items[i].to)return items[i].id
}
export function showDocumentOutline(anchor,{editor,settings,configure,reveal}){
  const ed=editor()
  if(!anchor||!ed||ed.isDestroyed)return
  const p=pop(anchor,'<nav class="ink-outline" aria-label="文档大纲"></nav>','outline')
  if(!p)return
  const root=$('.ink-outline',p)
  const r=anchor.getBoundingClientRect()
  const top=Math.min(r.bottom+7,Math.max(8,innerHeight-132))
  root.style.maxHeight=Math.max(0,Math.min(540,innerHeight*.7,innerHeight-top-10))+'px'
  p.style.left=Math.max(8,Math.min(innerWidth-p.offsetWidth-8,r.right-p.offsetWidth))+'px'
  p.style.top=top+'px'

  let items,links,current
  function draw(retain){
    const indexed=headingIndex(ed.state.doc),prefs=headingPrefs(settings())
    items=indexed.filter(e=>e.level<=prefs.outlineDepth)
    current=currentHeading(ed,items)
    const closed=indexed.some(e=>visibleHeadingState(ed,e).closed)
    const foldable=closed||indexed.some(e=>visibleHeadingState(ed,e).can)
    const action=closed?'expand':'collapse',label=closed?'展开全部标题区段':'折叠全部标题区段'
    const rows=es=>'<ol>'+es.map(e=>{
      const {can,closed}=visibleHeadingState(ed,e)
      const text=esc(e.node.textContent.trim()||'未命名标题'),id=esc(e.id)
      const fold=closed?'展开':'折叠',active=e.id===current
      return `<li><div class="ink-outline-row${active?' is-current':''}">
        ${can?`<button type="button" class="icon-btn ink-outline-fold" data-outline="fold" data-id="${id}"
          aria-expanded="${!closed}" aria-label="${fold}区段：${text}" title="${fold}标题区段">${icon(closed?'ChevronRight':'ChevronDown',15)}</button>`:
          '<span class="ink-outline-spacer" aria-hidden="true"></span>'}
        <button type="button" data-outline="jump" data-id="${id}" ${active?'aria-current="location"':''} title="标题 ${e.level} · ${text}">
          <span class="ink-outline-level">H${e.level}</span><span class="ink-outline-name">${text}</span>
        </button>
      </div>${e.children.length?rows(e.children):''}</li>`
    }).join('')+'</ol>'
    const oldScroll=$('.ink-outline-list',root)?.scrollTop||0
    const query=$('.ink-outline-search input',root)?.value||''
    const count=items.length===indexed.length?String(items.length):items.length+'/'+indexed.length
    const countLabel=items.length===indexed.length?`${count} 个标题`:`按级别显示 ${items.length} 个标题，共 ${indexed.length} 个`
    root.innerHTML=`<div class="ink-outline-head">
      ${icon('ListCollapse',17)}<strong>文档大纲</strong><span class="ink-outline-count" title="${countLabel}" aria-label="${countLabel}">${count}</span>
      <div class="ink-outline-actions">
        ${foldable?`<button type="button" class="icon-btn" data-outline="${action}" title="${label}" aria-label="${label}">${icon(closed?'ChevronsUpDown':'ChevronsDownUp',16)}</button>`:''}
        <button type="button" class="icon-btn" data-outline="settings" title="大纲与标题折叠设置" aria-label="大纲与标题折叠设置">${icon('Settings2',16)}</button>
      </div>
    </div>
    ${items.length>10?`<label class="ink-outline-search">${icon('Search',14)}<input type="search" aria-label="筛选标题" placeholder="筛选标题" autocomplete="off"></label>`:''}
    <div class="ink-outline-list">${items.length?rows(tree(items)):
      `<p class="empty">${indexed.length?'当前级别下没有标题，请在大纲设置中调整显示级别。':'将段落设为标题后，即可在这里跳转。'}</p>`}
      <p class="empty ink-outline-no-match" role="status" hidden>没有匹配的标题</p>
    </div>`
    links=new Map($$('[data-outline=jump]',root).map(b=>[b.dataset.id,b]))
    const list=$('.ink-outline-list',root),search=$('.ink-outline-search input',root)
    if(search){
      search.value=query
      if(query)filter(search)
    }
    list.scrollTop=oldScroll
    if(retain){
      const focused=$$('button',root).find(b=>b.dataset.outline===retain.outline&&b.dataset.id===retain.id)
      ;(focused||$('[data-outline=expand],[data-outline=collapse],[data-outline=settings]',root))?.focus({preventScroll:true})
    }
  }
  function filter(input){
    const term=input.value.trim().toLocaleLowerCase()
    let hits=0
    // Keep ancestors for context. Filter only the menu, never editor content.
    for(const item of $$('li',root).reverse()){
      const name=$(':scope > .ink-outline-row .ink-outline-name',item)
      const hit=name.textContent.toLocaleLowerCase().includes(term)
      item.classList.toggle('is-hit',hit)
      item.hidden=!hit&&!$(':scope > ol > li:not([hidden])',item)
      if(hit)hits++
    }
    $('.ink-outline-no-match',root).hidden=hits!==0
    $('.ink-outline-list',root).scrollTop=0
  }
  draw()
  const initial=$('[aria-current=location]',root)||$('[data-outline=jump]',root)||$('[data-outline=settings]',root)
  if(document.activeElement===anchor)initial?.focus({preventScroll:true})
  if(initial?.hasAttribute('aria-current')){
    const list=$('.ink-outline-list',root)
    const rect=list.getBoundingClientRect(),row=initial.getBoundingClientRect()
    if(row.bottom>rect.bottom)list.scrollTop+=row.top-rect.top-(rect.height-row.height)/2
  }
  let scheduled=false
  root.addEventListener('ink-paper-scroll',()=>{
    if(scheduled)return
    scheduled=true
    requestAnimationFrame(()=>{
      scheduled=false
      if(!root.isConnected||ed.isDestroyed||ed!==editor())return
      const id=currentHeading(ed,items)
      if(current===id)return
      const prev=links.get(current)
      current=id
      prev?.removeAttribute('aria-current')
      prev?.parentElement.classList.remove('is-current')
      const next=links.get(current)
      if(next){
        next.setAttribute('aria-current','location')
        next.parentElement.classList.add('is-current')
      }
    })
  })
  root.addEventListener('input',e=>{if(e.target.matches('.ink-outline-search input'))filter(e.target)})
  root.addEventListener('click',e=>{
    const b=e.target.closest('button[data-outline]')
    if(!b||ed!==editor()||ed.isDestroyed)return
    const d=b.dataset
    if(d.outline==='settings'){closePop();configure();return}
    if(d.outline==='expand'||d.outline==='collapse'){
      if(d.outline==='expand')unfoldHeadings(ed);else collapseHeadings(ed)
      draw({outline:d.outline==='expand'?'collapse':'expand'})
      return
    }
    const entry=headingIndex(ed.state.doc).find(item=>item.id===d.id)
    if(!entry){draw();return}
    if(d.outline==='jump'){
      closePop();reveal(ed,entry.pos)
      lastJump.set(ed,{pos:entry.pos,doc:ed.state.doc,selection:ed.state.selection})
      return
    }
    if(d.outline==='fold'){
      changeHeadingFold(ed,entry.id)
      draw(d)
    }
  })
  root.addEventListener('keydown',e=>{
    if(e.isComposing||e.altKey||e.metaKey||e.ctrlKey)return
    if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation()
      if(e.target.matches('input')&&e.target.value){e.target.value='';filter(e.target);return}
      closePop();anchor.focus({preventScroll:true});return
    }
    if(e.target.matches('input')){
      if(e.key==='Enter'){
        e.preventDefault();e.stopPropagation()
        const match=e.target.value.trim()?'li.is-hit > .ink-outline-row [data-outline=jump]':'[data-outline=jump]'
        $(match,root)?.click();return
      }
      if(!['ArrowUp','ArrowDown'].includes(e.key))return
    }
    if(!['ArrowUp','ArrowDown','Home','End','ArrowLeft','ArrowRight'].includes(e.key))return
    const row=e.target.closest('.ink-outline-row')
    if(row&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
      const toggle=$('[data-outline=fold]',row)
      if(!toggle)return
      e.preventDefault();e.stopPropagation()
      if((e.key==='ArrowLeft')===(toggle.getAttribute('aria-expanded')==='true')){
        const id=toggle.dataset.id
        toggle.click()
        links.get(id)?.focus({preventScroll:true})
      }
      return
    }
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')return
    const all=[...links.values()].filter(b=>!b.closest('[hidden]'))
    if(!all.length)return
    const i=all.indexOf(row?$('[data-outline=jump]',row):document.activeElement)
    const next=e.key==='Home'?0:e.key==='End'?all.length-1:
      i<0?(e.key==='ArrowUp'?all.length-1:0):(i+(e.key==='ArrowDown'?1:-1)+all.length)%all.length
    e.preventDefault();e.stopPropagation();all[next].focus()
  })
}
