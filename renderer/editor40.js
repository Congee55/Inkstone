// Shared by the two offline renderers. No operation writes directly to DOM as note content.
const InkEditor40=(()=>{
 const horizontal=['left','center','right','justify'],vertical=['top','middle','bottom'];
 function attr(key,allowed,prop,data){return {default:null,parseHTML:el=>{
   const v=el.getAttribute(data)||el.style[prop];return allowed.includes(v)?v:null},
   renderHTML:a=>allowed.includes(a[key])?{[data]:a[key],style:prop.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())+':'+a[key]}:{}}}
 function cellMenu(cells,button){
   const make=(vals,labels,icons,key,axis)=>'<div class="ink-axis40" role="group" aria-label="'+axis+'对齐"><span>'+axis+'</span>'+vals.map((v,i)=>{
     const checked=cells.every(c=>(c.attrs[key]||vals[0])===v);
     return button('editor-cell-align',labels[i],icons[i],'data-align="'+v+'" data-axis="'+key+'" title="'+labels[i]+'" aria-label="'+labels[i]+'"',checked,true)
    }).join('')+'</div>';
   return make(horizontal.slice(0,3),['左对齐','水平居中','右对齐'],['AlignLeft','AlignCenter','AlignRight'],'align','水平')+
    make(vertical,['顶端对齐','垂直居中','底端对齐'],['ArrowUp','Minus','ArrowDown'],'cellVAlign','垂直')
 }
 function blocks(ed){const {doc,selection}=ed.state,out=new Map(),usable=(node,pos)=>{
   if(!['heading','paragraph'].includes(node.type.name))return;
   const p=doc.resolve(pos);for(let i=p.depth;i>0;i--)if(p.node(i).type.spec.tableRole)return;
   out.set(pos,node)
 };for(const {$from,$to} of selection.ranges){if($from.pos===$to.pos){if($from.depth)usable($from.parent,$from.before())}
   else doc.nodesBetween($from.pos,$to.pos,(node,pos)=>{if(node.type.spec.tableRole)return false;usable(node,pos)})}return out}
 function alignMenu(ed){const b=[...blocks(ed).values()];return [...horizontal,'auto'].map((v,i)=>{
  const title=['左对齐','居中','右对齐','两端对齐','跟随笔记库'][i],on=b.length&&b.every(n=>(n.attrs.proseAlign||'auto')===v);
  return '<button type="button" role="menuitemradio" aria-checked="'+!!on+'" data-act="editor-prose-set" data-align="'+v+'">'+title+(on?' ✓':'')+'</button>'}).join('')}
 function align(ed,v){if(!ed.isEditable||(!horizontal.includes(v)&&v!=='auto'))return;const tr=ed.state.tr;for(const [p,n] of blocks(ed))if(n.attrs.proseAlign!==(v==='auto'?null:v))tr.setNodeMarkup(p,null,{...n.attrs,proseAlign:v==='auto'?null:v},n.marks);if(tr.docChanged)ed.view.dispatch(tr.setMeta('closeHistory$',true));ed.view.focus()}
 // Reorder intact nodes. Never split a spanning cell or change the constituent rows of a span.
 function movePlan(table,from,boundary){
  const count=table.childCount;if(!Number.isInteger(from)||!Number.isInteger(boundary)||from<0||from>=count||boundary<0||boundary>count||boundary===from||boundary===from+1)return null;
  const crosses=k=>{for(let i=0;i<k;i++){const r=table.child(i);for(let j=0;j<r.childCount;j++)if(i+(r.child(j).attrs.rowspan||1)>k)return true}return false};
  if(crosses(from)||crosses(from+1)||crosses(boundary))return null;const rows=Array.from({length:count},(_,i)=>table.child(i));rows.splice(from,1);rows.splice(boundary>from?boundary-1:boundary,0,table.child(from));return rows
 }
 function rowHandle(ed,tools,get,redo){const b=document.createElement('button'),guide=document.createElement('div');b.type='button';b.className='ink40-row-move';b.textContent='⠿';b.title='拖动整行排序（Alt + 上/下）';b.setAttribute('aria-label',b.title);guide.className='ink40-row-guide';guide.hidden=true;tools.append(b,guide);let drag;
  function current(){const {row,table,loc}=get();if(!loc||!row||!table||!ed.isEditable)return null;const node=ed.state.doc.nodeAt(loc.t);if(node?.type.name!=='table')return null;return {row,table,pos:loc.t,node,from:row.rowIndex,doc:ed.state.doc}}
  function finish(){const id=drag?.id;drag=null;guide.hidden=true;b.classList.remove('active');if(id!=null&&b.hasPointerCapture(id))b.releasePointerCapture(id);redo()}
  function commit(d,k){if(!ed.isEditable||d.doc!==ed.state.doc)return;const rows=movePlan(d.node,d.from,k);if(!rows)return;const t=d.node.type.createChecked(d.node.attrs,rows,d.node.marks);const off=rows.slice(0,rows.indexOf(d.node.child(d.from))).reduce((n,r)=>n+r.nodeSize,0);const tr=ed.state.tr.replaceWith(d.pos,d.pos+d.node.nodeSize,t);const p=tr.doc.resolve(d.pos+2+off);tr.setSelection(ed.state.selection.constructor.near(p));ed.view.dispatch(tr.setMeta('closeHistory$',true));ed.view.focus()}
  function target(e){const rows=Array.from(drag.table.rows),t=drag.table.getBoundingClientRect();if(e.clientX<t.left-12||e.clientX>t.right+12||e.clientY<t.top-12||e.clientY>t.bottom+12)return null;
   let k=rows.findIndex(row=>{const r=row.getBoundingClientRect();return e.clientY<(r.top+r.bottom)/2});if(k<0)k=rows.length;return movePlan(drag.node,drag.from,k)?{k,y:k<rows.length?rows[k].getBoundingClientRect().top:t.bottom,x:t.left,width:t.width}:null}
  b.onpointerdown=e=>{if(e.button||!e.isPrimary)return;const d=current();if(!d)return;e.preventDefault();drag={...d,id:e.pointerId};b.setPointerCapture(e.pointerId);b.classList.add('active')};
  b.onpointermove=e=>{if(drag?.id!==e.pointerId)return;const p=target(e);guide.hidden=!p;if(p)Object.assign(guide.style,{left:p.x+'px',top:p.y+'px',width:p.width+'px'})};
  b.onpointerup=e=>{if(drag?.id!==e.pointerId)return;const d=drag,p=target(e);finish();if(p)commit(d,p.k)};
  b.onpointercancel=b.onlostpointercapture=()=>{if(drag)finish()};b.onkeydown=e=>{if(e.key==='Escape'){finish();return}const d=current();if(d&&e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();commit(d,d.from+(e.key==='ArrowUp'?-1:2))}};
  return {active:()=>!!drag,layout:(l,r)=>{b.style.left=Math.max(3,l-24)+'px';b.style.top=Math.max(3,Math.min(innerHeight-29,(r.top+r.bottom)/2-13))+'px'},finish}
 }
 async function pngBlob(ed,initial){const img=ed.view.nodeDOM(initial.selection.from)?.querySelector('img');if(!img?.complete||!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>16*1024*1024)throw Error();
  // Preserve the original PNG (palette/transparent pixels included) when the node view already owns its bytes.
  const src=img.currentSrc||img.src;if(/^data:image\/png;base64,/i.test(src)&&src.length<=16*1024*1024+30){
   const b=Uint8Array.from(atob(src.slice(src.indexOf(',')+1)),x=>x.charCodeAt(0));if(b.length<=12*1024*1024)return new Blob([b],{type:'image/png'})}
  if(src.startsWith('blob:')){try{const b=await (await fetch(src)).blob();if(b.type==='image/png'&&b.size>0&&b.size<=12*1024*1024)return b}catch{}}
  const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;c.getContext('2d').drawImage(img,0,0);return new Promise((ok,no)=>c.toBlob(v=>v?.size&&v.size<=12*1024*1024?ok(v):no(Error()),'image/png'))}
 async function copy(ed,initial,cut,current,notify){try{
   if(!document.hasFocus()||navigator.userActivation?.isActive===false)throw Error();
   const blob=pngBlob(ed,initial);
   if(globalThis.InkstoneAndroid&&typeof window.inkCopyImage40==='function'){await window.inkCopyImage40(await blob)}
   else if(navigator.clipboard?.write&&globalThis.ClipboardItem){await navigator.clipboard.write([new ClipboardItem({'image/png':blob})])}else{await blob;throw Error()}
   if(cut&&current()&&ed.isEditable&&ed.state.doc===initial.doc&&ed.state.selection.eq(initial.selection)){ed.commands.deleteSelection();notify('图片已剪切')}else notify('图片已复制');return true
  }catch{notify('未能复制图片；原图未改动。');return false}}
 function inlinePos(view,event){const sel=view.state.selection;if(!view.dragging||sel.empty||sel.node||!sel.$from.sameParent(sel.$to)||!sel.$from.parent.inlineContent)return undefined;
  // A browser text caret is meaningful only on this actual text block, not a gap outside the sheet.
  const hit=view.posAtCoords({left:event.clientX,top:event.clientY});if(!hit)return null;const p=view.state.doc.resolve(hit.pos);return p.parent.inlineContent?p.pos:null}
 function placeCursor(c,rect,block){if(!c.element){c.element=document.createElement('div');document.body.append(c.element);c.element.className=c.class||''}
  c.element.classList.toggle('prosemirror-dropcursor-block',block);c.element.classList.toggle('prosemirror-dropcursor-inline',!block);
  Object.assign(c.element.style,{position:'fixed',zIndex:'50',pointerEvents:'none',backgroundColor:c.color||'currentColor',left:rect.left+'px',top:rect.top+'px',width:(rect.right-rect.left)+'px',height:(rect.bottom-rect.top)+'px'})}
 return {attr,vertical,horizontal,alignMenu,align,cellMenu,movePlan,rowHandle,copy,inlinePos,placeCursor}
})();
