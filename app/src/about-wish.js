// Keep the offline celebration in an opaque frame; not in the trusted app page.
let active
export function showAboutWish(trigger){
 if(active?.open)return
 const modal=document.createElement('dialog')
 modal.className='ink-about-wish'
 modal.setAttribute('aria-label','所愿必至，所愿必成')
 const frame=document.createElement('iframe')
 frame.title='月下寄愿；按 Escape 或点击画面退出'
 frame.setAttribute('sandbox','allow-scripts')
 frame.referrerPolicy='no-referrer'
 frame.setAttribute('allow',"camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; clipboard-read 'none'; clipboard-write 'none'")
 frame.srcdoc=__INKSTONE_WISH_PAGE__
 let timer, loaded=false
 const close=()=>{if(modal.open)modal.close()}
 const onMessage=e=>{
  if(e.isTrusted&&e.origin==='null'&&e.source===frame.contentWindow&&e.data==='inkstone-wish-done')close()
 }
 const dispose=()=>{
  clearTimeout(timer)
  removeEventListener('message',onMessage)
  removeEventListener('pagehide',close)
  modal.remove()
  if(active===modal)active=null
  if(trigger.isConnected)trigger.focus({preventScroll:true})
 }
 // The initial opaque srcdoc is the only intended page. If a second
 // document ever loads, do not keep displaying an unexpected frame.
 frame.addEventListener('load',()=>{if(loaded)close();loaded=true})
 modal.append(frame)
 document.body.append(modal)
 modal.addEventListener('close',dispose,{once:true})
 addEventListener('message',onMessage)
 addEventListener('pagehide',close,{once:true})
 try{modal.showModal()}catch{dispose();return}
 active=modal
 timer=setTimeout(close,18000)
}
