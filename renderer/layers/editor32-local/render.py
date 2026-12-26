# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import re,sys,hashlib,base64
r=Path(sys.argv[1] if len(sys.argv)>1 else '.').resolve(); d=Path(__file__).resolve().parent
def csp(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
def patch(p,m):
 html=p.read_text('utf8');z=next(v for v in re.finditer(r'<script[^>]*>(.*?)</script>',html,re.S) if 'const syncUI27=' in v[1]); src=s=z[1]
 if 'const InkLocal32=' in s:return
 def rep(a,b,n=1):
  nonlocal s
  assert s.count(a)==n,(p.name,a[:120],s.count(a),n);s=s.replace(a,b)
 # Risk consent is for one exact local/remote set. Never carry a prior review into a new head or a new local edit.
 rep('if(s.userHold){await a.unhold();return}',"if(s.userHold){await a.unhold();return}if(s.risk32)s.allowed32=s.reviewBasis32;")
 rep("else if(stale(e)){clear(s);", """else if(e?.kind==='save-pending'||/正在保存|编辑期间内容已变化/.test(e?.message||'')){s.localSaving32=true;s.problem31=s.retry31='';s.full31=false;a.report('等待本机保存完成…');return}
   else if(stale(e)){clear(s);""")
 rep("const approval=s.paused", "if(!a.api.ready()&&!document.hidden){s.localSaving32=true;a.report('等待本机保存完成…');a.paint();return}const approval=s.paused")
 rep('return {phase,busy:',"return {phase:s.risk32?'pending':phase,risk:s.risk32||'',localSaving:!!s.localSaving32,queued32:!!s.queued32,tries32:s?.backoff32?.attempt||0,nextRetry32:s?.backoff32?.next||0,busy:" .replace("phase:s.risk32?","phase:s?.risk32?").replace("risk:s.risk32","risk:s?.risk32").replace("!!s.localSaving32","!!s?.localSaving32").replace("!!s.queued32","!!s?.queued32"))
 rep("if(isTimeout(e)){s.paused=true;s.nextChoice=null;a.stopTimer()}", "if(isTimeout(e)){s.nextChoice=null;if(!s.firstConfirmed){s.paused=true;a.stopTimer()}}")
 rep("problem(s,e);s.paused=true;a.report(s.problem31)", "problem(s,e);if(e?.kind!=='save-pending'&&!s.localSaving32){s.paused=true;a.report(s.problem31)}")
 if m:
  rep("s.paused=true\r\n  }catch(e){if(session===s)session=null;throw e}".replace('\r',''),"""s.paused=!!(cfg.ReadOnly||s.userHold);
   if(!s.paused){await InkLocal32.resume(s);if(s!==session)return;report('已连接，正在核对变更…');schedule(0)}
  }catch(e){if(session===s)session=null;throw e}""")
  rep("if(reason==='save')session.full31=false;","if(reason==='save'){const s=session;s.full31=false;void InkLocal32.dirty(s).catch(()=>{if(session===s)report('待同步标记保存失败；本机笔记仍在，下次重新核对。')});if(s.localSaving32&&api.ready()){s.localSaving32=false;if(!s.risk32&&!s.userHold){s.paused=false;schedule(0)}}}")
  rep("if(!api.ready()||hidden(s)){schedule(1300);return}","if(!api.ready()||hidden(s)){if(!hidden(s)&&!s.localSaving32){s.localSaving32=true;report('等待本机保存完成…');paint()}schedule(1300);return}s.localSaving32=false;const wake32=s.wake32;")
  rep("if(removals.length>=10&&removals.length*2>=Object.values(s.rows).filter(r=>r.kind!=='folder'&&!r.deleted).length)fail('大批笔记缺失，已暂停。请先核查本机库。')","if(InkLocal32.gate(s,Heads,local,s.rows)){report(s.risk32);return}")
  rep("if(action!=='delete'||s.cfg.ReadOnly){","if((action!=='delete'&&!(local?.trash&&heads.length===1&&head.rev===row.rev))||s.cfg.ReadOnly){")
  rep("if(!head&&row?.rev)fail('远端缺少已确认的历史，已暂停。')", """if(!s.cfg.ReadOnly&&local&&!local.trash&&row?.deleted&&heads.length===1&&head.rev===row.rev&&head.deleted){if(!action)action='local'}
  if(!head&&row?.rev)fail('远端缺少已确认的历史，已暂停。')""")
  rep("const action=InkAsync31.check(s,k,token)\n  const ask=(label", "let action=InkAsync31.check(s,k,token)\n  const ask=(label")
  rep('s.lastOK=Date.now();s.full31=true}', 's.lastOK=Date.now();s.full31=true;if(wake32||s.backoff32)await InkLocal32.finish(s,wake32)}')
  rep('clearTimeout(timer);s.restoreJob=!!s.background||s.restoreJob;','clearTimeout(timer);await store(s.scope+\':user-hold\',true);paint();s.restoreJob=!!s.background||s.restoreJob;')
 else:
  rep('De.paused=!0}catch(He){throw T===De&&(T=null),He}',"""De.paused=!!(V.ReadOnly||De.userHold);if(!De.paused){await InkLocal32.resume(De);if(De!==T)return;We('已连接，正在核对变更…');Ht(0)}}catch(He){throw T===De&&(T=null),He}""")
  rep("if(reason==='save')T.full31=false;","if(reason==='save'){const s=T;s.full31=false;void InkLocal32.dirty(s).catch(()=>{if(T===s)We('待同步标记保存失败；本机笔记仍在，下次重新核对。')});if(s.localSaving32&&M.ready()){s.localSaving32=false;if(!s.risk32&&!s.userHold){s.paused=false;Ht(0)}}}")
  rep('if(!M.ready()||rr(V)){Ht(1300);return}K=!0','if(!M.ready()||rr(V)){if(!rr(V)&&!V.localSaving32){V.localSaving32=true;We("等待本机保存完成…");Mr()}Ht(1300);return}V.localSaving32=false;const wake32=V.wake32;K=!0')
  a=s.index('_t.length>=10&&_t.length*2>=Object.values(V.rows)');b=s.index('let Br=mt=>!!V.rows[mt]',a)
  rep(s[a:b],"if(InkLocal32.gate(V,Le,Ue,V.rows)){We(V.risk32);return}")
  rep('if(rt!=="delete"||V.cfg.ReadOnly)return bt(', 'if((rt!=="delete"&&!(Se?.trash&&De.length===1&&tt.rev===He.rev))||V.cfg.ReadOnly)return bt(')
  rep('if(!tt&&He?.rev&&l(', 'if(!V.cfg.ReadOnly&&Se&&!Se.trash&&He?.deleted&&De.length===1&&tt.rev===He.rev&&tt.deleted&&!rt)rt="local";if(!tt&&He?.rev&&l(')
  rep('V.lastOK=Date.now(),V.full31=true)', 'V.lastOK=Date.now(),V.full31=true,(wake32||V.backoff32)&&await InkLocal32.finish(V,wake32))')
  rep('clearTimeout(R),ge.restoreJob=!!ge.background||ge.restoreJob;',"""clearTimeout(R),await p(ge.scope+':user-hold',true),Mr(),ge.restoreJob=!!ge.background||ge.restoreJob;""")
 if m:
  rep("for(let i=0;busy&&i<360;i++)await new Promise(ok=>setTimeout(ok,250));if(busy)fail('已停止新任务，本轮请求尚未结束，请稍后重试暂停。');await disable(s)", "await disable(s)")
  rep("InkSync28.retry(s,error?kind:'',errors);paint();","InkSync28.retry(s,error?kind:'',errors);if(error)await InkLocal32.failed(s,kind).catch(()=>{});paint();")
 else:
  a=s.index('for(let De=0;K&&De<360;De++)',s.index('async function ae('));b=s.index('await un(ge)',a);rep(s[a:b],'')
  rep('InkSync28.retry(V,Se?De:"",L),Mr(),','InkSync28.retry(V,Se?De:"",L),Se&&await InkLocal32.failed(V,De).catch(()=>{}),Mr(),')
 # Android cold-start under load can exceed the old 400 ms without a second owner.
 # Wait longer for the same exclusive browser lock; never open if another writer owns it.
 if m:
  rep('setTimeout(()=>s.abort(),400);if(!await new Promise((A,l)=>{navigator.locks.request(HY', 'setTimeout(()=>s.abort(),5000);if(!await new Promise((A,l)=>{navigator.locks.request(HY')
 # Server rate limiting survives restarts. No write replay bypasses fresh checks.
 rep("if(!owned(s))return;\n   if(closed(e))","if(!owned(s))return;if(e?.retryAfterMs32>0)s.serverBackoff32=Date.now()+Math.min(86400000,e.retryAfterMs32);\n   if(closed(e))")
 # Start the durable write before refreshing the whole editor/profile. Avoid announcing a save on a rejected transaction.
 if m:
  rep("function qRe(t,e=Date.now()){let r=[...t];","function qRe(t,e=Date.now()){let repaint32,scope32=je.vaultId,r=[...t];")
  rep("gf(je,n.folder),hE()}else ss(),Bc(),Yu();gn(...r),Re(", "gf(je,n.folder),repaint32=hE}else repaint32=()=>{ss();Bc();Yu()};const saved32=gn(...r);queueMicrotask(()=>{if(je.vaultId===scope32)repaint32()});Promise.resolve(saved32).then(ok=>{if(je.vaultId!==scope32)return;if(!ok){Re('回收操作尚未确认落盘，请重试本机保存。',true);return}Re(")
  start=s.index('const saved32=gn(...r)');end=s.index('}async function Sde',start);s=s[:end]+'''})'''+s[end:]
 else:
  rep("function K7e(t,e=Date.now()){let r=[...t];","function K7e(t,e=Date.now()){let repaint32,scope32=et.vaultId,r=[...t];")
  rep("Gd(et,n.folder),Kw()}else Ns(),_u(),Nc();Vn(...r),Pe(", "Gd(et,n.folder),repaint32=Kw}else repaint32=()=>{Ns();_u();Nc()};const saved32=Vn(...r);queueMicrotask(()=>{if(et.vaultId===scope32)repaint32()});Promise.resolve(saved32).then(ok=>{if(et.vaultId!==scope32)return;if(!ok){Pe('回收操作尚未确认落盘，请重试本机保存。',true);return}Pe(")
  start=s.index('const saved32=Vn(...r)');end=s.index('}async function r0e',start);s=s[:end]+'})'+s[end:]
 rep("return Object.freeze({begin,observe,committed,finish})","return Object.freeze({begin,observe,committed,finish,pending32:s=>passes.has(s)})")
 if m:
  rep("const wake32=s.wake32;","const wake32=s.wake32,seq32=InkLocal32.serial(api);")
  rep("hintUI(s)\n   s.currentHeads=Heads","hintUI(s);if(!again&&!warnings.length&&InkLocal32.clean(s,scan,api)){s.lastOK=Date.now();errors=0;report('本轮无新变更');return}\n   s.currentHeads=Heads")
  rep("s.lastOK=Date.now();s.full31=true;if(wake32","s.stableSerial32=seq32===InkLocal32.serial(api)?seq32:null;s.lastOK=Date.now();s.full31=true;if(wake32")
 else:
  rep("const wake32=V.wake32;","const wake32=V.wake32,seq32=InkLocal32.serial(M);")
  rep("Gn(V),V.currentHeads=Le;","Gn(V);if(!J&&!te.length&&InkLocal32.clean(V,pt,M)){V.lastOK=Date.now();L=0;We('本轮无新变更');return}V.currentHeads=Le;")
  rep("V.lastOK=Date.now(),V.full31=true,(wake32", "V.stableSerial32=seq32===InkLocal32.serial(M)?seq32:null,V.lastOK=Date.now(),V.full31=true,(wake32")
 # Autonomous foreground rounds can outlive their opaque native handle. Rebuild once using the
 # joined scope, never reuse stale choices, and still run the same risk gate on refreshed heads.
 rep("disconnectClosed(s);return true}return false}", "disconnectClosed(s);return true}if(owned(s)&&s.closed31&&!flight&&!s.risk32&&!s.userHold&&!document.hidden&&!s.autoRecover32&&Date.now()-(s.attempt32||0)>60000){s.attempt32=Date.now();s.autoRecover32=true;setTimeout(async()=>{try{if(owned(s)&&s.closed31&&!s.userHold&&!document.hidden)await run()}finally{s.autoRecover32=false}},80)}return false}")
 rep("if((approval||repaired)&&before!=null&&before!==stamp(h))","if((s.risk32||s.reviewBasis32)&&before!=null&&before!==stamp(h))")
 # Typing is already debounced upstream. Once a concrete revision is staged, dispatch first local
 # write immediately; follow-up batches retain order/coalescing, CAS and failure/retry protections.
 rep('!o&&!s&&a===null&&d(r)}))}async function I(', '!o&&!s&&a===null&&m()}))}async function I(')
 rep('.finally(()=>{s=null,i&&a===null&&!o&&d(r)})}function p(C,B)', '.finally(()=>{s=null,i&&a===null&&!o&&d(0)})}function p(C,B)')
 # Await the product's actual full-note recovery journal before acknowledging a delete decision.
 if m:
  rep("await Pr.stage(t,a,r,Bo,QA),om=null","await Pr.stage(t,a,r,Bo,QA),InkLocal32.persisted(t),om=null")
  rep("queueMicrotask(()=>{if(je.vaultId===scope32)repaint32()});Promise.resolve(saved32)","const local32=InkLocal32.barrier(je,saved32);local32.then(ok=>{if(ok&&je.vaultId===scope32)repaint32()});Promise.resolve(saved32)")
  rep("})}async function Sde(t,e)", "});return local32}async function Sde(t,e)")
  rep('t.closedFolders=t.closedFolders.filter(G=>!wa(G,se)),u(b,F)},{danger:!0}', 't.closedFolders=t.closedFolders.filter(G=>!wa(G,se));return u(b,F)},{danger:!0}')
 else:
  rep("await Sn.stage(t,a,r,OA,Jl),OI=null","await Sn.stage(t,a,r,OA,Jl),InkLocal32.persisted(t),OI=null")
  rep("queueMicrotask(()=>{if(et.vaultId===scope32)repaint32()});Promise.resolve(saved32)","const local32=InkLocal32.barrier(et,saved32);local32.then(ok=>{if(ok&&et.vaultId===scope32)repaint32()});Promise.resolve(saved32)")
  rep("})}async function r0e(t,e)","});return local32}async function r0e(t,e)")
  rep('t.closedFolders=t.closedFolders.filter(oe=>!co(oe,k)),u(U,ee)},{danger:!0}', 't.closedFolders=t.closedFolders.filter(oe=>!co(oe,k));return u(U,ee)},{danger:!0}')
 close,toast=('qr','Re') if m else ('Nn','Pe')
 orig='n(A)!==!1&&'+close+'()'
 rep(orig, """if(r==='移到回收站'){if(a.dataset.local32)return;a.dataset.local32='1';const b=o.submitter||o.target.querySelector('[type=submit]'),initial=b.textContent;b.disabled=true;b.textContent='本机保存中…';Promise.resolve().then(()=>n(A)).then(v=>{if(v!==false&&a.isConnected)CLOSE();else TOAST('本机保存未确认，请重试保存。',true)}).catch(e=>TOAST(e.message,true)).finally(()=>{delete a.dataset.local32;b.disabled=false;b.textContent=initial});return}""".replace('CLOSE',close).replace('TOAST',toast)+orig)
 s=(d/'local32.js').read_text('utf8')+'\n'+s
 assert html.count(csp(src))==1
 p.write_bytes((html[:z.start(1)]+s+html[z.end(1):]).replace(csp(src),csp(s)).encode())
for name,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:patch(r/name,m)