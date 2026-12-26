// SPDX-License-Identifier: GPL-3.0-only
// One timing state for each verified session. Scheduling never grants an authorization.
const InkPulse33=(()=>{
 const sessions=new WeakMap(),ts=()=>performance.now(),info=s=>{let t=sessions.get(s);if(!t){t={end:-Infinity,due:0,save:0,streak:0,heads:null,changed:true,dirty:null};sessions.set(s,t)}return t};
 const empty=s=>s?.risk32||s?.paused||s?.userHold||s?.disconnecting||s?.leaving||s?.pendingAdmin;
 const hidden=()=>globalThis.__inkWindowHidden33===true||document.visibilityState==='hidden'||document.hidden;
 const compact=h=>JSON.stringify(Object.entries(h||{}).map(([k,v])=>[k,(v||[]).map(x=>x.rev||x.ID||'').sort()]).sort((a,b)=>a[0].localeCompare(b[0])));
 function heads(s,h){const t=info(s),v=compact(h);t.changed=t.heads!==v;t.heads=v;if(t.changed){t.streak=0;s.quiet33=false}}
 function save(s,ids){const t=info(s);t.streak=0;t.save=ts()+2500;if(!Array.isArray(ids)||!ids.length)t.dirty=false;else if(t.dirty!==false){t.dirty||=new Set();for(const id of ids)if(typeof id==='string'&&id.length<=200&&t.dirty.size<64)t.dirty.add(id);else {t.dirty=false;break}}}
 function take(s,why){const t=info(s);t.due=0;t.reason='';s.cause33=why;s.quiet33=(why==='idle'||why==='wake'||why==='hub')&&!!s.firstConfirmed&&!s.problem31&&!s.queued32;t.changed=false;const ids=t.dirty;t.dirty=null;t.save=0;return ids}
 function finish(s,{error,more,again}){const t=info(s);s.quiet33=false;t.end=ts();
 if(error||t.changed)t.streak=0;else if(!more&&!again&&(s.cause33==='idle'||s.cause33==='wake'||s.cause33==='hub'))t.streak=Math.min(6,t.streak+1)}
 function cadence(s,hide=hidden()){const t=info(s);return hide?300000:t.streak>=6?300000:t.streak>=3?180000:60000}
 function plan(s,ms,why,mobile,panel,busy,hide=hidden()){
  if(!s||empty(s)||hide&&mobile||panel)return null;
  const t=info(s),n=ts(),local=t.save>0||why==='save';
  if(hide&&!local){why='idle';ms=cadence(s,true)}else if(local&&why!=='continue'){why='save';ms=Math.max(0,t.save-n)}
  if(why==='wake'&&Date.now()-(s.lastOK||0)<15000){why='idle';ms=cadence(s,hide)}
  if(why==='idle'||why==='hub'||why==='wake'||why==='retry')ms=Math.max(ms,t.end+20000-n);
  if(busy)return null;
  const back=Math.max(InkSync28.waitMs(s,ms),Math.max(0,(s.retryAt28||0)-Date.now()));
  t.due=n+back;t.reason=why;return {wait:back,why};
 }
 function reset(s){if(s)info(s).due=0}
 // Retain only the sync page subtree within its own mounted dialog and vault.
 function keep(v,root,local){const old=v?.board33;if(!old||v.local33!==local||!v.pairView33?.()||!v.dialog33||v.dialog33!==root.closest('dialog,[role="dialog"]')||!v.dialog33.isConnected)return false;
 if(old.parentNode!==root)root.prepend(old);return true}
 function panel(box,slot,guide,quick,tab,notify){
  let launched=false,was=false,arm;
  const has=()=>tab()===0&&!!(launched||(slot.childElementCount&&!slot.hidden)||(guide&&!guide.hidden));
  const active=()=>box.isConnected&&has();
  const update=()=>{if(!box.isConnected)return;let v=active();if(v===was)return;was=v;notify(v)};
  const open=e=>{if(!e.isTrusted||!e.target.closest('.s27-short'))return;launched=true;update();clearTimeout(arm);arm=setTimeout(()=>{launched=false;update()},1200)};
  quick?.addEventListener('click',open,true);
  const mo=new MutationObserver(()=>{launched=false;update()});mo.observe(slot,{childList:true,attributes:true,attributeFilter:['hidden']});if(guide)mo.observe(guide,{childList:true,attributes:true,attributeFilter:['hidden']});
  return {active,has,update,dispose(){clearTimeout(arm);mo.disconnect();quick?.removeEventListener('click',open,true)}}
 }
 return {hidden,info,heads,save,take,finish,cadence,plan,reset,keep,panel}
})();
