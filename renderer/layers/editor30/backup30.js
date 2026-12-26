// SPDX-License-Identifier: GPL-3.0-only
// Scoped per renderer session. No endpoint, token, plaintext title or note text in the status journal.
const InkBackup30=(()=>{
 const sessions=new WeakMap(),initialConsents30=new WeakMap(),initialEpochs30=new WeakMap();let current=null;
 const fixedButtons30=new WeakMap,liveButtons30={now:null,stop:null};
 function isAction(node,kind){const a=fixedButtons30.get(node);return !!(a&&liveButtons30[a.kind]===node&&(!kind||kind===a.kind))}
 function transientStop30(node){
  if(!isAction(node,'stop'))return false;
  const s=fixedButtons30.get(node).session(),st=s&&sessions.get(s),p=s?.series;
  // Recognition only: cancellation still checks native plan state and scope.
  return !!(st&&p&&p===st.plan&&p.sealed30!==true&&demand(st))
 }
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
 }
 function hashText(s){let h=2166136261;for(const c of String(s??'')){h^=c.codePointAt(0);h=Math.imul(h,16777619)}return h>>>0}
 function stamp(api){const m=new Map;for(const n of api.notes()){if(n&&n.id)m.set(n.id,[n.revision??'',n.updated??n.updatedAt??'',!!n.trash,hashText(n.folder)].join('\0'))}return m}
 const pending=(st)=>st.known ? st.dirty.size : null;
 function emit(st){if(st!==current||st.local!==st.api.vault())return;refreshActionLabels();const t=Date.now(),n=pending(st);const warning=st.failures>=3||!!(n&&st.since&&t-st.since>=st.interval);const message=st.blocked|| (st.failures?'远端备份未完成，已保留上一恢复点。':n?('有 '+n+' 篇笔记尚未备份'):!st.covered?'等待首次对账和备份':'远端恢复点已覆盖本轮核对的改动');window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:{local:st.local,target:'remote',enabled:true,coveredAt:st.covered,pendingCount:n,firstDirtyAt:st.since,failures:st.failures,warning,message}}))}
 function refresh(st){const now=stamp(st.api),base=st.baseline||st.seen;if(base){if(st.baseline)st.dirty.clear();for(const [k,v] of now)if(base.get(k)!==v)st.dirty.add(k);for(const k of base.keys())if(!now.has(k))st.dirty.add(k)}st.seen=now;if(st.dirty.size&&!st.since)st.since=Date.now();if(!st.dirty.size)st.since=0}
 function ledgerKey(st){return typeof st.plan.planID==='string'&&/^[a-f0-9-]{16,80}$/.test(st.plan.planID)?'inkstone-remote-backup-coverage/v2/'+st.local+'/'+st.plan.planID:''}
 function ledger(st,restore){const k=ledgerKey(st);if(!k)return;try{if(restore){const v=JSON.parse(localStorage.getItem(k)||'null');if(!v||v.cover!==st.covered||!Array.isArray(v.rows)||v.rows.length>50000)return;st.baseline=new Map(v.rows);st.since=Number.isFinite(v.since)?v.since:0;st.known=true;refresh(st)}else if(st.baseline){localStorage.setItem(k,JSON.stringify({cover:st.covered,since:st.since,rows:[...st.baseline]}))}}catch{}}
 function persistDirty(st){const k=ledgerKey(st);if(k&&st.lastSavedSince!==st.since){st.lastSavedSince=st.since;ledger(st,false)}}
 function bind(api,s,wake,sync){let state=sessions.get(s);if(state&&state.plan===s.series)return state;
 const st={api,s,plan:s.series,local:s.cfg.Local,interval:Math.max(60000,s.series?.interval||3600000),wake,sync,dirty:new Set(),known:false,since:0,covered:0,failures:0,tick:0,reconciled:0,required:1,failUntil:0,blocked:'',seen:null};current=st;sessions.set(s,st);refresh(st);emit(st);return st}
 function demand(st){return !st.revoking30&&st===current&&st.s.series===st.plan&&st.api.vault()===st.local&&!st.s.disconnecting&&!st.s.leaving}
 function request(local,sync,id){window.dispatchEvent(new CustomEvent('inkstone-sync-request-reconciliation30',{detail:{local,id}}));sync(0)}
 function afterSave(){const st=current;if(!st||!demand(st))return;st.tick++;refresh(st);st.required=Date.now();st.requestID=null;st.headsHash='';persistDirty(st);emit(st);if(!st.s.series.running&&Date.now()>=Math.max(st.checked||0,st.covered)+st.interval&&Date.now()>=st.failUntil)st.wake(st.s,30000)}
 function ready(api,s,wake,sync){let st=bind(api,s,wake,sync);const discard=()=>{st.force30=false;st.forceUntil30=0};if(!demand(st)){discard();return false}refresh(st);if(st.failUntil>Date.now()){discard();wake(s,st.failUntil-Date.now());return false}
 if(api.mobilePolicy&&s.series.dest.Provider==='s3'&&!['wifi','wired','unmetered'].includes(s.linkPolicy?.link)){discard();st.blocked='远端备份等待 Wi-Fi；请在本机自动备份中查看本地恢复点。';emit(st);wake(s,60000);return false}
 if(!st.headsHash||!st.reconciled||st.reconciled<st.required||st.requestID||Date.now()-st.reconciled>60000){discard();st.blocked='先核对已保存的改动，再更新远端恢复点。';emit(st);if(!st.requestID){st.requestID=crypto.randomUUID();st.requestAt=Date.now()}request(st.local,sync,st.requestID);wake(s,3000);return false}
 st.blocked='';st.start=st.tick;st.candidate=new Map(st.seen);return true}
 function wrote(s,r){const st=sessions.get(s);if(!st||!demand(st)||!r?.Backup30?.ID)return;st.covered=r.Backup30.At;st.checked=Date.now();st.failures=0;st.failUntil=0;st.blocked='';st.known=true;st.baseline=st.candidate||new Map(st.seen);st.dirty.clear();st.since=0;refresh(st);ledger(st,false);emit(st)}
 function failed(s){const st=sessions.get(s);if(!st||!demand(st))return 60000;st.failures++;st.headsHash='';st.reconciled=0;st.requestID=null;const delay=Math.min(900000,15000*2**Math.min(6,st.failures-1));st.failUntil=Date.now()+delay;emit(st);return delay}
 function unbind(s){dropInitialConsent30(s);const st=sessions.get(s);if(st!==current||!st)return;window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:{local:st.local,target:'remote',enabled:false,coveredAt:st.covered,pendingCount:pending(st),failures:st.failures,warning:false,message:'已停止本次会话的远端备份；已有恢复点保留。'}}));current=null;refreshActionLabels()}
 function activate(){const st=current;if(!st||!demand(st)||st.plan.running||document.hidden)return;const now=Date.now();if(now<st.failUntil)return;refresh(st);if(now>=(st.checked||0)+st.interval){st.required=now;st.requestID??=crypto.randomUUID();request(st.local,st.sync,st.requestID);st.wake(st.s,500)}emit(st)}
 window.addEventListener('inkstone-local-save',afterSave);
 window.addEventListener('inkstone-sync-reconciled30',e=>{const st=current;if(!st||!demand(st)||e.detail?.local!==st.local)return;if(st.requestID&&(e.detail.requestID!==st.requestID||!/^[a-f0-9]{64}$/.test(e.detail.headsHash||'')))return;st.headsHash=/^[a-f0-9]{64}$/.test(e.detail.headsHash||'')?e.detail.headsHash:'';st.requestID=null;st.reconciled=Date.now();if(!st.plan.running&&st.reconciled>=Math.max((st.checked||0)+st.interval,st.failUntil)){st.wake(st.s,20)}})
 window.addEventListener('online',activate);window.addEventListener('focus',activate);document.addEventListener('visibilitychange',()=>{if(!document.hidden)activate()})
 window.addEventListener('inkstone-backup-state-request30',e=>{if(current&&demand(current)&&(!e.detail?.local||e.detail.local===current.local))emit(current)});
 async function catalog(api,d,v,local,rows){const r=await api.send({...d,Local:local,Vault:v,Op:'backup-inspect',Item:'catalog30',Confirm:true,Target:d});if(api.vault()!==local)throw Error('库已切换。');if(r?.Error||!r)throw Error(r?.Error||'未能读取远端恢复点。');const map=new Map;for(const x of rows||[])if(x?.id)map.set(x.id,x);for(const x of r.BackupEntries30||[])if(x?.ID)map.set(x.ID,{id:x.ID,time:x.Time,keepTip30:!!x.Tip});return [...map.values()]}
 async function manual(api,s,schedule,valid){
 if(!valid()||s.paused||s.cfg.ReadOnly||!api.ready())throw Error('请先恢复双向同步并保存改动。');
 const local=api.vault(),id=crypto.randomUUID();await new Promise((resolve,reject)=>{let done=false;const finish=fn=>{if(done)return;done=true;clearTimeout(timer);window.removeEventListener('inkstone-sync-reconciled30',heard);fn()};
 const heard=e=>{if(e.detail?.local!==local||e.detail?.requestID!==id||!/^[a-f0-9]{64}$/.test(e.detail?.headsHash||''))return;s.manualBackupHeads30=e.detail.headsHash;setTimeout(()=>finish(()=>valid()&&api.vault()===local?resolve():reject(Error('库已切换，请重新核对。'))),0)};
 const timer=setTimeout(()=>finish(()=>reject(Error('尚未完成双向核对，未发布远端恢复点。请检查联网或待处理变更。'))),45000);window.addEventListener('inkstone-sync-reconciled30',heard);request(local,schedule,id)});
 if(api.mobilePolicy&&typeof api.mobilePolicy==='function'){const p=await api.mobilePolicy(local);if(!['wifi','wired','unmetered'].includes(p?.link))throw Error('请连 Wi-Fi 再创建远端备份，本机备份不受影响。')}
 }
 const tries=new WeakMap;
 function safeOp(api,s,op,heads){if(op==='backup-plan30-ready'&&!/^[a-f0-9]{64}$/.test(heads||''))throw Error('请先完成本轮双向核对。');return api.send({Op:op,Local:s.cfg.Local,Vault:s.cfg.Vault,Confirm:op!=='backup-plan30-state',...(op==='backup-plan30-ready'?{ExpectedBackupHeads30:heads}:{})})}
 function safePlan(p){return p?.Enabled===true&&['1','24','168','month'].includes(p.Unit)&&[3,7,30].includes(p.Limit)&&['folder','s3'].includes(p.Provider)}
 async function recover(api,s,wake,sync,get){if(!s||s.series||s.cfg.ReadOnly||s.paused||s.cfg.Local!==api.vault()||!s.lastOK||Date.now()-(tries.get(s)||0)<60000)return;tries.set(s,Date.now());
 try{const p=(await safeOp(api,s,'backup-plan30-state'))?.BackupPlan30;if(get()!==s||s.series||!safePlan(p)||s.cfg.Local!==api.vault())return;
 s.series={sealed30:true,planID:p.PlanID,dest:{Provider:p.Provider},completed:p.Completed||0,errors:0,limit:p.Limit,rotate:p.Rotate,unit:p.Unit,interval:p.Unit==='month'?new Date(new Date().getFullYear(),new Date().getMonth()+1,1).valueOf()-new Date(new Date().getFullYear(),new Date().getMonth(),1).valueOf():Number(p.Unit)*3600000};
 const st=bind(api,s,wake,sync);st.covered=p.LastAt||0;st.checked=p.LastAt||0;st.known=false;st.failures=p.Failures||0;st.blocked=p.NeedsReview?'远端恢复点需要重新核对。':'已恢复本机加密保存的备份计划，等待核对。';ledger(st,true);emit(st);wake(s,Math.max(20,Math.min(st.interval,(st.checked+st.interval)-Date.now())))}catch{}}
 const routeFields30=['Provider','Local','Vault','Endpoint','Prefix','Region'];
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
 async function run(api,s,call){const p=s.series,st=sessions.get(s);if(!p||!st||!demand(st))throw Error('备份计划已改变。');
 if(p.sealed30){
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
 if(r.Error)throw Error(r.Error);return r}
 const data={Item:'incremental30',Target:p.dest,Confirm:true,ExpectedBackupHeads30:st.headsHash,BackupPlan30:{Unit:p.unit,Rotate:p.rotate,Limit:p.limit}};const r=s.cfg.ResumeHandle?await coldInitial30(api,s,p,st,call,data):await call(s,'backup',data);if(r?.Deferred30==='source-reauth')return r;if(safePlan(r.BackupPlan30)){p.sealed30=true;p.stored30=true;p.planID=r.BackupPlan30.PlanID}else{p.notSaved30=true}
 return r}
 async function stopPlan(api,s,cancel){if(!s)return;if(s.series){const p=s.series,st=sessions.get(s);dropInitialConsent30(s);if(st)st.revoking30=true;
 // A not-yet-enrolled transient plan must be cancellable, but never mistake
 // an unreadable/lost native state for a successful revocation. In-flight
 // initial backups retain the existing native stop path.
 if(!p.sealed30&&!p.running){
  let status;try{status=await safeOp(api,s,'backup-plan30-state')}catch{}
  if(!status||status.Error||!status.BackupPlan30||typeof status.BackupPlan30.Enabled!=='boolean'||s.series!==p||api.vault()!==s.cfg.Local){if(st)st.revoking30=false;throw Error('尚未确认本机备份授权状态，请稍后重试停止。')}
  if(status.BackupPlan30.Enabled===false&&!status.BackupPlan30.PlanID){cancel(s,'本次独立备份尚未登记，已取消。已有恢复点保留。');return}
 }
 const r=await safeOp(api,s,'backup-plan30-stop');if(!r||r.Error){if(st)st.revoking30=false;throw Error(r?.Error||'未能撤销已保存的备份计划。')}}try{const k=ledgerKey(sessions.get(s));if(k)localStorage.removeItem(k)}catch{}cancel(s)}
 async function force(api,s,wake,sync,get){if(!s||!s.series?.sealed30||s.series.running)return;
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
 else if(code==='source-reauth'){message='未能确认独立备份登记，不会重复提交。请先在多端同步重新核对已记住的连接，再登记独立备份位置。已有恢复点保留。'}
 else throw Error('备份未返回可识别的状态。');
 // Deferred is not a new failure or a successful coverage receipt.
 st.blocked=message;emit(st);return {message,delay,stop:code==='plan-disabled'||code==='source-reauth'}
 }
 function includeTips(rows,kept){const ids=new Set(kept.map(x=>x.id));return [...(rows||[]).filter(x=>x.keepTip30&&!ids.has(x.id)),...kept]}
 function message(s){return s?.series?.sealed30?'已在本机加密保存计划。':s?.series?.notSaved30?'本次备份已完成；计划仅本次会话有效。':''}
 return {bind,ready,wrote,failed,unbind,catalog,manual,recover,run,stopPlan,message,force,deferred,includeTips,action,fixedPlanAction,isAction,initialConsent30,dropInitialConsent30,transientStop30};
})();
