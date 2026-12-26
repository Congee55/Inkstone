# SPDX-License-Identifier: GPL-3.0-only
"""Reproducible exchange IA patch. Keep file actions and settings persistence native."""
import re,hashlib,base64,sys
from pathlib import Path
root=Path(sys.argv[1]);here=Path(__file__).parent
def once(s,a,b):
 if s.count(a)!=1: raise ValueError('Anchor drift: '+repr(a[:100])+': '+str(s.count(a)))
 return s.replace(a,b,1)
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(p,mobile):
 s=p.read_bytes().decode();css=(here/('mobile.css' if mobile else 'desktop.css')).read_text('utf8').strip()
 mark='<style id="ink31-exchange">'+css+'</style>'
 if mark in s:return
 if mobile:
  def rewrite(m):
   j=m[2];old=j
   if 'function mue(t,e)' in j:
    start=j.index('data-policy="history"',j.index('function mue(t,e)')); a=j.rindex('+s(',0,start);b=j.index('+(n?s(',start)
    Hist=j[a+1:b];j=j[:a]+j[b:]
    insert="""function ink31HistoryOwner(host,e){if(!host||!e)return;function mount(){const target=host.querySelector('.s28-history');if(!target||target.querySelector('.ink31-history'))return;const r=tg(),s=(_title,body)=>body,d=document.createElement('details'),title=document.createElement('summary'),i=document.createElement('div');d.className='ink31-history';title.textContent='快照策略设置';i.className='ink-archives ink31-hist-fields';i.innerHTML=HIST;d.append(title,i);target.append(d);wFe(i,e,false)}host.addEventListener('ink31-history-ready',mount);mount()}""".replace('HIST',Hist)
    j=once(j,'function mue(t,e)',insert+'function mue(t,e)')
    j=once(j,'r==="sync"&&t.sync(fe("#sync-settings-panel",c))','r==="sync"&&(ink31HistoryOwner(fe("#sync-settings-panel",c),t.archive),t.sync(fe("#sync-settings-panel",c)))')
    j=once(j,'a=r?[...hm,...due]:hm,o=new Map','a=(r?[...hm,...due]:hm).filter(k=>i(k)),o=new Map')
    j=once(j,'hm.forEach(h),n("[data-policy=history]").disabled=!1,!!r','n("[data-policy=history]")&&(hm.forEach(h),n("[data-policy=history]").disabled=!1),!!r')
    # Preserve real directory action when supported; show an explained inert slot when not.
    x=j.index('+(typeof window.showDirectoryPicker=="function"?tl("write-dir"')
    y=j.index(':"")',x);j=j[:y]+""":'<fieldset disabled class="ink31-dir-unavailable"><button type="button" disabled aria-describedby="ink31-dir-limit">导出到文件夹</button></fieldset>')"""+j[y+4:]
    j=once(j,'t.append(i);let o=I=>fe(I,i)',"""t.append(i);const md31=i.querySelector('[data-archive="markdown"]')?.parentElement;if(md31){md31.classList.add('ink31-md-grid');if(typeof window.showDirectoryPicker!=="function"){const hint=document.createElement('p');hint.id='ink31-dir-limit';hint.className='subtle';hint.textContent='此系统不支持直接写入所选文件夹，可导出目录 ZIP 后解压。';md31.after(hint)}}let o=I=>fe(I,i)""")
   if 'root.prepend(box);view={renderDash:paintDash' in j:
    j=once(j,'root.prepend(box);view={renderDash:paintDash',"root.prepend(box);root.dispatchEvent(new Event('ink31-history-ready',{bubbles:true}));view={renderDash:paintDash")
   if j!=old: hashes[h(old)]=h(j)
   return m[1]+j+m[3]
  hashes={};s=re.sub(r'(<script\b[^>]*>)([\s\S]*?)(</script>)',rewrite,s)
  assert len(hashes) in (1,2) and 'function ink31HistoryOwner' in s and 'ink31-history-ready' in s,hashes
  for a,b in hashes.items():s=once(s,a,b)
 s=s.replace('</head>',mark+'\n</head>',1);p.write_bytes(s.encode());print(p,hashlib.sha256(p.read_bytes()).hexdigest())
patch(root/'windows/dist/index.html',False);patch(root/'android/android-shell/app/src/main/assets/index.html',True)



