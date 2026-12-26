// SPDX-License-Identifier: GPL-3.0-only
// Presentation owns no backup credentials or authorizations. Existing trusted action nodes remain intact.
function inkArchiveUI31(x){
 const {backup,work,panels}=x,one=(r,s)=>r?.querySelector(s),els=(r,s)=>[...(r?.querySelectorAll(s)||[])],el=(t,c='',v='')=>{const n=document.createElement(t);if(c)n.className=c;if(v)n.textContent=v;return n},write=(n,v)=>{if(n.textContent!==v)n.textContent=v};
 const remote=one(backup,'.s28-remote'),target=one(remote,'.s27-target'),type=one(target,'select'),fields=one(target,'.s28-bfields'),head=one(remote,'.s27-copy strong'),local=one(backup,'.u30-local-points'),cold=one(backup,'.c30cold');
 if(!remote||!target||!fields||!type||!work||!panels)return;
 const icon=(path)=>{const base='http://www.w3.org/2000/svg',svg=document.createElementNS(base,'svg'),p=document.createElementNS(base,'path');for(const [k,v]of Object.entries({viewBox:'0 0 20 20',width:'16',height:'16',fill:'none',stroke:'currentColor','stroke-width':'1.5','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))svg.setAttribute(k,v);p.setAttribute('d',path);svg.append(p);return svg};
 const summary=(d,path)=>{if(!d)return;d.classList.add('b31-fold');const s=one(d,':scope>summary'),ic=one(s,'svg');if(!ic)s.prepend(icon(path));one(s,'.c30cold-chevron')?.remove();const a=el('small','b31-meta');s.append(a);return a};
 const pointSummary=summary(local,'M3.5 6A7 7 0 1 1 3 12 M2.5 3.8v3.7h3.7 M10 6v4l2.6 1.5'),coldSummary=summary(cold,''),previewSummary=summary(panels,'M3.25 7.5h13.5v8.25a1 1 0 0 1-1 1H4.25a1 1 0 0 1-1-1z M2.5 3.25h15v4.25h-15z M8 10.5h4');
 const hint=el('small','b31-target-hint');one(target,'summary')?.append(hint);
 if(head&&[...type.options].some(o=>o.value==='folder'))write(head,'独立归档备份');
 const emptyP=one(remote,'.s27-empty p');if(emptyP)write(emptyP,'接入多端同步后，可将已核对的内容另存到独立目录或远端位置。');
 const lab=one(fields,':scope>label'),input=one(lab,'input'),pick=one(fields,':scope>button');if(lab&&input&&pick){const row=el('div','b31-loc'),cap=el('label','b31-pathlabel','备份位置地址'),line=el('div','b31-line');const id='b31-endpoint-'+crypto.randomUUID();input.id=id;cap.htmlFor=id;lab.before(row);row.append(cap,line);line.append(input,pick);lab.remove();write(pick,'选择目录');pick.setAttribute('aria-label','选择独立备份目录')}
 for(const b of els(fields,'button.s28-reveal'))b.classList.add('b31-eye');
 const now=els(work,'button').find(b=>InkBackup30.isAction(b,'now')),stop=els(x.box,'button').find(b=>InkBackup30.isAction(b,'stop')),start=els(work,'button').find(b=>b.textContent.trim()==='启用定期备份'),freq=one(work,'select[aria-label="备份间隔"]'),rot=one(work,'select[aria-label="备份保留方式"]'),limit=one(work,'select[aria-label="本次最多备份"]');
 if(!now||!stop||!start||!freq||!rot||!limit)return;
 const pane=start.closest('section'),grid=one(work,'.u30-grid2');if(!pane||!grid)return;
 work.classList.add('b31-work');pane.classList.add('b31-plan');const desc=one(pane,':scope>p');if(desc)desc.hidden=true;
 const copy=el('div','b31-copy'),sub=el('small'),name=el('strong','','定期按计划备份'),row=el('div','b31-switchrow'),begin=el('button','b31-switch'),action=el('div','b31-confirm'),cancel=el('button','','取消设置'),manual=el('div','b31-manual'),manualCopy=el('div','b31-copy'),manualTitle=el('strong','','手动归档'),manualHint=el('small','','按需保存当前已核对的内容，不必开启定期计划。');
 const unique='b31-plan-'+crypto.randomUUID();grid.id=unique;begin.type=cancel.type='button';for(const b of [begin,stop]){b.setAttribute('role','switch');b.setAttribute('aria-label','定期按计划备份');b.setAttribute('aria-controls',unique);b.classList.add('b31-switch')}begin.setAttribute('aria-checked','false');stop.setAttribute('aria-checked','true');
 copy.append(name,sub);row.append(copy,begin,stop);pane.prepend(row);write(start,'确认启用计划');start.classList.add('b31-submit');action.append(start,cancel);pane.append(action);now.classList.add('b31-now');manualCopy.append(manualTitle,manualHint);manual.append(manualCopy,now);work.append(manual);
 const state={draft:false,owner:null,local:'',lastSealed:null,lastIndex:-1};let disposed=false;
 const related=()=>x.active()===1&&x.box.isConnected&&x.api.vault()===x.session()?.cfg?.Local;
 function dest(p){const d=p?.dest;if(!d||!['folder','s3'].includes(d.Provider))return '';let a=d.Provider==='folder'?'本机独立目录':'S3 / R2';if(d.Provider==='folder'&&typeof d.Endpoint==='string'){const name=d.Endpoint.replace(/[\\/]+$/,'').split(/[\\/]/).pop();if(name)a+=' · '+name.slice(0,70)}if(d.Provider==='s3'&&typeof d.Endpoint==='string'&&d.Endpoint){try{a+=' · '+new URL(d.Endpoint).hostname}catch{}}return a}
 const scope=()=>x.session()?.cfg?.Local===x.api.vault()?x.session():null;
 function sync(index){if(disposed)return;const s=scope(),p=s?.series,lib=x.api.vault();if(state.owner!==s||state.local!==lib||index!==1){state.draft=false;state.lastSealed=null;state.owner=s;state.local=lib}
  const enrolled=p?.sealed30&&p.planID?p.planID:null;
  if(index===1&&enrolled!==null&&enrolled!==state.lastSealed){target.open=false;state.lastSealed=enrolled}
  if(!p)state.lastSealed=null;if(p)state.draft=false;state.lastIndex=index;
  write(hint,p?dest(p)+(enrolled?' · 已授权':' · 本次计划'):'');hint.hidden=!p;
  begin.hidden=!!p;begin.disabled=!s||!!s.paused||!!s.disconnecting||!!s.cfg.ReadOnly;begin.setAttribute('aria-expanded',String(state.draft));
  begin.setAttribute('title',state.draft?'取消尚未启用的设置':'设置并确认定期备份');stop.hidden=!p;
  sub.textContent=p?(enrolled?'计划已开启。':'计划已开启，等待首次归档。')+(p.rotate?'按近 7 日、4 周、12 月轮换。':'达到 '+p.limit+' 份后暂停。')+' 更改前请先关闭计划。':state.draft?'设置中，尚未启用。请选择频率与轮换策略，再确认启用。':'开启后按日、周、月轮换，或达到指定份数后暂停。';
  if(p){if([...freq.options].some(o=>o.value===String(p.unit)))freq.value=String(p.unit);rot.value=p.rotate?'rotate':'limit';if([3,7,30].includes(p.limit))limit.value=String(p.limit);limit.hidden=p.rotate}
  for(const n of [freq,rot,limit])n.disabled=!state.draft;action.hidden=!state.draft;pane.dataset.state=p?'active':state.draft?'draft':'off';
 }
 // Only these two new presentation controls are intercepted. Neither invokes a native backup action.
 const draft=e=>{if(!e.isTrusted||!related())return;const b=e.target.closest('button');if(b!==begin&&b!==cancel)return;e.stopPropagation();e.preventDefault();if(scope()?.series||begin.disabled)return;state.draft=b===begin?!state.draft:false;if(state.draft){target.open=true}else if(b===cancel){target.open=false}sync(1);if(b===cancel)begin.focus();else if(state.draft){const field=one(fields,'input');(field?.value?freq:type).focus()}};
 const container=work.parentElement;container.addEventListener('click',draft,true);
 const points=one(local,'select'),pre=one(panels,'select'),stores=one(cold,'select'),cs=els(cold,'select')[1];
 function summaries(){if(points&&pointSummary){const n=[...points.options].filter(o=>!!o.value).length;write(pointSummary,n?n+' 个恢复点':points.options[0]?.textContent?.includes('暂无本机增量恢复点')?'暂无恢复点':'')}if(coldSummary&&stores){const n=[...stores.options].filter(o=>!!o.value).length;write(coldSummary,n?n+' 个备份库':'')}if(previewSummary&&pre){const n=[...pre.options].filter(o=>!!o.value).length;write(previewSummary,n?n+' 条本机记录':'')}}
 const observer=new MutationObserver(summaries);for(const n of [points,pre,stores,cs].filter(Boolean))observer.observe(n,{childList:true});const changed=e=>{if(e.detail?.target==='remote'&&e.detail?.local===x.api.vault())sync(x.active())};window.addEventListener('inkstone-backup-state30',changed);summaries();sync(x.active());
 return {sync,dispose(){disposed=true;container.removeEventListener('click',draft,true);observer.disconnect();window.removeEventListener('inkstone-backup-state30',changed)}};
}
