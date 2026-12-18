import {validRef,imageSource,releaseSource} from './asset-store.js'
import {icon,$,$$,modal,toast} from './ui.js'
import {fullCrop,parseCrop,formatCrop,patchNode,isImage} from './editor-nodes.js'

const clamp=(v,lo=0,hi=1)=>Math.min(hi,Math.max(lo,v))
const min=.02
export async function openImageCrop(editor,pos){
  const node=editor.state.doc.nodeAt(pos)
  if(node?.type.name!=='image'||!editor.isEditable||(!isImage(node.attrs.src)&&!validRef(node.attrs,true)))return
  const original=editor.state.doc
  let src
  try{src=await imageSource(node.attrs)}
  catch(e){return toast('无法读取裁剪原件：'+e.message,true)}
  if(editor.isDestroyed||editor.state.doc!==original||!editor.isEditable){releaseSource(src);return}
  const m=modal('裁剪图片',`<form class="image-crop-form">
    <p class="subtle">拖动框内移动选区；拖动边角调整大小，或在框外重新框选。原图会保留。</p>
    <div class="crop-stage-wrap"><div class="crop-stage">
      <img alt="" draggable="false"><div class="crop-area">
        <span data-corner="nw"></span><span data-corner="ne"></span><span data-corner="sw"></span><span data-corner="se"></span>
      </div>
    </div></div>
    <div class="crop-edges">
      ${[['left','左'],['top','上'],['right','右'],['bottom','下']].map(([side,label])=>`<label>${label}边裁掉 (%)<input type="number" name="${side}" min="0" max="98" step="0.1" value="0"></label>`).join('')}
    </div>
    <footer><button type="button" class="neutral crop-reset">${icon('RefreshCcw',14)} 重置裁剪</button><span class="spacer"></span><button type="button" class="neutral" data-act="close">取消</button><button type="submit" class="primary">应用裁剪</button></footer>
  </form>`,'image-crop')
  const stage=$('.crop-stage',m),img=$('img',stage),area=$('.crop-area',stage),form=$('form',m)
  const fields=$$('.crop-edges input',form)
  const submit=$('button[type=submit]',form)
  let rect=(parseCrop(node.attrs.crop)||fullCrop).slice(),gesture=null
  img.src=src
  m.addEventListener('close',()=>releaseSource(src),{once:true})
  function draw(refreshFields=true){
    const [x,y,w,h]=rect
    const coords=[x,y,w,h]
    for(const [i,k] of ['left','top','width','height'].entries())area.style[k]=(coords[i]*100)+'%'
    if(refreshFields)[x,y,1-x-w,1-y-h].forEach((v,i)=>fields[i].value=(Math.round(Math.max(0,v)*1000)/10))
    submit.disabled=false
  }
  function fieldsChanged(){
    const val=fields.map(f=>f.valueAsNumber/100)
    const [x,y,r,b]=val
    if(val.some(v=>!Number.isFinite(v)||v<0||v>.98)||1-x-r<min-.000001||1-y-b<min-.000001){
      submit.disabled=true;return false
    }
    rect=[x,y,1-x-r,1-y-b];draw(false);return true
  }
  fields.forEach(f=>f.addEventListener('input',fieldsChanged))
  const coordinate=e=>{
    const s=stage.getBoundingClientRect()
    return [clamp((e.clientX-s.left)/s.width),clamp((e.clientY-s.top)/s.height)]
  }
  stage.addEventListener('pointerdown',e=>{
    if(e.button!==0)return
    e.preventDefault()
    if(gesture)return
    const handle=e.target.dataset?.corner
    gesture={mode:handle||((e.target===area||area.contains(e.target))?'move':'draw'),p:e.pointerId,start:coordinate(e),rect:rect.slice()}
    stage.setPointerCapture(e.pointerId)
  })
  stage.addEventListener('pointermove',e=>{
    if(!gesture||gesture.p!==e.pointerId)return
    const [nx,ny]=coordinate(e),[sx,sy]=gesture.start,[ox,oy,ow,oh]=gesture.rect
    const ex=ox+ow,ey=oy+oh
    const mode=gesture.mode
    if(mode==='move')rect=[clamp(ox+nx-sx,0,1-ow),clamp(oy+ny-sy,0,1-oh),ow,oh]
    else if(mode==='draw'){
      const left=clamp(Math.min(nx,sx),0,1-min),top=clamp(Math.min(ny,sy),0,1-min)
      rect=[left,top,Math.max(min,Math.max(nx,sx)-left),Math.max(min,Math.max(ny,sy)-top)]
    }else{
      const left=mode.includes('w')?clamp(nx,0,ex-min):ox
      const right=mode.includes('e')?clamp(nx,ox+min,1):ex
      const top=mode.includes('n')?clamp(ny,0,ey-min):oy
      const bottom=mode.includes('s')?clamp(ny,oy+min,1):ey
      rect=[left,top,right-left,bottom-top]
    }
    draw()
  })
  const end=e=>{if(gesture?.p===e.pointerId)gesture=null}
  stage.addEventListener('pointerup',end)
  stage.addEventListener('pointercancel',end)
  stage.addEventListener('lostpointercapture',end)
  $('.crop-reset',m).onclick=()=>{rect=fullCrop.slice();draw()}
  form.onsubmit=e=>{
    e.preventDefault()
    if(submit.disabled)return
    // Store the rect with the source image untouched, so this edit can be
    // undone or reset, including after reopening the note.
    if(editor.isDestroyed||!editor.isEditable||editor.state.doc!==original){
      toast('笔记已变化，未应用裁剪');m.close();m.innerHTML='';return
    }
    patchNode(editor,pos,'image',{crop:formatCrop(rect)})
    m.close();m.innerHTML='';editor.view.focus()
  }
  draw()
}

