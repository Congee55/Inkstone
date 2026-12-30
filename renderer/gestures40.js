const InkGestures40=(()=>{
 function text(ed){
  const view=ed.view,host=view.dom;let source=null;
  function start(e){source=null;const {doc,selection:s}=view.state;if(s.empty||s.node||!s.$from.sameParent(s.$to)||!s.$from.parent.inlineContent||!host.contains(e.target)||e.target.closest?.('figure,button,[contenteditable=false]'))return;
   const hit=view.posAtCoords({left:e.clientX,top:e.clientY});if(hit&&hit.pos>=s.from&&hit.pos<=s.to)source={doc,s}}
  function over(e){if(!source)return;e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect=e.ctrlKey||e.altKey?'copy':'move'}
  function end(){source=null}
  function drop(e){if(!source)return;const {doc,s}=source;end();const v=InkEditor40.inlinePos(view,e);if(v===undefined)return;
   e.preventDefault();e.stopImmediatePropagation();host.dispatchEvent(new Event("inkclearcursor40"));view.dragging=null;if(!ed.isEditable||doc!==view.state.doc||v===null||v>=s.from&&v<=s.to)return;
   const copy=e.ctrlKey||e.altKey,tr=view.state.tr,frag=doc.slice(s.from,s.to).content;if(!copy)tr.delete(s.from,s.to);
   const at=tr.mapping.map(v),p=tr.doc.resolve(at);if(!p.parent.inlineContent||!p.parent.canReplace(p.index(),p.index(),frag))return;
   tr.insert(at,frag).setSelection(s.constructor.create(tr.doc,at,at+frag.size));view.dispatch(tr.setMeta('closeHistory$',true));view.focus()}
  host.addEventListener('dragstart',start,true);host.addEventListener('drop',drop,true);host.addEventListener('dragover',over,true);host.addEventListener('dragend',end);
  return ()=>{host.removeEventListener('dragstart',start,true);host.removeEventListener('drop',drop,true);host.removeEventListener('dragover',over,true);host.removeEventListener('dragend',end)}
 }
 function image(ed,frame,getPos,choose){
  let g=null,guide=null,timer=0;const host=ed.view.dom;
  function clear(){clearTimeout(timer);const old=g;g=null;guide?.remove();guide=null;frame.classList.remove('ink40-moving');if(old?.id!=null&&frame.hasPointerCapture(old.id))frame.releasePointerCapture(old.id)}
  function start(x,y,id,touch){clear();if(!ed.isEditable)return;const pos=getPos(),doc=ed.state.doc,node=Number.isInteger(pos)&&doc.nodeAt(pos);if(node?.type.name!=='image')return;
   g={x,y,id,touch,pos,doc,node,active:false,at:null};if(touch)timer=setTimeout(()=>{if(g&&ed.state.doc===doc){choose();g.active=true;frame.classList.add('ink40-moving')}},420)}
  function move(x,y,ev){if(!g)return;if(ed.state.doc!==g.doc||!ed.isEditable){clear();return}if(!g.active){if(Math.hypot(x-g.x,y-g.y)<6)return;if(g.touch){clear();return}g.active=true;choose();frame.setPointerCapture(g.id);frame.classList.add('ink40-moving')}
   if(ev.cancelable)ev.preventDefault();g.at=null;if(guide)guide.hidden=true;const target=document.elementFromPoint(x,y);if(!target||!host.contains(target)||target.closest('button'))return;
   const view=ed.view,hit=view.posAtCoords({left:x,top:y});if(!hit)return;const p=g.doc.resolve(g.pos),q=g.doc.resolve(hit.pos);
   if(q.depth<p.depth||q.node(p.depth)!==p.parent)return;const i=q.index(p.depth);if(i>=p.parent.childCount)return;
   const a=q.posAtIndex(i,p.depth),n=p.parent.child(i),el=view.nodeDOM(a);if(!(el instanceof Element))return;
   const r=el.getBoundingClientRect(),before=y<(r.top+r.bottom)/2,at=before?a:a+n.nodeSize;
   if(at===g.pos||at===g.pos+g.node.nodeSize||!p.parent.canReplaceWith(i+(before?0:1),i+(before?0:1),g.node.type,g.node.marks))return;
   g.at=at;if(!guide){guide=document.createElement('div');guide.className='ink40-row-guide';document.body.append(guide)}guide.hidden=false;Object.assign(guide.style,{left:r.left+'px',top:(before?r.top:r.bottom)+'px',width:r.width+'px'})}
  function up(e){if(!g)return;const d=g;clear();if(!d.active||!ed.isEditable||d.doc!==ed.state.doc||d.at==null)return;
   if(e.cancelable)e.preventDefault();const tr=ed.state.tr.delete(d.pos,d.pos+d.node.nodeSize),at=tr.mapping.map(d.at);
   tr.insert(at,d.node);if(tr.doc.nodeAt(at)!==d.node)return;ed.view.dispatch(tr.setMeta('closeHistory$',true));ed.commands.setNodeSelection(at)}
  frame.addEventListener('pointerdown',e=>{if(e.button===0&&e.pointerType!=='touch')start(e.clientX,e.clientY,e.pointerId,false)});
  frame.addEventListener('pointermove',e=>{if(g?.id===e.pointerId)move(e.clientX,e.clientY,e)});
  frame.addEventListener('pointerup',e=>{if(g?.id===e.pointerId)up(e)});frame.addEventListener('pointercancel',e=>{if(g?.id===e.pointerId)clear()});
  frame.addEventListener('touchstart',e=>{if(e.touches.length!==1){clear();return}const t=e.touches[0];start(t.clientX,t.clientY,null,true)},{passive:true});
  frame.addEventListener('touchmove',e=>{if(g?.touch&&e.touches.length===1){const t=e.touches[0];move(t.clientX,t.clientY,e)}},{passive:false});
  frame.addEventListener('touchend',e=>{if(g?.touch)up(e)},{passive:false});frame.addEventListener('touchcancel',clear);
  frame.addEventListener('dragstart',e=>e.preventDefault());return clear
 }
 return {text,image}
})();
