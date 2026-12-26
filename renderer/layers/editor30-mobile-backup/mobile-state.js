// SPDX-License-Identifier: GPL-3.0-only
(()=>{
 'use strict';
 const values=new Map(),base=()=>window.InkstoneSyncCore?.localVault?.()||'',onTop=()=>document.visibilityState==='visible'&&window.InkstoneAndroidForeground!==false;
 let statusTimer;
 const arm=r=>{clearTimeout(statusTimer);if(r?.enabled&&onTop())statusTimer=setTimeout(()=>void request(),r.pendingCount||r.metadataPending||r.failures?12000:90000)};
 const emit=r=>{arm(r);if(r&&r.local===base()&&r.target==='local')window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:r}));return r};
 async function action(mode,local=base()){if(!local||!window.InkstoneNet?.available)return;const r=await window.InkstoneNet.request('archiveAction',{local,mode});return emit(r)}
 const request=()=>action('status').catch(()=>{}),resume=()=>{if(onTop())void action('resume30').catch(()=>{})};let started=false;
 const id=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(x);
 window.addEventListener('inkstone-archive-persisted30',e=>{const {local,ids}=e.detail||{};if(!id(local)||!Array.isArray(ids)||!ids.length)return;
   // Only identities from the completed, native-origin IDB transaction. Never send note text.
   const list=[...new Set(ids.filter(x=>x==='_meta'||id(x)))];for(let k=0;k<list.length;k+=64)void action('saved30:'+list.slice(k,k+64).join(','),local).catch(()=>{});
 });
 window.addEventListener('online',resume);document.addEventListener('visibilitychange',resume);
 window.addEventListener('inkstone-backup-state-request30',request);
 function update(){
  const local=base(),records=['local','remote'].map(k=>values.get(k)).filter(r=>r&&r.local===local&&r.enabled&&r.warning);
  const cloud=document.querySelector('.ink-unified-cloud-detail');if(cloud){let node=cloud.querySelector('.ink-backup-alert30');
   if(!records.length){node?.remove();return;}if(!node){node=document.createElement('section');node.className='ink-backup-alert30';node.setAttribute('role','status');cloud.append(node);}
   const fingerprint=JSON.stringify(records.map(r=>[r.target,r.pendingCount,r.failures,r.firstDirtyAt,r.message]));if(node.dataset.fingerprint===fingerprint)return;node.dataset.fingerprint=fingerprint;node.replaceChildren();
   for(const r of records){const p=document.createElement('p');p.textContent=(r.target==='remote'?'远端备份':'本机备份')+'：'+(r.pendingCount?('有 '+r.pendingCount+' 篇改动待备份'):r.failures>=3?'已连续失败 '+r.failures+' 次':'有改动待备份');node.append(p);
    if(r.target==='local'){const b=document.createElement('button');b.type='button';b.className='neutral';b.textContent='立即补备';b.onclick=e=>{if(e.isTrusted)void action('now').catch(()=>{p.textContent='未能安排补备，请在「自动备份」中检查目录授权。'})};node.append(b);}}
  }
 }
 window.addEventListener('inkstone-backup-state30',e=>{const r=e.detail;if(!r||r.local!==base()||!['local','remote'].includes(r.target))return;values.set(r.target,r);update();});
 document.addEventListener('visibilitychange',()=>{if(!onTop())clearTimeout(statusTimer)});
 const boot=()=>{if(started)return;if(!base()){setTimeout(boot,700);return;}started=true;resume();document.body.addEventListener('click',()=>setTimeout(update,80),{passive:true});};
 Object.defineProperty(window,'InkLocalBackup30',{value:Object.freeze({request,resume,hasWarning:()=>[...values.values()].some(r=>r.local===base()&&r.enabled&&r.warning)})});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
