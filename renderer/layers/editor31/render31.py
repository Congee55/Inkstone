# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import sys,re,hashlib,base64
r=Path(__file__).resolve().parents[1]; base=r/'editor31'
def csp(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(p,m):
 d=p.read_text('utf8');a=next(t for t in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'const syncUI27=' in t[1]);s=old=a[1]
 if 'const InkSession31=' in s:return
 def rep(x,y,count=1):
  nonlocal s
  assert s.count(x)==count,(p.name,m,x[:160],s.count(x),count)
  s=s.replace(x,y)
 # Save the scoped, opaque draft ID only; never put a recovery token in DOM/storage.
 rep("if(op!=='view')planned.set", """if(op!=='view'&&c.remember.checked){const info=match?{Enabled:true,Config:c.saved}:await c.work(()=>api.send({Op:'draft-info',Local:local}));if(choice!==c.choice||!c.remember.checked||!info?.Enabled||!equal(cfg,info.Config))throw Error('记住的连接已变更，请重新连接。');InkSession31.remember(cfg,info.Config)}if(op!=='view')planned.set""")
 if m:
  rep(" const providerNames={", """ const controller31=InkSession31.make({api,current:()=>session,busy:()=>busy,count:()=>warnings.length,clearItems:()=>{warnings=[]},stopTimer:()=>clearTimeout(timer),inhibit:v=>{checkedLocal=v},stop:()=>stop(),report:m=>report(m),paint:()=>paint(),resetErrors:()=>{errors=0},call:(...v)=>call(...v),round:()=>round(),unhold:()=>holdSync(false),focus:()=>{const f=view?.settings;f?.scrollIntoView({block:'nearest'});f?.querySelector('input:not([type=hidden]),button')?.focus()}});\n const providerNames={""")
  rep("s.device=remote.Device","s.device=remote.Device;controller31.began(s,cfg,remote.Heads||{})")
  rep("const reply=await api.send({...s.cfg,Op:op,...data})","const reply=await InkSession31.bounded(api.send({...s.cfg,Op:op,...data}),op==='watch'?40000:op==='scan'?35000:/^(backup|rotate|replicate)/.test(op)?600000:150000)")
  rep("InkRealtime30.scan(s,Heads);","controller31.snapshot(s,Heads);InkRealtime30.scan(s,Heads);")
  rep("if(!await process(s,k,local.get(k),Heads[k]||[]))more=true;s.textDone++","if(!await process(s,k,local.get(k),Heads[k]||[]))more=true;s.textDone++")
  rep("problem(e);error=e.message||'本轮尚未完成。';warn(k,error)","if(session!==s)return;problem(e);error=e.message||'本轮尚未完成。';controller31.problem(s,e);if(InkSession31.closed(e)||InkSession31.stale(e)||s.paused)throw e")
  rep("problem(e);error=e.message||'文件夹核对失败。';warn(k,error);","if(session!==s)return;problem(e);error=e.message||'文件夹核对失败。';controller31.problem(s,e);if(InkSession31.closed(e)||InkSession31.stale(e)||s.paused)throw e;")
  rep("}catch(e){problem(e);error=e.message||'同步连接失败。'}","}catch(e){if(session!==s)return;problem(e);error=e.message||'同步连接失败。';controller31.problem(s,e)}")
  rep("s.rateLimited30=false;\n    s.firstConfirmed=true","controller31.fresh(s);s.full31=false;s.rateLimited30=false;\n    s.firstConfirmed=true")
  rep("s.lastOK=Date.now();errors=0","{s.lastOK=Date.now();s.full31=true}errors=0")
  rep("if(error&&kind==='network-policy')","if(s.stale31){paint();void controller31.refreshAfterStale(s);return}if(s.closed31){if(!controller31.afterClosed(s)){report(s.problem31);paint()}return}if(error&&kind==='network-policy')")
  rep("busy=true;again=false\n  let next=0","busy=true;again=false;s.watching31=true;s.watchAt31=Date.now();paint()\n  let next=0")
  rep("if(e.kind==='attention'||/授权无效/.test(e.message))","if(InkSession31.closed(e)||InkSession31.stale(e)){controller31.problem(s,e);report(s.problem31);if(s.stale31)void controller31.refreshAfterStale(s);return}if(e.kind==='attention'||/授权无效/.test(e.message))")
  rep("busy=false\n   if(s===session&&!s.paused&&!s.pendingAdmin){","busy=false;s.watching31=false;if(s===session)paint()\n   if(s===session&&!s.paused&&!s.pendingAdmin){")
  rep("if(!session||busy)return;if(session.userHold){await holdSync(false);return};session.retryAt28=0;errors=0;session.paused=false;void round()","await controller31.run()")
  rep("list.replaceChildren();end.disabled=!session;run.disabled=!session||busy","list.replaceChildren();const state31=controller31.model();end.disabled=!session||state31.loading;run.disabled=!session||state31.loading||busy&&!session?.watching31;run.setAttribute('aria-busy',String(state31.loading));")
  rep("run.textContent=session?.userHold?", "run.textContent=state31.loading?'正在核对…':session?.closed31?'重新连接':session?.userHold?")
  rep("for(const d of session?.preview||[]){", """let preview31=view.preview31;if(!preview31){preview31=document.createElement('section');preview31.className='s31-readonly-preview';list.closest('.s28-review')?.after(preview31);view.preview31=preview31}preview31.replaceChildren();preview31.hidden=!session?.preview?.length;if(!preview31.hidden)preview31.append(el('h4','只读恢复预览'));for(const d of session?.preview||[]){""")
  rep("   list.append(row)\n  }\n  run.textContent", "   preview31.append(row)\n  }\n  run.textContent")
  rep("api,choose:chooseDash,clean:", "api,sync31:()=>controller31.model(),recover31:()=>controller31.recover(),refresh31:()=>controller31.run(),choose:chooseDash,clean:")
  rep("if(session.paused||session.pendingAdmin||session.disconnecting)return;const ms=InkRealtime30.notify", "if(reason==='save')session.full31=false;if(session.paused||session.pendingAdmin||session.disconnecting)return;const ms=InkRealtime30.notify")
 else:
  rep('function j(M){let T,Y,K=!1,',"""function j(M){const controller31=InkSession31.make({api:M,current:()=>T,busy:()=>K,count:()=>te.length,clearItems:()=>{te=[]},stopTimer:()=>clearTimeout(R),inhibit:v=>{jt=v},stop:()=>ta(),report:m=>We(m),paint:()=>Mr(),resetErrors:()=>{L=0},call:(...v)=>Dr(...v),round:()=>oi(),unhold:()=>ae(false),focus:()=>{const f=Y?.settings;f?.scrollIntoView({block:'nearest'});f?.querySelector('input:not([type=hidden]),button')?.focus()}});let T,Y,K=!1,""")
  rep("De.device=He.Device,V.ReadOnly", "De.device=He.Device,controller31.began(De,V,He.Heads||{}),V.ReadOnly")
  rep("let De=await M.send({...V.cfg,Op:ge,...Se});","let De=await InkSession31.bounded(M.send({...V.cfg,Op:ge,...Se}),ge==='watch'?40000:ge==='scan'?35000:/^(backup|rotate|replicate)/.test(ge)?600000:150000);")
  rep("InkRealtime30.scan(V,Le);","controller31.snapshot(V,Le);InkRealtime30.scan(V,Le);")
  rep('catch(Gt){if(He(Gt),Se=Gt.message||', 'catch(Gt){if(T!==V)return;if(He(Gt),controller31.problem(V,Gt),Se=Gt.message||',2)
  rep('It(mt,Se),/已暂停|库标识/.test(Se)','V.paused||InkSession31.closed(Gt)||InkSession31.stale(Gt)||/已暂停|库标识/.test(Se)',2)
  rep('))}catch(tt){He(tt),Se=tt.message||"\\u540C\\u6B65\\u8FDE\\u63A5', '))}catch(tt){if(T!==V)return;controller31.problem(V,tt);He(tt),Se=tt.message||"\\u540C\\u6B65\\u8FDE\\u63A5')
  rep('V.rateLimited30=false,V.firstConfirmed=!0','controller31.fresh(V),V.full31=false,V.rateLimited30=false,V.firstConfirmed=!0')
  rep('(V.lastOK=Date.now()),L=0','(V.lastOK=Date.now(),V.full31=true),L=0')
  rep('T===V&&(Se&&De==="network-policy"', 'T===V&&V.stale31?(Mr(),void controller31.refreshAfterStale(V)):T===V&&V.closed31?(controller31.afterClosed(V)||(We(V.problem31),Mr())):T===V&&(Se&&De==="network-policy"')
  rep('K=!0,J=!1;let ge=0;try{let{Hub:Se}', 'K=!0,J=!1;V.watching31=true;V.watchAt31=Date.now();Mr();let ge=0;try{let{Hub:Se}')
  rep('if(Se.kind==="attention"||/授权无效/.test(Se.message))','if(InkSession31.closed(Se)||InkSession31.stale(Se)){controller31.problem(V,Se);We(V.problem31);if(V.stale31)void controller31.refreshAfterStale(V);return}if(Se.kind==="attention"||/授权无效/.test(Se.message))')
  rep('finally{K=!1,V===T&&!V.paused&&!V.pendingAdmin&&(J||ge?', 'finally{K=!1,V.watching31=false,V===T&&Mr(),V===T&&!V.paused&&!V.pendingAdmin&&(J||ge?')
  rep('async()=>{if(!(!T||K)){if(T.userHold){await ae(!1);return}T.retryAt28=0,L=0,T.paused=!1,oi()}}','async()=>{await controller31.run()}')
  rep('V.replaceChildren(),Se.disabled=!T,ge.disabled=!T||K,',"""const state31=controller31.model();V.replaceChildren(),Se.disabled=!T||state31.loading,ge.disabled=!T||state31.loading||K&&!T?.watching31,ge.setAttribute('aria-busy',String(state31.loading)),""")
  rep('ge.textContent=T?.userHold?',"""ge.textContent=state31.loading?'正在核对…':T?.closed31?'重新连接':T?.userHold?""")
  rep('for(let rt of T?.preview||[]){',"""let preview31=Y.preview31;if(!preview31){preview31=document.createElement('section');preview31.className='s31-readonly-preview';V.closest('.s28-review')?.after(preview31);Y.preview31=preview31}preview31.replaceChildren();preview31.hidden=!T?.preview?.length;if(!preview31.hidden)preview31.append(Ke('h4','只读恢复预览'));for(let rt of T?.preview||[]){""")
  rep('V.append(bt)}ge.textContent=state31.loading','preview31.append(bt)}ge.textContent=state31.loading')
  rep('api:M,choose:tg,clean:', 'api:M,sync31:()=>controller31.model(),recover31:()=>controller31.recover(),refresh31:()=>controller31.run(),choose:tg,clean:')
  rep('if(T.paused||T.pendingAdmin||T.disconnecting)return;const ms=InkRealtime30.notify',"if(reason==='save')T.full31=false;if(T.paused||T.pendingAdmin||T.disconnecting)return;const ms=InkRealtime30.notify")
 # A long-polling hub can legitimately spend more than 9 s waiting. Administrative actions
 # may wait for the bounded owned watch; distinguish cancelled route, expiry and a live operation.
 rep('for(let n=0;n<90&&busy();n++)','for(let n=0;n<380&&busy();n++)')
 rep("if(busy()||s!==current()||!owned()||s.userHold||s.disconnecting||s.leaving||s.paused!==before)throw Error('当前操作尚未结束或位置已变化，请稍后重试。');", "if(s.closed31)throw Error('同步会话已超时关闭，请重新连接');if(s!==current()||!owned()||s.userHold||s.disconnecting||s.leaving||s.paused!==before)throw Error('位置已变化，本次操作已取消；请重新核对。');if(busy())throw Error('当前核对尚未返回。请等待本轮完成后重试。');")
 # Include only actionable conflicts (and a folder blocked on child confirmation); transfer progress isn't review.
 if m:rep('warnings.push({k,label,actions,compare})',"if(actions.length||compare||label.startsWith('文件夹「')&&label.includes('仍有内容'))warnings.push({k,label,actions,compare})")
 else:rep('te.push({k:V,label:ge,actions:Se,compare:De})',"if(Se.length||De||ge.startsWith('文件夹「')&&ge.includes('仍有内容'))te.push({k:V,label:ge,actions:Se,compare:De})")
 s=(base/'session31.js').read_text('utf8')+'\n'+s
 assert d.count(csp(old))==1;p.write_bytes((d[:a.start(1)]+s+d[a.end(1):]).replace(csp(old),csp(s)).encode())
for name,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:patch(r/name,m)
