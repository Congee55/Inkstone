"""C28 editor overlay. Run C27 build and sync27.py beforehand. No network."""
from pathlib import Path
import re,hashlib,base64
root=Path(__file__).resolve().parent.parent;here=root/'editor28'
def sha(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def run(mobile):
 path=root/('android/android-shell/app/src/main/assets/index.html' if mobile else 'windows/dist/index.html');doc=path.read_bytes().decode()
 if '<style id="ink-c28-edit">' in doc:return
 m=re.search('<script>(.*?)</script>',doc,re.S);s=old=m[1]
 def change(a,b):
  nonlocal s
  if s.count(a)!=1:raise RuntimeError((a[:160],s.count(a)))
  s=s.replace(a,b,1)
 a=s.index('  addNodeView(){return ({node,editor,getPos})=>{',s.index('function nativeNodes(Node)'));b=s.index('\n }))}',a)
 change(s[a:b], '  addNodeView(){return spec=>Ink28.mathView(spec,block)}')
 change('...Ink27.nativeNodes(','Ink28.geometry('+('gr,jxe,Wxe' if mobile else 'jr,Hbe,Lbe')+'),...Ink27.nativeNodes(')
 base='ibe' if mobile else 'jbe';change('View:'+base+',lastColumnResizable','View:Ink28.tableView('+base+'),lastColumnResizable')
 change('data-cell-background data-formula data-latex".split','data-cell-background data-formula data-latex data-ink-row-height data-ink-scale".split')
 change("  addNodeView(){return spec=>Ink28.mathView(spec,block)}", "  renderText({node}){return Ink28.latexText(node)},addNodeView(){return spec=>Ink28.mathView(spec,block)}")
 change('t.someProp("clipboardTextSerializer",f=>f(e,t))||e.content.textBetween','t.someProp("clipboardTextSerializer",f=>f(e,t))||Ink28.copyText(e)||e.content.textBetween')
 # Pointer displacement is in screen pixels, ProseMirror column widths in unscaled layout pixels.
 change('setDragging:{startX:e.clientX,startWidth:A}','setDragging:{startX:e.clientX,startWidth:A,ink28Zoom:(Number(e.target.closest?.("table")?.dataset.inkScale)||100)/100}')
 change('let n=e.clientX-t.startX;return Math.max(r,t.startWidth+n)','let n=(e.clientX-t.startX)/(t.ink28Zoom||1);return Math.max(r,Math.round(t.startWidth+n))')
 # Honour Ctrl+Shift+V before the retained same-window shortcut can claim the paste.
 change('if('+('yZ' if mobile else 'bee')+'(n,i,s))return!0;', 'if(!Ink27.forcePlain(n)&&'+('yZ' if mobile else 'bee')+'(n,i,s))return!0;')
 change('return {install,nativeNodes,markdownRules,paste,key}', 'return {install,nativeNodes,markdownRules,paste,key,forcePlain:v=>v.input?.shiftKey||performance.now()-(shift.get(v)??-Infinity)<900}')
 # GFM has no row-height/table-scale fields. Customized tables use sanitized raw HTML
 # with standard table/inline math nodes so Markdown import can reproduce sizes precisely.
 change("td.addRule('inkFormula',{", """td.addRule('inkSizedTable',{filter:n=>n.nodeName==='TABLE'&&(n.hasAttribute('data-ink-scale')||n.querySelector('tr[data-ink-row-height]')),replacement:(_,n)=>'\\n\\n'+n.outerHTML+'\\n\\n'});td.addRule('inkFormula',{""")
 from android_geometry import fix_editor, CSS
 editor_source=(here/'editor.js').read_text()
 s=(fix_editor(editor_source) if mobile else editor_source)+'\n;'+s
 assert doc.count(sha(old))==1
 doc=(doc[:m.start(1)]+s+doc[m.end(1):]).replace(sha(old),sha(s),1)
 css=(here/'polish.css').read_text()+(CSS if mobile else '');doc=doc.replace('</head>','<style id="ink-c28-edit">'+css+'</style></head>',1)
 for m in re.finditer(r'<script(?: [^>]*)?>(.*?)</script>',doc,re.S): assert sha(m[1]) in doc
 path.write_bytes(doc.encode());print(path,len(doc.encode()),hashlib.sha256(doc.encode()).hexdigest())
if __name__=='__main__':run(False);run(True)
