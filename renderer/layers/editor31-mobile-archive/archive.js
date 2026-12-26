// SPDX-License-Identifier: GPL-3.0-only
// Android-only presentation. Move the original trusted controls; never synthesize an activation.
function inkMobileArchive31(x){
 const q=(r,s)=>r?.querySelector(s),el=(t,c='',v='')=>{const e=document.createElement(t);if(c)e.className=c;if(v)e.textContent=v;return e},write=(e,v)=>{if(e&&e.textContent!==v)e.textContent=v};
 const svg=(d)=>{const ns='http://www.w3.org/2000/svg',e=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');for(const [k,v]of Object.entries({viewBox:'0 0 24 24',height:'17',width:'17',fill:'none',stroke:'currentColor','stroke-width':'1.65','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))e.setAttribute(k,v);p.setAttribute('d',d);e.append(p);return e};
 const ic={point:'M3.5 7h17v12.5h-17z M2.8 4.4h18.4v3H2.8z M9 11h6',loc:'M3.2 7.4V5.2h6l2.1 2.2h9.5v11.5H3.2z',recover:'M3 9h5 M3 9V4 M3.2 9a8.2 8.2 0 1 1 .5 7 M12 7.5V12l3 2',refresh:'M20 8.7A8.3 8.3 0 1 0 20 15 M20.5 4v5h-5'};
 const fold=(d,path)=>{const s=q(d,':scope>summary');if(!s)return;d.classList.add('m31-fold');if(!q(s,'svg'))s.prepend(svg(path))};
 const sw=(b,on,label)=>{b.classList.add('m31-sw');b.setAttribute('role','switch');b.setAttribute('aria-label',label);b.setAttribute('aria-checked',String(on));b.title=label};
 const local=q(x.backup,'.m30-backup-card'),remote=q(x.backup,'.s28-remote');if(!local||!remote)return;
 const find=k=>q(local,'[data-m30-backup='+k+']'),on=find('enable'),off=find('disable'),choose=find('choose'),now=find('now'),refresh=find('status'),field=q(local,'.m30-field'),line=q(local,'.m30-backup-status'),caption=q(local,'.m30-backup-caption'),head=q(local,':scope>strong'),cold=q(local,'.m30-cold'),choices=q(local,'select[aria-label="已核验的恢复点"]'),all=[...local.querySelectorAll('button')],preview=all.find(b=>b.textContent==='预览恢复点'),exportB=all.find(b=>b.textContent==='导出此恢复点为 ZIP'),importB=q(local,'[data-act="backup-menu"]'),choiceLine=exportB?.nextElementSibling,actions=q(local,'.m30-actions');
 if(!head||!line||!on||!off||!choose||!now||!refresh||!choices||!cold||!field||!preview||!importB||!choiceLine)return;
 const row=el('div','m31-heading'),switchBox=el('div','m31-switchbox'),bar=el('div','m31-local-status'),dir=el('div','m31-directory'),copy=el('div','m31-copy'),dirMeta=el('span','','正在核对…'),ops=el('div','m31-secondary'),recovery=el('section','m31-recovery'),label=el('label','m31-labeled'),cap=el('span','','选择恢复点'),holder=el('span','m31-selectwrap'),empty=el('small','m31-empty','尚无本机恢复点'),hint=el('span','m31-dir-title','备份目录');
 local.classList.add('m31-local');head.before(row);row.append(head,switchBox);sw(on,false,'本机定期备份');sw(off,true,'本机定期备份');switchBox.append(on,off);
 refresh.setAttribute('aria-label','刷新备份状态');refresh.title='刷新状态';refresh.replaceChildren(svg(ic.refresh));bar.append(line,refresh);copy.append(hint,dirMeta);dir.append(copy,choose);label.append(cap,holder);holder.append(choices);ops.append(preview,importB);recovery.append(label,empty,ops,exportB,choiceLine,cold);fold(cold,ic.recover);
 local.append(caption,bar,dir,field,now,recovery);actions.remove();x.backActions.remove();
 // A new view starts unverified, not temporarily enabled while the first native status is pending.
 on.disabled=true;off.hidden=true;now.disabled=true;let directoryReady=false,hadStatus=false;
 function localPaint(d){if(d?.target!=='local'||d.local!==x.api.vault())return;if(typeof d.ready==='boolean'){directoryReady=d.ready;hadStatus=true;write(dirMeta,directoryReady?(d.directoryLabel||'已选择独立备份目录'):'尚未选择独立目录');dirMeta.title=dirMeta.textContent}if(typeof d.enabled==='boolean'&&hadStatus){on.hidden=d.enabled;off.hidden=!d.enabled;on.disabled=!directoryReady||d.enabled;off.disabled=!d.enabled;choose.disabled=d.enabled;const freq=q(field,'select');freq.disabled=d.enabled;if(d.period&&d.enabled)freq.value=d.period;now.disabled=!directoryReady}
 const warn=d.warning||Number(d.failures)>0,ok=Number(d.coveredAt)>0&&d.pendingCount===0;bar.dataset.tone=warn?'warn':ok?'ok':'neutral';}
 const selection=()=>{const none=!choices.options.length||choices.hidden;label.hidden=none;preview.disabled=none;preview.hidden=false;empty.hidden=!none;ops.dataset.count=none?'1':'2';if(none)exportB.hidden=true};
 const mo=new MutationObserver(selection);mo.observe(choices,{childList:true,attributes:true,attributeFilter:['hidden']});selection();
 const target=q(remote,'.s27-target'),pane=q(x.work,'.m30-remote-plan'),freq=q(pane,'select[aria-label="备份间隔"]'),rotate=q(pane,'select[aria-label="备份保留方式"]'),count=q(pane,'select[aria-label="本次最多备份"]'),start=[...(pane?.querySelectorAll('button')||[])].find(b=>b.textContent.trim()==='启用定期备份'),originalNow=[...x.work.querySelectorAll('button')].find(b=>InkBackup30.isAction(b,'now')),stop=x.seriesStop;
 const onState=e=>{if(!x.box.isConnected)return;localPaint(e.detail);if(e.detail?.target==='remote'&&e.detail.local===x.api.vault())planPaint()};window.addEventListener('inkstone-backup-state30',onState);
 fold(target,ic.loc);fold(x.panels,ic.point);
 const planRow=el('div','m31-plan-row'),planCopy=el('div','m31-copy'),planHint=el('small'),begin=el('button','m31-switch-start'),cancel=el('button','','取消设置'),confirmBar=el('div','m31-confirmbar'),grid=el('div','m31-plan-grid'),countLabel=el('label','m30-field'),draftMsg=el('p','m31-draft-msg'),lifecycle={draft:false,dirty:false,owner:null,local:'',tab:-1};let lastState=null,cleanup=()=>{};
 function planPaint(){if(!pane||!start||!stop||!freq||!rotate||!count)return;const s=x.session(),p=s&&s.cfg?.Local===x.api.vault()?s.series:null,tab=x.active();if(lifecycle.owner!==s||lifecycle.local!==x.api.vault()||tab!==1){lifecycle.draft=false;lifecycle.dirty=false;lastState=null}lifecycle.owner=s;lifecycle.local=x.api.vault();lifecycle.tab=tab;if(p&&lastState!==p){lifecycle.dirty=false;lifecycle.draft=false}
 // Retain a staged adjustment only when the original plan was actually stopped.
 if(lastState&&!p&&lifecycle.dirty){lifecycle.draft=true;lifecycle.dirty=false}
 lastState=p||null;const draft=!p&&lifecycle.draft;if(p&&!lifecycle.dirty){freq.value=String(p.unit);rotate.value=p.rotate?'rotate':'limit';if([...count.options].some(o=>o.value===String(p.limit)))count.value=String(p.limit)}
 countLabel.hidden=count.hidden=rotate.value!=='limit';begin.hidden=!!p;begin.disabled=!s||s.paused||s.disconnecting||s.cfg?.ReadOnly;begin.setAttribute('aria-expanded',String(draft));stop.hidden=!p;start.hidden=!draft;confirmBar.hidden=!draft;freq.disabled=rotate.disabled=count.disabled=!p&&!draft;
 write(planHint,p?(p.sealed30&&p.planID?'计划已开启。':'已开启本次计划，等待首次归档。')+(p.rotate?'按近 7 日、4 周、12 月轮换。':'达到 '+p.limit+' 份后暂停。'):draft?'选择频率与轮换方式，确认授权后才会启动。':'按频率生成独立恢复点，可按日、周、月轮换。');
 draftMsg.hidden=!(p&&lifecycle.dirty);if(!draftMsg.hidden)write(draftMsg,'更改尚未生效。请先关闭原计划，再确认启用新设置。');pane.dataset.m31Plan=p?'active':draft?'draft':'off'}
 if(start&&stop&&originalNow&&freq&&rotate&&count){remote.classList.add('m31-remote');pane.classList.add('m31-plan');const prevInfo=q(pane,':scope>p');if(prevInfo)prevInfo.hidden=true;sw(begin,false,'定期按计划备份');sw(stop,true,'定期按计划备份');begin.type=cancel.type='button';planCopy.append(el('strong','','定期按计划备份'),planHint);planRow.append(planCopy,begin,stop);pane.prepend(planRow);planCopy.classList.add('m31-plan-copy');grid.append(freq.closest('label'),rotate.closest('label'));countLabel.append(el('span','','最多保留'),count);write(start,'确认启用计划');confirmBar.append(start,cancel);pane.append(grid,countLabel,draftMsg,confirmBar);
 // Stop remains the original trust-bound button. An unconfirmed draft never writes settings or credentials.
 const changed=()=>{if(x.session()?.series)lifecycle.dirty=true;planPaint()};
 for(const n of [freq,rotate,count])n.addEventListener('change',changed);
 const clicks=e=>{const b=e.target.closest('button');if(b!==begin&&b!==cancel||!e.isTrusted)return;e.preventDefault();e.stopPropagation();const s=x.session();if(!s||s.cfg?.Local!==x.api.vault()||s.series||s.paused||s.disconnecting||s.cfg.ReadOnly)return;
 lifecycle.draft=b===begin?!lifecycle.draft:false;if(lifecycle.draft){target.open=true}else if(b===cancel)target.open=false;planPaint()};
 x.backup.addEventListener('click',clicks,true);cleanup=()=>{x.backup.removeEventListener('click',clicks,true);for(const n of [freq,rotate,count])n.removeEventListener('change',changed)};
 originalNow.classList.add('m31-soft-create');x.work.append(originalNow);planPaint()}
 return {sync:planPaint,dispose(){mo.disconnect();cleanup();window.removeEventListener('inkstone-backup-state30',onState)}};
}

