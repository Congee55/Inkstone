# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import sys,hashlib,base64,re
home=Path(__file__).resolve().parent
root=Path(sys.argv[1]) if len(sys.argv)>1 else home.parent
f=root/'android/android-shell/app/src/main/assets/index.html'
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def rep(s,a,b):
 if s.count(a)!=1:raise ValueError('Missing/ambiguous build anchor: '+a[:70])
 return s.replace(a,b)
def patch(s):
 if 'id="ink-mobile-backup30"' in s:return s
 def change(s,needle,func):
  ms=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if needle in m[1]]
  assert len(ms)==1,needle
  m=ms[0];old=m[1];new=func(old)
  return rep(s[:m.start(1)]+new+s[m.end(1):],h(old),h(new))
 def saved(x):
  anchor='await Pr.stage(t,a,r,Bo,QA),om=null,lf=null,'
  return rep(x,anchor,anchor+'''(!r&&queueMicrotask(()=>{const v=JSON.stringify([t.folders,t.folderIdentities,t.folderTrash,t.noteOrder,t.settings?.theme,t.settings?.font,t.settings?.size,t.settings?.line,t.settings?.width]),old=window.__inkArchivePersist30;window.__inkArchivePersist30={l:t.vaultId,v};const ids=a.map(n=>n.id);if(old&&old.l===t.vaultId&&old.v!==v)ids.push('_meta');if(ids.length)window.dispatchEvent(new CustomEvent("inkstone-archive-persisted30",{detail:{local:t.vaultId,ids}}));})),''')
 s=change(s,'await Pr.stage(t,a,r,Bo,QA),om=null,lf=null,',saved)
 def ui(x):
  x=rep(x,'把已保存的笔记及原件存为独立 ZIP，不依赖主同步。ZIP 未加密，请选用自己控制的目录。保留最近 7 日、4 周、12 月的恢复点；较早 ZIP 不会自动删除。','有改动才留快照，相同原件只存一次。备份独立存放且未加密，请选择自己控制的目录。可将核验后的恢复点导出为 ZIP。')
  x=rep(x,"[['enable','每天'],['weekly','每周'],['monthly','每月']]","[['hourly','每小时（推荐）'],['enable','每天'],['weekly','每周'],['monthly','每月']]")
  x=rep(x,"group.append(choices,inspect,choiceLine);","""const exportPoint=el('button','导出此恢复点为 ZIP');exportPoint.type='button';exportPoint.className='neutral';exportPoint.hidden=true;group.append(choices,inspect,exportPoint,choiceLine);
   choices.onchange=()=>{exportPoint.hidden=true;choiceLine.textContent=''};
   exportPoint.onclick=async e=>{if(!e.isTrusted)return;const l=api.vault();exportPoint.disabled=true;try{const result=await api.archive(l,'export:'+choices.value);if(group.isConnected&&api.vault()===l)choiceLine.textContent='已写入独立备份目录：'+result.fileName+'。可从「本机备份与导入」恢复为新副本。'}catch{choiceLine.textContent='未能导出已核验副本；原库和恢复点均未改动。'}finally{exportPoint.disabled=false}};""")
  x=rep(x,"choiceLine.textContent=p.date+","{exportPoint.hidden=!p.incremental;choiceLine.textContent=p.date+")
  x=rep(x,"+'。未改动当前库；可在「本机备份与导入」选择此 ZIP 恢复为新副本。'}catch", "+(p.incremental?'。可导出为独立 ZIP，不覆盖当前库。':'。未改动当前库；可在「本机备份与导入」选择此 ZIP 恢复为新副本。')}}catch")
  x=rep(x,"line.textContent=(r.status||'')+(r.count?", """if(r.local)window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:r}));line.textContent=(r.status||'')+(r.pendingCount?' · '+r.pendingCount+' 篇改动待备份':'')+(r.count?""")
  x=rep(x,"refreshLocalBackup=()=>act('status');","""refreshLocalBackup=()=>act('status');
   const paint30=e=>{const r=e.detail;if(!group.isConnected){window.removeEventListener('inkstone-backup-state30',paint30);return}if(r?.target==='local'&&r.local===api.vault()){const pending=r.pendingCount?' · '+r.pendingCount+' 篇改动待备份':'';line.textContent=(r.message||r.status||'')+pending+(r.coveredAt?' · 最近核验 '+new Date(r.coveredAt).toLocaleString():'');}};
   window.addEventListener('inkstone-backup-state30',paint30);""")
  # Keep original cloud affordance when a local-only backup needs attention without sync configured.
  x=rep(x,'if(!bar||!s&&!rememberedHold){dismissCloud()', 'if(!bar||!s&&!rememberedHold&&!window.InkLocalBackup30?.hasWarning()){dismissCloud()')
  x=rep(x,'const label=statusFor();badge.lastChild.textContent=label;', "const label=statusFor()+(window.InkLocalBackup30?.hasWarning()?' · 备份需处理':'');badge.lastChild.textContent=label;")
  x=rep(x,"function dismissCloud(){cloudSheet?", "window.addEventListener('inkstone-backup-state30',()=>{if(document.querySelector('#status-bar'))setTimeout(cloudPaint,0)});\n function dismissCloud(){cloudSheet?")
  return x
 s=change(s,'把已保存的笔记及原件存为独立 ZIP',ui)
 script=(home/'mobile-state.js').read_text('utf8').strip()
 m=re.search(r"script-src ([^;\"]+)",s);assert m and m[0].count("sha256")
 return s[:m.end()]+' '+h(script)+s[m.end():s.rfind('</body>')]+'<script id="ink-mobile-backup30">'+script+'</script>\n'+s[s.rfind('</body>'):]
s=f.read_text('utf8');new=patch(s);assert patch(new)==new
for m in re.finditer(r'<script[^>]*>(.*?)</script>',new,re.S):assert new.count(h(m[1]))==1
f.write_text(new,encoding='utf8',newline='\n')

