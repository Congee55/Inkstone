// SPDX-License-Identifier: GPL-3.0-only
// Presentation only. No IPC, credential access, synthetic clicks, or timer-based state estimates.
const InkConnected31=(()=>{
'use strict';
const node=(tag,cls='',label='')=>{const n=document.createElement(tag);if(cls)n.className=cls;if(label)n.textContent=label;return n};
const set=(n,text)=>{if(n.textContent!==text)n.textContent=text};
const hide=(n,v)=>{if(n.hidden!==v)n.hidden=v};
// SPDX-License-Identifier: GPL-3.0-only. Keep the original preference/authorization controls and event handlers.
function deadline31(work,ms=45000){let clock;try{return Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{clock=setTimeout(()=>reject(Error('请求超时，结果尚未核实。请刷新状态后重试。')),ms)})]).finally(()=>clearTimeout(clock))}catch(e){clearTimeout(clock);throw e}}
function mobile31(x,cap,device){
 const m=x.mobileUI31,media=x.media28;if(x.desktop||!m||!media||!device)return ()=>{};
 const controls=device.querySelector('.s28-controls'),durable=x.durable28,du=durable.closest('details.s28-durable-wrap');
 const capMeta=node('small','c31-pill c31-cap-count'),devMeta=node('small','c31-dev-meta','查看设备与授权'),mediaMeta=node('small','c31-dev-meta');cap.querySelector('summary').append(capMeta);device.querySelector('summary').append(devMeta);media.querySelector('summary').append(mediaMeta);media.open=false;media.classList.add('c31-fold');
 // Identity and both background preferences now live together, not in a separate disclosure.
 controls.append(durable);du?.remove();durable.classList.add('c31-mobile-durable');
 const row=(button,title,where)=>{const r=node('div','c31-pref'),n=node('span','',title);r.append(n,button);where.prepend(r);button.classList.add('c31-toggle');button.setAttribute('role','switch');button.setAttribute('aria-label',title);return r};
 const bgRow=row(m.bg,'允许本次会话后台同步',controls),resumeRow=row(m.start,'打开此库时自动恢复双向同步',durable),off=node('button','c31-toggle');
 off.type='button';off.setAttribute('role','switch');off.setAttribute('aria-label','打开此库时自动恢复双向同步');off.setAttribute('aria-checked','true');resumeRow.append(off);
 const cleanup=node('div','c31-clear-credentials'),stop=m.stop;stop.before(cleanup);cleanup.append(stop);stop.classList.add('c31-durable-action');
 const note=node('p','c31-durable-note');note.setAttribute('role','status');note.hidden=true;durable.append(note);let ticket=null,uncertain=false;
 const guard=()=>x.active()===0&&x.box.isConnected&&!!x.api.vault()&&(!x.session()||x.session()?.cfg.Local===x.api.vault());
 const oldStop=stop.onclick;
 const retryState=node('button','c31-query-state','刷新授权状态');retryState.type='button';retryState.hidden=true;note.after(retryState);
 const say=t=>{hide(note,!t);set(note,t)};
 async function verifiedState(local){const result=await deadline31(()=>x.api.send({Local:local,Op:'persistent-state'}),20000);if(!result||result.Error||typeof result.Enabled!=='boolean')throw Error('暂时无法核实授权状态，请刷新后重试。');if(guard()&&x.api.vault()===local)await deadline31(()=>m.refreshState(),20000);return result}
 retryState.onclick=async e=>{if(!e.isTrusted||ticket||!guard())return;const local=x.api.vault(),t=ticket={button:retryState,label:'查询中…'};paint();try{const v=await verifiedState(local);if(guard()&&x.api.vault()===local){uncertain=false;say(v.Enabled?'此设备仍有后台授权。':'已确认此设备没有后台授权。')}}catch(err){if(guard())say(err.message)}finally{if(ticket===t)ticket=null;paint()}};
 async function change(sender,e){
  if(!e.isTrusted||sender.disabled||!guard()||ticket||uncertain||x.sync31?.()?.loading||sender===off&&(stop.disabled||stop.hidden))return;
  const local=x.api.vault(),was=!!m.getState()?.Enabled,old=x.message?.textContent;
  if(sender===off&&!was)return;
  if(was&&!window.confirm('清除本机保存的此连接凭据，并关闭自动恢复与后台授权？本机笔记和远端文件不变。'))return;
  const t=ticket={button:sender,label:was?'清除中…':'授权中…'};say(was?'正在关闭后台授权并清除本机凭据…':'正在保存后台预取授权…');paint();
  try{await deadline31(()=>oldStop.call(stop,e),90000);if(!guard()||local!==x.api.vault())return;const v=await verifiedState(local);if(!guard()||local!==x.api.vault())return;
   if(!!v.Enabled===was)say(x.message?.textContent&&x.message.textContent!==old?x.message.textContent:(was?'凭据未清除，仍保留原授权；可以重试。':'授权未生效，请检查同步状态后重试。'));else say(was?'已关闭后台授权并清除本机凭据。':'后台预取授权已保存。')
  }catch(err){if(guard()&&local===x.api.vault()){uncertain=true;say(err?.message||'授权处理未完成，请刷新授权状态。')}}finally{if(ticket===t)ticket=null;paint()}
 }
 stop.onclick=e=>change(stop,e);off.onclick=e=>change(off,e);
 const blocked=new Map();
 function lock(btn,reason){if(reason){if(!blocked.has(btn))blocked.set(btn,{disabled:btn.disabled,title:btn.title});btn.disabled=true;btn.title=reason}
 else if(blocked.has(btn)){const prev=blocked.get(btn);btn.disabled=prev.disabled;btn.title=prev.title;blocked.delete(btn)}}
 for(const label of media.querySelectorAll(':scope>label')){const input=label.querySelector('input[type=checkbox]'),select=label.querySelector('select');if(input){label.classList.add('c31-pref','c31-media-pref');input.classList.add('c31-toggle');input.setAttribute('role','switch')}if(select){label.classList.add('c31-select-row');const holder=node('span','c31-select-wrap');select.before(holder);holder.append(select)}}
 const clear=[...media.querySelectorAll(':scope>button')].find(n=>n.textContent==='清理下载缓存');if(clear){const foot=node('div','c31-cache-line');clear.before(foot);foot.append(clear)}
 function paint(){const st=m.getState(),sess=x.session(),capText=cap.querySelector('.c31-cap-source')?.textContent||'',ok=capText.split(/\r?\n/).filter(v=>/^已验证[：:]/.test(v)).length;set(capMeta,ok?ok+' 项已验证':sess?.cfg?.ReadOnly?'只读':'待核对');capMeta.dataset.tone=ok?'ok':'neutral';const mode=sess?.linkPolicy?.mode,cache=sess?.linkPolicy?.cacheMiB;const modes={smart:'智能按需',wifi:'仅 Wi-Fi',all:'全部下载',manual:'手动下载'};set(mediaMeta,mode?[modes[mode]||'查看策略',Number.isFinite(cache)?'缓存 '+cache+' MiB':''].filter(Boolean).join(' · '):'查看策略');
 hide(bgRow,!!m.bg.hidden);m.bg.setAttribute('aria-checked',String(!!sess?.background));m.start.setAttribute('aria-checked','false');hide(off,!st?.ResumeOnOpen);hide(resumeRow,!!m.start.hidden&&!st?.ResumeOnOpen);hide(cleanup,!!stop.hidden);cleanup.dataset.erase=String(!!st?.Enabled);if(st?.Enabled){stop.setAttribute('aria-label','关闭后台授权并清除本机凭据')}else{stop.removeAttribute('aria-label')}
 const gate=x.sync31?.()?.loading?'正在核对同步状态，请稍后操作。':'';
 const reason=ticket?ticket.label+' 请稍后操作。':uncertain?'授权结果待核实，请先刷新授权状态。':gate;
 for(const btn of [stop,off,m.start,m.bg]){lock(btn,reason);if(ticket?.button===btn){btn.setAttribute('aria-busy','true');btn.dataset.c31Pending=ticket.label}else{btn.removeAttribute('aria-busy');delete btn.dataset.c31Pending}}
 if(ticket&&!note.hidden)note.classList.add('c31-working');else note.classList.remove('c31-working');
 if(gate&&!ticket&&!uncertain)say(gate);else if(!gate&&note.textContent==='正在核对同步状态，请稍后操作。')say('');
 hide(retryState,!uncertain);retryState.disabled=!!ticket;retryState.setAttribute('aria-busy',String(ticket?.button===retryState));set(retryState,ticket?.button===retryState?'查询中…':'刷新授权状态')
 }
 return paint
}

function board(x,compose){
 const b=compose(x),q=(root,sel)=>root?.querySelector(sel),{sync,box,run,end,list28:list}=x;
 const state=q(sync,'.s27-state'),actions=q(state,'.s27-buttons'),oldReview=list?.closest('.s28-review');if(!state||!actions||!oldReview)return b;
 const tag=x.desktop?'c31-desktop':'c31-mobile';box.classList.add('c31-sync-ui',tag);
 const copy=node('div','c31-current'),head=node('div','c31-head'),kicker=node('span','c31-kicker','当前服务'),name=node('strong','c31-name'),pill=node('span','c31-pill c31-live-pill'),mark=node('i','c31-dot'),pillLabel=node('span'),status=node('p','c31-live-state');
 pill.append(mark,pillLabel);mark.setAttribute('aria-hidden','true');head.append(name,pill);copy.append(kicker,head,status);state.prepend(copy);copy.hidden=true;
 run.classList.add('c31-check');end.classList.add('c31-stop');
 const alert=node('div','c31-alert'),alertIcon=node('span','c31-alert-icon','!'),alertText=node('span','c31-alert-text'),recover=node('button','c31-recover');alertIcon.setAttribute('aria-hidden','true');alertText.setAttribute('role','status');recover.type='button';alert.append(alertIcon,alertText,recover);state.after(alert);alert.hidden=true;
 const review=node('section','c31-review s28-review'),rh=node('div','c31-review-head'),heading=node('strong','','待核对项目'),count=node('span','c31-pill c31-count'),empty=node('div','c31-clear'),check=node('span','c31-checkmark','✓'),emptyCopy=node('span','c31-clear-copy','所有项目已完成核对，本地与远端数据保持一致，暂无冲突项'),refresh=node('button','c31-refresh'),reload=node('span','c31-reload','↻'),rfTitle=node('span','','刷新核对'),info=node('p','c31-no-proof');refresh.type='button';for(const el of [reload,check])el.setAttribute('aria-hidden','true');refresh.append(rfTitle,reload);empty.append(check,emptyCopy,refresh);rh.append(heading,count);oldReview.replaceWith(review);review.append(rh,list,empty,info);review.hidden=true;
 const cap=x.cap28,device=x.actions?.closest('.s28-section');for(const fold of [cap,device])if(fold){fold.classList.add('c31-fold');fold.open=false;}
 const capSource=q(cap,':scope>div'),checks=node('ul','c31-cap-rows');let capCache=null,capVerified=0;
 if(capSource){capSource.classList.add('c31-cap-source');capSource.after(checks)}
 const pairing=x.pairing;let pairPanel=null;
 function tidyPair(){if(!x.desktop||!pairing)return;const btn=[...pairing.querySelectorAll('button')].find(v=>v.textContent.trim()==='显示三分钟配对码');if(!btn||btn.closest('.c31-pair-line'))return;
 const parent=btn.parentElement,labels=[...parent.querySelectorAll(':scope>label')].filter(v=>v.querySelector('input[type=checkbox]')),discover=labels.find(v=>v.textContent.includes('三分钟内允许附近设备发现'));if(!discover)return;const row=node('div','c31-pair-line');btn.before(row);row.append(discover,btn);btn.classList.add('c31-pair-button');pairPanel=parent}
 function displayCapabilities(){if(!capSource)return;const value=capSource.textContent||'';if(value===capCache)return;capCache=value;capVerified=0;const frag=document.createDocumentFragment();for(const line of value.split(/\r?\n/).filter(Boolean)){const match=/^(已验证|未验证)[：:]\s*(.+)$/.exec(line),ok=match?.[1]==='已验证';if(ok)capVerified++;const li=node('li','c31-cap-row'),icon=node('span','c31-cap-status',ok?'✓':match?'!':'·');li.dataset.tone=match?(ok?'ok':'warn'):'neutral';icon.setAttribute('aria-hidden','true');li.setAttribute('aria-label',line);li.append(icon,node('span','',match?match[2]:line));frag.append(li)}checks.replaceChildren(frag)}
 const dest=x.desktop&&[...x.actions.querySelectorAll('button')].find(v=>v.textContent.trim()==='独立备份与迁移'),options=x.actions?.closest('.s28-controls');if(dest&&options){const footer=node('div','c31-options-foot');dest.before(document.createComment('Destination in this vault, not legacy import'));options.append(footer);footer.append(dest)}
 const capMeta=q(cap,'.u30-summary'),devMeta=q(device,'.u30-summary');capMeta?.classList.add('c31-pill','c31-cap-count');devMeta?.classList.add('c31-dev-meta');
 const paintMobile=mobile31(x,cap,device);
 let lastBusy=false,clicked=false,recovering=false,localIssue='',disposed=false,lastView=null;
 function current(){try{return x.sync31?.()||null}catch{return null}}
 function guard(e){return e.isTrusted&&!disposed&&box.isConnected&&x.active()===0}
 recover.addEventListener('click',async e=>{if(!guard(e)||recovering||clicked)return;const st=current();if(!st||st.busy)return;if(!st.recoverLabel&&!localIssue){x.run.scrollIntoView({block:'nearest'});x.run.focus({preventScroll:true});return}
 const repair=st.recoverLabel?x.recover31:x.refresh31;if(typeof repair!=='function')return;recovering=true;localIssue='';draw();try{await deadline31(repair,155000)}catch(err){localIssue=err?.message||'恢复未完成，请重试。'}finally{recovering=false;if(!disposed)draw()}});
 refresh.addEventListener('click',async e=>{if(!guard(e)||recovering)return;const st=current();if(!st||st.busy||clicked||st.phase!=='active'||st.error||st.items!==0||!st.consistent||!st.confirmed)return;
 clicked=true;localIssue='';draw();try{await deadline31(x.refresh31,155000)}catch(err){localIssue=err?.message||'刷新核对未完成，请重试。'}finally{clicked=false;if(!disposed)draw()}
 });
 function draw(){if(disposed)return;const s=current(),sess=x.session(),phase=s?.phase||'local',isErr=!!(s?.error||localIssue),busy=!!s?.busy,items=Number.isSafeInteger(s?.items)&&s.items>=0?s.items:null;
  const proof=!!(sess&&phase==='active'&&s.confirmed&&s.consistent&&!isErr&&items===0);
  const wasClear=lastView===sess&&lastBusy;const showBusy=!!(sess&& !isErr&&items===0&&((busy&&(phase==='active'||phase==='refresh'))||clicked)&& (wasClear||clicked));lastBusy=proof||showBusy;lastView=sess;
  const view=!!s&&(!!sess||phase==='closed'||phase==='retry'||isErr);
  state.classList.toggle('c31-live',view);hide(copy,!view);sync.classList.toggle('c31-with-error',isErr);hide(alert,!isErr&&!recovering);
  if(isErr||recovering){set(alertText,recovering?'正在恢复同步连接并核对…':String(s?.error||localIssue)+(busy?' 正在核对，请稍后操作。':''));set(recover,recovering?'恢复中…':s?.recoverLabel||(localIssue?'重试':'查看核对摘要'));recover.disabled=busy||recovering;recover.setAttribute('aria-busy',String(recovering));recover.title=busy&&!recovering?'正在核对，请稍后操作。':''}
  const tone=isErr?'warn':busy||clicked?'accent':phase==='paused'||phase==='pending'||(items??0)>0?'warn':proof?'ok':'neutral';
  pill.dataset.tone=tone;
  set(name,sess?(x.providers28?.[sess.cfg.Provider]||'同步服务'):'尚未连接');
  set(pillLabel,isErr?(phase==='closed'?'会话已关闭':phase==='pending'?'等待重新确认':'连接需处理'):(busy||clicked)?'正在同步':phase==='paused'?'已暂停':phase==='pending'?'等待确认':(items??0)>0?'有项目待核对':proof?'已同步':phase==='active'&&s?.confirmed?'已开启自动同步':phase==='readonly'?'只读连接':phase==='connecting'?'连接中':phase==='refresh'?'正在核对':'未连接');
  const stateText=isErr?(phase==='pending'?'请核对最新摘要':'连接异常'):busy||clicked?'正在核对':phase==='readonly'?'只读核对':phase==='paused'?'已暂停':phase==='pending'?'等待确认':proof?'已同步':items>0?'有项目待核对':phase==='active'?'等待核对':phase==='closed'?'等待重连':'尚未确认';
  const brief=[(proof&&!busy&&!clicked?'✓ ':'')+'状态：'+stateText];
  if(Number.isFinite(s?.lastOK)&&s.lastOK>0)brief.push('最近成功 '+new Date(s.lastOK).toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'}));
  if(phase==='active'&&s?.confirmed&&!isErr){if(s.listening)brief.push('正在实时监听变更');else if(s.polling)brief.push('正在定期核对变更');else brief.push('已开启自动同步')}
  const desc=brief.join(' · ');set(status,desc);status.title=desc;
  hide(review,!sess&&!isErr);set(count,items===null?'尚未核对':items+' 项待处理');count.dataset.tone=items>0?'warn':'neutral';
  hide(empty,!proof&&!showBusy);const loading=busy||clicked;empty.dataset.checking=String(loading);set(emptyCopy,loading?'正在重新核对本地与远端数据…':'所有项目已完成核对，本地与远端数据保持一致，暂无冲突项');set(check,loading?'…':'✓');set(rfTitle,clicked?'刷新中…':'刷新核对');refresh.disabled=loading;refresh.title=busy&&!clicked?'正在同步中，稍后可刷新核对。':'';refresh.setAttribute('aria-busy',String(clicked));
  // The list contains only genuine normalized review items. A closed or unverified connection cannot show a green success row.
  const unknown=!proof&&!showBusy&&!items;hide(info,!unknown);if(unknown)set(info,isErr?'连接恢复后可重新核对当前数据。':phase==='pending'?'确认同步前，将重新核对本地与远端。':phase==='readonly'?'当前为只读连接，尚未确认双端一致。':'尚未完成本轮核对。');
  paintMobile();displayCapabilities();if(capMeta&&capVerified>0)set(capMeta,capVerified+' 项已验证');if(capMeta){const ok=!isErr&&!!sess&&/^\d+ 项已验证$/.test(capMeta.textContent);capMeta.dataset.tone=ok?'ok':'neutral'}
 }
 // C28 mutates its legacy status text asynchronously. Observe source nodes, never our own writes.
 const mo=new MutationObserver(draw);for(const el of [x.message,list,x.run])if(el)mo.observe(el,el===x.run?{attributes:true,attributeFilter:['disabled'],childList:true}:{childList:true});
 const layoutObserver=new MutationObserver(()=>{tidyPair();displayCapabilities()});if(pairing)layoutObserver.observe(pairing,{childList:true,subtree:true});if(capSource)layoutObserver.observe(capSource,{childList:true});tidyPair();
 const oldSync=b.sync,dispose=b.dispose;b.sync=i=>{oldSync(i);if(i===0)draw()};b.dispose=()=>{disposed=true;mo.disconnect();layoutObserver.disconnect();dispose()};draw();return b
}
return {board};
})();

