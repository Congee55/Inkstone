// SPDX-License-Identifier: GPL-3.0-only
// Only immutable body reads overlap. A parent proof, approval, application or
// publication always goes through the existing serialized path. No timers.
const InkRead35=(()=>{
 const plans=new WeakMap,keys=new WeakMap;
 async function key(s,id,make){let k=keys.get(s);if(!k){k=new Map;keys.set(s,k)}if(k.has(id))return k.get(id);const v=await make(s.cfg.Vault,id);if(k.size<20000)k.set(id,v);return v}
 function start(s){stop(s);plans.set(s,{cache:new Map,seen:new Set})}
 function stop(s){const p=plans.get(s);if(p){p.cache.clear();plans.delete(s)}}
 function fill(s,order,i,heads,local,valid,read){
  const p=plans.get(s);if(!p||!valid()||s.userHold||s.paused||s.risk32||s.choice||s.cfg.ReadOnly)return;
  for(const k of order.slice(i,i+3)){const hh=heads[k],row=s.rows[k];
   // Only absent local items. No speculative media or comparison/fork reads.
   if(!valid()||p.cache.size>=3||local.has(k)||row?.pending?.length||hh?.length!==1||hh[0].kind!=='note'||hh[0].deleted)continue;
   const h=hh[0],t=k+'/'+h.rev;if(p.seen.has(t))continue;p.seen.add(t);
   p.cache.set(t,Promise.resolve().then(()=>{if(plans.get(s)!==p||!valid()||s.paused||s.userHold)throw Error('已停止预取');return read(s,k,h)}).then(v=>({v}),e=>({e})))
  }
 }
 function take(s,k,rev){const p=plans.get(s),t=k+'/'+rev,f=p?.cache.get(t);if(f)p.cache.delete(t);return f}
 return {key,start,stop,fill,take}
})();
