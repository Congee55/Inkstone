"""Apply only to reviewed Round 40 products. Each source anchor is unique, including its script CSP."""
from pathlib import Path
import re,hashlib,base64
here=Path(__file__).parent
def render(page,mobile):
 s=page.read_bytes().decode()
 def one(src,a,b):
  if src.count(a)!=1:raise ValueError('nonunique C41 anchor '+a[:75]+' '+str(src.count(a)))
  return src.replace(a,b)
 def digest(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
 changes=[]
 def f(m):
  old=m[2]
  if 'const InkGestures40=' not in old:return m[0]
  t=old
  def sub(a,b):
   nonlocal t
   t=one(t,a,b)
  i=t.index(' function image(ed,frame,getPos,choose){');j=t.index(' return {text,image}',i);sub(t[i:j],(here/'image41.js').read_text('utf8')+'\n')
  # Transaction callbacks are owned by the note and by this mounted instance, not by
  # whichever note happens to be current when a queued plugin callback runs.
  live,note,chg,sel=('ct','_r','LRe','URe') if mobile else ('vt','mn','D7e','k7e')
  sub(live+'&&'+live+'.destroy();let e='+note+'();', 'const old41='+live+';'+live+'=void 0;if(old41)old41.destroy();let e='+note+'();')
  sub('changed:'+chg+',selected:'+sel+',', 'changed:x=>{if(x==='+live+'&&'+note+'()?.id===e.id&&!x.isDestroyed&&x.view.dom.isConnected)'+chg+'(x)},selected:x=>{if(x==='+live+'&&'+note+'()?.id===e.id&&!x.isDestroyed&&x.view.dom.isConnected)'+sel+'(x)},')
  build,sel41,open41,nav41,after41=('cae','fe','hE','ss','Bc') if mobile else ('doe','de','Kw','Ns','_u')
  start=live+'='+build+'('+sel41+'("#editor"),e.doc,{'
  # Do not let a component construction error masquerade as vault/open failure;
  # keep the saved model, expose a local retry and let navigation remount normally.
  first=t.index(start);close=t.index('}),'+nav41+'(),'+after41+'()',first)+2
  original=t[first:close]
  sub(','+original+','+nav41+'()', ';try{'+original+'}catch(mount41){'+live+'=void 0;const host='+sel41+'("#editor"),msg=document.createElement("section"),title=document.createElement("strong"),detail=document.createElement("p"),again=document.createElement("button");msg.setAttribute("role","alert");msg.className="ink-mount-fault41";title.textContent="笔记正文未能显示";detail.textContent="已保留上次保存的正文。可以重试，或先打开其他笔记。";again.type="button";again.textContent="重新显示正文";again.onclick=()=>{if('+note+'()?.id===e.id)'+open41+'(false)};msg.append(title,detail,again);host.replaceChildren(msg);'+nav41+'();return}'+nav41+'()')
  # A fresh value object for the same note is fine; an obsolete editor is never an owner.
  a=t.index(' const compact=h=>',t.index('const InkPulse33='));b=t.index(' function save(s,ids)',a);sub(t[a:b],(here/'pulse41.js').read_text('utf8')+'\n')
  sub("t.streak=0;t.save=ts()+280;", """t.streak=0;const now=ts(),burst=t.lastSave41!=null&&now-t.lastSave41<1100;t.lastSave41=now;if(!t.save)t.firstSave41=now;t.save=Math.min(t.firstSave41+1500,now+(burst?650:160));""")
  for label in ['拖动调整行高','拖动调整列宽','拖动缩放整张表格']:
   sub(label+'，点击精确设置',label+'；双击或用键盘精确设置')
  sub("b.textContent='⠿';","b.textContent='';")
  sub("b.style.left=Math.max(3,l-24)+'px'","b.style.left=Math.max(1,l-15)+'px'")
  sub("if(menu){const a=active.getBoundingClientRect()", """{
    const w=r-l;
    Object.assign(rowB.style,{left:l+'px',top:(rr.bottom-5)+'px',width:w+'px'});rowB.hidden=rr.bottom>bottom+1;
    if(cr){const y0=Math.max(cr.top,top),y1=Math.min(cr.bottom,bottom);Object.assign(colB.style,{left:(cr.right-5)+'px',top:y0+'px',height:Math.max(0,y1-y0)+'px'});colB.hidden=cr.right<l||cr.right>r+1||y1<=y0}
    Object.assign(scaleB.style,{left:(r-5)+'px',top:(tr.bottom-5)+'px'});scaleB.hidden=tr.bottom>bottom+1;
  }if(menu){const a=active.getBoundingClientRect()""")
  sub("const c=e.target.closest?.('td,th');if(c&&host.contains(c)&&ed.isEditable)", """let c=e.target.closest?.('td,th');if(c&&e.type==='pointerdown'&&host.contains(c)){const b=c.getBoundingClientRect(),h=e.pointerType==='touch'?7:4,top=e.clientY-b.top,left=e.clientX-b.left,tt=c.closest('table');const neighbor=top>=0&&top<=h&&top<=left?document.elementFromPoint(e.clientX,b.top-h-1)?.closest('td,th'):left>=0&&left<=h?document.elementFromPoint(b.left-h-1,e.clientY)?.closest('td,th'):null;if(neighbor&&neighbor.closest('table')===tt)c=neighbor}if(c&&host.contains(c)&&ed.isEditable)""")
  sub("host.addEventListener('pointerover',hover40)", "const lock41=e=>{if(drag&&e.cancelable)e.preventDefault()};host.addEventListener('touchstart',lock41,{passive:false});host.addEventListener('touchmove',lock41,{passive:false});host.addEventListener('pointerover',hover40)")
  sub("host.removeEventListener('pointerover',hover40)","host.removeEventListener('touchstart',lock41);host.removeEventListener('touchmove',lock41);host.removeEventListener('pointerover',hover40)")
  # First press need not hover/select a cell first (touch); convert only an actual
  # border hit. Capture on the actual line control before ProseMirror starts selecting.
  sub("const fresh=row!==r||table!==t||tools.hidden;row=r;table=t;cell=c;if(fresh)layout();else request()", """const fresh=row!==r||table!==t||cell!==c||tools.hidden;row=r;table=t;cell=c;if(fresh)layout();else request();
   if(e.type==='pointerdown'&&e.isPrimary&&e.button===0){const box=c.getBoundingClientRect(),rr=r.getBoundingClientRect(),right=Math.abs(e.clientX-box.right),bottom=Math.abs(e.clientY-rr.bottom),h=e.pointerType==='touch'?7:4;const b=right<=h&&right<bottom?colB:bottom<=h&&Math.abs(box.bottom-rr.bottom)<=1?rowB:null;if(b){b.onpointerdown(e);if(drag)e.stopImmediatePropagation()}}""")
  sub('if(!d.moved){form(kind,b);return}', 'if(!d.moved)return;')
  sub("b.onclick=e=>{if(e.detail===0)form(kind,b)};", "b.textContent='';b.ondblclick=()=>form(kind,b);b.onclick=e=>{if(e.detail===0)form(kind,b)};")
  changes.append((digest(old),digest(t)));return m[1]+t+'</script>'
 s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',f,s,flags=re.S)
 assert len(changes)==1
 for a,b in changes:s=one(s,a,b)
 head,tail=s.split('</head>',1);assert '<script' not in head;s=head+'<style id="ink41">'+(here/'table41.css').read_text('utf8')+'</style></head>'+tail;page.write_bytes(s.encode())
