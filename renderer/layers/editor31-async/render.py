# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import re,hashlib,base64,sys
D=Path(__file__).resolve().parent
R=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else D.parent
def hash31(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
def patch(path,m):
 h=path.read_text("utf8")
 if '/* ink-async31-v1 */' in h:return
 matches=list(re.finditer(r'<script[^>]*>(.*?)</script>',h,re.S))
 def edit(s,extra=False):
  def rep(a,b,count=1):
   nonlocal s
   assert s.count(a)==count,(m,a,s.count(a));s=s.replace(a,b)
  def block(a,b,new):
   nonlocal s
   assert s.count(a)==1,(a,s.count(a));k=s.index(a);end=s.index(b,k);s=s[:k]+new+s[end:]
  if extra:
   rep("if(e.isTrusted)void clear(true);","if(e.isTrusted)void globalThis.InkAsync31.run(erase,()=>clear(true)).catch(err=>mark(err.message,true));")
   rep("if(!await net.request('shareCredentialErase'))","if(!await globalThis.InkAsync31.deadline(net.request('shareCredentialErase'),45000))")
   rep("mark(includeAddress?'已清除本机保存的地址与密钥。':'已删除本机保存的发布密钥。');","mark(includeAddress?'已清除本机保存的地址与密钥。':'已删除本机保存的发布密钥。');globalThis.InkAsync31.toast('已清除本机分享凭据。');")
   return s
  # Token/version validation is still done at the core operation, not by DOM.
  rep('function clear(s){s.nextChoice=',"function clear(s){InkAsync31.cancel(s);s.nextChoice=")
  if m:
   rep('function stop(){\n  hideCompare();freePreviews(session)',"function stop(){\n  InkAsync31.cancel(session);hideCompare();freePreviews(session)")
   rep('count:()=>warnings.length','count:()=>InkAsync31.rows(session,warnings).length')
   rep("ask('对端恢复了笔记，等待核对',[['恢复此版本','restore']])\n   if(action==='restore')await receive(s,k,head,local)","if(action==='restore')await receive(s,k,head,local);else ask('对端恢复了笔记，等待核对',[['恢复此版本','restore']])")
   rep("s.choice=s.nextChoice;s.nextChoice=null","s.choice=s.nextChoice||InkAsync31.take(s);s.nextChoice=null")
   rep("s.choice?.token===token?s.choice.action:''","InkAsync31.check(s,k,token)",2)
   rep("if(!await process(s,k,local.get(k),Heads[k]||[]))more=true;s.textDone++","const complete=await process(s,k,local.get(k),Heads[k]||[]);if(!complete)more=true;InkAsync31.worked(s,k,complete);s.textDone++")
   rep("await syncFolder(s,k,folders.get(k),Heads[k]||[]);s.textDone++","await syncFolder(s,k,folders.get(k),Heads[k]||[]);InkAsync31.worked(s,k,true);s.textDone++")
   rep("busy=false;s.choice=null","busy=false;InkAsync31.ended(s,error,warnings,session===s);s.choice=null")
   rep("};p.append(link)}","};InkAsync31.row(owner,w,p,link,{});p.append(link)}")
   rep("for(const w of warnings){","for(const w of InkAsync31.rows(owner,warnings)){")
   block("    button.disabled=!!owner?.nextChoice","    p.append(button)","""    InkAsync31.row(owner,w,p,button,a)
    button.onclick=e=>{if(!e.isTrusted||!owner||session!==owner||button.disabled)return;void InkAsync31.enqueue(owner,w.k,a,a.text,paint,()=>{if(session!==owner)return;if(busy)again=true;else void round()},w).then(r=>{if(!r.ok&&session===owner)report(r.message)})}
""")
   rep("try{await fn()}catch(err){report(err.message||'同步未完成。')}","try{await InkAsync31.run(b,fn);if(view?.run===b&&controller31.model().consistent)InkAsync31.toast('已完成核对');if(view?.end===b&&!session)InkAsync31.toast('已停止并断开同步')}catch(err){report(err.message||'同步未完成。');InkAsync31.toast(err.message||'未完成，请重试。',true)}")
   rep("run.setAttribute('aria-busy',String(state31.loading));","run.setAttribute('aria-busy',String(state31.loading));InkAsync31.lockInfo(run,session&&run.disabled&&!state31.loading);InkAsync31.cause(run,session&&run.disabled&&!state31.loading?'正在同步中，本轮结束后可核对。':'');InkAsync31.cause(end,session&&end.disabled?'正在核对，稍后可断开。':'');")
   rep("act(mode==='enable'?interval.value:mode)","void InkAsync31.run(b,()=>act(mode==='enable'?interval.value:mode)).catch(e=>line.textContent=e.message)")
   rep("await api.archive(l,'export:'+choices.value)","await InkAsync31.run(exportPoint,()=>api.archive(l,'export:'+choices.value),{key:'localZip:'+l+':'+choices.value,label:'导出恢复点中…'})")
   rep("const p=await api.archive(local,'preview:'+choices.value)","const p=await InkAsync31.run(inspect,()=>api.archive(local,'preview:'+choices.value),{write:false})")
   rep("const res=mode==='pick'?await window.InkstoneNet.request","const res=await InkAsync31.run(e.currentTarget,()=>mode==='pick'?window.InkstoneNet.request")
   rep("recovery30:true}):await api.archive(l,mode==='prev'","recovery30:true}):api.archive(l,mode==='prev'")
   rep("'browseExport30:'+hash);","'browseExport30:'+hash),{write:mode==='export'});")
  else:
   rep("function ta(){Ha(),ne(T)","function ta(){InkAsync31.cancel(T);Ha(),ne(T)")
   rep('count:()=>te.length','count:()=>InkAsync31.rows(T,te).length')
   key=re.search(r'return (bt\("[^"]+",\[\["[^"]+","restore"\]\]\)),rt==="restore"&&await Ui\(V,ge,tt,Se\),!0;',s)
   assert key
   rep(key[0],'return rt==="restore"?await Ui(V,ge,tt,Se):'+key[1]+',!0;')
   rep("V.choice=V.nextChoice,V.nextChoice=null","V.choice=V.nextChoice||InkAsync31.take(V),V.nextChoice=null")
   rep('V.choice?.token===rt?V.choice.action:""',"InkAsync31.check(V,ge,rt)")
   rep('V.choice?.token===Et?V.choice.action:""',"InkAsync31.check(V,ge,Et)")
   rep("await ai(V,mt,Ue.get(mt),Le[mt]||[])||(ge=!0),V.textDone++","const complete31=await ai(V,mt,Ue.get(mt),Le[mt]||[]);complete31||(ge=!0),InkAsync31.worked(V,mt,complete31),V.textDone++")
   rep("await fo(V,mt,qe.get(mt),Le[mt]||[]),V.textDone++","await fo(V,mt,qe.get(mt),Le[mt]||[]),InkAsync31.worked(V,mt,true),V.textDone++")
   rep("finally{K=!1,V.choice=null","finally{K=!1,InkAsync31.ended(V,Se,te,T===V),V.choice=null")
   rep("},bt.append(Mt)}for(let Mt of rt.actions)", "},InkAsync31.row(Et,rt,bt,Mt,{}),bt.append(Mt)}for(let Mt of rt.actions)")
   rep("for(let rt of te){let bt=Ke","for(let rt of InkAsync31.rows(Et,te)){let bt=Ke")
   block('_t.disabled=!!Et?.nextChoice,_t.onclick=Br=>','bt.append(_t)',"""InkAsync31.row(Et,rt,bt,_t,Mt),_t.onclick=Br=>{if(!Br.isTrusted||!Et||T!==Et||_t.disabled)return;void InkAsync31.enqueue(Et,rt.k,Mt,Mt.text,Mr,()=>{if(T!==Et)return;if(K)J=true;else void oi()},rt).then(r=>{if(!r.ok&&T===Et)We(r.message)})},""")
   rep("if(Kt.isTrusted)try{await ut()}catch(or){We(or.message", "if(Kt.isTrusted)try{await InkAsync31.run(ft,ut);if(Y?.run===ft&&controller31.model().consistent)InkAsync31.toast('已完成核对');if(Y?.end===ft&&!T)InkAsync31.toast('已停止并断开同步')}catch(or){InkAsync31.toast(or.message||'未完成，请重试。',true);We(or.message")
   rep("ge.setAttribute('aria-busy',String(state31.loading)),De.hidden=", "ge.setAttribute('aria-busy',String(state31.loading)),InkAsync31.lockInfo(ge,T&&ge.disabled&&!state31.loading),InkAsync31.cause(ge,T&&ge.disabled&&!state31.loading?'正在同步中，本轮结束后可核对。':''),InkAsync31.cause(Se,T&&Se.disabled?'正在核对，稍后可断开。':''),De.hidden=")
   rep("busy=true;now.disabled=scan.disabled=restore.disabled=list.disabled=true;", "const active31=kind==='localBackupNow30'?now:kind==='localPreview30'?scan:restore;InkAsync31.mark(active31,InkAsync31.zh(InkAsync31.label(active31)));busy=true;now.disabled=scan.disabled=restore.disabled=list.disabled=true;")
   rep("finally{busy=false;if(live()&&!disposed){now.disabled=!enabled;", "finally{InkAsync31.clear(active31);busy=false;if(live()&&!disposed){now.disabled=!enabled;")
  # Actual share dialog's action scheduler. Preserve foreground trusted-event checks.
  btn,fn,root,report,check=('ae','Ae','u','y','f') if m else ('X','L','h','q','d')
  rep(f'{report}("");try{{await {fn}()}}catch(',f'{report}("");try{{await InkAsync31.run({btn},{fn},{{root:{root},key:JSON.stringify(["share",n,t.id,(()=>{{try{{return new URL(({btn}.closest(".share-window")?.querySelector("#share-server")||{{}}).value).origin}}catch{{return "local"}}}})(),{btn}.id]),siblings:{root}.querySelectorAll("button"),write:!["connect","all","next","previous"].includes('+('z' if m else 'R')+')}})}catch(' .replace('}})}','})}'))
  # Report only source-owned confirmed operation messages; never invent success on promise resolution.
  if m:
   rep('h("message").classList.toggle("error",Ae)', 'h("message").classList.toggle("error",Ae),(Ae||/^(已|分享已)/.test(z))&&InkAsync31.toast(z,Ae)')
   rep("const r=await api.archive(local,mode);if(seq===actSeq31", "const r=await InkSession31.bounded(api.archive(local,mode),600000);if(seq===actSeq31")
   rep("getLocal()===local&&r)show(r)}catch", "getLocal()===local&&r){show(r);if(mode==='now'&&r.pendingCount===0&&Number(r.coveredAt)>0&&!r.failures)InkAsync31.toast('本机备份已覆盖当前改动')}}catch")
  else:
   rep('f("message").classList.toggle("error",L)', 'f("message").classList.toggle("error",L),(L||/^(已|分享已)/.test(R))&&InkAsync31.toast(R,L)')
   rep("if(e.isTrusted)void run(op)});\n storeOptions", "if(e.isTrusted)void InkAsync31.run(b,()=>run(op)).catch(err=>text(err.message,'warn'))});\n storeOptions")
   rep("say('本机增量备份已完成。')","say('本机增量备份已完成。');InkAsync31.toast('本机增量备份已完成')")
  rep('B.textContent=I,B.classList.toggle("warn",C)', 'B.textContent=I,B.classList.toggle("warn",C),(C||/^(已|目录 ZIP 已)/.test(I))&&InkAsync31.toast(I,C)')
  # Bound share bridge *awaits*, not just the outer onclick, so late reads cannot update a retried page.
  acct,scope,payload,confirmed,poll=('ae','p','z','Ae','I') if m else ('X','I','R','L','C')
  cmd='globalThis.inkShareStart({...'+acct+',payload:{scope:'+scope+',...'+payload+'},confirmed:'+confirmed+'})'
  rep('await '+cmd,'await InkSession31.bounded('+cmd+',45000)')
  cmd='globalThis.inkSharePoll('+poll+')'
  rep('await '+cmd,'await InkSession31.bounded('+cmd+',35000)')
  # Shared JSON menu must retain the real button until the async operation settles.
  bye,dom,say,export,inp=('qr','fe','Re','N2(je,Tr)','XRe') if m else ('Nn','de','Pe','iS(et,rn)','W7e')
  rep('let A=new FormData(o.target);n(A)!==!1&&'+bye+'()', 'let A=new FormData(o.target);if(t==="确认导入"){const form=o.target,b=o.submitter||form.querySelector("[type=submit]");void InkAsync31.run(b,()=>n(A),{key:"json-import:"+'+('je' if m else 'et')+'.vaultId,siblings:form.querySelectorAll("button")}).then(result=>{if(result!==false&&form.isConnected&&a.contains(form))'+bye+'()}).catch(err=>'+say+'(err.message,true));return}n(A)!==!1&&'+bye+'()')
  start='case"backup":return '+bye+'(),'+export+'.catch('
  i=s.index(start);j=s.index('case"import":',i)
  s=s[:i]+'case"backup":{const btn=e?.closest?.("button")||document.querySelector(\"[data-act=backup]\");return InkAsync31.run(btn,()=>'+export+',{key:"json-export:"+'+('je' if m else 'et')+'.vaultId}).then(()=>{if(btn?.isConnected&&btn.closest("dialog[open]"))'+bye+'();InkAsync31.toast("已生成 JSON 备份并发起保存。")}).catch(err=>'+say+'(err.message||"备份未生成，请重试。",true))}'+s[j:]
  rep('case"import":'+bye+'(),'+dom+'("#files").click();return', 'case"import":'+dom+'("#files")._inkOwner31=e?.closest?.("button"),'+dom+'("#files").click();return')
  rep('e.target.value="",'+inp+'(r)},'+dom+'("#picture")','e.target.value="";if(r.length)void InkAsync31.run(e.target._inkOwner31,()=>'+inp+'(r),{label:"检查导入文件中…",write:false}).catch(err=>'+say+'(err.message,true))},'+dom+'("#picture")')
  rep('g=I=>o(\'[data-archive-file="\'+I+\'"]\').click()', 'g=I=>{const f=o(\'[data-archive-file="\'+I+\'"]\');f._inkOwner31=document.activeElement;f.click()}')
  rep('h(()=>m(I.dataset.archiveFile,C))','h(()=>m(I.dataset.archiveFile,C),I._inkOwner31)')
  rep('let C=f;f=null,o("[data-review]").replaceChildren(),I==="accept"&&C&&await C();return','let C=f;f=null;const own=o("[data-review]").firstChild;try{if(I==="accept"&&C)await C()}finally{if(o("[data-review]").firstChild===own)o("[data-review]").replaceChildren()}return')
  # Keep the JSON confirmation button present during the real disk promise.
  # If records are already staged in memory, never offer a second import as retry.
  op,save,redraw,closepopup=('Qa','gn','ss','qt') if m else ('_o','Vn','Ns','Sr')
  rep('function '+op+'(t,e=!0,{commit:r=!0,changed:n=[]}={})','function '+op+'(t,e=!0,{commit:r=!0,changed:n=[],holdDialog31=false}={})')
  start=s.index('function '+op+'(t,e=!0,{commit:');end=s.index('function ',start+12)
  part=s[start:end];old=bye+'(),'+closepopup+'()';assert part.count(old)==1
  s=s[:start]+part.replace(old,'holdDialog31||'+bye+'(),'+closepopup+'()')+s[end:]
  prefix='A?'+op+'(A.id,!0,{changed:e}):('+save+'(...e),'+redraw+'()),'+say+'('
  rep(prefix, 'const saved31=A?await '+op+'(A.id,true,{changed:e,holdDialog31:true}):await '+save+'(...e);if(!A)'+redraw+'();if(!saved31){'+say+'("内容已加入本机编辑会话，但尚未确认落盘。请使用保存状态中的重试或应急导出，不要再次导入。",true);return true}'+say+'(')
  a=s.index('try{e=await '+('ko' if m else 'qA')+'(e)}catch(l)');b=s.index('if(o!==',a)
  part=s[a:b];assert ';return}' in part;s=s[:a]+part.replace(';return}',';return false}')+s[b:]
  # Native ZIP/file-picker/Markdown: only lock this operation group; keep navigation independent.
  nodes,ready,fmt=('Rt','dm','hS') if m else ('ir','WI','Nk')
  rep(f'h=async I=>{{if(u)return;u=!0;let C={nodes}("button",i);C.forEach(B=>B.disabled=!0);try{{await {ready},await I()}}catch(B){{B?.name!=="AbortError"&&l({fmt}(B),!0)}}finally{{u=!1,C.forEach(B=>B.disabled=!1)}}}}',f'''h=async(I,clicked)=>{{if(u)return;u=!0;let C=[...{nodes}("button[data-archive]",i)].filter(b=>!b.disabled),run=clicked||C.find(b=>b===document.activeElement);C.forEach(b=>{{b.disabled=true;if(b!==run)InkAsync31.cause(b,"正在处理本次文件操作。")}});try{{await {ready};await InkAsync31.run(run,I)}}catch(B){{if(B?.name!=="AbortError"){{l({fmt}(B),true);InkAsync31.toast({fmt}(B),true)}}}}finally{{u=false;C.forEach(b=>{{InkAsync31.cause(b,"");b.disabled=false}})}}}}''')
  rep('h(()=>p(C)))','h(()=>p(C),I.target.closest("button[data-archive]")))')
  return '/* ink-async31-v1 */\n'+(D/'feedback.js').read_text('utf8')+'\n'+s
 for a in reversed(matches):
  old=a.group(1)
  if 'const syncUI27=' in old:new=edit(old)
  elif m and "erase.onclick=e=>{if(e.isTrusted)void clear(true);};" in old:new=edit(old,True)
  else:continue
  assert h.count(hash31(old))==1
  h=(h[:a.start(1)]+new+h[a.end(1):]).replace(hash31(old),hash31(new))
 h=h.replace('</head>','<style>'+ (D/'feedback.css').read_text('utf8')+'</style></head>',1)
 path.write_bytes(h.encode())
for n,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:patch(R/n,m)
