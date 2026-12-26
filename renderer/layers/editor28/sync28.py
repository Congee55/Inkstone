# SPDX-License-Identifier: GPL-3.0-only
"""Apply C28 sync improvements to a pair of C27-derived release renderers. All changes checked before writing either file."""
from pathlib import Path
import re,hashlib,base64,argparse
here=Path(__file__).resolve().parent
def sha(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(doc,android):
 if 'id="ink-sync28-style"' in doc:return doc
 matches=list(re.finditer(r'<script([^>]*)>(.*?)</script>',doc,re.S))
 m=next(m for m in matches if 'return {board,legacy}' in m[2]);old=s=m[2]
 def edit(a,b):
  nonlocal s
  if s.count(a)!=1:raise ValueError(f'{s.count(a)} anchors: {a[:90]}')
  s=s.replace(a,b,1)
 edit("return {board,legacy}", "return {board:x=>InkSync28.board(x,board),legacy}")
 edit(s[s.index('const anchors=new Map()'):s.index("rt.addEventListener('toggle'")],"""let lent=false,lastTab=-1;const b28=inkBackupFields28(x,rt,rtRow,type,typeLabel);x.bindBackup28(b28);const ret=()=>{if(lent){lent=false;b28.release()}};const lend=()=>{if(!lent){lent=true;b28.open()}};""")
 edit('function legacy(root,render,mobile)', 'function legacy(root,render,mobile,guard)')
 edit('function draw(i){if(i===ix)return;ix=i;',"""function draw(i){if(i===ix)return;if(ix>=0&&guard&&!guard()){let h=root.querySelector('.s28-busy');if(!h){h=el('p','s28-busy');h.setAttribute('role','status');tabs.after(h)}h.textContent='旧迁移操作正在进行，请等待结束后再切换。';return}root.querySelector('.s28-busy')?.remove();ix=i;""")
 edit("const b=btn(ss[i],()=>draw(i));b.setAttribute('role','tab');", "const b=btn(mobile?(i?'旧版增量同步':'Gitee 旧快照'):ss[i],()=>draw(i));b.setAttribute('aria-label',mobile?(i?'旧版增量同步（WebDAV / S3）':'Gitee 旧快照（只读）'):ss[i]);b.setAttribute('role','tab');")
 edit("function polish(){const manual=body.querySelector", """function polish(){if(ix===1&&!mobile){const old=body.querySelector('#ink-schedule-card');if(old&&!old.closest('.s28-old-schedule')){const owner=old.parentElement,d=el('details','s28-old-schedule'),caption=el('summary','','旧版定期上传');d.append(caption,old);owner.append(d)}const old=body.querySelector('.ink-schedule-state');if(old){const cap=old.closest('.s28-old-schedule')?.querySelector('summary');if(cap){const txt='旧版定期上传 · '+old.textContent.trim();if(cap.textContent!==txt)cap.textContent=txt}}}const manual=body.querySelector""".replace("const old=body.querySelector('.ink-schedule-state');if(old){const cap=old.closest(","const st28=body.querySelector('.ink-schedule-state');if(st28){const cap=st28.closest(").replace("+old.textContent.trim()","+st28.textContent.trim()"))
 if android:
  edit("const hostPair=async(direct=false)=>{", "const hostPair=async(direct=false)=>{const candidate28=session;if(candidate28&&busy)await InkSync28.idle28(candidate28,()=>session,()=>busy,()=>clearTimeout(timer),()=>schedule(800),()=>box.isConnected&&active===0&&!peer&&candidate28.cfg.Local===api.vault());")
  edit("if(s!==session||busy||peer)return", "if(s===session&&busy)await InkSync28.idle28(s,()=>session,()=>busy,()=>clearTimeout(timer),()=>schedule(800),()=>addr.isConnected&&active===0&&!peer&&s.cfg.Local===api.vault());if(s!==session||busy||peer||!addr.isConnected||active!==0)return")
  edit('cert:certificate});chooseDash(0)', 'cert:certificate,device28:deviceList,list28:list,cap28:capCard,media28:media,durable28:durableEntry,providers28:providerNames,status28:statusFor,bindBackup28:b=>{backup28=b},clearPreview28:all=>{details.replaceChildren();if(all){saved.replaceChildren();manual.value=""}}});chooseDash(0)')
  edit("const target=()=>({...(provider.value===", "let backup28=null;const target=()=>backup28?.is()?backup28.read():({...(provider.value===")
  edit("const s=session,dest=target()\n    if(!dest.Endpoint)" if "const s=session,dest=target()\n    if(!dest.Endpoint)" in s else "const s=session,dest=target()\r\n    if(!dest.Endpoint)", "const s=session,owner28=backup28,mark28=owner28?.stamp(),dest=target();if(!dest.Endpoint)")
  a=s.index('await replicate(s,op,dest)');b=s.index('paint()',a)+len('paint()');edit(s[a:b],'await InkSync28.idle28(s,()=>session,()=>busy,()=>clearTimeout(timer),()=>schedule(800),()=>owner28?.usable()&&owner28.stamp()===mark28);await replicate(s,op,dest);if(owner28?.usable()&&owner28.stamp()===mark28)owner28.wipe();paint()')
  edit('const clearFields=()=>{forget();','const clearFields=()=>{if(backup28?.is()){backup28.wipe();return}forget();')
  edit('session?.cfg.Vault||vault.value.trim()', 'session?.cfg.Vault||(backup28?.is()?backup28.vault():vault.value.trim())')
  edit("await start(cfg,'join');key.type='password';password.value=token.value=key.value=''", "const owner28=backup28;await start(cfg,'join');owner28?.wipe()")
  edit("timer=setTimeout(round,ms)","timer=setTimeout(round,InkSync28.waitMs(session,ms))")
  edit("if(!s||s.paused||s.pendingAdmin||s.disconnecting)return","if(!s||s.paused||s.pendingAdmin||s.disconnecting)return;if(InkSync28.waitMs(s,0)>0){schedule(0);return}")
  edit("if(holdPending)return '正在切换同步状态'", "if(holdPending)return '正在切换同步状态';if(s.retryAt28>Date.now()&&!s.paused&&!s.holdForLink&&navigator.onLine!==false)return '等待重试'")
  edit("errors=0;session.paused=false;void round()", "session.retryAt28=0;errors=0;session.paused=false;void round()")
  edit("errors=0;schedule(0)", "s.retryAt28=0;errors=0;schedule(0)")
  edit("paint()\n    if(s.cfg.Provider==='hub'".replace('\n','\r\n') if "paint()\r\n    if(s.cfg.Provider==='hub'" in s else "paint()\n    if(s.cfg.Provider==='hub'","InkSync28.retry(s,error?kind:'',errors);paint();if(s.cfg.Provider==='hub'")
  edit("window.addEventListener('online',edited)","window.addEventListener('online',()=>{if(session&&navigator.onLine)session.retryAt28=0;edited()})")
  edit("const {d,v,local}=selected(),rows=await store(await backupCatalogKey(local,v,d));if(local!==api.vault()||!box.isConnected)return;", "const {d,v,local}=selected(),owner28=backup28,mark28=owner28?.stamp(),rows=await store(await backupCatalogKey(local,v,d));if(local!==api.vault()||!box.isConnected||!owner28?.usable()||owner28.stamp()!==mark28)return;")
 else:
  edit('fC=async(me=!1)=>{(!T||T.grant||K||Di', 'fC=async(me=!1)=>{const candidate28=T;if(T&&K)await InkSync28.idle28(T,()=>T,()=>K,()=>clearTimeout(R),()=>Ht(800),()=>ge.isConnected&&Xw===0&&!Di&&candidate28.cfg.Local===M.vault());(!T||T.grant||K||Di')
  edit('if(!(Me!==T||K||Di)){Vw=Me.paused', 'if(Me===T&&K)await InkSync28.idle28(Me,()=>T,()=>K,()=>clearTimeout(R),()=>Ht(800),()=>ft.isConnected&&Xw===0&&!Di&&Me.cfg.Local===M.vault());if(!(Me!==T||K||Di||!ft.isConnected||Xw!==0)){Vw=Me.paused')
  edit('cert:bt});tg(0)','cert:bt,device28:Re,list28:He,cap28:jd,media28:nr,durable28:Xl,providers28:U,status28:ee,bindBackup28:b=>{backup28=b},clearPreview28:all=>{rc.replaceChildren();if(all){ec.replaceChildren();tc.value=""}}});tg(0)')
  edit('let Ba=()=>({...qe.value===','let backup28=null,Ba=()=>backup28?.is()?backup28.read():({...qe.value===')
  anchor='await Us(ut,me,ft),Zl(),Y.destination=!1,Mr()'
  a=s.rfind('ut=T,ft=Ba()',0,s.index(anchor));assert a>=0
  t=s[a:s.index(anchor)+len(anchor)];edit(t,t.replace('ut=T,ft=Ba()','ut=T,owner28=backup28,mark28=owner28?.stamp(),ft=Ba()').replace(anchor,'await InkSync28.idle28(ut,()=>T,()=>K,()=>clearTimeout(R),()=>Ht(800),()=>owner28?.usable()&&owner28.stamp()===mark28),await Us(ut,me,ft),owner28?.usable()&&owner28.stamp()===mark28&&owner28.wipe(),Mr()'))
  edit('Zl=()=>{ki();for(let me', 'Zl=()=>{if(backup28?.is()){backup28.wipe();return}ki();for(let me')
  edit("T?.cfg.Vault||Yt.value.trim()", "T?.cfg.Vault||(backup28?.is()?backup28.vault():Yt.value.trim())")
  edit('await jn(Kt,"join"),Pn.type="password",Gt.value=Br.value=Pn.value=""}),Mn.append(rc)', 'const owner28=backup28;await jn(Kt,"join"),owner28?.wipe()}),Mn.append(rc)')
  edit('R=setTimeout(oi,V)', 'R=setTimeout(oi,InkSync28.waitMs(T,V))')
  edit('if(!V||V.paused||V.pendingAdmin||V.disconnecting)return;', 'if(!V||V.paused||V.pendingAdmin||V.disconnecting)return;if(InkSync28.waitMs(V,0)>0){Ht(0);return}')
  edit('V.userHold||V.paused&&(V.firstConfirmed||L)?/重新登录', 'V.retryAt28>Date.now()&&!V.paused&&!V.holdForLink&&navigator.onLine!==false?"等待重试":V.userHold||V.paused&&(V.firstConfirmed||L)?/重新登录')
  edit('L=0,T.paused=!1,oi()', 'T.retryAt28=0,L=0,T.paused=!1,oi()')
  edit('L=0,Ht(0)', 'Mt.retryAt28=0,L=0,Ht(0)')
  edit('Mr(),V.cfg.Provider==="hub"&&!V.holdForLink&&!J&&!Se', 'InkSync28.retry(V,Se?De:"",L),Mr(),V.cfg.Provider==="hub"&&!V.holdForLink&&!J&&!Se')
  edit('window.addEventListener("online",ei)', 'window.addEventListener("online",()=>{if(T&&navigator.onLine)T.retryAt28=0;ei()})')
  edit('InkSync27.legacy(de("#sync-settings-panel",c),(node,mode)=>t.sync(node,mode),false)', 'InkSync27.legacy(de("#sync-settings-panel",c),(node,mode)=>t.sync(node,mode),false,()=>{if(Ve.busy||Ve.disabling)return false;Rc();Ve.review=null;Ve.resume=null;Ve.target=Ve.revision=Ve.approvedRemote="";return true})')
  # Awaiting the local restore-point catalog must not present results after a destination changes.
  a=s.index('=ap(),',s.index('let ap=()=>'));b=s.index('ec.replaceChildren',a)
  target=s[a:b];guard=re.search(r'=\s*await p\(',target)
  if not guard:raise ValueError('restore point fetch context absent')
  cl=target.index(',',len('=ap()'));target2=target[:cl]+',owner28=backup28,mark28=owner28?.stamp()'+target[cl:]
  if 'if(' not in target2:raise ValueError('restore point owner guard absent')
  target2=target2.replace('if(','if(!owner28?.usable()||owner28.stamp()!==mark28)return;if(',1);edit(target,target2)
 if doc.count(sha(old))!=1:raise ValueError('CSP mismatch prior to C28 patch')
 s=(here/'sync28.js').read_text()+'\n'+(here/'backup28.js').read_text()+'\n'+s
 doc=(doc[:m.start(2)]+s+doc[m.end(2):]).replace(sha(old),sha(s),1)
 assert '</head>' in doc[:doc.index('<script')]
 return doc.replace('</head>','<style id="ink-sync28-style">'+(here/'sync28.css').read_text()+'</style></head>',1)
def main():
 p=argparse.ArgumentParser();p.add_argument('--root',type=Path,default=here.parent);p.add_argument('--out',type=Path);args=p.parse_args();pairs=[]
 for n,path in [('windows','windows/dist/index.html'),('android','android/android-shell/app/src/main/assets/index.html')]:
  f=args.root/path;doc=f.read_bytes().decode();dst=patch(doc,n=='android');assert patch(dst,n=='android')==dst
  for m in re.finditer(r'<script([^>]*)>(.*?)</script>',dst,re.S):assert dst.count(sha(m[2]))==1
  pairs.append((args.out/(n+'.html') if args.out else f,dst.encode()))
 for f,d in pairs:f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(d);print(f,hashlib.sha256(d).hexdigest())
if __name__=='__main__':main()

