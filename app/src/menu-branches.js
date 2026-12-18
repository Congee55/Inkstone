import {$,$$} from './ui.js'

const clamp=(value,lo,hi)=>Math.max(lo,Math.min(value,hi))
const controls='button:not(:disabled),input:not(:disabled)'

// The child stays within the parent menu's event/focus tree, but uses fixed
// coordinates so it never gets cut off by the parent's scroll container.
export function menuBranches(root,{id,frame=root,render,valid=()=>true}){
  const child=document.createElement('div')
  child.id=id;child.setAttribute('role','menu');child.className='editor-floating side-menu'
  let active=null,timer=0
  const cancel=()=>clearTimeout(timer)
  function close(restore=false){
    cancel()
    if(!active)return
    const old=active;active=null
    old.setAttribute('aria-expanded','false');old.removeAttribute('aria-controls')
    child.remove();child.innerHTML=''
    if(restore)old.focus({preventScroll:true})
  }
  function align(){
    if(!active)return
    const r=frame.getBoundingClientRect(),at=active.getBoundingClientRect()
    if(at.bottom<=r.top||at.top>=r.bottom){close();return}
    const right=r.right+4,left=r.left-child.offsetWidth-4
    const onRight=right+child.offsetWidth<=innerWidth-8
    const onLeft=left>=8
    child.style.left=clamp(onRight||!onLeft&&innerWidth-r.right>=r.left?right:left,8,innerWidth-child.offsetWidth-8)+'px'
    child.style.top=clamp(at.top-6,8,innerHeight-child.offsetHeight-8)+'px'
  }
  function open(b,focus=false){
    cancel()
    if(!b||!root.isConnected||!root.contains(b)||!valid())return
    if(active!==b){
      const output=render(b)
      close()
      if(!output)return
      active=b
      b.setAttribute('aria-expanded','true');b.setAttribute('aria-controls',id)
      child.setAttribute('aria-label',$('span',b).textContent)
      child.dataset.branch=b.dataset.treeAction||b.dataset.act
      child.innerHTML=typeof output==='string'?output:output.html
      root.append(child);child.scrollTop=0
      output.setup?.(child)
      align()
    }
    if(focus){
      const target=$(controls,child)
      target?.focus({preventScroll:true})
      if(target?.matches('input:is([type=number],[type=text])'))target.select()
    }
  }
  // Reserve the widest submenu before opening, including at the right edge.
  function place(x,width){
    const max=innerWidth-frame.offsetWidth-8
    const gap=$('[aria-haspopup=menu]',root)?Math.min(width+4,Math.floor(innerWidth*.52)-6):0
    frame.style.left=clamp(x,8,max-gap)+'px'
  }
  root.addEventListener('pointerover',e=>{
    if(e.pointerType!=='mouse')return
    const b=e.target.closest('button')
    if(b?.contains(e.relatedTarget))return
    cancel()
    if(child.contains(e.target)||!b||b===active)return
    if(b.matches('[aria-haspopup=menu]'))timer=setTimeout(()=>open(b),210)
    else if(active)timer=setTimeout(()=>close(),320)
  })
  root.addEventListener('pointerleave',cancel)
  root.addEventListener('click',e=>{
    const b=e.target.closest('button[aria-haspopup=menu]')
    if(!b||child.contains(b))return
    e.preventDefault();e.stopPropagation();open(b,true)
  },true)
  function keydown(e){
    const inner=child.contains(e.target)
    // Native text and number fields own their caret and arrow keys.
    if(inner&&e.target.matches('input')&&!['Tab','Escape'].includes(e.key)){
      if(e.key==='Enter'&&!e.isComposing){
        const submit=$('[data-submit-field]',child)
        if(submit){e.preventDefault();e.stopPropagation();submit.click()}
      }
      return false
    }
    if(active&&(e.key==='Escape'||e.key==='ArrowLeft'))close(true)
    else if(e.key==='ArrowRight'&&!inner){
      const b=e.target.closest('[aria-haspopup=menu]')||active
      if(!b)return false
      open(b,true)
    }else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      if(!inner)close()
      const options=inner?$$(controls,child):$$(':scope > button:not(:disabled)',root)
      const i=options.indexOf(document.activeElement)
      const at=e.key==='Home'?0:e.key==='End'?options.length-1:
        (i<0?(e.key==='ArrowDown'?0:options.length-1):(i+(e.key==='ArrowDown'?1:-1)+options.length)%options.length)
      options[at]?.focus()
    }else return false
    e.preventDefault();e.stopPropagation();return true
  }
  return {align,close,place,keydown}
}
