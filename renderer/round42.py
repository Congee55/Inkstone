"""Transform only the previously pinned C41 script; preserve its CSP and the original file's text."""
import re,hashlib,base64
from pathlib import Path
here=Path(__file__).parent
def render(page,mobile):
 def one(s,a,b):
  if s.count(a)!=1:raise ValueError('nonunique C42 anchor '+str(s.count(a))+': '+a[:72])
  return s.replace(a,b)
 def csp(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
 s=page.read_bytes().decode();changed=[]
 def patch(m):
  j=m[2];old=j
  if 'const InkGestures40=' not in j:return m[0]
  def sub(a,b):
   nonlocal j
   j=one(j,a,b)
  # A default sentinel remains a sentinel. Never rewrite stored user customizations.
  sub('r==="default"?".61em":r+"px"','r==="default"?"6px":r+"px"')
  sub('if(!t)return"";if(t==="ShieldBolt")','if(!t)return"";if(t==="AlignJustify")return `<svg xmlns="http://www.w3.org/2000/svg" width="${e}" height="${e}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M3 5h18M3 10h18M3 15h18M3 20h18"/></svg>`;if(t==="ShieldBolt")')
  sub(r'e==="default"?"\u968F\u5B57\u53F7"','e==="default"?(t==="paragraphGap"?"默认 · 6 px":"默认")')
  for token,description in [('paragraphGap','["paragraphGap","段后间距","正文段末到下一段的像素间距；默认 6 px。"]'),('bodyAlign','["bodyAlign","正文对齐","两端对齐仅拉齐自动换行的非末行；末行和手动换行自然收尾。"]')]:
   match=re.search(r'\["'+token+r'","[^"]+","[^"]+"\]',j);assert match;sub(match[0],description)
  row='Pt' if mobile else 'Cr'
  a=j.index(' function alignMenu(ed){');b=j.index(' function align(ed,v)',a)
  sub(j[a:b],''' function alignMenu(ed,row42){const nodes=[...blocks(ed).values()];return [...horizontal,'auto'].map((v,i)=>{
   const label=['左对齐','居中','右对齐','两端对齐','跟随笔记库'][i],on=nodes.length>0&&nodes.every(n=>(n.attrs.proseAlign||'auto')===v);
   return ROW('editor-prose-set',label,['AlignLeft','AlignCenter','AlignRight','AlignJustify','NotebookPen'][i],
    'role="menuitemradio" aria-checked="'+on+'" data-align="'+v+'"'+(v==='justify'?' title="自动换行的非末行两端对齐；末行自然收尾"':'')+(nodes.length?'':' disabled')).replace('</button>','<i aria-hidden="true" class="ink-align-check42">'+(on?'✓':'')+'</i></button>')}).join('')}
'''.replace('ROW(','row42('))
  for arg in re.findall(r'InkEditor40\.alignMenu\((\w+)\)',j):
   sub('InkEditor40.alignMenu('+arg+')','InkEditor40.alignMenu('+arg+','+row+')')
  sub('return {attr,vertical,horizontal,alignMenu,align,','return {attr,vertical,horizontal,canAlign:ed=>blocks(ed).size>0,alignMenu,align,')
  sub('n==="text"?a("editor-prose-align"','n==="text"&&InkEditor40.canAlign(t)?a("editor-prose-align"')
  # A selection ending exactly at the beginning of the next paragraph excludes it.
  sub('if(node.type.spec.tableRole)return false;usable(node,pos)','if(node.type.spec.tableRole)return false;if($to.depth&&$to.parentOffset===0&&pos===$to.before())return false;usable(node,pos)')
  # Only the editor's menu can flip to its left. Keep the tree menu entirely untouched.
  sub('d,8,m-p)+"px"','d,8,e==="editor-submenu"?m:m-p)+"px"')
  # Resolve 'follow library' only in the detached output; keep the synced note portable.
  sub('const InkEditor40=',(here/'export42.js').read_text('utf8')+'\nconst InkEditor40=')
  converter='aDe' if mobile else 'zDe'
  sub('n.append('+converter+'(e)),r)for(let i of n.querySelectorAll("details")','n.append(inkExport42('+converter+'(e),document.documentElement.dataset.bodyAlign)),r)for(let i of n.querySelectorAll("details")')
  a=j.index(' function save(s,ids){');b=j.index(' function take(s,why)',a)
  sub(j[a:b],(here/'schedule42.js').read_text('utf8')+'\n')
  changed.append((csp(old),csp(j)));return m[1]+j+'</script>'
 s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',patch,s,flags=re.S)
 assert len(changed)==1
 for a,b in changed:s=one(s,a,b)
 head,tail=s.split('</head>',1);assert '<script' not in head and 'id="ink42"' not in head
 s=head+'<style id="ink42">'+(here/'prose42.css').read_text('utf8')+'</style></head>'+tail;page.write_bytes(s.encode())
