// Blink can use the normal element :hover rule without repainting its native
// scrollbar part. Track the active scroll hosts explicitly instead. This
// keeps the scroller native (wheel, drag, zoom, page keys, assistive input),
// and performs no synthetic scrolling or per-scrollbox event installation.
export function installSlimScrollbars() {
 let pointer=null, visible=new Set(), frame=0
 const el=x=>x instanceof Element?x:null
 const setPointer=target=>{
  const next=el(target)
  if(next===pointer)return
  pointer=next;schedule()
 }
 function collect(start,result) {
  for(let host=el(start);host?.isConnected;host=host.parentElement){
   if(result.has(host))break
   const x=host.scrollWidth-host.clientWidth>1
   const y=host.scrollHeight-host.clientHeight>1
   if(!x&&!y)continue
   const css=getComputedStyle(host)
   if(css.scrollbarWidth==='none')continue
   const accepts=value=>/^(auto|scroll|overlay)$/.test(value)
   if(x&&accepts(css.overflowX)||y&&accepts(css.overflowY))result.add(host)
  }
 }
 function paint() {
  frame=0
  const next=new Set()
  collect(pointer,next)
  collect(document.activeElement,next)
  for(const host of visible)if(!next.has(host))host.removeAttribute('data-ink-scroll-visible')
  for(const host of next)if(!visible.has(host))host.setAttribute('data-ink-scroll-visible','')
  visible=next
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(paint)}
 // Pointerover/out, not pointermove: cap both hover and focus updates to
 // one animation frame. A scroll catches panels whose content grew in place.
 document.addEventListener('pointerover',e=>{if(e.pointerType!=='touch')setPointer(e.target)},true)
 document.addEventListener('pointerout',e=>{if(e.pointerType!=='touch')setPointer(e.relatedTarget)},true)
 document.addEventListener('focusin',schedule,true)
 document.addEventListener('focusout',schedule,true)
 document.addEventListener('scroll',e=>{
  if(el(e.target)?.contains(pointer)||el(e.target)?.contains(document.activeElement))schedule()
 },{capture:true,passive:true})
 window.addEventListener('blur',()=>setPointer(null))
}
