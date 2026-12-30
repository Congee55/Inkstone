"""Shared, fail-closed final layer after both exact Round 39 products and their CSP have been checked."""
from pathlib import Path
import hashlib,base64,re
here=Path(__file__).resolve().parent
def render(page,mobile):
 def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
 def only(s,a,b,n=1):
  if s.count(a)!=n:raise ValueError(f'{page.name}: expected {n}, got {s.count(a)}: {a[:90]}')
  return s.replace(a,b)
 def file(n):return (here/n).read_text('utf8')
 changed=[]
 def f(m):
  old=m[2];s=old
  def one(a,b,n=1):
   nonlocal s
   s=only(s,a,b,n)
  def rx(p,sub):
   nonlocal s
   hits=list(re.finditer(p,s));assert len(hits)==1,(p,len(hits));m=hits[0];one(m[0],sub(m))
  if mobile and "const operations=new Set(['markdownReadTree31'" in s:
   one("const operations=new Set(['markdownReadTree31'", """window.inkOwnClip40=()=>request('pasteOwnImage40');window.inkCopyImage40=async blob=>{if(blob.size>12*1024*1024)throw Error();const data=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(blob)});return request('clipboardImage40',{png:data.split(',')[1]})};
  const operations=new Set(['pasteOwnImage40','clipboardImage40','markdownReadTree31'""")
  if 'const InkCredentials29=' in s:
   one('const InkCredentials29=',file('editor40.js')+'\n'+file('gestures40.js')+'\nconst InkCredentials29=')
   if mobile:
    one('if(typeof window.inkPasteCurrent=="function"){', 'let own40=null;if(!e&&window.inkOwnClip40&&navigator.userActivation?.isActive&&document.hasFocus()){own40=await window.inkOwnClip40();if(!i())return false}if(own40||typeof window.inkPasteCurrent=="function"){')
    one('let a=await window.inkPasteCurrent(e);','let a=own40?{png:own40}:await window.inkPasteCurrent(e);')
   one('e.attrs=this.attrs;break}return this.content.size', 'e.attrs=this.attrs;if(("proseAlign" in e.attrs&&e.attrs.proseAlign==null)||("cellVAlign" in e.attrs&&e.attrs.cellVAlign==null)){e.attrs={...e.attrs};if(e.attrs.proseAlign==null)delete e.attrs.proseAlign;if(e.attrs.cellVAlign==null)delete e.attrs.cellVAlign;if(!Object.keys(e.attrs).length)delete e.attrs}break}return this.content.size')
   one('if(r.type.name==="heading"&&!', 'if((r.attrs.proseAlign!=null&&!InkEditor40.horizontal.includes(r.attrs.proseAlign))||(r.attrs.cellVAlign!=null&&!InkEditor40.vertical.includes(r.attrs.cellVAlign)))throw Error("对齐属性无效");if(r.type.name==="heading"&&!')
   # Local save debounce: first persisted edit is eligible sooner; the existing cooldown,
   # transport backoff, session, and save-queue predicates remain authoritative.
   one('t.save=ts()+2500','t.save=ts()+280')
   # Canonical equality checks all projected bytes (except deliberately volatile updated).
   # Never reuse a receipt, missing head, multiple head, missing history or unknown write.
   one('ok&&hint instanceof Set&&!hint.has(n.id)&&','ok&&!(hint instanceof Set&&hint.has(n.id))&&')
   # Stable partition with exactly one priority inspection per note; never serialize bodies in a comparator.
   if mobile:
    one('keys.sort((x,y)=>Number(heavy(x))-Number(heavy(y)))', 'if(keys.length>1){const light=[],media=[];for(const k of keys)(heavy(k)?media:light).push(k);keys=light.concat(media)}')
   else:
    one('bt.sort((mt,Gt)=>Number(Br(mt))-Number(Br(Gt)))', '(()=>{if(bt.length>1){const light=[],media=[];for(const k of bt)(Br(k)?media:light).push(k);bt=light.concat(media)}})()')
   # Keep the old gap preference as the after-edge setting; new before-edge starts at zero.
   one('paragraphGap:[-1,24,1]', 'paragraphBefore:[0,24,1],paragraphGap:[-1,24,1]')
   rx(r'paragraphGap:(\w+)\("paragraphGap"\)',lambda m:'paragraphBefore:'+m[1]+'("paragraphBefore"),'+m[0])
   one('paragraphGap:"BetweenHorizontalStart"','paragraphBefore:"ArrowUp",paragraphGap:"BetweenHorizontalStart"')
   one('width:840,paragraphGap:"default"','width:840,paragraphBefore:0,paragraphGap:"default"')
   one('case"paragraphGap":n.setProperty','case"paragraphBefore":n.setProperty("--ink-before40",r+"px");break;case"paragraphGap":n.setProperty')
   one('of["paragraphGap","letterSpacing"','of["paragraphBefore","paragraphGap","letterSpacing"')
   rx(r'(?<!\w)(\w{1,15})\("paragraphGap","\\u6BB5\\u843D\\u95F4\\u8DDD",(\w+)\)',lambda m:f'{m[1]}("paragraphBefore","段前间距",{m[2]})+{m[1]}("paragraphGap","段后间距",{m[2]})')
   one('of[["paragraphGap",','of[["paragraphBefore","段前间距","正文章节段前间距，单位像素。"],["paragraphGap",')
   # Per-block override is stored in the schema; default inherits library style without writing into notes.
   one("return [{types:['tableRow'],attributes:{rowHeight:",'''return [{types:['paragraph','heading'],attributes:{proseAlign:InkEditor40.attr('proseAlign',InkEditor40.horizontal,'textAlign','data-prose-align')}},{types:['tableCell','tableHeader'],attributes:{cellVAlign:InkEditor40.attr('cellVAlign',InkEditor40.vertical,'verticalAlign','data-cell-valign')}},{types:['tableRow'],attributes:{rowHeight:''')
   one('kind:n,html:o+"<hr>"+A','kind:n,html:o+"<hr>"+(n==="text"?a("editor-prose-align","段落对齐","AlignLeft"):"")+A')
   one('if(!e.startsWith("editor-image-"))','if(e==="editor-prose-align")return InkEditor40.alignMenu(t);if(!e.startsWith("editor-image-"))')
   cmd,attrs=('_','re') if mobile else ('T','Y')
   rx(r'case"style":([\w$]+)\(([\w$]+),([\w$]+)\(\)\);break;case"table":',lambda m:f"""case"style":{m[1]}({m[2]},{m[3]}()+(L?"":'<hr><div class="ink-prose-menu40" role="group" aria-label="段落对齐">'+InkEditor40.alignMenu({cmd})+'</div>'));break;case"table":""")
   one('case"editor-table-command":case"editor-cell-align":',f'case"editor-prose-set":InkEditor40.align({cmd},{attrs}.align);break;case"editor-table-command":case"editor-cell-align":')
   rx(r'if\(e==="editor-table-cell"\)return\[\["left".{20,540}?=>((?:\w+))\("editor-cell-align".{30,220}?\.join\(""\);',lambda m:'if(e==="editor-table-cell")return InkEditor40.cellMenu(i,'+m[1]+');')
   one('o=a?"align":"background"','o=a?(r.axis==="cellVAlign"?"cellVAlign":"align"):"background"')
   one('if(a?!["left","center","right"].includes(A):','if(a?!(o==="cellVAlign"?InkEditor40.vertical:["left","center","right"]).includes(A):')
   one('data-image-align data-cell-background', 'data-image-align data-prose-align data-cell-valign data-cell-background',2)
   one('["left","center","right"].includes(A)&&(n.style.textAlign=A)','["left","center","right","justify"].includes(A)&&(n.style.textAlign=A)')
   one('height:n.height,textAlign:n.textAlign','height:n.height,verticalAlign:n.verticalAlign,textAlign:n.textAlign')
   one('["left","center","right","justify"].includes(i.textAlign)', 'r.matches("td,th")&&InkEditor40.vertical.includes(i.verticalAlign)&&(r.style.verticalAlign=i.verticalAlign);["left","center","right","justify"].includes(i.textAlign)')
   one('columnSpan:d.colSpan,rowSpan:d.rowSpan||1,','columnSpan:d.colSpan,rowSpan:d.rowSpan||1,verticalAlign:({top:"top",middle:"center",bottom:"bottom"})[d.style.verticalAlign],')
   # Reuse selected-cell geometry, mouse hover and independent row-order handle.
   one('tools.append(rowB,colB,scaleB);','const rm40=InkEditor40.rowHandle(ed,tools,()=>({row,table,loc:positions()}),request),cleanText40=InkGestures40.text(ed);tools.append(rowB,colB,scaleB);')
   one('tools.hidden=false;rowB.style.left','tools.hidden=false;rm40.layout(l,rr);rowB.style.left')
   one('row=r;table=t;cell=c;request()}else if(!tools.contains', 'const fresh=row!==r||table!==t||tools.hidden;row=r;table=t;cell=c;if(fresh)layout();else request()}else if(!tools.contains')
   one('document.body.append(tools);const vp=','const edge40=el("div","ink40-resize-edge");edge40.title="拖动调整行高";edge40.setAttribute("aria-hidden","true");edge40.onpointerdown=e=>rowB.onpointerdown(e);tools.append(edge40);document.body.append(tools);const vp=')
   one('rm40.layout(l,rr);rowB.style.left','rm40.layout(l,rr);Object.assign(edge40.style,{left:(l+32)+"px",width:Math.max(0,r-l-68)+"px",top:(rr.bottom-3)+"px"});rowB.style.left')
   one('function pick(e){if(drag)return;', 'function pick(e){if(drag||rm40.active())return;')
   one("document.addEventListener('pointerdown',pick,true);","const hover40=e=>{if(e.pointerType==='mouse'&&!e.buttons&&!menu&&e.target.closest?.('td,th'))pick(e)};host.addEventListener('pointerover',hover40);document.addEventListener('pointerdown',pick,true);")
   one("return {destroy(){cancel();hide();cancelAnimationFrame(raf);tools.remove();","return {destroy(){cleanText40();rm40.finish();host.removeEventListener('pointerover',hover40);cancel();hide();cancelAnimationFrame(raf);tools.remove();")
   # Do not let block-level dropPoint promote a text selection in a list to the sheet's edge.
   one('computeTarget(e){let r=this.editorView.posAtCoords','computeTarget(e){const inline=InkEditor40.inlinePos(this.editorView,e);if(inline!==undefined)return inline;let r=this.editorView.posAtCoords')
   one('this.handlers=["dragover","dragend","drop","dragleave"].map','this.handlers=["dragover","dragend","drop","dragleave","inkclearcursor40"].map')
   one('r!=null&&(this.setCursor(r),this.scheduleRemoval(5e3))}dragend(){','if(r==null){this.setCursor(null);return}if(r===this.cursorPos)this.updateOverlay();else this.setCursor(r);this.scheduleRemoval(5e3)}inkclearcursor40(){this.lastDragEvent=null;this.setCursor(null)}dragend(){')
   a=s.index('let A=this.editorView.dom.offsetParent;this.element||');b=s.index('}scheduleRemoval(',a)
   one(s[a:b],'InkEditor40.placeCursor(this,n,r)')
   label40='Re' if mobile else 'Pe'
   imageMenu40='const action40=document.createElement("button");action40.type="button";action40.className="ink-image-copy40";action40.title="复制图片";action40.setAttribute("aria-label","复制图片");action40.textContent="复制图片";action40.addEventListener("mousedown",ev=>ev.preventDefault());action40.onclick=ev=>{ev.stopPropagation();if(!t.isEditable)return;g();const initial={doc:t.state.doc,selection:t.state.selection};if(initial.selection.node?.type.name==="image")void InkEditor40.copy(t,initial,false,()=>!t.isDestroyed,'+label40+')};s.append(action40);'
   one('a.addEventListener("mousedown",m=>{m.button===0&&t.isEditable&&m.preventDefault()})',imageMenu40+'const endImage40=InkGestures40.image(t,a,r,g);a.addEventListener("mousedown",m=>{m.button===0&&t.isEditable&&m.preventDefault()})')
   one('ignoreMutation:()=>!0,destroy:h}}}}).configure({allowBase64:!0})','ignoreMutation:()=>!0,destroy:()=>{endImage40();h()}}}}}).configure({allowBase64:!0})')
   toast='Re' if mobile else 'Pe'
   one('if(!n||n.selection.empty)return!1;let{view:i}=t,s=!1,a=!1;',f'if(!n||n.selection.empty)return!1;if(n.selection.node?.type.name==="image")return InkEditor40.copy(t,n,e,r,{toast});let{{view:i}}=t,s=!1,a=!1;')
  if old==s:return m[0]
  changed.append((digest(old),digest(s)));return m[1]+s+'</script>'
 s=page.read_bytes().decode()
 s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',f,s,flags=re.S)
 assert len(changed)==(2 if mobile else 1),len(changed)
 for a,b in changed:s=only(s,a,b)
 head,tail=s.split('</head>',1);assert '<script' not in head;s=head+'<style id="ink40">'+file('layout40.css')+'</style></head>'+tail;page.write_bytes(s.encode())
