/* SPDX-License-Identifier: GPL-3.0-only. Loaded inside the offline editor script. */
const Ink27=(()=>{
 const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const cap=32768;
 function inline(s){
  let m=/^\\\(([^\n]+?)\\\)/.exec(s);
  if(!m && s[0]==='$'&&s[1]!=='$'&&s[1]&&!/\s/.test(s[1])){
   for(let i=1;i<Math.min(s.length,cap+2);i++){if(s[i]==='\n'||s.charCodeAt(i)===96)break;if(s[i]==='\\'){i++;continue}
    if(s[i]==='$'){if(!/\s/.test(s[i-1])&&!/[\d$]/.test(s[i+1]||''))m=[s.slice(0,i+1),s.slice(1,i)];break}}
  }return m&&m[1].length<=cap?m:null
 }
 const pattern=/(?:\$[^\s$]|\\\(|\\\[|\$\$|\|[^\n]+\|\s*\n\s*\|?\s*:?-{2,}|^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|[>]\s|~~~|\x60{3})|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:)/m;
 function markup(block,latex){const tag=block?'div':'span';return '<'+tag+' data-formula="'+(block?'block':'inline')+'" data-latex="'+esc(latex)+'">'+esc(latex)+'</'+tag+'>'}
 function install(marked){
  marked.use({extensions:[{name:'inkBlockFormula',level:'block',start:s=>{const i=s.search(/(?:^|\n) {0,3}(?:\$\$|\\\[)/);return i<0?undefined:i},tokenizer(s){
   let m=/^ {0,3}(?:\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\])[ \t]*(?:\n|$)/.exec(s);
   if(m){let x=(m[1]??m[2]).trim();if(x&&x.length<=cap)return {type:'inkBlockFormula',raw:m[0],text:x}}
  },renderer:t=>markup(true,t.text)+'\n'}, {name:'inkInlineFormula',level:'inline',start:s=>{const i=s.search(/\$|\\\(/);return i<0?undefined:i},tokenizer(s){const m=inline(s);if(m)return {type:'inkInlineFormula',raw:m[0],text:m[1]}},renderer:t=>markup(false,t.text)}]})
 }
 function nativeNodes(Node){return [false,true].map(block=>Node.create({
  name:block?'blockMath':'inlineMath',inline:!block,group:block?'block':'inline',atom:true,selectable:true,
  addAttributes(){return {latex:{default:'',parseHTML:el=>el.getAttribute('data-latex')??el.textContent,renderHTML:a=>({'data-latex':a.latex})}}},
  parseHTML(){return [{tag:(block?'div':'span')+'[data-formula="'+(block?'block':'inline')+'"]',getAttrs:el=>el.getAttribute('data-latex')?.length<=cap?{}:false}]},
  renderHTML({node}){return [block?'div':'span',{'data-formula':block?'block':'inline','data-latex':node.attrs.latex},node.attrs.latex]},
  addNodeView(){return ({node,editor,getPos})=>{
   const dom=document.createElement(block?'div':'span'),out=document.createElement('span');dom.className='ink-math-node '+(block?'display':'inline');dom.contentEditable='false';dom.dataset.formula=block?'block':'inline';dom.append(out);out.tabIndex=0;out.role='button';let field=null,live=node,gone=false;
   function paint(){let raw=String(live.attrs.latex);dom.dataset.latex=raw;out.setAttribute('aria-label','编辑公式：'+raw);
    try{if(raw.length>cap)throw Error();katex.render(raw,out,{displayMode:block,trust:false,throwOnError:true,maxExpand:500,maxSize:20,strict:'ignore',output:'htmlAndMathml'});dom.classList.remove('invalid')}
    catch{out.textContent=raw;dom.classList.add('invalid')}}
   function edit(){if(field||!editor.isEditable)return;const edit=document.createElement('textarea');field=edit;edit.className='ink-math-input';edit.maxLength=cap;edit.rows=block?3:1;edit.setAttribute('aria-label','LaTeX 公式源码');edit.spellcheck=false;edit.value=live.attrs.latex;dom.append(edit);edit.focus();edit.select();
    function finish(save,focus){if(!field||gone)return;field=null;let pos=getPos(),v=edit.value;edit.remove();if(save&&typeof pos==='number'&&!editor.isDestroyed&&editor.state.doc.nodeAt(pos)?.type===live.type&&v!==live.attrs.latex){editor.view.dispatch(editor.state.tr.setNodeMarkup(pos,undefined,{...live.attrs,latex:v}).setMeta('closeHistory$',true))} if(focus&&!editor.isDestroyed)editor.view.focus()}
    edit.onblur=()=>finish(true,false);edit.onkeydown=e=>{if(e.isComposing)return;if(e.key==='Escape'||(e.key==='Enter'&&!e.shiftKey)){e.preventDefault();e.stopPropagation();finish(e.key==='Enter',true)}}
   }paint();dom.onclick=e=>{if(!field&&!e.target.closest('textarea'))edit()};out.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();edit()}};
   return {dom,stopEvent:e=>dom.contains(e.target),ignoreMutation:()=>true,update(n){if(n.type!==live.type)return false;live=n;paint();return true},destroy(){gone=true}}
  }}
 }))}
 function markdownRules(td){td.addRule('inkGfmTable',{filter:n=>n.nodeName==='TABLE'&&n.rows?.length>0&&Array.from(n.rows[0].cells).every(c=>c.tagName==='TH')&&Array.from(n.rows).every(r=>r.cells.length===n.rows[0].cells.length&&Array.from(r.cells).every(c=>c.rowSpan===1&&c.colSpan===1&&!c.querySelector('table,pre,ol,ul,section,div[data-formula]'))),replacement:(_,n)=>{const rows=Array.from(n.rows);const cells=r=>Array.from(r.cells,c=>td.turndown(c.innerHTML).trim().replace(/(?<!\\)\|/g,'\\|').replace(/\n+/g,'<br>'));const align=Array.from(rows[0].cells,c=>({'left':':---','right':'---:','center':':---:'}[c.style.textAlign||c.getAttribute('align')]||'---'));return '\n\n'+[cells(rows[0]),align,...rows.slice(1).map(cells)].map(r=>'| '+r.join(' | ')+' |').join('\n')+'\n\n'}});td.addRule('inkFormula',{filter:n=>n.hasAttribute?.('data-formula'),replacement:(_,n)=>n.dataset.formula==='block'?'\n\n$$\n'+n.dataset.latex+'\n$$\n\n':'$'+n.dataset.latex+'$'})}
 function transformRich(holder){const it=document.createTreeWalker(holder,NodeFilter.SHOW_TEXT),list=[];while(it.nextNode())list.push(it.currentNode);
  for(const t of list){if(t.parentElement?.closest('pre,code,[data-formula]'))continue;let s=t.nodeValue;
   const bm=/^\s*(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])\s*$/.exec(s);
   if(bm&&t.parentElement?.matches('p,div')&&t.parentElement.childNodes.length===1){const b=document.createElement('div');b.dataset.formula='block';b.dataset.latex=(bm[1]??bm[2]).trim();b.textContent=b.dataset.latex;t.parentElement.replaceWith(b);continue}
   let f=document.createDocumentFragment(),last=0;
   for(let i=0;i<s.length;i++){if(s[i]!=='$'&&s[i]!=='\\')continue;if(i>0&&s[i-1]==='\\')continue;let m=inline(s.slice(i));if(!m)continue;f.append(s.slice(last,i));const ch=document.createElement('span');ch.dataset.formula='inline';ch.dataset.latex=m[1];ch.textContent=m[1];f.append(ch);last=i+m[0].length;i=last-1}if(last){f.append(s.slice(last));t.replaceWith(f)}
  }
 }
 // Recover links from an HTML clipboard only for a matching label, in source order.
 // Replace opaque label markers after Markdown tokenization, never interpolate a URL as Markdown syntax.
 function linkedSource(text,root){let at=0;const refs=new Map();const uid='INKLINK'+crypto.randomUUID().replaceAll('-','');
  for(const a of root.querySelectorAll('a[href]')){const name=a.textContent,url=a.getAttribute('href');if(!name?.trim()||name.includes('\n')||!/^https?:\/\//i.test(url))continue;
   const ix=text.indexOf(name,at);if(ix<0)continue;if(text.slice(ix+name.length).startsWith('](')){at=ix+name.length;continue}const k=uid+'X'+refs.size+'Z';text=text.slice(0,ix)+k+text.slice(ix+name.length);refs.set(k,{url,name,title:a.title});at=ix+k.length
  }return {text,restore:html=>{for(const [k,a] of refs){const anchor= '<a href="'+esc(a.url)+'"'+(a.title?' title="'+esc(a.title)+'"':'')+'>'+esc(a.name)+'</a>'; const h=document.createElement('template');h.innerHTML=html;const it=document.createTreeWalker(h.content,NodeFilter.SHOW_TEXT),nodes=[];while(it.nextNode())if(it.currentNode.data.includes(k))nodes.push(it.currentNode);for(const n of nodes){if(n.parentElement.closest('pre,code,a,[data-formula]'))n.replaceWith(document.createTextNode(n.data.replaceAll(k,a.name)));else{let [l,r]=n.data.split(k);const elem=document.createElement('template');elem.innerHTML=anchor;n.replaceWith(l,elem.content,r)}}html=h.innerHTML}return html}}
 }
 const shift=new WeakMap();
 function key(view,e){if(e.key==='v'||e.key==='V'){if(e.shiftKey&&(e.ctrlKey||e.metaKey))shift.set(view,performance.now());else shift.delete(view)}return false}
 function paste(view,event,slice,marked,clean,parse){
  const data=event.clipboardData;if(!data||data.files.length||view.state.selection.$from.parent.type.spec.code||view.state.storedMarks?.some(m=>m.type.spec.code)||view.state.selection.$from.marks().some(m=>m.type.spec.code))return false;
  let text=data.getData('text/plain').replace(/\r\n?/g,'\n'),html=data.getData('text/html');if(text.length>1500000||html.length>5000000)return false;
  const root=document.createElement('div');if(html)root.innerHTML=clean(html);
  if(!text&&html){const tmp=root.cloneNode(true);for(const b of tmp.querySelectorAll('br'))b.replaceWith('\n');for(const b of tmp.querySelectorAll('p,div,tr,li'))b.append('\n');text=tmp.textContent.trimEnd()}
  const forced=view.input?.shiftKey||performance.now()-(shift.get(view)??-Infinity)<900;shift.delete(view);
  if(forced){if(!text)return false;const s=view.state.schema,content=text.split('\n').map(l=>s.nodes.paragraph.create(null,l?s.text(l):null)); const doc=s.nodes.doc.create(null,content);view.dispatch(view.state.tr.replaceSelection(slice.constructor.maxOpen(doc.content)).setMeta('paste',true).setMeta('uiEvent','paste').setMeta('closeHistory$',true).scrollIntoView());event.preventDefault();return true}
  const structured=root.querySelector('table,ul,ol,pre,blockquote,li,h1,h2,h3,h4,h5,h6,[data-formula]'), pipes=/^\s*\|?[ \t]*:?-{2,}:?[ \t]*\|(?:[ \t]*:?-{2,}:?[ \t]*\|?)+\s*$/m;
  let raw;if(structured&&!pipes.test(text)){if(!pattern.test(text)&&!root.querySelector('[data-formula]'))return false;transformRich(root);raw=root.innerHTML}
  else {if(!pattern.test(text)&&!pipes.test(text))return false;const src=linkedSource(text,root);raw=src.restore(marked.parse(src.text,{async:false,gfm:true,breaks:true}))}
  const node=view.state.schema.nodeFromJSON(parse(clean(raw)));if(!node.content.size)return false;
  const open=node.firstChild.type.name==='paragraph'&&node.lastChild.type.name==='paragraph'?slice.constructor.maxOpen(node.content):new slice.constructor(node.content,0,0);
  view.dispatch(view.state.tr.replaceSelection(open).setMeta('paste',true).setMeta('uiEvent','paste').setMeta('closeHistory$',true).scrollIntoView());event.preventDefault();return true
 }
 return {install,nativeNodes,markdownRules,paste,key}
})();
