# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import sys,hashlib,base64,re
HERE=Path(__file__).resolve().parent
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def once(s,a,b):
 if s.count(a)!=1: raise ValueError(('anchor',a[:90],s.count(a)))
 return s.replace(a,b,1)
def span(s,a,b,new):
 if s.count(a)!=1 or s.count(b)!=1:raise ValueError(('span',a,b,s.count(a),s.count(b)))
 i=s.index(a);j=s.index(b,i);return s[:i]+new+s[j:]
def apply(p):
 desktop='windows/dist/' in p.as_posix()
 doc=p.read_bytes().decode()
 if 'id="ink-cloud33"' in doc:return
 css=(HERE/'cloud33.css').read_text('utf-8-sig'); js=(HERE/'cloud33.js').read_text('utf-8-sig')
 orig=doc; cs=0; ch=0
 for m in re.finditer(r'<script[^>]*>(.*?)</script>',orig,re.S):
  s=old=m[1]
  if "const groups=[['推荐与通用'" in s:
   s=once(s,"['推荐与通用',['webdav','hub','s3']]","['推荐与通用',['hub','webdav','s3']]")
   s=once(s,"if(id==='hub')b.append(el('small','s27-tag','推荐'));","if(id==='hub')b.append(el('small','s27-tag','推荐'));else if(id==='webdav'||id==='s3')b.append(el('small','c33-desc',id==='webdav'?'坚果云 / InfiniCLOUD / 自建':'兼容对象存储'));")
   ch+=1
  if 'const InkSession31=' in s:
   s=once(s,'const InkSession31=',js+'\nconst InkSession31=')
   if desktop:
    s=span(s,'ee=()=>{let V=T;',';function oe(){le?.remove()',"""ee=()=>syncCloudModel33().label;function syncCloudModel33(){const m=controller31.model();return InkCloud33.state(T,m,K,G,fe,x,U[T?.cfg.Provider])}""")
    s=once(s,'let De=ee();$.lastChild.textContent=De,','let De=ee();$.dataset.quiet33=String(!!T?.quiet33);$.lastChild.textContent=De,')
    s=span(s,'function be(){oe(),le=Ke("section")','function ve(){if(!le||!$)return;',"""function be(){oe();le=Ke('section');le.setAttribute('role','dialog');le.setAttribute('aria-label','当前同步状态');le.className='ink-unified-cloud-detail cloud33';le.draw33=InkCloud33.make(le,async cmd=>{try{if(cmd==='hold'||cmd==='resume')await ae(cmd==='hold');else if(T&&!T.userHold)await controller31.run()}catch(e){We(e.message)}finally{pe()}},oe);document.body.append(le);$.setAttribute('aria-expanded','true');Ne();ve()}""")
    s=span(s,'function Ne(){let V=le?.parts;', 'document.addEventListener("pointerdown",V=>{le',"""function Ne(){le?.draw33?.(syncCloudModel33())}""")
    s=once(s,'V.heldMedia=new Set,V.heldUploads=', 'V.cloudScan33=true,V.cloudMedia33=false,V.partTotal=0,V.partDone=0,V.textTotal=0,V.textDone=0,V.heldMedia=new Set,V.heldUploads=')
    s=once(s,'V.partTotal=rt.Parts.length,V.partDone=Mt,','V.cloudMedia33=true,V.partTotal=rt.Parts.length,V.partDone=Mt,')
    s=once(s,'V.budget-=rt.length,We(', 'V.budget-=rt.length,V.cloudMedia33=true,V.partTotal=Le.Parts.length,V.partDone=Le.Parts.reduce((n,p)=>n+Number(V.checks.has(p.sha256)),0),We(')
    s=once(s,r'V.checks.add(rt.sha256),We("\u6B63\u5728\u4E0A',r'V.checks.add(rt.sha256),V.cloudMedia33=true,V.partTotal=Le.Parts.length,V.partDone=Et,We("\u6B63\u5728\u4E0A')
   else:
    s=span(s,'const statusFor=()=>{',' function dismissCloud(){',"""const syncCloudModel33=()=>InkCloud33.state(session,controller31.model(),busy,rememberedHold,holdPending,holdError,providerNames[session?.cfg.Provider]);
 const statusFor=()=>syncCloudModel33().label;
""")
    s=once(s,'!s&&!rememberedHold&&!window.InkLocalBackup30?.hasWarning()', '!s&&!rememberedHold')
    s=once(s,"const label=statusFor()+(window.InkLocalBackup30?.hasWarning()?' · 备份需处理':'');","const label=statusFor();badge.dataset.quiet33=String(!!s?.quiet33);")
    s=span(s,"function openCloud(){\n  dismissCloud();cloudSheet=", "function placeCloud(){","""function openCloud(){dismissCloud();cloudSheet=el('section');cloudSheet.className='ink-unified-cloud-detail cloud33';cloudSheet.setAttribute('role','dialog');cloudSheet.setAttribute('aria-label','当前同步状态');cloudSheet.draw33=InkCloud33.make(cloudSheet,async cmd=>{try{if(cmd==='hold'||cmd==='resume')await holdSync(cmd==='hold');else if(session&&!session.userHold)await controller31.run()}catch(e){report(e.message)}finally{cloudPaint()}},dismissCloud);document.body.append(cloudSheet);badge.setAttribute('aria-expanded','true');cloudUpdate();placeCloud()}
 """)
    s=span(s,'function cloudUpdate(){\n  const p=cloudSheet?.parts;', "document.addEventListener('pointerdown',e=>{if(cloudSheet", """function cloudUpdate(){cloudSheet?.draw33?.(syncCloudModel33())}
 """)
    s=once(s,'s.heldMedia=new Set();s.heldUploads=', 's.cloudScan33=true;s.cloudMedia33=false;s.partTotal=0;s.partDone=0;s.textTotal=0;s.textDone=0;s.heldMedia=new Set();s.heldUploads=')
    s=once(s,'s.partTotal=f.Parts.length;s.partDone=partNo','s.cloudMedia33=true;s.partTotal=f.Parts.length;s.partDone=partNo')
    s=once(s,"s.budget-=selected.length\n     report(", "s.budget-=selected.length;s.cloudMedia33=true;s.partTotal=f.Parts.length;s.partDone=f.Parts.reduce((n,p)=>n+Number(s.checks.has(p.sha256)),0)\n     report(")
    s=once(s,"s.checks.add(part.sha256)\n    report('正在上传原件", "s.checks.add(part.sha256);s.cloudMedia33=true;s.partTotal=f.Parts.length;s.partDone=i\n    report('正在上传原件")
   cs+=1
  if "const cloud=document.querySelector('.ink-unified-cloud-detail');if(cloud)" in s:
   # Android backup alerts remain their own *sibling* in the footer; never add detail/logs to the sync UI.
   s=once(s,"const cloud=document.querySelector('.ink-unified-cloud-detail');if(cloud){let node=cloud.querySelector('.ink-backup-alert30');","""const bar=document.querySelector('#status-bar');if(!bar)return;let cloud=bar.querySelector('.ink-bk33');
  if(!records.length){cloud?.remove();return}
  if(!cloud){cloud=document.createElement('details');cloud.className='ink-bk33';const head=document.createElement('summary');head.textContent='备份需处理';cloud.append(head);bar.append(cloud)}
  if(cloud){let node=cloud.querySelector('.ink-backup-alert30');""")
  if old!=s:
   doc=once(doc,old,s);doc=once(doc,h(old),h(s))
 if ch!=1 or cs!=1:raise ValueError((ch,cs))
 p.write_bytes(doc.replace('</head>','<style id="ink-cloud33">'+css+'</style>\n</head>',1).encode())
if __name__=='__main__':
 r=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else HERE.parent
 for n in ['windows/dist/index.html','android/android-shell/app/src/main/assets/index.html']:apply(r/n)

