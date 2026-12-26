# SPDX-License-Identifier: GPL-3.0-only
"""One-shot initial fixed-plan grant from foreground remembered cold source. No native ResumeHandle authority change."""
import argparse,base64,hashlib,re
from pathlib import Path
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def one(s,a,b):
 if s.count(a)!=1:raise RuntimeError(('cold-draft anchor',a,s.count(a)))
 return s.replace(a,b)
def controller(s):
 if 'function initialConsent30(' in s:return s
 s=one(s,'const sessions=new WeakMap();let current=null;','const sessions=new WeakMap(),initialConsents30=new WeakMap(),initialEpochs30=new WeakMap();let current=null;')
 a="async function run(api,s,call){const p=s.series,st=sessions.get(s);if(!p||!st||!demand(st))throw Error('备份计划已改变。');"
 b="""const routeFields30=['Provider','Local','Vault','Endpoint','Prefix','Region'];
 const privateSource30=['User','Password','Token','Key','Certificate','SFTPKey'];
 const route30=q=>routeFields30.map(k=>typeof q[k]==='string'?q[k]:q[k]==null||q[k]===''?'':null);
 const sameRoute30=(a,b)=>a.every((x,i)=>x!==null&&x===b[i]);
 const draftHandle30=h=>typeof h==='string'&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(h);
 function initialConsent30(api,s){
  const p=s?.series;
  // Only invoked by the actual 'enable periodic backup' handler immediately
  // after its explicit destination confirmation. Consent is memory-only.
  if(!p||p.sealed30||!s.cfg.ResumeHandle||s.cfg.Local!==api.vault()||!p.dest)return;
  const route=route30(s.cfg);if(route.slice(0,4).some(x=>!x)||route.includes(null))return;
  Object.freeze(p.dest);
  const at=Date.now(),epoch=(initialEpochs30.get(s)||0)+1;initialEpochs30.set(s,epoch);initialConsents30.set(p,{s,p,target:p.dest,route,local:s.cfg.Local,handle:s.cfg.ResumeHandle,epoch,at,until:at+120000});
 }
 function dropInitialConsent30(s){if(!s)return;initialEpochs30.set(s,(initialEpochs30.get(s)||0)+1);if(s.series)initialConsents30.delete(s.series)}
 function canUseInitial30(api,s,p,st,c){
  return !!(c&&c.s===s&&c.p===p&&c.epoch===(initialEpochs30.get(s)||0)&&c.target===p.dest&&c.local===api.vault()&&s.series===p&&s.cfg.ResumeHandle===c.handle&&!s.cfg.DraftHandle&&demand(st)&&!s.paused&&!s.userHold&&!s.cfg.ReadOnly&&!document.hidden&&api.ready()&&Date.now()>=c.at&&Date.now()<=c.until&&sameRoute30(c.route,route30(s.cfg))&&!privateSource30.some(k=>s.cfg[k]!=null&&s.cfg[k]!=='')&&/^[a-f0-9]{64}$/.test(st.headsHash||'')&&st.reconciled>=st.required&&st.reconciled<=Date.now()&&!st.requestID&&Date.now()-st.reconciled<=60000)
 }
 function sourceReauth30(){return {Deferred30:'source-reauth'}}
 async function coldInitial30(api,s,p,st,call,data){
  const consent=initialConsents30.get(p);initialConsents30.delete(p); // single use, even on a rejected query
  if(!canUseInitial30(api,s,p,st,consent))return sourceReauth30();
  const expected=st.headsHash,reconciled=st.reconciled,tick=st.tick;let draft;try{draft=await api.send({Op:'draft-info',Local:s.cfg.Local})}catch{return sourceReauth30()}
  const cfg=draft?.Config;
  if(!canUseInitial30(api,s,p,st,consent)||st.headsHash!==expected||st.reconciled!==reconciled||st.tick!==tick||!draft||draft.Error||draft.Enabled!==true||!cfg||!sameRoute30(consent.route,route30(cfg))||!draftHandle30(cfg.DraftHandle)||privateSource30.some(k=>cfg[k]!=null&&cfg[k]!==''))return sourceReauth30();
  // The already-present scoped native DraftHandle path authorizes this one
  // backup, without giving ResumeHandle Target rights or reading a password.
  // JSON transport omits undefined ResumeHandle. No session/route mutation.
  const exact=st.headsHash;
  let result;try{result=await call(s,'backup',{...data,ExpectedBackupHeads30:exact,ResumeHandle:undefined,DraftHandle:cfg.DraftHandle})}catch{return sourceReauth30()}
  if(!result||result.Error||!demand(st)||!result.Backup30?.ID||result.Backup30.ID!==result.Generation)return sourceReauth30();
  if(!safePlan(result.BackupPlan30))p.coldOneTime30=true;
  return result
 }
 async function run(api,s,call){const p=s.series,st=sessions.get(s);if(!p||!st||!demand(st))throw Error('备份计划已改变。');"""
 s=one(s,a,b)
 a="const r=await call(s,'backup',{Item:'incremental30',Target:p.dest,Confirm:true,ExpectedBackupHeads30:st.headsHash,BackupPlan30:{Unit:p.unit,Rotate:p.rotate,Limit:p.limit}});if(safePlan(r.BackupPlan30))"
 b="const data={Item:'incremental30',Target:p.dest,Confirm:true,ExpectedBackupHeads30:st.headsHash,BackupPlan30:{Unit:p.unit,Rotate:p.rotate,Limit:p.limit}};const r=s.cfg.ResumeHandle?await coldInitial30(api,s,p,st,call,data):await call(s,'backup',data);if(r?.Deferred30==='source-reauth')return r;if(safePlan(r.BackupPlan30))"
 s=one(s,a,b)
 s=one(s,"else if(code==='plan-disabled'){message='自动备份计划已停止；已有恢复点保留。'}","else if(code==='plan-disabled'){message='自动备份计划已停止；已有恢复点保留。'}\n else if(code==='source-reauth'){message='未能确认独立备份登记，不会重复提交。请先在多端同步重新核对已记住的连接，再登记独立备份位置。已有恢复点保留。'}")
 s=one(s,"stop:code==='plan-disabled'","stop:code==='plan-disabled'||code==='source-reauth'")
 a="async function stopPlan(api,s,cancel){if(!s)return;if(s.series){const st=sessions.get(s);if(st)st.revoking30=true;const r=await safeOp(api,s,'backup-plan30-stop');if(!r||r.Error){if(st)st.revoking30=false;throw Error(r?.Error||'未能撤销已保存的备份计划。')}}"
 b="""async function stopPlan(api,s,cancel){if(!s)return;if(s.series){const p=s.series,st=sessions.get(s);dropInitialConsent30(s);if(st)st.revoking30=true;
 // A not-yet-enrolled transient plan must be cancellable, but never mistake
 // an unreadable/lost native state for a successful revocation. In-flight
 // initial backups retain the existing native stop path.
 if(!p.sealed30&&!p.running){
  let status;try{status=await safeOp(api,s,'backup-plan30-state')}catch{}
  if(!status||status.Error||!status.BackupPlan30||typeof status.BackupPlan30.Enabled!=='boolean'||s.series!==p||api.vault()!==s.cfg.Local){if(st)st.revoking30=false;throw Error('尚未确认本机备份授权状态，请稍后重试停止。')}
  if(status.BackupPlan30.Enabled===false&&!status.BackupPlan30.PlanID){cancel(s,'本次独立备份尚未登记，已取消。已有恢复点保留。');return}
 }
 const r=await safeOp(api,s,'backup-plan30-stop');if(!r||r.Error){if(st)st.revoking30=false;throw Error(r?.Error||'未能撤销已保存的备份计划。')}}"""
 s=one(s,a,b)
 s=one(s,"function unbind(s){const st=sessions.get(s);","function unbind(s){dropInitialConsent30(s);const st=sessions.get(s);")
 s=one(s,"includeTips,action,fixedPlanAction,isAction}","includeTips,action,fixedPlanAction,isAction,initialConsent30,dropInitialConsent30}")
 return s
def wires(s,mobile):
 if 'InkBackup30.initialConsent30(' not in s:
  if mobile:
   s=one(s,"InkBackup30.bind(api,s,scheduleSeries,schedule);s.seriesStatus='已启用本次会话的增量备份","InkBackup30.bind(api,s,scheduleSeries,schedule);InkBackup30.initialConsent30(api,s);s.seriesStatus='已启用本次会话的增量备份")
   s=one(s,"const dir=plan.dest.Provider==='s3'&&plan.dest.Prefix?","if(plan.coldOneTime30){cancelSeries(s,'本次恢复点已核验，但未登记定期授权；不会重复尝试。已有恢复点保留。');return}\n    const dir=plan.dest.Provider==='s3'&&plan.dest.Prefix?")
  else:
   s=one(s,'InkBackup30.bind(M,me,Qs,Ht),me.seriesStatus=','InkBackup30.bind(M,me,Qs,Ht),InkBackup30.initialConsent30(M,me),me.seriesStatus=')
   s=one(s,'let tt=Se.dest.Provider==="s3"&&Se.dest.Prefix?','if(Se.coldOneTime30){$i(V,"本次恢复点已核验，但未登记定期授权；不会重复尝试。已有恢复点保留。");return}let tt=Se.dest.Provider==="s3"&&Se.dest.Prefix?')
 # An actual user changing target input/type/picker revokes still-unconsumed
 # initial cold consent; routine internal clearFields/erase doesn't.
 if "InkBackup30.dropInitialConsent30(x.session())" not in s:
  s=one(s,"root.addEventListener('input',e=>{if(!owned())return;if([fields.Endpoint","root.addEventListener('input',e=>{if(!owned())return;if(e.isTrusted)InkBackup30.dropInitialConsent30(x.session());if([fields.Endpoint")
  s=one(s,"type.onchange=()=>{if(!owned())return;epoch++;erase();configure();invalidate()};","type.onchange=e=>{if(!owned())return;if(e?.isTrusted)InkBackup30.dropInitialConsent30(x.session());epoch++;erase();configure();invalidate()};")
  s=one(s,"pick.onclick=async e=>{if(!e.isTrusted||!x.api.pick||!owned())return;const l=x.api.vault()","pick.onclick=async e=>{if(!e.isTrusted||!x.api.pick||!owned())return;InkBackup30.dropInitialConsent30(x.session());const l=x.api.vault()")
 # Single-backup cold ResumeHandle remains intentionally blocked by native.
 # Give a natural reconnect direction; sealed manual run-now is unaffected.
 if mobile:
  a="if(op==='backup')await InkBackup30.manual(api,s,schedule,()=>s===session&&!busy);"
  b="if(op==='backup'&&s.cfg.ResumeHandle)fail('请先在多端同步重新核对已记住的连接，再创建独立备份；也可登记本机加密的定期备份计划。');"+a
 else:
  a='if(ge==="backup")await InkBackup30.manual(M,V,Ht,()=>V===T&&!K);'
  b='if(ge==="backup"&&V.cfg.ResumeHandle)l("请先在多端同步重新核对已记住的连接，再创建独立备份；也可登记本机加密的定期备份计划。");'+a
 if b not in s:s=one(s,a,b)
 return s
def apply(root):
 p=root/'editor30/backup30.js';old=p.read_text('utf8');p.write_bytes(controller(old).encode())
 for rel,mobile in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:
  p=root/rel;d=p.read_text('utf8');m=next(x for x in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'const InkBackup30=' in x[1]);old=m[1]
  s=wires(controller(old),mobile)
  if s==old:continue
  if d.count(digest(old))!=1:raise RuntimeError('CSP')
  p.write_bytes((d[:m.start(1)]+s+d[m.end(1):]).replace(digest(old),digest(s)).encode())
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);apply(p.parse_args().root)
