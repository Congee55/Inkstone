// A NodeView can be constructed before Tiptap publishes its EditorView. Never read
// editor.view in setup or destroy. Bind to a connected view only on user input.
function image(ed,frame,getPos,choose){
 let drag=null,guide=null,timer=0,dead=false;const subs=new AbortController();
 function on(el,name,fn,opt={}){el.addEventListener(name,fn,{...opt,signal:subs.signal})}
 function clear(){clearTimeout(timer);const d=drag;drag=null;guide?.remove();guide=null;frame.classList.remove('ink40-moving');if(d?.id!=null&&frame.hasPointerCapture(d.id))frame.releasePointerCapture(d.id)}
 function valid(d){return d&&drag===d&&!dead&&frame.isConnected&&d.host.contains(frame)&&!ed.isDestroyed&&ed.isEditable&&ed.state.doc===d.doc&&ed.view===d.view&&getPos()===d.pos}
 function activate(d){if(!valid(d)){clear();return}choose();if(valid(d)){d.active=true;frame.classList.add('ink40-moving')}else clear()}
 function begin(x,y,id,touch){clear();const host=frame.closest('.ProseMirror');if(dead||!frame.isConnected||!host||ed.isDestroyed||!ed.isEditable)return;
  const view=ed.view,pos=getPos(),doc=view.state.doc,node=Number.isInteger(pos)&&doc.nodeAt(pos);if(view.dom!==host||node?.type.name!=='image')return;
  const d=drag={x,y,id,touch,view,pos,doc,node,host,active:false,at:null};
  if(touch)timer=setTimeout(()=>activate(d),300);else frame.setPointerCapture(id)}
 function placement(d,x,y){const target=document.elementFromPoint(x,y);if(!target||!d.host.contains(target)||target.closest('button,[role=dialog]'))return null;
  const hit=d.view.posAtCoords({left:x,top:y});if(!hit)return null;const q=d.doc.resolve(hit.pos),src=d.doc.resolve(d.pos);
  // Across siblings use their actual node rectangles. Never implicitly move into
  // an unrelated cell/list item. At the document boundary use its nearest child.
  for(let k=Math.min(q.depth,src.depth);k>=0;k--){const parent=q.node(k);if(parent.inlineContent||!parent.childCount)continue;
   if(k&&parent!==src.parent)continue;const i=Math.min(q.index(k),parent.childCount-1),a=q.posAtIndex(i,k),n=parent.child(i),el=d.view.nodeDOM(a);if(!(el instanceof Element))continue;
   const r=el.getBoundingClientRect(),before=y<(r.top+r.bottom)/2,at=before?a:a+n.nodeSize;
   if(at===d.pos||at===d.pos+d.node.nodeSize||!parent.canReplaceWith(i+(before?0:1),i+(before?0:1),d.node.type,d.node.marks))return null;
   return {at,x:r.left,y:before?r.top:r.bottom,w:r.width}
  }return null}
 function move(x,y,e){const d=drag;if(!valid(d)){clear();return}if(!d.active){if(Math.hypot(x-d.x,y-d.y)<5)return;if(d.touch){clear();return}activate(d);if(!d.active)return}
  if(e.cancelable)e.preventDefault();const p=placement(d,x,y);d.at=p?.at??null;
  if(!p){if(guide)guide.hidden=true;return}if(!guide){guide=document.createElement('div');guide.className='ink40-row-guide';document.body.append(guide)}guide.hidden=false;
  Object.assign(guide.style,{left:p.x+'px',top:p.y+'px',width:p.w+'px'})}
 function up(x,y,e){const d=drag,ok=valid(d)&&d.active,at=ok?placement(d,x,y)?.at:null;clear();if(!ok||at==null)return;if(e.cancelable)e.preventDefault();
  const tr=d.view.state.tr.delete(d.pos,d.pos+d.node.nodeSize),dest=tr.mapping.map(at);tr.insert(dest,d.node);if(tr.doc.nodeAt(dest)!==d.node)return;
  d.view.dispatch(tr.setMeta('closeHistory$',true));if(!ed.isDestroyed&&ed.view===d.view)ed.commands.setNodeSelection(dest)}
 on(frame,'pointerdown',e=>{if(e.isPrimary&&e.button===0&&e.pointerType!=='touch')begin(e.clientX,e.clientY,e.pointerId,false)});
 on(frame,'pointermove',e=>{if(drag?.id===e.pointerId)move(e.clientX,e.clientY,e)});on(frame,'pointerup',e=>{if(drag?.id===e.pointerId)up(e.clientX,e.clientY,e)});
 for(const name of ['lostpointercapture','pointercancel'])on(frame,name,e=>{if(drag?.id===e.pointerId)clear()});
 on(frame,'touchstart',e=>{if(e.touches.length!==1){clear();return}const t=e.changedTouches[0];begin(t.clientX,t.clientY,null,true)},{passive:true});
 on(frame,'touchmove',e=>{if(drag?.touch&&e.touches.length===1)move(e.touches[0].clientX,e.touches[0].clientY,e)},{passive:false});
 on(frame,'touchend',e=>{if(drag?.touch){const t=e.changedTouches[0];up(t.clientX,t.clientY,e)}},{passive:false});on(frame,'contextmenu',e=>{if(drag?.touch&&drag.active){e.preventDefault();e.stopPropagation()}});on(frame,'touchcancel',clear);on(frame,'dragstart',e=>e.preventDefault());
 return ()=>{dead=true;subs.abort();clear()}
}
