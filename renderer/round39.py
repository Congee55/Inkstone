"""Apply shared, checked renderer edits to the pinned Windows/Android results. No user data."""
from pathlib import Path
import re,hashlib,base64
d=Path(__file__).resolve().parent
def render(page,mobile):
 s=page.read_bytes().decode('utf8')
 def only(t,a,b):
  if t.count(a)!=1:raise ValueError(('Android' if mobile else 'Windows')+' changed anchor '+a[:90]+': '+str(t.count(a)))
  return t.replace(a,b)
 def h(v):return "'sha256-"+base64.b64encode(hashlib.sha256(v.encode()).digest()).decode()+"'"
 changed=[]
 def script(m):
  old=m[2]
  removed="root?.querySelector('[data-setting=width]')?.closest('.ink-setting-row')?.remove();"
  if mobile and removed in old:
   v=only(old,removed,'/* Width is responsive on narrow pages; retain the shared, bound control. */')
   changed.append((h(old),h(v)));return m[1]+v+'</script>'
  if 'const InkCredentials29=' not in old:return m[0]
  v=old
  def one(a,b):
   nonlocal v
   v=only(v,a,b)
  one('const InkCredentials29=',(d/'records39.js').read_text('utf8')+'\nconst InkCredentials29=')
  one("return {bind,prepare,verified33,adopt33,drop33:",(d/'session39.js').read_text('utf8')+"\n return {bind,prepare,enroll39,verified33,adopt33,drop33:")
  one("在本机加密记住连接，首次同步后自动重连","在本机加密记住连接，下次打开此库时自动连接")
  one('const checking=!!(s?.loading','const held39=!!sess?.userHold,checking=!held39&&!!(s?.loading')
  one('const proof=!forks32','const proof=!held39&&!forks32')
  one("const reviewedForks=!!(forks32","const reviewedForks=!held39&&!!(forks32")
  one("set(pillLabel,saving?","set(pillLabel,held39?'已暂停':saving?")
  one("else if(s?.queued32)desc='本机已保存 · '+s.queued32+' 项等待推送';","else if(s?.queued32)desc='本机已保存，等待后台核对并推送。';")
  one("set(status,desc);status.title","if(held39)desc='自动同步已暂停';set(status,desc);status.title")
  one("set(emptyCopy,saving?","set(emptyCopy,held39?'同步已暂停；尚未核实的项目将在继续后核对。':saving?")
  one("hide(empty,!!items&&!saving","hide(empty,!held39&&!!items&&!saving")
  one("const label=saving?'等待保存'","const label=held39?'继续同步':saving?'等待保存'")
  one("set(count,","set(count,held39&&!items?'待处理数尚未确定':")
  one("if(!own||InkPulse33.hidden()", "if(!own||own.userHold||own.paused||InkPulse33.hidden()")
  one("if(!p||!p.owner.remember.checked||p.owner.busy||s.remotePending29", "if(!p||!p.owner.remember.checked||p.owner.busy||s.userHold||s.remotePending29")
  # Respect the user's prior opt-out: enroll only the explicit foreground link, not arbitrary favorites.
  # Keep width normalization and preview in both the hydrated and slider-driven paths.
  width='function inkLayoutWidth39(root,w){const f=Math.max(0,Math.min(1,(Number(w)-600)/1400));root.style.setProperty("--ink-width-preview39",(66+34*f)+"%");root.style.setProperty("--ink-gutters39",(84-60*f)+"px");root.style.setProperty("--ink-narrow-gutters39",(54-34*f)+"px")}'
  one('n.setProperty("--paper-width",r+"px"),t.classList.toggle','inkLayoutWidth39(t,r),n.setProperty("--paper-width",r+"px"),t.classList.toggle')
  one('t.style.setProperty("--paper-width",e.width+"px")','inkLayoutWidth39(t,e.width),t.style.setProperty("--paper-width",e.width+"px")')
  # This helper is needed by both lifecycle render and settings preview, in the editor bundle's own scope.
  anchor='function '+re.search(r'function (\w+)\(t,e,r\)\{let n=t.style;switch\(e\)\{case"size"',v)[1]+'(t,e,r){let n=t.style;'
  one(anchor,width+anchor)
  if mobile:
   one('const InkCredentials29=',(d/'mobile-hold39.js').read_text('utf8')+'\nconst InkCredentials29=')
   one("let bootTimer=0,bootChecking=false,checkedLocal='',lastRetry=0", "let bootTimer=0,bootChecking=false,checkedLocal='',lastRetry=0,attempt39=0,attemptVault39=''")
   one("if(checkedLocal===local||Date.now()<lastRetry)return", "if(attemptVault39!==local){attempt39=0;lastRetry=0;attemptVault39=local}if(checkedLocal===local||Date.now()<lastRetry)return")
   one("e.previewSafe=reply?.PreviewSafe===true", "e.diag38=reply?.Diagnostic;e.previewSafe=reply?.PreviewSafe===true")
   one("}catch(e){lastRetry=Date.now()+30000;report(e.message||'自动连接失败，已保留本机笔记。');paint();bootTimer=setTimeout(reconnectOnOpen,31000)}", "}catch(e){if(api.vault()!==local)return;const delay=InkRecords39.retry(e,++attempt39);if(!delay)checkedLocal=local;else{lastRetry=Date.now()+delay;bootTimer=setTimeout(reconnectOnOpen,delay+100)}report((e.message||'自动连接未完成。')+(delay?' 稍后自动重试。':' 请在连接设置核对本机保存的授权。'));paint()}")
   one('async function start(cfg,op,transferredRows){','let refreshProfile39=null,releaseOnOpen39=null;async function start(cfg,op,transferredRows){')
   one("}else if(!want){checkedLocal='';lastRetry=0;maybeReconnect()}", "}else if(!want){releaseOnOpen39=local;checkedLocal='';lastRetry=0;maybeReconnect()}")
   one("s.userHold=await store(s.scope+':user-hold')===true;if(s.userHold)", "s.userHold=await store(s.scope+':user-hold')===true;if(cfg.ResumeHandle&&releaseOnOpen39===s.cfg.Local&&s===session&&api.vault()===s.cfg.Local){await store(s.scope+':user-hold',null);releaseOnOpen39=null;s.userHold=false}if(s.userHold)")
   one("paint();void refreshDurable().catch(()=>{})", "refreshProfile39=refreshDurable;paint();void refreshDurable().catch(()=>{})")
   one("function cloudPaint(){","function cloudPaint(){InkHold39.bind(()=>!session&&rememberedHold&&holdLocal===api.vault(),()=>holdSync(false));")
   one(" c33.paint();paintMobile();displayCapabilities();"," InkHold39.mount(state);c33.paint();paintMobile();displayCapabilities();")
   one("set(count,held39&&!items?", "set(count,(held39||checking||isErr)&&!items?")
   one('await InkCredentials29.verified33(api,cfg);controller31.began', 'await InkCredentials29.verified33(api,cfg);await InkCredentials29.enroll39(api,s,cfg,()=>session===s);if(refreshProfile39)await refreshProfile39().catch(()=>{});controller31.began')
   one('const keys=allKeys.filter(k=>!folder(k)),folderKeys=', 'let keys=allKeys.filter(k=>!folder(k)),folderKeys=')
   one('s.textTotal=allKeys.length;s.textDone=0','keys=InkRecords39.schedule(s,keys,folderKeys,local,Heads);s.textTotal=s.records39.notes;s.textDone=0')
   one('InkDirectory32.done(s,k);s.textDone++','InkDirectory32.done(s,k);InkRecords39.done(s,k)')
   one('InkAsync31.worked(s,k,true);s.textDone++','InkAsync31.worked(s,k,true);s.records39.fdone++')
   one('if(row&&(!row.deleted||row.rev!==head.rev))await remember(s,k,{id:row.id,deleted:true,rev:head.rev})', 'if((row||local)&&(!row?.deleted||row.rev!==head.rev))await remember(s,k,{id:row?.id||local.id,deleted:true,rev:head.rev})')
   one("if(want&&s){s.userHold=true;s.paused=true;clearTimeout(timer);await store", "if(want&&s){s.userHold=true;s.paused=true;clearTimeout(timer);InkRead35.stop(s);paint();cloudPaint();await store")
   one('if(session!==s)return;problem(e);error=e.message', 'if(session!==s||s.userHold)return;problem(e);error=e.message') if v.count('if(session!==s)return;problem(e);error=e.message')==1 else None
   one('}catch(e){if(session!==s)return;problem(e);error=e.message||\'同步连接失败。\'', "}catch(e){if(session!==s||s.userHold)return;problem(e);error=e.message||'同步连接失败。'")
   one("const heavy=k=>!!s.rows[k]?.pending?.length||JSON.stringify(local.get(k)?.doc||{})", "const heavy=k=>s.records39.kind.get(k)!=='deletion'&&(!!s.rows[k]?.pending?.length||JSON.stringify(local.get(k)?.doc||{})")
   one("includes('\"assetId\":\"')\n   keys.sort", "includes('\"assetId\":\"'))\n   keys.sort")
   if v.count('if(s?.background&&api.tree&&!s.stopping)')!=2:raise ValueError("background gate changed")
   v=v.replace('if(s?.background&&api.tree&&!s.stopping)','if(s?.background&&!s.userHold&&!s.paused&&api.tree&&!s.stopping)')
  else:
   one('let nt=0,Rt=!1,jt="",ar=0;', 'let nt=0,Rt=!1,jt="",ar=0,attempt39=0,attemptVault39="";')
   one('if(!(jt===V||Date.now()<ar))', 'if(attemptVault39!==V){attemptVault39=V;attempt39=0;ar=0}if(!(jt===V||Date.now()<ar))')
   begin=v.index('catch(ge){ar=Date.now()+3e4');end=v.index('}finally{Rt=!1}',begin)
   one(v[begin:end], "catch(ge){if(M.vault()!==V)return;const delay=InkRecords39.retry(ge,++attempt39);if(!delay)jt=V;else{ar=Date.now()+delay;nt=setTimeout(Nr,delay+100)}We((ge.message||'自动连接未完成。')+(delay?' 稍后自动重试。':' 请在连接设置核对本机保存的授权。'));Mr()")
   one('async function jn(V,ge,Se){','let refreshProfile39=null,releaseOnOpen39=null;async function jn(V,ge,Se){')
   one('):V||(jt="",ar=0,xr())','):V||(releaseOnOpen39=Se,jt="",ar=0,xr())')
   one('De.userHold=await p(De.scope+":user-hold")===!0,De.userHold&&', 'De.userHold=await p(De.scope+":user-hold")===!0,V.ResumeHandle&&releaseOnOpen39===De.cfg.Local&&T===De&&M.vault()===De.cfg.Local&&(await p(De.scope+":user-hold",null),releaseOnOpen39=null,De.userHold=false),De.userHold&&')
   one('},Mr(),sp().catch(()=>{})}let nt=0','},refreshProfile39=sp,Mr(),sp().catch(()=>{})}let nt=0')
   one('await InkCredentials29.verified33(M,V),controller31.began', 'await InkCredentials29.verified33(M,V),await InkCredentials29.enroll39(M,De,V,()=>T===De),refreshProfile39&&await refreshProfile39().catch(()=>{}),controller31.began')
   one('InkWrite38.plan(V,bt,Mt,Ue,Le),V.textTotal=bt.length','bt=InkRecords39.schedule(V,bt,Mt,Ue,Le),InkWrite38.plan(V,bt,Mt,Ue,Le),V.textTotal=V.records39.notes')
   one('InkDirectory32.done(V,mt),V.textDone++','InkDirectory32.done(V,mt),InkRecords39.done(V,mt)')
   one('V.plan38.fdone++,InkWinCheck.progress','V.plan38.fdone++,V.records39.fdone++,InkWinCheck.progress')
   one("function counts(s){const z=s?.plan38","function counts(s){if(s?.records39)return InkRecords39.summary(s);const z=s?.plan38")
   one("function progress(s){const z=s?.plan38","function progress(s){if(s?.records39)return InkRecords39.summary(s);const z=s?.plan38")
   one('He&&(!He.deleted||He.rev!==tt.rev)&&await Zn(V,ge,{id:He.id,deleted:!0,rev:tt.rev})','(He||Se)&&(!He?.deleted||He.rev!==tt.rev)&&await Zn(V,ge,{id:He?.id||Se.id,deleted:!0,rev:tt.rev})')
   one('let Br=mt=>!!V.rows[mt]?.pending?.length||JSON.stringify(Ue.get(mt)?.doc||{}).includes(\'"assetId":"\')','let Br=mt=>V.records39.kind.get(mt)!=="deletion"&&(!!V.rows[mt]?.pending?.length||JSON.stringify(Ue.get(mt)?.doc||{}).includes(\'"assetId":"\'))')
   one('ge.userHold=!0,ge.paused=!0,clearTimeout(R),Mr(),','ge.userHold=!0,ge.paused=!0,clearTimeout(R),InkRead35.stop(ge),Mr(),pe(),')
   one('if(T!==V)return;controller31.problem(V,tt);InkWinCheck.failed', 'if(T!==V||V.userHold)return;controller31.problem(V,tt);InkWinCheck.failed')
   if v.count('if(V?.background&&M.tree&&!V.stopping)')!=2:raise ValueError("background gate changed")
   v=v.replace('if(V?.background&&M.tree&&!V.stopping)','if(V?.background&&!V.userHold&&!V.paused&&M.tree&&!V.stopping)')
   one("const v=takeoverView;takeoverCard.hidden=!v||(!v.pending&&(!v.archived||!!x.session()));", """const v=takeoverView;let accepted=false;try{const s=x.session(),key='inkstone/takeover-complete39/'+x.api.vault();if(s?.device&&!s.cfg.ReadOnly&&!s.downgraded&&s.capability?.ConditionalWrites&&s.cfg.Local===x.api.vault()){localStorage.setItem(key,'yes')}accepted=localStorage.getItem(key)==='yes'}catch{};takeoverCard.hidden=!v||(!v.pending&&(!v.archived||accepted||!!x.session()));""")
  changed.append((h(old),h(v)))
  return m[1]+v+'</script>'
 s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',script,s,flags=re.S)
 if len(changed)!=(2 if mobile else 1):raise ValueError('unexpected script count')
 for pair in changed:s=only(s,*pair)
 head,sep,rest=s.partition('</head>')
 if not sep or '<script' in head:raise ValueError('unexpected head')
 s=head+'<style id="inkstone-layout39">'+(d/'layout39.css').read_text('utf8')+'</style>'+sep+rest
 page.write_bytes(s.encode())
