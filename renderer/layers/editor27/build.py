"""Build C27 from the pinned C26 release renderers; no access to the user's vault.
App patches are fail-closed: do not try to apply to a different minifier or app.
"""
from pathlib import Path
import re,base64,hashlib,gzip
here=Path(__file__).resolve().parent;root=here.parent
def sha(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def data(f):return f.read_text(encoding='utf8')
def build(mobile):
 f=root/('android/android-shell/app/src/main/assets/index.html' if mobile else 'windows/dist/index.html')
 base=here/('base-android.html.gz' if mobile else 'base-windows.html.gz')
 s0=gzip.decompress(base.read_bytes()).decode('utf8')
 match=re.search(r'<script>(.*?)</script>',s0,re.S);old=match[1];s=old
 def edit(a,b):
  nonlocal s
  if s.count(a)!=1:raise ValueError((a[:115],s.count(a)))
  s=s.replace(a,b,1)
 node,arr,starter,md,td,clean,parse,clip,paste,cut=('Yr','dG','xte','Ur','zA','Jd','mo','A5','yZ','') if mobile else ('Rn','NG','kre','En','wc','Q0','LA','SD','bee','')
 edit(arr+'=['+starter+'.configure({heading:',arr+'=[...Ink27.nativeNodes('+node+'),'+starter+'.configure({heading:')
 edit(td+'.addRule("scripts",','Ink27.install('+md+');Ink27.markdownRules('+td+');'+td+'.addRule("scripts",')
 edit('data-cell-background".split(" ")','data-cell-background data-formula data-latex".split(" ")')
 edit('handleDOMEvents:{copy:'+clip,'handleDOMEvents:{keydown:Ink27.key,copy:'+clip)
 a='handlePaste(n,i,s){if('+paste+'(n,i,s))return!0;'
 edit(a,a+'if(Ink27.paste(n,i,s,'+md+','+clean+','+parse+'))return true;')
 # Align clipboard-toolbar native bridge paste with the real editor-handler. Plain menu bypasses smart conversion.
 helper='function InkPaste27(ed,html,text,plain){const v=ed.view,d=new DataTransfer();if(html&&!plain)d.setData("text/html",html);if(text)d.setData("text/plain",text);if(plain)Ink27.key(v,{key:"v",shiftKey:true,ctrlKey:true});return !v.dom.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:d}))};'
 for arg in ['a.text','l','s']:edit('t.view.pasteText('+arg+')','InkPaste27(t,"",'+arg+',e)')
 edit('t.view.pasteHTML(a.html)','InkPaste27(t,a.html,a.text||"",false)')
 edit('t.view.pasteHTML(l)','InkPaste27(t,l,"",false)')
 # Settings directory only. Retain the share action in note menus and existing trusted native bridge.
 s,n=re.subn(r',\["share-entry","[^"]+","Globe","[^"]+"\]','',s);assert n==1
 if mobile:
  edit('Qs("prepare","准备发布","Globe"','Qs("prepare","预览并发布","Globe"')
  edit('function te(z){','function te(z,openPreview=false){')
  edit('),w("review",()=>{',');function inkReview27(){')
  edit('fe("textarea",h("confirm")).value=j})}','fe("textarea",h("confirm")).value=j}w("review",inkReview27);if(openPreview)inkReview27()}')
  edit('te(z.item),h("remote").scrollIntoView({block:"start"}),h("review")?.focus({preventScroll:!0})','te(z.item,true)')
 else:
  edit('function M(R){let L=ue().server','function M(R,openPreview=false){let L=ue().server')
  edit('),P("review",()=>{',');function inkReview27(){')
  edit('de("textarea",f("confirm")).value=O})}','de("textarea",f("confirm")).value=O}P("review",inkReview27);if(openPreview)inkReview27()}')
  edit('P("connect",async()=>{Z();let R=await j({action:"status"});q(""),M(R.item)})','Ink27Share(f("online"));P("prepare",async()=>{Z();let R=await j({action:"status"});q(""),M(R.item,true)}),P("connect",async()=>{Z();let R=await j({action:"status"});q(""),M(R.item)})')
  edit("""'<div class="share-actions">'+Xs("connect",""","""Xs("prepare","发布并生成公开链接","Globe","primary")+'<div class="share-actions">'+Xs("connect",""")
  s=s.replace(r'\u5BC6\u7801\u548C\u4EE4\u724C\u4EC5\u4FDD\u5B58\u4E8E\u672C\u673A','仅加密保存于本机')
 # scope standalone module within app script's signed bytes (no eval, API hook, clipboard grant or CSP relaxation).
 lib=data(here/'katex/dist/katex.min.js').strip().split('//# sourceMappingURL=')[0]
 s=lib+'\n;'+data(here/'editor.js')+'\n;'+data(here/'ui.js')+'\n;'+helper+'\n;'+s
 s=re.sub(r'</script',lambda m:r'<\/script',s,flags=re.I)
 assert s0.count(sha(old))==1
 document=(s0[:match.start(1)]+s+s0[match.end(1):]).replace(sha(old),sha(s),1)
 if mobile:
  match=re.search(r'<script id="ink-mobile-js">(.*?)</script>',document,re.S)
  old=match[1]; ss=old.replace("'files','sync','share-entry','network'","'files','sync','network'");assert ss!=old
  document=(document[:match.start(1)]+ss+document[match.end(1):]).replace(sha(old),sha(ss),1)
 css=data(here/'katex/dist/katex.min.css')
 def font(m):
  p=here/'katex/dist'/m[1];return 'src:url(data:font/woff2;base64,'+base64.b64encode(p.read_bytes()).decode()+') format("woff2")'
 css,n=re.subn(r'src:url\((fonts/[^)]+\.woff2)\)[^}]+',font,css);assert n>=18
 css=css.split('/*# sourceMappingURL=')[0]+data(here/'polish.css')
 document=document.replace('</head>','<style id="ink-c27">'+css+'</style></head>',1)
 f.write_bytes(document.encode());print(f.name, mobile,len(document),hashlib.sha256(document.encode()).hexdigest())
if __name__=='__main__':build(False);build(True)

