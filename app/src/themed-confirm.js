import {esc} from './ui.js'

// A secondary local dialog: the settings dialog behind it keeps its state.
// Only native input can confirm; the cancel button takes initial focus.
export function themedConfirmation({title,message,target='',accept='继续',onAccept=()=>true,trigger=document.activeElement}){
 const dialog=document.createElement('dialog')
 dialog.className=target?'ink-secondary-confirm update-link-dialog':'ink-secondary-confirm'
 dialog.setAttribute('aria-label',title)
 dialog.innerHTML='<header><h2>'+esc(title)+'</h2></header><div class="modal-body"><p>'+esc(message)+'</p>'+
  (target?'<p class="update-link-target"><code>'+esc(target)+'</code></p>':'')+
  '<p role="alert" hidden></p><footer><button type="button" class="neutral" autofocus>取消</button><button type="button" class="primary" data-open-update>'+esc(accept)+'</button></footer></div>'
 document.body.append(dialog)
 return new Promise(resolve=>{
  let accepted=false
  const [cancel,confirm]=dialog.querySelectorAll('button'), error=dialog.querySelector('[role=alert]')
  dialog.addEventListener('close',()=>{
   dialog.remove()
   if(trigger?.isConnected)trigger.focus()
   resolve(accepted)
  },{once:true})
  dialog.addEventListener('keydown',event=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dialog.close()}
  })
  cancel.onclick=()=>dialog.close()
  confirm.onclick=async event=>{
   if(!event.isTrusted||!dialog.open)return
   confirm.disabled=true;error.hidden=true
   try{
    const ok=await onAccept()
    if(dialog.open&&ok!==false){accepted=true;dialog.close()}
   }catch(e){
    if(dialog.open){error.textContent=e?.message||'未完成此操作，请重试。';error.hidden=false}
   }finally{confirm.disabled=false}
  }
  dialog.showModal();cancel.focus()
 })
}
