// SPDX-License-Identifier: GPL-3.0-only
// Delays affect only opportunities to run an existing authorized scan; never commit a dirty editor or reset a failure by typing.
const InkRealtime30=(()=>{
 const states=new WeakMap(),now=()=>performance.now();
 const state=(s,t)=>{let a=states.get(s);if(!a){a={hot:t,first:0,lastWake:-1e6,heads:null};states.set(s,a)}return a};
 function notify(s,reason,t=now()){if(!s)return 0;const a=state(s,t);a.hot=t;
  if(reason==='save'){if(!a.first)a.first=t;return Math.max(0,Math.min(350,a.first+1100-t))}
  if(reason==='wake'&&t-a.lastWake<220)return -1;
  if(reason==='wake')a.lastWake=t;return 25
 }
 function scan(s,heads,t=now()){const a=state(s,t);a.first=0;
  // No note content or credentials retained. Unordered heads, including multiple conflict heads, are a network activity hint only.
  let count=0,moved=false;const m=new Map();
  for(const [k,v] of Object.entries(heads||{})){if(++count>20000){a.heads=null;return}const rev=Array.isArray(v)?v.map(x=>x.rev||x.ID||'').sort().join('|'):'';m.set(k,rev);if(a.heads&&a.heads.get(k)!==rev)moved=true}
  if(!a.heads||moved||a.heads.size!==m.size){a.hot=t;a.gen=(a.gen||0)+1}a.heads=m
 }
 function delay(s,t=now()){const a=state(s,t),idle=Math.max(0,t-a.hot),p=s.cfg.Provider;
  if(['github','gitea','forgejo'].includes(p))return idle<45000?12000:idle<180000?30000:75000;
  if(['onedrive','googledrive','dropbox'].includes(p))return idle<45000?5500:idle<180000?15000:40000;
  if(s.linkPolicy&&['mobile','metered','cellular'].includes(s.linkPolicy.link))return idle<45000?5500:idle<180000?12000:30000;
  return idle<45000?2200:idle<180000?7000:24000
 }
 function resume(s,fn){if(!s)return Promise.resolve().then(fn);if(s.fgChecking30)return s.fgChecking30;
 const checked=Promise.resolve().then(fn).finally(()=>{if(s.fgChecking30===checked)s.fgChecking30=null});s.fgChecking30=checked;return checked}
 function online(s){if(s&&!s.rateLimited30)s.retryAt28=0}
 function reconciled(s,api,more,warnings,again){
 if(!s||more||again||warnings.length||!api.ready()||s.cfg.Local!==api.vault()||s.cfg.ReadOnly||s.downgraded||s.holdForLink||s.userHold||s.paused||s.pendingAdmin||s.disconnecting||s.stopping||s.remotePending29||s.heldMedia?.size||s.heldUploads?.size||s.heldDownloads?.size||document.hidden)return false;
 const t=now(),a=state(s,t);if(a.gen!==a.done||!a.lastSignal||t-a.lastSignal>=300000){a.done=a.gen;a.lastSignal=t;const local=s.cfg.Local;queueMicrotask(()=>{if(api.ready()&&api.vault()===local&&!s.paused&&!s.disconnecting&&!s.userHold)window.dispatchEvent(new CustomEvent('inkstone-sync-reconciled30',{detail:{local}}))})}return true
 }
 return {notify,scan,delay,resume,online,reconciled}
})();