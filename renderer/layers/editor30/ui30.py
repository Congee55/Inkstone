# SPDX-License-Identifier: GPL-3.0-only
"""Reproducible C30 desktop-only IA overlay; retain the original native owners."""
import argparse,base64,hashlib,re
from pathlib import Path
H=lambda s:base64.b64encode(hashlib.sha256(s.encode('utf8')).digest()).decode('ascii')
def once(s,a,b):
 if s.count(a)!=1: raise ValueError('expected one '+repr(a[:85])+': '+str(s.count(a)))
 return s.replace(a,b,1)
def main(root):
 p=root/'windows/dist/index.html';s=p.read_bytes().decode('utf8');here=Path(__file__).parent
 js=(here/'ui30.js').read_text('utf8');css=(here/'ui30.css').read_text('utf8')
 if '<style id="ink-ui30">' in s:
  if js.strip() not in s or css.strip() not in s: raise Exception('existing C30 overlay differs; use pristine C29 HTML')
  print('UI30 already applied');return
 pat=r'(<script\b[^>]*>)([\s\S]*?)(</script>)'
 hashes={};found=False
 def sub(m):
  nonlocal found
  j=m[2]
  if 'const InkSyncUI29=' not in j:return m[0]
  found=True
  j=once(j,'const InkSyncUI29=',js+'\nconst InkSyncUI29=')
  j=once(j,'board:x=>InkSyncUI29.board(x,y=>InkSync28.board(y,board))','board:x=>InkUI30.board(x,z=>InkSyncUI29.board(z,y=>InkSync28.board(y,board)))')
  j=once(j,'durable28:Xl,providers28:', 'c30:{bg:U9,bgInfo:Yw,start:N9,stop:M9,durableInfo:Wd,getState:()=>Y?.durableEntry===Xl?Y.durableState:null},durable28:Xl,providers28:')
  j=once(j,'const entry={at:v.at,title:','const entry={note:n.id,library:api.vault(),at:v.at,title:')
  j=once(j,"const li=el('li');li.append(el('time','',new Date(v.at).toLocaleString()),el('span','',v.title));items.append(li)","items.append(InkUI30.recent(x,v))")
  b=j.index('function Bhe(t,e)');m1=j.index('data-policy="history"',b);h=j.rindex('+s(',b,m1);m2=j.index('data-policy="backup"',m1);k=j.rindex('+(n?s(',m1,m2);end=j.index("+'<div role=\"status\"",m2)
  hist,bak=j[h+1:k],j[k+1:end];j=j[:h]+j[end:]
  fn="""function U30policy(t,e,which){const r=N0(),n=BV(),s=(title,html)=>html,i=document.createElement("div");i.className="ink-archives u30-policy";if(which==="backup"&&!n){i.textContent="当前运行环境无法读取本机备份设置。";t.append(i);return}i.innerHTML=which==="history"?HIST:BAK;t.append(i);const v=e.meta().vaultId,p=h6e(i,e,which==="backup"),b=i.querySelector('[data-archive=choose]');if(b)b.onclick=async ev=>{if(!ev.isTrusted||b.disabled)return;b.disabled=true;try{const d=await nf("choose");if(d&&i.isConnected&&v===e.meta().vaultId)await p(d)}catch(err){const q=i.querySelector('[data-policy-state=backup]');if(q)q.textContent=Nk(err)}finally{b.disabled=false}}}""".replace('HIST',hist).replace('BAK',bak)
  j=once(j,'function Bhe(t,e)',fn+'function Bhe(t,e)')
  j=once(j,'let c=h6e(i,e,n),u=!1','let u=!1')
  j=once(j,'if(I==="choose"){let C=await nf("choose");C&&await c(C)}','')
  j=once(j,'a=r?[...JI,...mhe]:JI,o=new Map','a=(r?[...JI,...mhe]:JI).filter(v=>i(v)),o=new Map')
  j=once(j,'JI.forEach(h),n("[data-policy=history]").disabled=!1,!!r','n("[data-policy=history]")&&(JI.forEach(h),n("[data-policy=history]").disabled=!1),!!r')
  j=once(j,'Bhe(de("#prefs-panel",c),t.archive);','(Bhe(de("#prefs-panel",c),t.archive),InkUI30.importLayout(de("#prefs-panel",c)));')
  a='t.sync(de("#sync-settings-panel",c),r==="local-versions"?"git":"")'
  j=once(j,a,'('+a+',r==="sync"&&InkUI30.policyAttach(c,t.archive,U30policy))')
  hashes[H(m[2])]=H(j);return m[1]+j+m[3]
 s=re.sub(pat,sub,s)
 if not found:raise ValueError('C29 missing')
 for old,new in hashes.items():s=once(s,"'sha256-"+old+"'","'sha256-"+new+"'")
 s=s.replace('</head>','<style id="ink-ui30">'+css+'</style>\n</head>',1)
 p.write_bytes(s.encode('utf8'));print('Desktop UI30',hashlib.sha256(p.read_bytes()).hexdigest())
if __name__=='__main__':
 ap=argparse.ArgumentParser();ap.add_argument('--root',type=Path,default=Path('.'));main(ap.parse_args().root)
