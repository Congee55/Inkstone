// SPDX-License-Identifier: GPL-3.0-only
// Sync presentation and per-session retry timing. Never interpret labels as permission or reopen a provider.
const InkSync28=(()=>{
'use strict';
const el=(tag,cls='',label='')=>{const n=document.createElement(tag);n.className=cls;if(label)n.textContent=label;return n};
const btn=(text,click)=>{const b=el('button','s28-sub',text);b.type='button';b.addEventListener('click',e=>{if(e.isTrusted)click()});return b};
const title=(text,sub='')=>{const n=el('header','s28-title');n.append(el('strong','',text));if(sub)n.append(el('small','',sub));return n};
function waitMs(s,requested,now=Date.now()){return Math.max(0,requested||0,s?.retryAt28?Math.min(300000,s.retryAt28-now):0)}
function retry(s,kind,errors,now=Date.now()){if(!s)return;if(kind==='temporary'&&!s.paused){s.retryAt28=now+Math.min(300000,1000*2**Math.min(Math.max(1,errors),9))}else s.retryAt28=0}
// Never copy secret input values. Keep the real element/handler and the underlying session state.
// A user-approved one-shot action may wait for a safe scan/watch boundary, but never take over an active admin operation.
async function idle28(s,current,busy,stop,resume,owned){
 if(!s||s!==current()||s.pendingAdmin||s.disconnecting||s.leaving||s.userHold||!owned())throw Error('连接或备份位置已变化，请重新核对。');
 if(!busy())return;
 const before=s.paused;s.pendingAdmin=true;stop();
 try{for(let n=0;n<90&&busy();n++){if(current()!==s||s.disconnecting||s.leaving||s.userHold||s.paused!==before||!owned())throw Error('备份操作已取消，原笔记未改动。');await new Promise(resolve=>setTimeout(resolve,100))}
 if(busy()||s!==current()||!owned()||s.userHold||s.disconnecting||s.leaving||s.paused!==before)throw Error('当前操作尚未结束或位置已变化，请稍后重试。');
 }finally{s.pendingAdmin=false;if(s===current()&&!s.paused&&!s.disconnecting)resume()}
}
function board(x,create){const b=create(x),{box,sync,backup,hist,settings,top,info,run,end,actions,pairing,panels,connect,message}=x;box.classList.add('s28');
 const c=box.querySelector('.s27-state'),notice=el('div','s28-note'),state=el('div','s28-state-copy'),kind=el('span','s28-kicker','此笔记库'),name=el('strong'),subtitle=el('small'),dot=el('i','s28-dot');
 c.prepend(state);state.append(dot,kind,name,subtitle);top.hidden=true;notice.hidden=true;notice.append(message);c.after(notice);pairing.classList.add('s28-pair');pairing.setAttribute('aria-label','设备配对');settings.prepend(title('手动连接','选择一处独立的同步位置。已有笔记库请选择「加入已有库」。'));settings.querySelector(':scope>.s27-note')?.remove();
 const advanced=settings.querySelector('.s27-advanced'),profile=[...settings.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent==='本库连接配置');if(profile)profile.classList.add('s28-profile');if(advanced)advanced.classList.add('s28-advanced');
 // Host local pairing can only start after a writable session is verified. Explain that gate visibly where tapped,
 // instead of forcing an unrelated picker open or requesting network/camera on a configuration-only click.
 const quick=box.querySelector('.s27-quick'),pairHint=el('section','s28-pair-guide');quick.after(pairHint);pairHint.hidden=true;
 for(const q of quick.querySelectorAll('.s27-short'))q.addEventListener('click',e=>{if(!e.isTrusted||x.session()||!x.desktop)return;e.stopImmediatePropagation();e.preventDefault();const lan=q.innerText.includes('局域网');pairHint.replaceChildren(title(lan?'局域网直连':'配对手机',lan?'先连接可写的同步库。两台设备连接同一网络后，在这里生成临时直连码。':'先新建或加入可写的同步库。连接成功后，在这里生成三分钟配对码。'),btn('配置同步位置',()=>{pairHint.hidden=true;settings.scrollIntoView({block:'nearest'});(settings.querySelector('.s27-provider>button')||x.select)?.focus({preventScroll:true})}),btn('收起',()=>{pairHint.hidden=true;q.focus()}));pairHint.hidden=false},true);
 const ac=el('details','s28-section'),opt=el('div','s28-controls');ac.append(el('summary','','设备与连接选项'),opt);actions.before(ac);opt.append(actions);
 // The grant list is a sibling of the original action toolbar. Keep it inside the disclosure,
 // and never leave one-time material behind if the user closes or clears its preview.
 const device=x.device28;let deviceMo=null;
 if(device){device.classList.add('s28-devices');opt.append(device);
  const clearOne=()=>{const row=device.querySelector('.s28-grant-once');if(row){const i=row.querySelector('input');if(i){i.value='';i.type='password'}row.remove()}};
  const polishDevices=()=>{for(const raw of device.querySelectorAll(':scope>p')){
   if(!/^(设备|管理端)\s*·/.test(raw.firstChild?.textContent||''))continue;const txt=raw.firstChild;if(txt.nodeType===3){const nm=el('span','s28-device-label',txt.textContent);txt.replaceWith(nm);raw.classList.add('s28-device-row')}
  }const input=device.querySelector(':scope>input[aria-label="一次性显示的设备令牌"]');
  if(input){const hint=input.previousElementSibling,reveal=input.nextElementSibling,del=reveal?.nextElementSibling;const row=el('section','s28-grant-once');input.before(row);if(hint?.tagName==='P')row.append(hint);row.append(input);if(reveal?.tagName==='BUTTON')row.append(reveal);if(del?.tagName==='BUTTON'){row.append(del);del.addEventListener('click',e=>{if(e.isTrusted)clearOne()},{once:true})}}
  if(!ac.open)clearOne();
  };
  deviceMo=new MutationObserver(polishDevices);deviceMo.observe(device,{childList:true,subtree:true});ac.addEventListener('toggle',()=>{if(!ac.open)clearOne()});polishDevices();
 }
 const detailsOf=(node,heading,cl)=>{if(!node)return null;const d=el('details','s28-section '+cl);d.append(el('summary','',heading));node.before(d);d.append(node);return d};
 const list=x.list28,cap=x.cap28,media=x.media28,durable=x.durable28;cap?.classList.add('s28-section');media?.classList.add('s28-media');media?.classList.add('s28-section');const durableWrap=detailsOf(durable,'设备后台授权','s28-durable-wrap');if(info)opt.prepend(info);const warnWrap=el('section','s28-review');if(list){list.before(warnWrap);warnWrap.append(title('待核对项目','仅下列项目需要处理，未冲突的笔记继续同步。'),list);list.classList.add('s28-review-list')}
 // All destinations reflect a specific operation. Don't clear the user's in-progress form when they open and close a
 // preview without filling a backup target. Reset/deauthorize only when a distinct backup target is actually selected.
 const remote=backup.querySelector(':scope>.s27-card:last-of-type'),local=backup.querySelector(':scope>.s27-card:first-of-type');local?.classList.add('s28-local');remote?.classList.add('s28-remote');panels.classList.add('s28-section');hist.classList.add('s28-history');sync.classList.add('s28-sync');backup.classList.add('s28-backup');
 let noticeTab=0;const enrichMessage=(changes)=>{const s=x.session(),txt=(message.textContent||'').trim();const normal=!txt||txt==='未连接'||/^(已完成本轮核对|正在核对逐设备清单)/.test(txt);const i=x.active();if(changes?.some?.(r=>r.target===message))noticeTab=i;if(i===1&&local?.isConnected){if(notice.parentElement!==backup)local.before(notice)}else if(notice.previousElementSibling!==c)c.after(notice);notice.hidden=normal||noticeTab!==i;notice.dataset.kind=s?.retryAt28>Date.now()||s?.paused&&s?.firstConfirmed||/失败|拒绝|未能|无法|须|请先|请填写|已保留/.test(txt)?'attention':'info';name.textContent=s?(x.providers28?.[s.cfg.Provider]||'已连接的同步库'):'尚未连接同步服务';const retryPending=s?.retryAt28>Date.now();const status=s?x.status28?.()||top.textContent:'笔记只保存在本机';kind.textContent=x.session()?'当前服务':'多端同步';subtitle.textContent=s?status+(s.lastOK?' · 最近成功 '+new Date(s.lastOK).toLocaleTimeString():''):status;dot.dataset.state=!s?'local':retryPending||s.paused?'waiting':s.lastOK?'ready':'work';if(s&&retryPending&&!s.paused&&!run.disabled)run.textContent='立即重试';if(list)warnWrap.hidden=!list.childNodes.length;ac.hidden=!s;if(durableWrap)durableWrap.hidden=!s||durable.hidden;if(s)pairHint.hidden=true;notice.setAttribute('aria-live','polite')};
 // The old renderer replaces status text on every tick. Observe the original node; don't force refresh/network.
 const mo=new MutationObserver(enrichMessage);mo.observe(message,{childList:true});if(list)mo.observe(list,{childList:true});if(durable)mo.observe(durable,{attributes:true,attributeFilter:['hidden']});mo.observe(run,{attributes:true,attributeFilter:['disabled']});
 const oldSync=b.sync,oldDispose=b.dispose;b.sync=i=>{oldSync(i);enrichMessage()};b.dispose=()=>{mo.disconnect();deviceMo?.disconnect();if(device){for(const i of device.querySelectorAll('input'))i.value='';device.replaceChildren()}oldDispose()};enrichMessage();return b}
return {board,waitMs,retry,idle28};
})();
