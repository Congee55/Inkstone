// SPDX-License-Identifier: GPL-3.0-only
// Existing backups are inspected only on an explicit local action; no credentials, write policy or active vault changes.
const InkColdRestoreUI30=(()=>{
'use strict';
function mount(card,api){
 if(!card||card.querySelector('.c30cold')||typeof window.inkVaultArchive!=='function')return;
 const el=(tag,cl='',value='')=>{const n=document.createElement(tag);if(cl)n.className=cl;if(value)n.textContent=value;return n};
 const btn=v=>{const b=el('button','',v);b.type='button';return b};
 function icon(){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('fill','none');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d','M2.75 7V5.5A1.5 1.5 0 0 1 4.25 4h3l1.6 1.8h6.9a1.5 1.5 0 0 1 1.5 1.5v6.9a1.5 1.5 0 0 1-1.5 1.5h-2M5 9.5l-2 2 2 2m-1.6-2h4.4a3 3 0 0 1 3 3v1.3');p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width','1.45');p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');svg.append(p);return svg}
 const root=el('details','c30cold'),hd=el('summary'),legend=el('span','c30cold-legend','从已有备份目录恢复'),chev=el('span','c30cold-chevron'),body=el('div','c30cold-body'),info=el('p','c30cold-help','选择以前使用的备份目录。先校验恢复点，再还原为新副本，不会替换当前笔记库。'),pick=btn('选择已有备份目录'),controls=el('div','c30cold-pick'),forms=el('div','c30cold-form'),tail=el('div','c30cold-actions'),pre=btn('校验并预览'),apply=btn('恢复为独立副本'),status=el('p','c30cold-status');
 hd.append(icon(),legend,chev);controls.append(pick);root.append(hd,body);body.append(info,controls,forms,status,tail);status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.tabIndex=-1;tail.append(pre,apply);
 function select(label){const l=el('label','c30cold-field'),t=el('span','',label),v=el('select'),wrap=el('span','c30cold-selectwrap');v.setAttribute('aria-label',label);wrap.append(v);l.append(t,wrap);forms.append(l);return v}
 const stores=select('备份库'),points=select('恢复点');card.append(root);
 const scope=api.vault();let busy=false,rows=[],valid=null,disposed=false;const live=()=>!disposed&&root.isConnected&&scope===api.vault(),id=v=>typeof v==='string'&&v.length>0&&v.length<=512,safeN=v=>Number.isSafeInteger(v)&&v>=0,cur=()=>rows.find(s=>s.storeId===stores.value),snap=()=>cur()?.rows.find(r=>r.id===points.value);
 const text=(v,t='idle')=>{if(!live())return;status.textContent=v;status.dataset.tone=t};
 function state(){const st=cur(),pt=snap();forms.hidden=!rows.length;tail.hidden=!rows.length;pick.disabled=busy;stores.disabled=busy;points.disabled=busy||!st?.rows.length;pre.disabled=busy||!pt;apply.disabled=busy||!pt||valid?.storeId!==st?.storeId||valid?.snapshotId!==pt?.id;pick.dataset.primary=String(!rows.length);pre.dataset.primary=String(!!rows.length&&apply.disabled);apply.dataset.primary=String(!apply.disabled);root.setAttribute('aria-busy',String(busy));}
 const placeholder=(v,str)=>{const o=new Option(str,'');o.selected=true;v.replaceChildren(o)};
 function storeOptions(){placeholder(stores,'选择要恢复的备份库');rows.forEach((s,i)=>{const title=(typeof s.name==='string'&&s.name.trim()?s.name.trim():'备份库 '+(i+1)),short=typeof s.vaultId==='string'?s.vaultId.slice(0,8):'';stores.add(new Option(title+(short?' · '+short:'')+'（'+s.rows.length+' 个恢复点）',s.storeId))});pointOptions()}
 function pointOptions(){valid=null;const r=cur();placeholder(points,!r?'先选择备份库':r.rows.length?'选择恢复点':'这个备份库没有可用恢复点');for(const v of r?.rows||[]){const date=Number.isFinite(v.createdAt)&&v.createdAt>0?new Date(v.createdAt).toLocaleString():'时间未知';points.add(new Option(date+(safeN(v.notes)?' · '+v.notes+' 篇笔记':''),v.id))}state()}
 stores.addEventListener('change',()=>{pointOptions();text('')});points.addEventListener('change',()=>{valid=null;text('');state()});
 const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
 const native=async(kind,args={})=>{let r=await window.inkVaultArchive({action:kind,...args});if(r==null&&!args.storeId)return null;if(r==null&&kind==='localColdRestore30')return null;const j=r?.jobId;if(!id(j))throw Error('identity');const start=Date.now();while(r.busy){if(!live())throw Error('stale');if(Date.now()-start>45*60e3)throw Error('timeout');await pause(375);if(!live())throw Error('stale');r=await window.inkVaultArchive({action:'status'});if(r?.jobId!==j)throw Error('identity')}if(!live())throw Error('stale');if(r.error)throw Error('native');return r};
 function sanitize(b){if(!b||!Array.isArray(b.stores))throw Error('identity');const seen=new Set(),out=[];for(const s of b.stores){if(!s||!id(s.storeId)||seen.has(s.storeId)||!Array.isArray(s.rows))continue;seen.add(s.storeId);const pts=new Set(),r=[];for(const v of s.rows){if(!v||!id(v.id)||pts.has(v.id))continue;pts.add(v.id);r.push(v)}out.push({...s,rows:r})}return out}
 async function run(kind){
  if(busy||!live())return;const st=cur(),pt=snap(),s=st?.storeId,t=pt?.id;
  if(kind!=='localDiscover30'&&(!st||!pt))return;
  if(kind==='localColdRestore30'&&(valid?.storeId!==s||valid?.snapshotId!==t||!window.confirm('将已校验的恢复点还原为独立副本。接下来请选择新副本的上级目录；当前笔记库不会切换或被覆盖。')))return;
  if(kind==='localDiscover30'){rows=[];valid=null;storeOptions()}busy=true;state();
  text(kind==='localDiscover30'?'正在读取所选目录中的恢复点…':kind==='localColdPreview30'?'正在校验备份，当前笔记不会改动…':'请选择新副本的上级目录，并等待还原完成…');
  try{
   const args=kind==='localDiscover30'?{}:{storeId:s,snapshotId:t},r=await native(kind,args);if(!live())return;
   if(kind==='localDiscover30'){
    if(!r){text('未选择备份目录。');return}rows=sanitize(r.discovery);storeOptions();const skipped=Number(r.discovery.skipped)||0,tail=skipped>0?' 有 '+skipped+' 项无法识别，已跳过。':'';
    text(rows.length?'读取到 '+rows.length+' 个备份库。请选择备份库和恢复点。'+tail:'所选目录没有可用的砚记增量恢复点。完整 ZIP 请使用「导入与导出」。'+tail,rows.length?'neutral':'warn');return;
   }
   if(!r?.result&&kind==='localColdRestore30'){valid=null;text('未创建新副本。');return}
   const a=r?.result;if(!a||a.storeId!==s||a.snapshotId!==t||cur()?.storeId!==s||snap()?.id!==t)throw Error('identity');
   if(kind==='localColdPreview30'){
    valid={storeId:s,snapshotId:t};const counts=[safeN(a.notes)?a.notes+' 篇笔记':'',safeN(a.assets)?a.assets+' 个附件':''].filter(Boolean);text('校验通过'+(counts.length?'：'+counts.join('、'):'')+'。当前笔记库未改动。','ok')
   }else{valid=null;text('已恢复为独立副本'+(typeof a.path==='string'&&a.path?'：'+a.path:'。')+' 当前笔记库未切换。','ok')}
  }catch(e){if(!live())return;valid=null;text(e?.message==='native'?'未能读取或校验备份。请确认目录可读、文件完整和目标磁盘空间充足，再重试。':e?.message==='timeout'?'等待时间较长，未确认任务结果。请先查看备份目录。':'未能核对这次任务的恢复点。未确认恢复成功，请重新选择并校验。','warn')}
  finally{busy=false;if(live())state()}
 }
 controls.classList.add('c30cold-toolbar');for(const [b,op]of [[pick,'localDiscover30'],[pre,'localColdPreview30'],[apply,'localColdRestore30']])b.addEventListener('click',e=>{if(e.isTrusted)void run(op)});
 storeOptions();return root;
}
return {mount};
})();
