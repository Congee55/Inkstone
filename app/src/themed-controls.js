// One delegated implementation also covers controls drawn after startup.
// Never clone a form, read an input's value as a hint or insert hint HTML.
const edge=8, gap=6
const clamp=(value,max)=>Math.max(edge,Math.min(value,max-edge))
function mount(layer,anchor){
  // A modal dialog makes body siblings inert. Stay in its subtree, using the
  // top layer when supported and a fixed descendant on older WebView2.
  const host=anchor.closest('dialog[open]')||document.body
  host.append(layer)
  if(layer.showPopover){
    layer.setAttribute('popover','manual')
    layer.showPopover()
  }
}
function place(layer,anchor,point){
  const box=anchor.getBoundingClientRect()
  const top=point?point.y-10:box.top,bottom=point?point.y+14:box.bottom
  const width=layer.offsetWidth,height=layer.offsetHeight
  const above=top-gap-edge,below=innerHeight-bottom-gap-edge
  const up=below<height&&above>below
  if(height>Math.max(above,below))layer.style.maxHeight=Math.max(24,above,below)+'px'
  const left=point?point.x-width/2:layer.id==='ink-hint'?box.left+(box.width-width)/2:box.left
  layer.style.left=clamp(left,innerWidth-width)+'px'
  layer.style.top=clamp(up?top-gap-layer.offsetHeight:bottom+gap,innerHeight-layer.offsetHeight)+'px'
}
// Observe just the anchor and its ancestor chain (never the whole notebook).
// A category change, replaced toolbar or closing dialog must retire its layer.
function watch(anchor,remove){
  const observer=new MutationObserver(()=>{
    if(!anchor.isConnected||!anchor.getClientRects().length)remove()
  })
  for(let el=anchor;el;el=el.parentElement)observer.observe(el,{
    childList:true,attributes:true,attributeFilter:['hidden','open','inert']
  })
  return observer
}

let picker=null
function single(el){
  return el instanceof HTMLSelectElement&&!el.multiple&&el.size<=1&&!el.matches(':disabled')
}
function closePicker(restore=false){
  if(!picker)return
  const {field,list,options,layout}=picker
  picker=null
  options.disconnect();layout.disconnect()
  list.remove()
  if(field.hasAttribute('aria-haspopup'))field.setAttribute('aria-expanded','false')
  else field.removeAttribute('aria-expanded')
  field.removeAttribute('aria-controls')
  if(restore&&field.isConnected)field.focus({preventScroll:true})
}
// Button-backed choices share the same popover, keyboard navigation, focus
// restoration, viewport placement and teardown as other settings. No native
// select, detached clone or second popup implementation is needed.
export function bindChoiceButton(field,choices,current,commit){
  const open=()=>{
    if(field.disabled||!field.isConnected)return
    const selected=current()
    const options=choices.map(([value,label])=>({value,label,selected:value===selected}))
    openPicker(field,{options,commit})
  }
  field.setAttribute('aria-haspopup','listbox')
  field.setAttribute('aria-expanded','false')
  field.onclick=()=>picker?.field===field?closePicker(true):open()
  field.onkeydown=e=>{
    if(e.isComposing||e.ctrlKey||e.metaKey||!['ArrowUp','ArrowDown','F4'].includes(e.key))return
    e.preventDefault();e.stopPropagation()
    if(!e.repeat)open()
  }
}
function openPicker(field,custom=null){
  closePicker();hideHint()
  const list=document.createElement('div')
  list.id='ink-choices';list.tabIndex=-1;list.setAttribute('role','listbox')
  const label=field.labels?.[0]?.querySelector('span')?.innerText
  list.setAttribute('aria-label',field.getAttribute('aria-label')||label||'选择选项')
  const rows=[]
  let group,active=-1
  const disabled=opt=>!custom&&opt.matches(':disabled')
  for(const opt of custom?.options||field.options){
    const parent=custom?null:opt.closest('optgroup')
    if(opt.hidden||parent?.hidden)continue
    if(parent&&group!==parent){
      group=parent
      const caption=document.createElement('div')
      caption.className='ink-choices-group';caption.textContent=parent.label
      list.append(caption)
    }
    const item=document.createElement('div')
    const index=rows.length
    item.id='ink-choice-'+index
    item.setAttribute('role','option')
    item.setAttribute('aria-selected',String(opt.selected))
    item.setAttribute('aria-disabled',String(disabled(opt)))
    item.textContent=opt.label
    if(opt.selected&&!disabled(opt))active=index
    item.onpointermove=()=>activate(index,false)
    item.onclick=()=>choose(index)
    rows.push({item,opt});list.append(item)
  }
  if(!rows.length)return
  const enabled=i=>rows[i]&&!disabled(rows[i].opt)
  const seek=(i,step)=>{
    for(;i>=0&&i<rows.length;i+=step)if(enabled(i))return i
    return active
  }
  function activate(index,scroll=true){
    if(!enabled(index))return
    rows[active]?.item.removeAttribute('data-active')
    active=index
    const {item}=rows[index]
    item.setAttribute('data-active',scroll?'keyboard':'pointer')
    list.setAttribute('aria-activedescendant',item.id)
    if(scroll){
      if(item.offsetTop<list.scrollTop)list.scrollTop=item.offsetTop-4
      if(item.offsetTop+item.offsetHeight>list.scrollTop+list.clientHeight)
        list.scrollTop=item.offsetTop+item.offsetHeight-list.clientHeight+4
    }
  }
  function choose(i){
    if(!enabled(i)||!field.isConnected||picker?.list!==list)return
    const {opt}=rows[i]
    if(custom){
      closePicker(true)
      if(!field.disabled&&!opt.selected)custom.commit(opt.value)
      return
    }
    if(!single(field))return
    if(!field.contains(opt)||opt.hidden)return closePicker(true)
    closePicker(true)
    if(field.selectedIndex===opt.index)return
    // Both events matter: appearance binds input, Windows and sync bind change.
    // Restore focus before dispatch so a custom-font field can claim it.
    field.selectedIndex=opt.index
    field.dispatchEvent(new Event('input',{bubbles:true,composed:true}))
    field.dispatchEvent(new Event('change',{bubbles:true}))
  }
  let typed='',lastKey=0
  list.onkeydown=e=>{
    if(e.isComposing||e.ctrlKey||e.metaKey)return
    if(e.key==='Tab'){closePicker(true);return}
    e.preventDefault();e.stopPropagation()
    if(e.key==='Escape'||e.key==='F4'||(e.altKey&&e.key==='ArrowUp'))return closePicker(true)
    if(e.key==='Enter'||e.key===' ')return choose(active)
    if(e.key==='Home')return activate(seek(0,1))
    if(e.key==='End')return activate(seek(rows.length-1,-1))
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      const d=e.key==='ArrowDown'?1:-1
      return activate(seek(active+d,d))
    }
    if(e.key==='PageDown'||e.key==='PageUp'){
      const d=e.key==='PageDown'?1:-1
      const span=Math.max(1,Math.floor(list.clientHeight/(rows[active]?.item.offsetHeight||34))-1)
      for(let i=0;i<span;i++)activate(seek(active+d,d))
      return
    }
    if(e.altKey||e.key.length!==1)return
    const now=performance.now(),key=e.key.toLocaleLowerCase()
    typed=(now-lastKey<700?typed:'')+key;lastKey=now
    if([...typed].every(c=>c===key))typed=key
    for(let step=typed.length===1?1:0;step<=rows.length;step++){
      const i=(Math.max(active,0)+step)%rows.length
      if(enabled(i)&&rows[i].opt.label.trim().toLocaleLowerCase().startsWith(typed))return activate(i)
    }
  }
  list.onmousedown=e=>{if(e.target!==list)e.preventDefault()}
  list.style.minWidth=Math.min(innerWidth-2*edge,Math.max(164,field.offsetWidth))+'px'
  field.setAttribute('aria-expanded','true')
  field.setAttribute('aria-controls',list.id)
  mount(list,field);place(list,field)
  const options=new MutationObserver(()=>closePicker(true))
  options.observe(field,{subtree:true,childList:true,characterData:true,attributes:true,
    attributeFilter:['disabled','hidden','selected','multiple','size','label','value']})
  picker={field,list,options,at:field.getBoundingClientRect(),layout:watch(field,()=>closePicker())}
  list.focus({preventScroll:true})
  activate(active<0?seek(0,1):active)
}

let hover=null,hint=null,keyboard=false
const hintFor=target=>target?.closest?.('[data-ink-hint],[title]')
function hideHint(){
  if(!hint)return
  const {timer,layer,anchor,layout}=hint
  hint=null;clearTimeout(timer);layout?.disconnect()
  if(!layer)return
  if(anchor.hasAttribute('aria-describedby')){
    const rest=anchor.getAttribute('aria-describedby').split(/\s+/).filter(id=>id&&id!==layer.id)
    if(rest.length)anchor.setAttribute('aria-describedby',rest.join(' '))
    else anchor.removeAttribute('aria-describedby')
  }
  layer.remove()
}
function leaveHover(){
  if(!hover)return
  const {anchor,title,changes}=hover
  hover=null;changes.disconnect()
  if(title&&anchor.getAttribute('title')==='')anchor.setAttribute('title',title)
  if(hint?.pointer)hideHint()
}
function hintText(anchor){
  return anchor.dataset.inkHint||(hover?.anchor===anchor?hover.title:anchor.getAttribute('title'))||''
}
function showHint(anchor,pointer=false){
  hideHint()
  if(!anchor||picker||!hintText(anchor))return
  const current=hint={anchor,pointer}
  current.timer=setTimeout(()=>{
    if(current!==hint||picker||!anchor.isConnected||!anchor.getClientRects().length||
       (pointer?!anchor.matches(':hover'):!anchor.matches(':focus-within')))return hideHint()
    const text=hintText(anchor).trim()
    if(!text)return hideHint()
    const layer=current.layer=document.createElement('div')
    layer.id='ink-hint';layer.setAttribute('role','tooltip')
    const shortcut=text.match(/(?: · | \()((?:Ctrl|Alt|Shift) \+ .{1,24}?|F\d{1,2})\)?$/)
    const label=document.createElement('span')
    label.textContent=shortcut?text.slice(0,shortcut.index):text
    layer.append(label)
    if(shortcut){
      const kbd=document.createElement('kbd')
      kbd.textContent=shortcut[1];layer.append(kbd)
    }
    // Avoid duplicate announcements and editor DOM changes for document links.
    if(!anchor.closest('.ProseMirror')&&anchor.getAttribute('aria-label')!==text)
      anchor.setAttribute('aria-describedby',((anchor.getAttribute('aria-describedby')||'')+' '+layer.id).trim())
    mount(layer,anchor)
    const r=anchor.getBoundingClientRect()
    const point=pointer&&(r.height>80||r.width>360)?hover?.point:null
    place(layer,anchor,point)
    current.layout=watch(anchor,hideHint)
  },pointer?360:180)
}
function enterHover(anchor,e){
  if(hover?.anchor===anchor)return
  leaveHover()
  if(!anchor||e.pointerType==='touch'||e.buttons||picker)return
  // Suppress the native tooltip immediately, not after the reveal delay.
  // Restore the original title on leave; observe just this element so changes
  // such as 加入星标 → 取消星标 are never overwritten with a stale label.
  const changes=new MutationObserver(records=>{
    if(hover?.anchor!==anchor)return
    if(records.some(r=>r.attributeName==='title')){
      hover.title=anchor.getAttribute('title')
      suppress()
    }
    if(hint?.anchor===anchor)showHint(anchor,true)
  })
  function suppress(){
    if(hover.title)anchor.setAttribute('title','')
    changes.takeRecords()
  }
  hover={anchor,title:anchor.getAttribute('title'),changes,point:{x:e.clientX,y:e.clientY}}
  suppress()
  changes.observe(anchor,{attributes:true,attributeFilter:['title','data-ink-hint']})
  showHint(anchor,true)
}

export function installThemedControls(){
  const on=(type,fn)=>document.addEventListener(type,fn,true)
  // A replaced tree row can receive a pointerover without any mouse movement.
  // Only a real move should expose its hint; never immediately reopen on click.
  on('pointermove',e=>{
    if(e.buttons||e.pointerType==='touch'||picker)return
    if(hover?.anchor===e.target){
      hover.point={x:e.clientX,y:e.clientY}
      return
    }
    enterHover(hintFor(e.target),e)
  })
  on('pointerout',e=>{
    if(hover&&!hover.anchor.contains(e.relatedTarget))leaveHover()
  })
  on('pointerdown',e=>{
    keyboard=false;hideHint();leaveHover()
    if(picker&&!picker.field.contains(e.target)&&!picker.list.contains(e.target))closePicker()
  })
  on('mousedown',e=>{
    if(e.button===0&&single(e.target)){
      e.preventDefault()
      if(picker?.field!==e.target)e.target.focus({preventScroll:true})
    }
  })
  on('click',e=>{
    if(!single(e.target)||e.button!==0)return
    e.preventDefault()
    if(picker?.field===e.target)closePicker(true)
    else openPicker(e.target)
  })
  on('keydown',e=>{
    if(e.isComposing)return
    keyboard=true;hideHint()
    if(single(e.target)&&!e.ctrlKey&&!e.metaKey&&
       ([' ','Enter','F4'].includes(e.key)||e.altKey&&['ArrowDown','ArrowUp'].includes(e.key))){
      e.preventDefault()
      if(!e.repeat)openPicker(e.target)
    }
  })
  on('focusin',e=>{
    if(picker&&!picker.list.contains(e.target)&&picker.field!==e.target)closePicker()
    if(keyboard&&e.target.matches(':focus-visible'))showHint(hintFor(e.target))
  })
  on('focusout',()=>hideHint())
  on('scroll',e=>{
    hideHint()
    if(picker&&!picker.list.contains(e.target)){
      // Some hosts queue a scroll event after first bringing the control
      // into view. Only dismiss if the field actually moved under the menu.
      const box=picker.field.getBoundingClientRect()
      if(box.top!==picker.at.top||box.left!==picker.at.left)closePicker(true)
    }
  })
  const dismiss=()=>{hideHint();leaveHover();closePicker()}
  on('close',dismiss);on('dragstart',dismiss)
  window.addEventListener('blur',dismiss)
  window.addEventListener('resize',dismiss)
}
