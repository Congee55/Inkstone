# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import re,sys,hashlib,base64
r=Path(sys.argv[1]).resolve(); d=Path(__file__).resolve().parent
def csp(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
def patch(p,m):
 h=p.read_bytes().decode('utf8')
 z=next(i for i in re.finditer(r'<script[^>]*>(.*?)</script>',h,re.S) if 'const syncUI27=' in i[1]);s=old=z[1]
 if 'const InkPulse33=' in s:return
 def rep(a,b,n=1):
  nonlocal s
  assert s.count(a)==n,(m,a[:130],s.count(a));s=s.replace(a,b)
 # Reuse existing foreground and authorization guard predicates. Actual busy bit never lies to writers.
 S,V,R,B,F,Q,A,P,E,AG=('session','view','timer','busy','round','schedule','api','paint','report','again') if m else ('T','Y','R','K','oi','Ht','M','Mr','We','J')
 def val(v):
  for a,b in {'__s':S,'__v':V,'__r':R,'__b':B,'__f':F,'__q':Q,'__a':A,'__p':P,'__e':E,'__g':AG}.items():v=v.replace(a,b)
  return v
 oldq="const schedule=(ms=600)=>{clearTimeout(timer);if(session&&!session.paused)timer=setTimeout(round,InkSync28.waitMs(session,ms))}" if m else 'Ht=(V=600)=>{clearTimeout(R),T&&!T.paused&&(R=setTimeout(oi,InkSync28.waitMs(T,V)))}'
 q=val("""__q=(ms=600,why='external')=>{const own=__s;clearTimeout(__r);if(!own)return;const mobile=!!(__a.tree||__a.mobilePolicy), panel=!!__v?.pairActive33?.();
 const plan=InkPulse33.plan(own,ms,why,mobile,panel,__b);if(!plan)return;
 __r=setTimeout(()=>{if(own!==__s||own.userHold||own.paused||__v?.pairActive33?.()||mobile&&document.hidden)return;
 const a=__f(plan.why);own.flight33=a;a.catch(()=>{}).finally(()=>{if(own.flight33===a)own.flight33=null})},plan.wait)
 }""")
 rep(oldq,("const " if m else '')+q)
 rep(val("async function __f(){"),val("async function __f(cause33='manual'){"))
 rep(val("const wake32=__s.wake32") if False else ('const wake32=s.wake32' if m else 'const wake32=V.wake32'),('const batch33=InkPulse33.take(s,cause33),wake32=s.wake32' if m else 'const batch33=InkPulse33.take(V,cause33),wake32=V.wake32'))
 rep('InkRealtime30.scan(s,Heads);' if m else 'InkRealtime30.scan(V,Le);','InkPulse33.heads(s,Heads);InkRealtime30.scan(s,Heads);' if m else 'InkPulse33.heads(V,Le);InkRealtime30.scan(V,Le);')
 # At first local immutable save capture changed IDs; partial pass only on a validated unchanged remote
 # with simple existing note updates. No deletion/restore/conflict/risk decision uses this shortcut.
 rep('const edited=(reason=\'save\')' if m else 'let ei=(reason=\'save\')','const edited=(reason=\'save\',ids)' if m else 'let ei=(reason=\'save\',ids)')
 rep("if(reason==='save'){const s="+S+";s.full31=false;", "if(reason==='save'){const s="+S+";InkPulse33.save(s,ids);s.full31=false;")
 # Native desktop hooks after real local write succeeds, not whenever an editor repaint occurs.
 if not m:rep('oq?.edited(),Aq?.edited()','oq?.edited(),Promise.resolve(e).then(ok=>{if(ok!==false)Aq?.edited("save",t.map(v=>typeof v==="string"?v:v?.id))}).catch(()=>{})')
 else:
  rep('window.dispatchEvent(new Event("inkstone-local-save"))','window.dispatchEvent(new CustomEvent("inkstone-local-save",{detail:{ids:a.map(n=>n.id)}}))')
  rep("window.addEventListener('inkstone-local-save',()=>{\n  const s=session", "window.addEventListener('inkstone-local-save',ev=>{\n  const s=session")
  rep("  edited()\n })","  edited('save',ev.detail?.ids)\n })")
 def editedend():
  return val("if(reason==='save'){if(__b){__g=true;return}__q(2500,'save')}else if(!__b)__q(0,'wake')")
 rep(('const ms=InkRealtime30.notify(session,reason);if(ms<0)return;if(busy)again=true;else schedule(ms)' if m else 'const ms=InkRealtime30.notify(T,reason);if(ms<0)return;K?J=!0:Ht(ms)'),editedend())
 # Single focus wake only. focusout is not foregrounding and must never trigger a network poll.
 fcode=val("""let focusTimer33;
 function wake33(){clearTimeout(focusTimer33);const own=__s;if(!own||InkPulse33.hidden()||__v?.pairActive33?.())return;
 if(Date.now()-(own.lastOK||0)<15000){if(!__b&&!own.paused&&!own.userHold)__q(InkPulse33.cadence(own),'idle');return}
 focusTimer33=setTimeout(()=>{if(own===__s&&!__b&&!own.userHold&&!own.paused&&!document.hidden&&!__v?.pairActive33?.())void InkRealtime30.resume(own,RESUME)},1000)}
 function visible33(){clearTimeout(focusTimer33);if(InkPulse33.hidden()){clearTimeout(__r);if(__s&&!(__a.tree||__a.mobilePolicy))__q(300000,'idle')}else wake33()}
 """).replace('RESUME','resumed' if m else 'Xn')
 if not m:fcode+="\nwindow.addEventListener('ink33-native-visibility',visible33);\n"
 rep('const edited=(reason' if m else 'let ei=(reason',fcode+('const edited=(reason' if m else 'let ei=(reason'))
 rep("()=>{if(!document.hidden)InkRealtime30.resume(session,resumed)}" if m else "()=>{if(!document.hidden)InkRealtime30.resume(T,Xn)}",'wake33',2 if m else 1)
 if m:rep("document.addEventListener('visibilitychange',wake33)","document.addEventListener('visibilitychange',visible33)")
 else:rep('()=>{document.hidden||InkRealtime30.resume(T,Xn)}','visible33')
 rep('void InkRealtime30.resume(session,resumed);maybeReconnect()' if m else 'InkRealtime30.resume(T,Xn),xr()', 'wake33();maybeReconnect()' if m else 'wake33(),xr()')
 rep("InkRealtime30.online(session);edited('wake')" if m else "InkRealtime30.online(T);ei('wake')",("InkRealtime30.online(session);wake33()" if m else "InkRealtime30.online(T);wake33()"))
 if m:rep(" document.addEventListener('focusout',e=>{if(!document.hidden&&e.target?.closest?.('.ProseMirror')&&!e.relatedTarget?.closest?.('.ProseMirror'))edited('wake')});",'')
 else:rep("""document.addEventListener('focusout',e=>{if(!document.hidden&&e.target?.closest?.('.ProseMirror')&&!e.relatedTarget?.closest?.('.ProseMirror'))ei('wake')}),""",'')
 # Quiet remote probes do not drive the settings page state. Manual click attaches to existing check.
 rep('return {phase:s?.risk32?', 'return {quiet33:!!s?.quiet33,phase:s?.risk32?')
 rep('||a.busy(),confirmed:', '||a.busy()&&!s?.quiet33,confirmed:')
 rep('(!a.busy()||s.watching31)', '(!a.busy()||s.watching31||s.quiet33)')
 rep("if(!owned(s)||s.cfg.ReadOnly||s.refreshing31||s.pendingAdmin||s.series?.running)return;","""if(!owned(s)||s.cfg.ReadOnly||s.refreshing31||s.pendingAdmin||s.series?.running)return;
 if(s.quiet33&&s.flight33&&!s.paused&&!s.userHold){s.quiet33=false;a.paint();return s.flight33}""")
 if m:
  rep("busy&&!session?.watching31;run.setAttribute","busy&&!session?.watching31&&!session?.quiet33;run.setAttribute")
  rep("const report=m=>{status=m;if(view)","const report=m=>{if(session?.quiet33&&!session.problem31){cloudPaint();return}status=m;if(view)")
  rep("busy=false;InkAsync31.ended(s,error", "busy=false;InkPulse33.finish(s,{error,more,again});InkAsync31.ended(s,error")
 else:
  rep('K&&!T?.watching31,ge.setAttribute','K&&!T?.watching31&&!T?.quiet33,ge.setAttribute')
  rep('We=V=>{X=V,Y&&','We=V=>{if(T?.quiet33&&!T.problem31){pe();return}X=V,Y&&')
  rep('K=false;InkAsync31.ended(V,Se', 'K=false;InkPulse33.finish(V,{error:Se,more:ge,again:J});InkAsync31.ended(V,Se') if 'K=false;InkAsync31.ended(V,Se'in s else rep('K=!1,InkAsync31.ended(V,Se','K=!1,InkPulse33.finish(V,{error:Se,more:ge,again:J}),InkAsync31.ended(V,Se')
 # Normal check completion schedules the next one. "more" continues this bounded pass, not periodic replay.
 if m:
  start=s.index("if(s.cfg.Provider==='hub'&&!s.holdForLink&&!again&&!error&&!more");end=s.index('\n   }',start)
  rep(s[start:end],"""schedule(error?Math.min(300000,1000*2**Math.min(errors,9)):more&&!s.heldMedia?.size?250:InkPulse33.cadence(s),error?'retry':more&&!s.heldMedia?.size?'continue':'idle')""")
 else:
  start=s.index('V.cfg.Provider==="hub"&&!V.holdForLink&&!J&&!Se&&!ge');end=s.index(':InkRealtime30.delay(V))',start)+len(':InkRealtime30.delay(V))')
  rep(s[start:end],"""Ht(Se?Math.min(300000,1000*2**Math.min(L,9)):ge&&!V.heldMedia?.size?250:InkPulse33.cadence(V),Se?'retry':ge&&!V.heldMedia?.size?'continue':'idle')""")
 # Use idle scan scheduler for hub as well. No separate long-running watch steals the native slot.
 rep("phase==='active'&&s.cfg.Provider!=='hub'&&!s.problem31", "phase==='active'&&!s.problem31")
 # A stable slot owned by this mounted settings route. Never reuses DOM across vaults, closed dialogs or different root pages.
 if m:
  rep("if(!api.supported())return\n  const box=el", "if(!api.supported())return;if(InkPulse33.keep(view,root,api.vault()))return\n  const box=el")
  a="root.prepend(box);root.dispatchEvent"
  rep(a,"""const panel33=InkPulse33.panel(box,pairing,box.querySelector('.s28-pair-guide'),box.querySelector('.s27-quick'),()=>active,on=>{clearTimeout(timer);if(!on&&session&&!busy)schedule(InkPulse33.cadence(session),'idle')});root.prepend(box);root.dispatchEvent""")
  rep('view={renderDash:paintDash,','view={local33:api.vault(),dialog33:root.closest(\'dialog,[role="dialog"]\'),board33:box,pairActive33:panel33.active,pairView33:panel33.has,renderDash:()=>{panel33.update();paintDash()},')
  rep('cleanup:()=>{syncUI27.dispose();','cleanup:()=>{panel33.dispose();syncUI27.dispose();')
  rep('session.paused=pausedBefore;schedule(900)',"if(!session.userHold&&!session.paused)schedule(InkPulse33.cadence(session),'idle')")
  rep('pausedBefore=s.paused;s.paused=true','pausedBefore=s.paused')
 else:
  rep('function Xe(V){if(!M.supported())return;','function Xe(V){if(!M.supported()||InkPulse33.keep(Y,V,M.vault()))return;')
  rep('V.prepend(ge),Y={renderDash:dC,',"""V.prepend(ge);const panel33=InkPulse33.panel(ge,Xr,ge.querySelector('.s28-pair-guide'),ge.querySelector('.s27-quick'),()=>Xw,on=>{clearTimeout(R);if(!on&&T&&!K)Ht(InkPulse33.cadence(T),'idle')});Y={local33:M.vault(),dialog33:V.closest('dialog,[role="dialog"]'),board33:ge,pairActive33:panel33.active,pairView33:panel33.has,renderDash:()=>{panel33.update();dC()},""")
  rep('cleanup:()=>{syncUI27.dispose(),po(T)', 'cleanup:()=>{panel33.dispose(),syncUI27.dispose(),po(T)')
  rep("Vw=Me.paused;if(me){pausedForPair32=true;Me.paused=!0};","Vw=Me.paused;if(me)pausedForPair32=true;")
  rep("pausedForPair32=false,T.paused=Vw,Ht(900)","pausedForPair32=false,!T.userHold&&!T.paused&&Ht(InkPulse33.cadence(T),'idle')")
 s=(d/'pulse33.js').read_text('utf8')+'\n'+s
 assert h.count(csp(old))==1
 p.write_bytes((h[:z.start(1)]+s+h[z.end(1):]).replace(csp(old),csp(s)).encode('utf8'))
for f,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:patch(r/f,m)
