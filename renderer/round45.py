"""Post-R44 transforms. Every edit must locate one anchor in each pinned platform source."""
from pathlib import Path
import re,hashlib,base64
here=Path(__file__).parent
def render(page,m):
 s=page.read_bytes().decode(); hashes=[]
 def patch(mat):
  j=mat[2]
  if m and 'const keepsEditorInput=' in j:
   needle="if(ime||showing(q('#editor-menu[data-mobile-editor-keep-input]')))return true;"
   assert j.count(needle)==1
   # The Android overlay otherwise clears its DOM range when the IME is hidden,
   # and its observer then collapses ProseMirror's intact AllSelection.
   revised=j.replace(needle,"if(ime||showing(q('#editor-menu[data-mobile-editor-keep-input]'))||(!editor.state.selection.empty&&showing(q('#editor-menu'))))return true;")
   hashes.append((j,revised));return mat[1]+revised+'</script>'
  if 'const InkEditor40=' not in j:return mat[0]
  def sub(a,b):
   nonlocal j
   if j.count(a)!=1:raise ValueError(('Android' if m else 'Windows')+': '+str(j.count(a))+' '+a[:100])
   j=j.replace(a,b)
  old=j
  sub('const InkEditor40=',(here/'review45.js').read_text('utf8')+'\nconst InkEditor40=')
  sub('try{A=r.posAtCoords({left:e.clientX,top:e.clientY})}catch{}if(o)', 'try{A=r.posAtCoords({left:e.clientX,top:e.clientY})}catch{}if(InkView45.keepSelection(s,i,A?.pos))return s;if(o)')
  sub('m.observe(a);let p=C=>{if(C.type.name!=="codeBlock")','m.observe(a);const dispose45=InkView45.bind(v=>{i.dataset.wrap=String(v);g()});let p=C=>{if(C.type.name!=="codeBlock")')
  sub('let{collapsed:B,wrap:E,maxRows:y}=C.attrs','let{collapsed:B,maxRows:y}=C.attrs')
  sub('i.dataset.collapsed=String(!!B),i.dataset.wrap=String(!!E);','i.dataset.collapsed=String(!!B);')
  sub('destroy(){m.disconnect(),cancelAnimationFrame(d)}','destroy(){dispose45(),m.disconnect(),cancelAnimationFrame(d)}')
  sub(re.search(r's\("editor-code-wrap",l\.wrap\?.*?,"WrapText"\)',j)[0],'s("editor-code-wrap",InkView45.on()?"关闭所有代码块换行":"开启所有代码块换行","WrapText")')
  sub(re.search(r'case"editor-code-wrap":.*?;break;',j)[0],'case"editor-code-wrap":if(!InkView45.change(!InkView45.on()))alert("无法保存本机显示设置。");break;')
  sub('let p='+('fe' if m else 'de')+'("[data-setting=headingFoldDepth]"','InkView45.setting(c);let p='+('fe' if m else 'de')+'("[data-setting=headingFoldDepth]"')
  sub(",kicker=node('span','c31-kicker','当前服务')",'')
  sub('copy.append(kicker,head,status)','copy.append(head,status)')
  sub('InkReview44.draw(state);','if(device)InkReview44.draw(device);')
  i=j.index("if(!ui){const box=document.createElement('div'),label=",j.index('function mount(anchor,local,io,wake)'));end=j.index('if(ui.local!==local)',i)
  sub(j[i:end],"""if(!ui){const box=document.createElement('label'),words=document.createElement('span'),title=document.createElement('span'),cb=document.createElement('input'),hint=document.createElement('small'),state=document.createElement('span');
  box.className='c31-pref ink-removal45';words.className='ink-option-copy45';title.textContent='自动同步删除与移除';cb.type='checkbox';cb.className='ink-switch-input45';cb.setAttribute('role','switch');cb.setAttribute('aria-label',title.textContent);state.setAttribute('role','status');hint.textContent='自动处理常规删除与空目录；批量或冲突变更仍会保留';words.append(title,hint,state);box.append(words,InkView45.switchControl(cb));(anchor.querySelector('.s28-controls')||anchor).prepend(box);ui={cb,state,box,local:null};panels.set(anchor,ui)}
  const sync=()=>{ui.cb.checked=p.writing?p.next:p.on;ui.cb.disabled=!p.ready||p.writing;ui.cb.setAttribute('aria-checked',String(ui.cb.checked));const msg=p.writing?'保存中':!p.ready?'尚未读取':'';ui.state.hidden=!msg;ui.state.textContent=msg};""")
  # Name observable capabilities, not implementation details. A green read/write row requires write capability too.
  for a,b in [('远端读取与列举','云端目录读写正常'),('写入后读回原内容','内容完整性校验通过'),('同版本同时写入仅有一方成功','支持并发防覆盖保护')]:
   k='c' if m else 'tt'
   aa=a if m else ''.join('\\u%04X'%ord(c) for c in a)
   marker=("['"+aa+"',") if m else ('["'+aa+'",')
   sub(marker,marker.replace(aa,b))
  sub(k+'.Read&&'+k+'.Enumeration]',k+'.Read&&'+k+'.Enumeration&&'+k+'.Write]')
  sub("checks.replaceChildren(frag)}","""const all=frag.childElementCount===3&&capVerified===3;
   if(value.trim())cap.open=!all;checks.replaceChildren(frag)}""")
  sub("li.append(icon,node('span','',match?match[2]:line))","li.append(icon,node('span','',match&&!ok?'未通过：'+match[2].replace('正常','检测').replace('通过',''):(match?match[2]:line)))")
  start=j.index('set(count,',j.index('hide(review,!sess&&!isErr)'));end=j.index("count.dataset.tone=",start)
  sub(j[start:end],"""set(count,checking?'核对中':items?items+' 项待处理':'');hide(count,!checking&&!items);""")
  sub('hide(refresh,!checking&&!proof)','hide(refresh,checking||saving||!proof)')
  sub("function summary(s){const p=s?.records39;return p?'正文 '+p.done+' / '+p.notes+' · 删除记录 '+p.ddone+' / '+p.deletions+' · 目录 '+p.fdone+' / '+p.folders:''}", """function summary(s){const p=s?.records39;return p?[['正文',p.done,p.notes],['删除记录',p.ddone,p.deletions],['目录',p.fdone,p.folders]].filter(r=>r[2]>0).map(r=>r[0]+' '+r[1]+' / '+r[2]).join(' · '):''}""")
  wait='正在等待远端确认写入，请稍候…'
  if not m:
   start=j.index(' function view(anchor,s,show)');end=j.index(' let heldScope=',start)
   sub(j[start:end]," function view(section,s,show){InkBoard45.diagnostic(section,s,show,report)}\n")
   sub('InkWrite38.view(count,sess,isErr&&!checking)','InkWrite38.view(review,sess,isErr&&!checking)')
   sub('Inkstone Windows 0.2.25 · 核对诊断 38','砚记 Windows · 同步诊断')
   sub("v.progress,v.counts].filter(Boolean).join", "v.progress,v.counts!==v.progress?v.counts:''].filter(Boolean).join")
   start=j.index(' function detail(s){if(s?.winFolders37)');end=j.index(' function wrap(fn,paint)',start)
   sub(j[start:end]," function detail(s){const q=s&&live.get(s);if(q?.op==='commit')return '"+wait+"'+(Date.now()-q.at>=15000?' 无需再次上传；将先核对远端结果。':'');if(s?.winFolders37)return '正在核对目录。';if(!q||Date.now()-q.at<15000)return '';return ops[q.op]+'，请稍候…'}\n")
   sub('live.set(s,x);const timer=setTimeout(()=>{if(live.get(s)===x)paint()},12100);','live.set(s,x);if(op==="commit")progress(s,paint);const timer=setTimeout(()=>{if(live.get(s)===x)paint()},15010);')
  else:
   oldcall=re.search(r'const reply=await InkSession31.bounded\(api.send\(\{\.\.\.s.cfg,Op:op,\.\.\.data\}\).*?150000\)',j)[0]
   sub(oldcall,"""let reply,clock45;const waiting45=op==='commit'?Date.now():0;
   if(waiting45){s.wait45=waiting45;paint();clock45=setTimeout(()=>{if(session===s&&s.wait45===waiting45)paint()},15010)}
   try{"""+oldcall.replace('const reply=','reply=')+"""}catch(e){if(waiting45&&s===session){s.paused=true;s.full31=false;try{const hold=await api.send({Op:'persistent-pause',Local:s.cfg.Local,Confirm:true});if(session===s&&hold?.Paused)s.userHold=true}catch{}throw Object.assign(Error('未能确认远端写入。自动任务已暂停；请先核对远端。'),{kind:'attention',uncertain37:true})}throw e}finally{if(waiting45){clearTimeout(clock45);if(s.wait45===waiting45)delete s.wait45}}""")
   sub("e.diag38=reply?.Diagnostic;e.previewSafe","if(waiting45&&['manifest','confirm','checkpoint'].includes(reply?.WritePhase38)){s.paused=true;s.userHold=reply?.Paused===true;s.full31=false;e.message='未能确认远端写入。自动任务已暂停；继续前将先核对远端。';e.uncertain37=true}e.diag38=reply?.Diagnostic;e.previewSafe")
   sub("checking?'正在核对本地与远端…':risk?risk", "checking?(sess?.wait45?'"+wait+"'+(Date.now()-sess.wait45>=15000?' 无需再次上传；将先核对远端结果。':''):'正在核对本地与远端…'):risk?risk")
  hashes.append((old,j));return mat[1]+j+'</script>'
 s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',patch,s,flags=re.S);assert len(hashes)==(2 if m else 1)
 pin=lambda a:"'sha256-"+base64.b64encode(hashlib.sha256(a.encode()).digest()).decode()+"'"
 for a,b in hashes:
  assert s.count(pin(a))==1;s=s.replace(pin(a),pin(b))
 css=(here/'review45.css').read_text('utf8')
 s=re.sub(r'<style>\.ink-review44\{[^<]*</style>','',s,count=1)
 page.write_bytes(s.replace('</head>','<style>'+css+'</style></head>',1).encode())
