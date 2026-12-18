// View-only helpers for the single-vault desktop shell. None of these write a
// document, alter a sync manifest or change the font size stored in the note.
import {$,esc,icon} from './ui.js'

const shortWeek=['周日','周一','周二','周三','周四','周五','周六']
export function creationDate(stamp){
 if(!Number.isFinite(stamp))return ''
 const d=new Date(stamp)
 if(!Number.isFinite(+d))return ''
 return `<time title="创建时间：${esc(d.toLocaleString('zh-CN'))}" datetime="${d.toISOString()}">${icon('CalendarDays',15)}${esc([String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')+' '+shortWeek[d.getDay()])}</time>`
}

export function breadcrumb(folder,title){
 const name=esc(folder||'根目录')
 return `<button type="button" class="crumb-move" data-act="move" aria-label="移动笔记，当前文件夹：${name}">${icon('Folder',16)}<span class="crumb-path">${name}</span></button><i aria-hidden="true">/</i><button type="button" class="crumb-note" data-act="show-title" title="回到文首 · ${esc(title)}"><span>${esc(title)}</span></button><span class="crumb-full" aria-hidden="true">${name}</span>`
}

function paintTabEdges(){
 const list=$('#tabs'),max=Math.max(0,list.scrollWidth-list.clientWidth),tab=$('.selected',list)
 if(tab)tab.classList.toggle('seated',Math.abs(tab.getBoundingClientRect().bottom-list.getBoundingClientRect().bottom)<1)
 const earlier=list.scrollLeft>1,later=max-list.scrollLeft>1
 for(const b of document.querySelectorAll('[data-tab-scroll]')){
  const off=b.dataset.tabScroll==='-1'?!earlier:!later
  b.setAttribute('aria-disabled',String(off))
  b.tabIndex=off?-1:0
 }
 list.classList.toggle('earlier',earlier)
 list.classList.toggle('later',later)
}
function seatTab(){
 const list=$('#tabs'),tab=$('.selected',list)
 const line=list.parentElement,arrows=[...line.querySelectorAll('[data-tab-scroll]')]
 const single=(document.documentElement.dataset.tabLayout||'scroll')==='scroll'
 const css=getComputedStyle(line),rail=getComputedStyle(list)
 const n=value=>parseFloat(value)||0
 const controls=[...line.children].filter(el=>el!==list&&!el.hasAttribute('data-tab-scroll')&&getComputedStyle(el).display!=='none')
 const reserved=controls.reduce((width,el)=>{
  const style=getComputedStyle(el)
  // The caption spacer grows into leftovers but only its minimum is reserved.
  const box=el.id==='caption-drag'?n(style.minWidth):el.getBoundingClientRect().width
  return width+box+n(style.marginLeft)+n(style.marginRight)
 },0)
 const capacity=line.getBoundingClientRect().width-n(css.paddingLeft)-n(css.paddingRight)-n(css.borderLeftWidth)-n(css.borderRightWidth)-reserved-n(css.columnGap)*controls.length
 const items=single?[...list.children]:[]
 // Measure tab ink at intrinsic size against the FULL rail, independently
 // of whether the controls are currently visible. Core gap/fades are not tabs.
 const content=items.reduce((width,el)=>width+el.getBoundingClientRect().width,0)+
   Math.max(0,items.length-1)*n(rail.columnGap)+n(rail.paddingLeft)+n(rail.paddingRight)
 const show=single&&items.length>0&&content-capacity>1
 for(const button of arrows){if(!show&&button===document.activeElement)tab?.querySelector('[data-act=open]')?.focus({preventScroll:true});button.hidden=!show}
 paintTabEdges()
}
export function revealTab(){
 const list=$('#tabs'),tab=$('.selected',list)
 if(!tab||!list.clientWidth)return
 seatTab()
 const area=list.getBoundingClientRect(),r=tab.getBoundingClientRect()
 if(r.left<area.left+8)list.scrollLeft-=area.left+8-r.left
 else if(r.right>area.right-8)list.scrollLeft+=r.right-area.right+8
 if(r.top<area.top)list.scrollTop-=area.top-r.top
 else if(r.bottom>area.bottom)list.scrollTop+=r.bottom-area.bottom
 paintTabEdges()
}

export function setupWorkspace(vault){
 const tabs=$('#tabs'),app=$('#app'),side=$('#sidebar'),open=$('#expand-side'),paper=$('#paper'),article=$('article',paper)
 const display=$('#display'),less=$('[data-act=zoom-out]'),more=$('[data-act=zoom-in]')
 const storage='inkstone.reading-zoom.1.'+vault
 let zoom=100
 try{
  const saved=Number(localStorage.getItem(storage))
  if(Number.isInteger(saved)&&saved>=70&&saved<=180&&saved%10===0)zoom=saved
 }catch{}
 function paintScale(){
  article.style.setProperty('--reading-scale',String(zoom/100))
  display.textContent=zoom+'%'
  display.title='正文缩放 '+zoom+'% · 打开阅读与排版设置'
  display.setAttribute('aria-label',display.title)
  less.disabled=zoom<=70;more.disabled=zoom>=180
 }
 paintScale()
 function resize(delta){
  zoom=Math.min(180,Math.max(70,delta?zoom+delta:100))
  const old=paper.scrollTop/Math.max(1,paper.scrollHeight-paper.clientHeight)
  paintScale()
  paper.scrollTop=old*Math.max(1,paper.scrollHeight-paper.clientHeight)
  try{localStorage.setItem(storage,String(zoom))}catch{}
 }
 // The active tab should not move the whole document or steal the caret.
 let raf=0
 function sizeChanged(){cancelAnimationFrame(raf);raf=requestAnimationFrame(()=>{seatTab();revealTab()})}
 const crumb=$('#crumb')
 function checkCrumb(){
  const line=crumb?.querySelector('.crumb-path')
  crumb?.toggleAttribute('data-clipped',!!line&&line.scrollWidth>line.clientWidth+1)
 }
 const crumbResize=new ResizeObserver(checkCrumb)
 if(crumb){
  const observeCrumb=()=>{
   crumbResize.disconnect();crumbResize.observe(crumb)
   const line=crumb.querySelector('.crumb-path')
   if(line)crumbResize.observe(line)
   checkCrumb()
  }
  new MutationObserver(observeCrumb).observe(crumb,{childList:true})
  observeCrumb()
  document.fonts?.ready.then(checkCrumb)
 }
 const tabResize=new ResizeObserver(sizeChanged)
 tabResize.observe(tabs);tabResize.observe(tabs.parentElement)
 document.fonts?.ready.then(sizeChanged)
 for(const b of document.querySelectorAll('[data-tab-scroll]'))b.onclick=()=>{if(b.getAttribute('aria-disabled')==='true')return;tabs.scrollBy({left:Number(b.dataset.tabScroll)*Math.max(72,tabs.clientWidth*.78),behavior:'instant'});paintTabEdges()}

 new MutationObserver(revealTab).observe(document.documentElement,{attributes:true,attributeFilter:['data-tab-layout']})
 tabs.addEventListener('scroll',paintTabEdges,{passive:true})
 tabs.addEventListener('keydown',e=>{
  const b=e.target.closest('[data-act=open]')
  if(!b||e.altKey||e.metaKey||e.ctrlKey||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
  const buttons=[...tabs.querySelectorAll('[data-act=open]')]
  const i=e.key==='Home'?0:e.key==='End'?buttons.length-1:buttons.indexOf(b)+(e.key==='ArrowLeft'?-1:1)
  e.preventDefault()
  const next=buttons[(i+buttons.length)%buttons.length]
  next.focus({preventScroll:true})
  const r=next.parentElement.getBoundingClientRect(),a=tabs.getBoundingClientRect()
  if(r.left<a.left+8)tabs.scrollLeft+=r.left-a.left-8
  if(r.right>a.right-8)tabs.scrollLeft+=r.right-a.right+8
  if(r.top<a.top)tabs.scrollTop+=r.top-a.top
  if(r.bottom>a.bottom)tabs.scrollTop+=r.bottom-a.bottom
  seatTab()
 })
 tabs.addEventListener('wheel',e=>{
  if(e.ctrlKey||e.metaKey||(document.documentElement.dataset.tabLayout||'scroll')!=='scroll'||tabs.scrollWidth<=tabs.clientWidth+1)return
  const d=(Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY)*(e.deltaMode===1?18:e.deltaMode===2?tabs.clientWidth*.82:1)
  if(!d)return
  e.preventDefault();tabs.scrollLeft+=d;paintTabEdges()
 },{passive:false})
 let forced=false,overlay=false
 function compact(){
  // Handle the *editor's* real width, including a dragged AI panel. Do not
  // save an automatic collapse as the user's explicit sidebar preference.
  const next=app.clientWidth<691
  if(next!==forced){forced=next;overlay=false}
  if(!next||app.classList.contains('no-side'))overlay=false
  app.classList.toggle('side-compact',next)
  app.classList.toggle('side-drawer',overlay)
  open.setAttribute('aria-expanded',String(overlay))
 }
 new ResizeObserver(compact).observe(app)
 new MutationObserver(compact).observe(app,{attributes:true,attributeFilter:['class']})
 compact()
 const hide=()=>{if(!overlay)return;overlay=false;compact()}
 document.addEventListener('pointerdown',e=>{
  if(overlay&&!side.contains(e.target)&&!e.target.closest('#popup,dialog,#expand-side,.editor-floating'))hide()
 },true)
 document.addEventListener('keydown',e=>{
  if(!overlay||e.key!=='Escape'||side.querySelector('#tree.batching')||e.defaultPrevented||e.isComposing||!$('#popup').hidden||$('#modal').open)return
  e.preventDefault();hide();open.focus({preventScroll:true})
 },true)
 return {
  zoom:resize,
  get open(){return overlay},
  revealTab,measureTabs:seatTab,
  closeDrawer:hide,
  drawer(show,enable){
   if(!forced)return false
   if(show)enable()
   overlay=show;compact()
   const focus=show?$('[data-act=sidebar]',side):open
   focus?.focus({preventScroll:true})
   return true
  }
 }
}
