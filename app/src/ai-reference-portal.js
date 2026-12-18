// This menu is a body-level fixed Portal, not a child of the sidebar's
// overflow container. Every open owns its observers/listeners.
export function makeReferencePortal(panel){
 let node=null,anchor=null,compose=null,observer=null,signals=null,frame=0,issueTimer=0
 const clamp=(value,min,max)=>Math.min(Math.max(value,min),Math.max(min,max))
 const palette=['--cp-accent','--cp-tint','--cp-violet','--cp-on','--cp-line','--cp-control']
 function clearIssue(){
  clearTimeout(issueTimer);issueTimer=0
  const bubble=node?.querySelector('.cp-web-issue')
  if(!bubble)return
  const input=node.querySelector('[data-cp-web-url]')
  input?.removeAttribute('aria-describedby')
  bubble.remove()
 }
 function fadeIssue(){
  const bubble=node?.querySelector('.cp-web-issue')
  if(!bubble||bubble.hasAttribute('data-fading'))return
  clearTimeout(issueTimer)
  node.querySelector('[data-cp-web-url]')?.removeAttribute('aria-describedby')
  bubble.removeAttribute('id');bubble.removeAttribute('role')
  bubble.setAttribute('data-fading','')
  const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if(reduce)clearIssue()
  else issueTimer=setTimeout(clearIssue,135)
 }
 function showIssue(message){
  clearIssue()
  const input=node?.querySelector('[data-cp-web-url]')
  if(!input)return
  const bubble=document.createElement('div')
  bubble.id='cp-web-issue';bubble.className='cp-web-issue';bubble.setAttribute('role','alert')
  node.append(bubble)
  input.setAttribute('aria-describedby',bubble.id)
  bubble.textContent=message
  position()
  issueTimer=setTimeout(clearIssue,2500)
 }
 function setPreview(visible){
  node?.toggleAttribute('data-web-preview',visible)
  position()
 }
 function close(){
  clearIssue()
  if(frame)cancelAnimationFrame(frame)
  frame=0;observer?.disconnect();observer=null
  signals?.abort();signals=null
  node?.remove();node=null;anchor=null;compose=null
 }
 function position(){
  if(!node)return
  if(panel.hidden||!anchor?.isConnected||!anchor.getClientRects().length){close();return}
  const visual=window.visualViewport,margin=8,endMargin=20,gap=10
  const vp={left:visual?.offsetLeft||0,top:visual?.offsetTop||0,
   width:visual?.width||document.documentElement.clientWidth,height:visual?.height||document.documentElement.clientHeight}
  const bounds=anchor.getBoundingClientRect(),above=(compose||anchor).getBoundingClientRect().top-7
  const maxW=Math.max(1,Math.floor(vp.width-margin-endMargin)),hasChild=node.dataset.refDetail==='true'
  // Sidebar width is never an input to these sizes. Only a truly narrow
  // application viewport may compact the cards; the detail card never wraps
  // under the primary or grows a horizontal scrollbar.
  const widthLimit=node.querySelector('.cp-attachment-picker')?284:314
  const mainWidth=hasChild&&maxW<176+gap+widthLimit?Math.min(176,Math.round(maxW*.43)):Math.min(176,maxW)
  const detailWidth=hasChild?Math.min(widthLimit,Math.max(1,maxW-mainWidth-gap)):0
  const width=hasChild?mainWidth+detailWidth+gap:mainWidth
  const availableAbove=above-vp.top-margin
  const limit=node.hasAttribute('data-web-preview')?246:168
  const height=Math.max(1,Math.floor(Math.min(limit,vp.height-2*margin,availableAbove>=(limit===246?192:122)?availableAbove:limit)))
  const top=clamp(above-height,vp.top+margin,vp.top+vp.height-margin-height)
  const left=clamp(bounds.left,vp.left+margin,vp.left+vp.width-endMargin-width)
  const css=getComputedStyle(panel)
  const vars={'--ref-main-width':mainWidth+'px','--ref-detail-width':detailWidth+'px','--ref-gap':gap+'px','--ref-card-height':height+'px'}
  for(const key of palette)vars[key]=css.getPropertyValue(key)
  for(const [key,value] of Object.entries(vars))node.style.setProperty(key,value)
  Object.assign(node.style,{left:left+'px',top:top+'px',width:width+'px'})
  node.toggleAttribute('data-short-portal',height<170)
  node.toggleAttribute('data-compact-portal',hasChild&&detailWidth<190)
  const input=node.querySelector('[data-cp-web-url]'),bubble=node.querySelector('.cp-web-issue')
  if(input&&bubble){
   const row=input.closest('.cp-web-row').getBoundingClientRect()
   bubble.style.width=Math.min(detailWidth-12,row.width)+'px'
   const size=bubble.getBoundingClientRect()
   const preferred=row.bottom+6+size.height>vp.top+vp.height-margin?row.top-size.height-6:row.bottom+6
   bubble.style.left=clamp(row.left,vp.left+margin,vp.left+vp.width-endMargin-size.width)-left+'px'
   bubble.style.top=clamp(preferred,vp.top+margin,vp.top+vp.height-margin-size.height)-top+'px'
  }
 }
 function queue(){
  if(!frame)frame=requestAnimationFrame(()=>{frame=0;position()})
 }
 function open({html,hasDetail,trigger,onClick,onKeyDown,onEscape}){
  if(!trigger||panel.hidden){close();return}
  if(!node){
   node=document.createElement('div')
   node.id='cp-picker';node.dataset.picker='references'
   node.className='cp-picker cp-ref-cascade cp-reference-portal'
   node.setAttribute('role','group');node.setAttribute('aria-label','添加引用')
   document.body.append(node)
   signals=new AbortController()
   const options={passive:true,signal:signals.signal}
   window.addEventListener('resize',queue,options)
   window.addEventListener('scroll',queue,{...options,capture:true})
   window.visualViewport?.addEventListener('resize',queue,options)
   window.visualViewport?.addEventListener('scroll',queue,options)
   window.addEventListener('pagehide',close,{signal:signals.signal})
   // Capture before editor/sidebar shortcuts even if a recent redraw
   // removed the focused node. Never take Escape from IME or a modal.
   window.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing||event.keyCode===229||!node||typeof onEscape!=='function'||document.querySelector('dialog[open]'))return
    event.preventDefault();event.stopImmediatePropagation();onEscape()
   },{capture:true,signal:signals.signal})
   observer=new ResizeObserver(queue)
  }
  node.dataset.refDetail=String(hasDetail)
  clearIssue()
  node.innerHTML=html
  node.toggleAttribute('data-web-preview',!!node.querySelector('.cp-attachment-preview'))
  node.onclick=onClick;node.onkeydown=onKeyDown
  anchor=trigger;compose=panel.querySelector('.cp-compose')
  observer.disconnect()
  observer.observe(panel);observer.observe(anchor)
  if(compose)observer.observe(compose)
  position()
  return node
 }
 return {open,close,position,showIssue,clearIssue,fadeIssue,setPreview,get node(){return node}}
}
