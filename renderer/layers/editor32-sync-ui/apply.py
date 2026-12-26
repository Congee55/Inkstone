# SPDX-License-Identifier: GPL-3.0-only
"""Apply after C31 / C32 engine patches; retains originals' action identities, reseals CSP."""
from pathlib import Path
import re,base64,hashlib,sys
H=Path(__file__).resolve().parent
body=(H/'body.js').read_text('utf8').replace("run.disabled=!freeRun(s,sess)||checking;","const disabled32=!freeRun(s,sess)||checking;if(run.disabled!==disabled32)run.disabled=disabled32;")
css=(H/'style.css').read_text('utf8').replace(':not(.selected)',':not(.selected):not(.u30-qactive)')
def hashsrc(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
def apply(p):
 doc=p.read_bytes().decode(); style="<style id=\"ink-sync32-status\">"+css+"</style>"
 if style in doc:return
 orig=doc
 patches=0
 for m in list(re.finditer(r'<script[^>]*>(.*?)</script>',orig,re.S)):
  old=s=m[1]
  def rep(a,b,required=True):
   nonlocal s
   if required and s.count(a)!=1:raise ValueError((p.name,a[:100],s.count(a)))
   s=s.replace(a,b)
  if 'const InkConnected31=' in s:
   ix=s.index(' function draw(){if(disposed)return;const s=current()',s.index('const InkConnected31='))
   end=s.index(' // C28 mutates',ix)
   s=s[:ix]+body+'\n'+s[end:]
   rep("disposed=true;mo.disconnect();layoutObserver.disconnect();dispose()","disposed=true;clearSlow();mo.disconnect();layoutObserver.disconnect();dispose()")
   rep("await deadline31(x.refresh31,155000)","await x.refresh31()")
   rep("await deadline31(repair,155000)","await repair()")
   # Top manual sync is owned (disabled, announced, fenced, timeout) by the sync controller, not by the general async feedback.
   desktop='windows/dist/' in p.as_posix()
   if desktop:
    rep("ft.onclick=async Kt=>{if(Kt.isTrusted)try{await InkAsync31.run(ft,ut);if(Y?.run===ft&&controller31.model().consistent)InkAsync31.toast('已完成核对');","ft.onclick=async Kt=>{if(ft.disabled||!Kt.isTrusted)return;try{if(Y?.run===ft){await ut();return}await InkAsync31.run(ft,ut);")
   else:
    rep("b.onclick=async e=>{if(!e.isTrusted)return;try{await InkAsync31.run(b,fn);if(view?.run===b&&controller31.model().consistent)InkAsync31.toast('已完成核对');","b.onclick=async e=>{if(b.disabled||!e.isTrusted)return;try{if(view?.run===b){await fn();return}await InkAsync31.run(b,fn);")
   patches+=1
  if 'const InkAsync31=' in s:
   rep("if(bar)bar.textContent='后台操作已返回。请核对最新状态。'","if(bar)bar.remove()")
   rep("if(!b?.parentElement)return;const parent=b.parentElement;let t=parent.nextElementSibling;","if(!b?.parentElement||b.matches('.c31-check'))return;const parent=b.parentElement;let t=parent.nextElementSibling;")
   rep("const root=opt.root||b.parentElement;","const root=b.closest('.s27-state.c31-live')?.parentElement||opt.root||b.parentElement;")
   rep("p.firstChild.nodeValue=(n>=0?w.label.slice(0,n+3):'')+msg+' '","p.firstChild.nodeValue=(n>=0?w.label.slice(0,n):w.label.replace(/(?:等待|正在)?(?:确认|取消)删除[。.…]*/g,'').trim()||'待核对记录')+(t.state==='queued'?' · 已排队':'')+' '")
   rep("mark(b,msg);else cause(b,'本项其他操作正在执行')","mark(b,({'确认删除':'删除中…','取消删除':'恢复中…'}[t.label]||zh(t.label)));else cause(b,'本项其他操作正在执行')")
   patches+=1
  if 'const InkSession31=' in s:
   # Outer bounded *reads* allow slow remote; native independently bounds IO. No timed-out write is replayed.
   rep("bounded(a.call(s,'scan'),30000)","bounded(a.call(s,'scan'),130000)",False)
   rep("==='scan'?35000:","==='scan'?130000:",False)
   rep("const until=Date.now()+35000","const until=Date.now()+130000",False)
  if s!=old:
   if doc.count(hashsrc(old))!=1 or doc.count(old)!=1:raise ValueError('unexpected CSP/script cardinality')
   doc=doc.replace(old,s,1).replace(hashsrc(old),hashsrc(s),1)
 assert patches==2,patches
 p.write_bytes(doc.replace('</head>',style+'\n</head>',1).encode())
if __name__=='__main__':
 root=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else H.parent
 for n in ['windows/dist/index.html','android/android-shell/app/src/main/assets/index.html']:apply(root/n)
