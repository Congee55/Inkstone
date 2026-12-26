"""Android System WebView: avoid CSS zoom coordinates, reserve transformed box.
Keep serialization, base table map, handle math, Windows CSS zoom unchanged."""
def fix_editor(js):
 def sub(a,b):
  nonlocal js
  assert js.count(a)==1,(a[:90],js.count(a))
  js=js.replace(a,b)
 a=js.index('function tableView(Base)');b=js.index('function geometry(',a)
 js=js[:a]+'''function tableView(Base){return class extends Base{
 constructor(...args){super(...args);this.stage=document.createElement('div');this.stage.className='ink28-touch-stage';this.table.before(this.stage);this.stage.append(this.table);this.geometry(args[0]);this.ink28observer=new ResizeObserver(()=>this.measure());this.ink28observer.observe(this.dom);this.ink28observer.observe(this.table)}
 update(n){if(!super.update(n))return false;this.geometry(n);return true}
 measure(){if(!this.stage)return;const w=this.dom.clientWidth,t=this.table,stage=this.stage,s=Number(t.dataset.inkScale||100)/100;if(w>0&&t.style.getPropertyValue('--ink28-base-width')!==w+'px')t.style.setProperty('--ink28-base-width',w+'px');
 if(s!==1){const sw=Math.ceil(t.offsetWidth*s)+'px',sh=Math.ceil(t.offsetHeight*s)+'px';if(stage.style.width!==sw)stage.style.width=sw;if(stage.style.height!==sh)stage.style.height=sh}}
 geometry(n){const pct=dataNum(n.attrs.tableScale,50,200)||100;const t=this.table,st=this.stage;t.dataset.inkScale=pct;t.classList.toggle('ink28-auto-width',!t.style.width);this.dom.classList.toggle('ink28-sized-table',pct!==100);if(pct===100){st.style.cssText='display:contents';t.style.removeProperty('transform');t.style.removeProperty('transform-origin');t.style.removeProperty('position');t.style.removeProperty('left');t.style.removeProperty('top')}else{st.style.display='block';st.style.position='relative';t.style.position='absolute';t.style.left='0';t.style.top='0';t.style.transformOrigin='top left';t.style.transform='scale('+(pct/100)+')'}this.measure()}
 ignoreMutation(m){if(this.stage&&m.target===this.stage&&m.type==='attributes')return true;return super.ignoreMutation(m)}
 destroy(){this.ink28observer?.disconnect();if(super.destroy)super.destroy()}
 }}
'''+js[b:]
 sub('editor=host.getBoundingClientRect(),w=innerWidth,h=innerHeight;','editor=host.getBoundingClientRect(),ox=vp?.offsetLeft||0,oy=vp?.offsetTop||0,w=ox+(vp?.width||innerWidth),h=oy+(vp?.height||innerHeight);')
 sub('const l=Math.max(8,tr.left,clip.left,editor.left),r=', 'const l=Math.max(ox+8,tr.left,clip.left,editor.left),r=')
 sub('top=Math.max(8,clip.top)','top=Math.max(oy+8,clip.top)')
 sub('menu.style.left=clamp(a.left-10,8,w-m.width-8)','menu.style.left=clamp(a.left-10,ox+8,Math.max(ox+8,w-m.width-8))')
 sub('a.top-m.height-5,7,h-m.height-7)', 'a.top-m.height-5,oy+7,Math.max(oy+7,h-m.height-7))')
 sub('v.focus({preventScroll:true});v.select()}','if(!matchMedia("(pointer:coarse)").matches){v.focus({preventScroll:true});v.select()}}')
 # Fixed width for auto columns must be based on the viewport, not the stage whose size is already scaled.
 return js
CSS='.ProseMirror .ink28-touch-stage table.ink28-auto-width:not([data-ink-scale="100"]){width:var(--ink28-base-width)!important}.ProseMirror .ink28-touch-stage{flex-shrink:0}'
