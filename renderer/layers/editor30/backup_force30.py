# SPDX-License-Identifier: GPL-3.0-only
"""Apply narrow manual fixed-plan backup now + honest deferred state. Run after C30 renderer replay."""
import argparse,base64,hashlib,re
from pathlib import Path
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def once(s,a,b):
 if s.count(a)!=1:raise RuntimeError(("expected unique force30 source anchor",a,s.count(a)))
 return s.replace(a,b)
def mount_controller(s):
 if 'function isAction(node,kind)' in s:return s
 s=once(s,'function fixedPlanAction(node,kind){','function isAction(node,kind){const a=fixedButtons30.get(node);return !!(a&&liveButtons30[a.kind]===node&&(!kind||kind===a.kind))}\n function fixedPlanAction(node,kind){')
 s=once(s,'includeTips,action,fixedPlanAction}','includeTips,action,fixedPlanAction,isAction}')
 return s
def action_controller(s):
 if 'function fixedPlanAction(' in s:return mount_controller(s)
 a="const sessions=new WeakMap();let current=null;"
 b="""const sessions=new WeakMap();let current=null;
 const fixedButtons30=new WeakMap,liveButtons30={now:null,stop:null};
 function fixedPlanAction(node,kind){
  const a=fixedButtons30.get(node);if(!a||liveButtons30[a.kind]!==node||kind&&kind!==a.kind)return false;
  const s=a.session(),st=s&&sessions.get(s),p=s?.series;
  // This checks the current actual native-enrolled plan, not an editable DOM
  // label, a renderer-selected route, or a stale button from another vault.
  return !!(st&&p&&p===st.plan&&p.sealed30===true&&typeof p.planID==='string'&&/^[a-f0-9-]{16,80}$/.test(p.planID)&&demand(st))
 }
 function refreshActionLabels(){
  const b=liveButtons30.now;if(!b)return;
  const label=fixedPlanAction(b)?'立即备份':'创建只读备份';
  function text(n){if(n.nodeType===3){if(['创建只读备份','立即备份'].includes(n.nodeValue.trim()))n.nodeValue=label;return}for(const c of n.childNodes||[])text(c)}
  text(b);if(b.hasAttribute?.('aria-label'))b.setAttribute('aria-label',label);const original=fixedButtons30.get(b)?.title;if(fixedPlanAction(b))b.setAttribute('title','使用本机已授权的固定独立备份位置；更换请先停止计划。');else if(original!=null)b.setAttribute('title',original);else b.removeAttribute('title')
 }
 function action(node,kind,session){if(!node||!['now','stop'].includes(kind))throw Error('备份入口无效。');
  fixedButtons30.set(node,{kind,session,title:node.getAttribute?.("title")});liveButtons30[kind]=node;refreshActionLabels();return node
 }"""
 s=once(s,a,b)
 s=once(s,"function emit(st){if(st!==current||st.local!==st.api.vault())return;const t=Date.now()","function emit(st){if(st!==current||st.local!==st.api.vault())return;refreshActionLabels();const t=Date.now()")
 s=once(s,"上一次已有恢复点保留。'}}));current=null}","上一次已有恢复点保留。'}}));current=null;refreshActionLabels()}") if "上一次已有恢复点保留。'}}));current=null}" in s else once(s,"已有恢复点保留。'}}));current=null}","已有恢复点保留。'}}));current=null;refreshActionLabels()}")
 s=once(s,"force,deferred,includeTips}","force,deferred,includeTips,action,fixedPlanAction}")
 return mount_controller(s)
def controls(s,mobile):
 if 'InkBackup30.action(' not in s:
  if mobile:
   s=once(s,"button(targetButtons,title,async()=>{\n    const s=session;if(s?.series?.sealed30&&op==='backup')","InkBackup30.action(button(targetButtons,title,async()=>{\n    const s=session;if(s?.series?.sealed30&&op==='backup')")
   s=once(s,"owner28.wipe();paint()\n   })\n  }\n  const wizard","owner28.wipe();paint()\n   }),'now',()=>session)\n  }\n  const wizard")
   s=once(s,"const seriesStop=button(actions,'停止定期备份',()=>InkBackup30.stopPlan(api,session,cancelSeries))","const seriesStop=InkBackup30.action(button(actions,'停止定期备份',()=>InkBackup30.stopPlan(api,session,cancelSeries)),'stop',()=>session)")
  else:
   s=once(s,r'for(let[me,Me]of[["backup","\u521B\u5EFA\u53EA\u8BFB\u5907\u4EFD"]])Le(Hs,Me,async()=>{let ut=T;',r'for(let[me,Me]of[["backup","\u521B\u5EFA\u53EA\u8BFB\u5907\u4EFD"]])InkBackup30.action(Le(Hs,Me,async()=>{let ut=T;')
   s=once(s,"owner28?.usable()&&owner28.stamp()===mark28&&owner28.wipe(),Mr())});let Wu","owner28?.usable()&&owner28.stamp()===mark28&&owner28.wipe(),Mr())}),\"now\",()=>T);let Wu")
   s=once(s,r'Xi=Le(ce,"\u505C\u6B62\u5B9A\u671F\u5907\u4EFD",()=>InkBackup30.stopPlan(M,T,$i))',r'Xi=InkBackup30.action(Le(ce,"\u505C\u6B62\u5B9A\u671F\u5907\u4EFD",()=>InkBackup30.stopPlan(M,T,$i)),"stop",()=>T)')
 if "const fixedPlanNotice30=" not in s:
  old="work.addEventListener('click',e=>{if(e.isTrusted&&e.target.closest('button')&&!lent){e.preventDefault();e.stopImmediatePropagation();rt.open=true;lend();type.focus()}},true)"
  previous="work.addEventListener('click',e=>{const b30=e.target.closest('button');if(e.isTrusted&&b30&&!lent&&!InkBackup30.fixedPlanAction(b30)){e.preventDefault();e.stopImmediatePropagation();rt.open=true;lend();type.focus()}},true)"
  new="""const fixedPlanNotice30=el('small','s27-note','当前计划固定于本机已授权的独立目标。更换位置请先停止定期备份。');fixedPlanNotice30.hidden=true;fixedPlanNotice30.setAttribute('role','status');rtRow.after(fixedPlanNotice30);rt.addEventListener('toggle',()=>{if(!rt.open)fixedPlanNotice30.hidden=true});
 work.addEventListener('click',e=>{const b30=e.target.closest('button');if(!e.isTrusted||!b30)return;const fixed=InkBackup30.fixedPlanAction(b30);
 if(fixed&&InkBackup30.fixedPlanAction(b30,'now')&&lent&&rt.open){fixedPlanNotice30.hidden=false;if([...rtRow.querySelectorAll('input')].some(i=>i.value.trim()!=='')){e.preventDefault();e.stopImmediatePropagation();return}}
 else fixedPlanNotice30.hidden=true;
 if(!fixed&&!lent){e.preventDefault();e.stopImmediatePropagation();rt.open=true;lend();type.focus()}},true)"""
  s=once(s,previous if previous in s else old,new)

 # Settings mount moves the actual registered action node even when its
 # current sealed-plan label is already "立即备份". Never locate by text.
 if mobile:
  a="Array.from(targetButtons.children).find(n=>n.tagName==='BUTTON'&&n.textContent==='创建只读备份')"
  b="Array.from(targetButtons.children).find(n=>n.tagName==='BUTTON'&&InkBackup30.isAction(n,'now'))"
 else:
  a=r'Array.from(Hs.children).find(me=>me.tagName==="BUTTON"&&me.textContent==="\u521B\u5EFA\u53EA\u8BFB\u5907\u4EFD")'
  b='Array.from(Hs.children).find(me=>me.tagName==="BUTTON"&&InkBackup30.isAction(me,"now"))'
 if b not in s:s=once(s,a,b)
 if s.count(b)!=1 or a in s:raise RuntimeError('actual mounted action lookup was not replaced')
 a="bb.find(b=>b.textContent.includes('创建只读备份'))?.classList.add('u30-primary')"
 b="bb.find(b=>InkBackup30.isAction(b,'now'))?.classList.add('u30-primary')"
 if not mobile or a in s or b in s:
  if b not in s:s=once(s,a,b)
  if s.count(b)!=1 or a in s:raise RuntimeError('actual primary action style was not replaced')

 return s

def controller(s):
 if "backup-plan30-run-now" in s:return action_controller(s)
 a="if(p.sealed30){const ack=await safeOp(api,s,'backup-plan30-ready',st.headsHash);if(!ack||ack.Error||!demand(st))throw Error(ack?.Error||'请重新核对备份授权。');const r=await safeOp(api,s,'backup-plan30-run');if(r?.Deferred30==='reconcile'){st.reconciled=0;st.headsHash='';st.requestID=null;throw Error('源已更新，需要重新核对。')}if(!r||r.Error||!demand(st))throw Error(r?.Error||'未能完成已授权的增量备份。');return r}"
 b="""if(p.sealed30){
 const requestedNow=st.force30===true&&Date.now()<=(st.forceUntil30||0);
 // Consent is single-use even if the native readiness/transfer fails. It is
 // never restored by a timer, network recovery, a stale callback or another vault.
 st.force30=false;st.forceUntil30=0;
 const ack=await safeOp(api,s,'backup-plan30-ready',st.headsHash);if(!ack||ack.Error||!demand(st))throw Error(ack?.Error||'请重新核对备份授权。');
 let r=await safeOp(api,s,requestedNow?'backup-plan30-run-now':'backup-plan30-run');
 if(!r||!demand(st))throw Error('未能完成已授权的增量备份。');
 if(r.ErrorKind==='backoff')r={...r,Deferred30:'backoff'};
 if(r?.BackupPlan30?.Enabled===false&&!r.Generation&&!r.Error)r={...r,Deferred30:'plan-disabled'};
 if(r.Deferred30){if(!['reconcile','unmetered','not-due','backoff','plan-disabled'].includes(r.Deferred30))throw Error('备份未返回可识别的状态。');return r}
 if(r.Error)throw Error(r.Error);return r}"""
 s=once(s,a,b)
 a="async function force(api,s,wake,sync,get){if(!s||!s.series?.sealed30||s.series.running)return;await manual(api,s,sync,()=>get()===s&&!s.series.running);const st=bind(api,s,wake,sync);st.headsHash=s.manualBackupHeads30;st.reconciled=Date.now();st.requestID=null;st.required=st.reconciled;st.failUntil=0;st.force30=true;wake(s,0)}"
 b="""async function force(api,s,wake,sync,get){if(!s||!s.series?.sealed30||s.series.running)return;
 const existing=sessions.get(s);if(existing?.failUntil>Date.now())throw Error('备份正在等待重试，请稍后再试。');
 await manual(api,s,sync,()=>get()===s&&!s.series.running);
 const st=bind(api,s,wake,sync);if(!demand(st)||st.failUntil>Date.now()||s.paused||s.cfg.ReadOnly)throw Error('同步或备份状态已改变，请稍后再试。');
 st.headsHash=s.manualBackupHeads30;st.reconciled=Date.now();st.requestID=null;st.required=st.reconciled;
 st.force30=true;st.forceUntil30=Date.now()+60000;wake(s,0)}
 function deferred(s,r){
 const st=sessions.get(s);if(!st||!demand(st)||!r?.Deferred30)return null;
 const code=r.Deferred30;let delay=60000,message='';
 if(code==='not-due'){message='尚未到下次自动备份时间；已有恢复点保留。';delay=Math.min(st.interval,60000)}
 else if(code==='reconcile'){message='源已更新，等待完成双向核对。';st.reconciled=0;st.headsHash='';st.requestID=null;st.required=Date.now();delay=3000}
 else if(code==='unmetered'){message='远端备份等待非计费网络；本机备份不受影响。'}
 else if(code==='backoff'){message='正在等待远端备份重试；已有恢复点保留。';delay=Math.max(15000,st.failUntil-Date.now(),60000)}
 else if(code==='plan-disabled'){message='自动备份计划已停止；已有恢复点保留。'}
 else throw Error('备份未返回可识别的状态。');
 // Deferred is not a new failure or a successful coverage receipt.
 st.blocked=message;emit(st);return {message,delay,stop:code==='plan-disabled'}
 }"""
 s=once(s,a,b)
 s=once(s,"return {bind,ready,wrote,failed,unbind,catalog,manual,recover,run,stopPlan,message,force,includeTips}","return {bind,ready,wrote,failed,unbind,catalog,manual,recover,run,stopPlan,message,force,deferred,includeTips}")
 s=once(s,"function ready(api,s,wake,sync){let st=bind(api,s,wake,sync);if(!demand(st))return false;refresh(st);if(st.failUntil>Date.now()){wake(s,st.failUntil-Date.now());return false}","function ready(api,s,wake,sync){let st=bind(api,s,wake,sync);const discard=()=>{st.force30=false;st.forceUntil30=0};if(!demand(st)){discard();return false}refresh(st);if(st.failUntil>Date.now()){discard();wake(s,st.failUntil-Date.now());return false}")
 s=once(s,"st.blocked='远端备份等待 Wi-Fi；请在本机自动备份中查看本地恢复点。';emit(st);wake(s,60000);return false","discard();st.blocked='远端备份等待 Wi-Fi；请在本机自动备份中查看本地恢复点。';emit(st);wake(s,60000);return false")
 s=once(s,"st.blocked='先核对已保存的改动，再更新远端恢复点。';emit(st);","discard();st.blocked='先核对已保存的改动，再更新远端恢复点。';emit(st);")
 return action_controller(s)
def schedule(s,mobile):
 if mobile:
  a="""const r=await InkBackup30.run(api,s,call)
    if(!r.Generation)fail('未收到备份目录。')
    if(plan!==s.series)return"""
  b="""const r=await InkBackup30.run(api,s,call)
    if(plan!==s.series)return
    const wait=InkBackup30.deferred(s,r)
    if(wait){if(wait.stop)cancelSeries(s,wait.message);else{s.seriesStatus=wait.message;scheduleSeries(s,wait.delay)}return}
    if(!r.Generation)fail('未收到备份目录。')"""
  s=once(s,a,b)
  s=once(s,"InkBackup30.wrote(s,r);if(!r.Backup30?.Unchanged)plan.completed++;plan.errors=0","InkBackup30.wrote(s,r);if(plan.sealed30&&Number.isInteger(r.BackupPlan30?.Completed))plan.completed=r.BackupPlan30.Completed;else if(!r.Backup30?.Unchanged)plan.completed++;plan.errors=0")
  s=once(s,"const dir=plan.dest.Provider==='s3'?plan.dest.Prefix+'/'+r.Generation:r.Generation","const dir=plan.dest.Provider==='s3'&&plan.dest.Prefix?plan.dest.Prefix+'/'+r.Generation:r.Generation")
  s=once(s,"s.seriesStatus='已核验 '+plan.completed+' / '+plan.limit+' 份 · '+dir","s.seriesStatus=(plan.sealed30?'本机计划新增 ':'已核验 ')+plan.completed+' / '+plan.limit+' 份 · '+dir")
  s=once(s,"s.seriesStatus='已核验 '+plan.completed+' 份 · 轮换恢复点 '+restored+' 个。较早备份仍在归档目录。'","s.seriesStatus=plan.sealed30&&!plan.dest.Endpoint?'本机计划新增 '+plan.completed+' 份 · '+r.Generation+'。历史恢复点仍在独立归档。':(plan.sealed30?'本机计划新增 ':'已核验 ')+plan.completed+' 份 · 轮换恢复点 '+restored+' 个。较早备份仍在归档目录。'")
 else:
  a=r'let De=await InkBackup30.run(M,V,Dr);if(De.Generation||l("\u672A\u6536\u5230\u5907\u4EFD\u76EE\u5F55\u3002"),Se!==V.series)return;'
  b=r'let De=await InkBackup30.run(M,V,Dr);if(Se!==V.series)return;let wait30=InkBackup30.deferred(V,De);if(wait30){if(wait30.stop)$i(V,wait30.message);else V.seriesStatus=wait30.message,Qs(V,wait30.delay);return}De.Generation||l("\u672A\u6536\u5230\u5907\u4EFD\u76EE\u5F55\u3002");'
  s=once(s,a,b)
  s=once(s,"InkBackup30.wrote(V,De),De.Backup30?.Unchanged||Se.completed++,Se.errors=0;","InkBackup30.wrote(V,De),Se.sealed30&&Number.isInteger(De.BackupPlan30?.Completed)?Se.completed=De.BackupPlan30.Completed:De.Backup30?.Unchanged||Se.completed++,Se.errors=0;")
  s=once(s,'let tt=Se.dest.Provider==="s3"?Se.dest.Prefix+"/"+De.Generation:De.Generation','let tt=Se.dest.Provider==="s3"&&Se.dest.Prefix?Se.dest.Prefix+"/"+De.Generation:De.Generation')
  s=once(s,r'V.seriesStatus="\u5DF2\u6838\u9A8C "+Se.completed+" / "+Se.limit+" \u4EFD \xB7 "+tt','V.seriesStatus=(Se.sealed30?"本机计划新增 ":"已核验 ")+Se.completed+" / "+Se.limit+" 份 · "+tt')
  s=once(s,r'V.seriesStatus="\u5DF2\u6838\u9A8C "+Se.completed+" \u4EFD \xB7 \u8F6E\u6362\u6062\u590D\u70B9 "+He+" \u4E2A\u3002\u8F83\u65E9\u5907\u4EFD\u4ECD\u5728\u5F52\u6863\u76EE\u5F55\u3002"','V.seriesStatus=Se.sealed30&&!Se.dest.Endpoint?"本机计划新增 "+Se.completed+" 份 · "+De.Generation+"。历史恢复点仍在独立归档。":(Se.sealed30?"本机计划新增 ":"已核验 ")+Se.completed+" 份 · 轮换恢复点 "+He+" 个。较早备份仍在归档目录。"')
 return s
def apply(root):
 p=root/'sync-adapters/client/client.go';s=p.read_text('utf8')
 if not re.search(r'\bDeferred30\s+string\b',s):
  p.write_bytes(once(s,'type Reply struct {','type Reply struct {\n Deferred30 string `json:",omitempty"`').encode())
 p=root/'editor30/backup30.js';s=p.read_text('utf8');p.write_bytes(controller(s).encode())
 p=root/'editor30/ui30.js'
 if p.is_file():
  s=p.read_text('utf8')
  a="bb.find(b=>b.textContent.includes('创建只读备份'))?.classList.add('u30-primary')"
  b="bb.find(b=>InkBackup30.isAction(b,'now'))?.classList.add('u30-primary')"
  if b not in s:p.write_bytes(once(s,a,b).encode())
 for rel,mobile in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:
  p=root/rel;raw=p.read_text('utf8');match=next(t for t in re.finditer(r'<script[^>]*>(.*?)</script>',raw,re.S) if 'const InkBackup30=' in t[1]);old=match[1]
  # Clean replay may embed the already-updated controller before the legacy
  # schedule wrapper is generated. Patch them independently.
  s=controller(old)
  if 'InkBackup30.deferred(' not in s:s=schedule(s,mobile)
  s=controls(s,mobile)
  if s==old:continue
  if raw.count(digest(old))!=1:raise RuntimeError("CSP mismatch")
  p.write_bytes((raw[:match.start(1)]+s+raw[match.end(1):]).replace(digest(old),digest(s)).encode())
 # Android's Java bridge is in a different CSP script. Only the approved
 # fixed-plan run operations get the same already bounded long job window.
 p=root/'android/android-shell/app/src/main/assets/index.html'
 raw=p.read_text('utf8');a="op==='syncUnified'&&payload.unified?.Op==='backup-plan30-run'";b="op==='syncUnified'&&['backup-plan30-run','backup-plan30-run-now'].includes(payload.unified?.Op)"
 if b not in raw:
  match=next(t for t in re.finditer(r'<script[^>]*>(.*?)</script>',raw,re.S) if a in t[1]);old=match[1];s=once(old,a,b)
  if raw.count(digest(old))!=1:raise RuntimeError('bridge CSP mismatch')
  p.write_bytes((raw[:match.start(1)]+s+raw[match.end(1):]).replace(digest(old),digest(s)).encode())
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);apply(p.parse_args().root)
