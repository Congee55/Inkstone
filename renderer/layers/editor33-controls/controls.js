// SPDX-License-Identifier: GPL-3.0-only
// These are configuration controls (not remote jobs). Their painted intent is never used by the engine as authorization.
function controls33(x){
 const {box,end,run}=x, core=x.controls33;if(!core)return {paint(){},dispose(){}};
 const $=(tag,k,t)=>{const n=document.createElement(tag);if(k)n.className=k;if(t)n.textContent=t;return n};
 const button=(action,text,cls)=>{const b=$('button',cls||'c33-btn',text);b.type='button';b.dataset.c33Control=action;return b};
 const conn=x.actions?.closest('.s28-controls'),group=end.parentNode;
 if(!conn||!group)return {paint(){},dispose(){}};
 box.classList.add('c33-controls');end.dataset.c33Retired='';group.classList.add('c33-top-actions');
 const pause=button('pause','暂停同步'),more=button('more','···'),slot=$('span','c33-menu-wrap'),menu=$('div','c33-menu'),edit=button('edit','修改连接配置'),leave=button('disconnect','断开连接','c33-btn c33-red');
 more.setAttribute('aria-label','更多连接操作');more.setAttribute('aria-expanded','false');more.setAttribute('aria-haspopup','true');menu.hidden=true;menu.append(edit,leave);slot.append(more,menu);group.append(pause,slot);
 function open(on){menu.hidden=!on;more.setAttribute('aria-expanded',String(on))}
 const connectable=()=>{const s=x.session();return !!(box.isConnected&&x.active()===0&&s&&s.cfg.Local===x.api.vault())};
 const allowed=e=>e.isTrusted&&connectable();
 more.onclick=e=>{if(allowed(e))open(menu.hidden)};const outside=e=>{if(!slot.contains(e.target))open(false)},esc=e=>{if(e.key==='Escape'&&!menu.hidden){e.stopPropagation();open(false);more.focus()}};document.addEventListener('pointerdown',outside,true);slot.addEventListener('keydown',esc);
 const section=$('section','c33-switches'),note=$('span','c33-log-status');note.setAttribute('role','status');note.hidden=true;conn.prepend(section);section.append(note);
 const pref=(id,title)=>{const l=$('div','c33-row'),t=$('span','',title),b=button(id,'','c33-switch');b.setAttribute('aria-label',title);b.setAttribute('role','switch');b.setAttribute('aria-checked','false');l.append(t,b);section.insertBefore(l,note);return b};
 const bg=pref('background','本次会话后台同步'),rs=pref('resume','打开此库时自动恢复双向同步');
 const ids=$('div','c33-ids');conn.append(ids);let idsKey='',pending=null,op=null,dlg=null,disposed=false;
 function meta(s){const key=JSON.stringify([s?.cfg.Vault,s?.device]);if(key===idsKey)return;idsKey=key;ids.replaceChildren();if(!s)return;for(const [name,v] of [['库 ID',s.cfg.Vault],['本机 ID',s.device]]){if(!v)continue;const row=$('div','c33-id'),txt=$('span','',name),val=$('code','',String(v).slice(0,8)),copy=button('copy','复制','c33-copy');copy.setAttribute('aria-label','复制完整'+name);copy.onclick=async e=>{if(!allowed(e)||x.session()!==s)return;try{await navigator.clipboard.writeText(String(v));InkAsync31.toast(name+' 已复制')}catch{val.textContent=String(v);val.style.whiteSpace='normal'}};row.append(txt,val,copy);ids.append(row)}}
 const say=(t,err=false)=>{note.hidden=!t;note.textContent=t||'';if(t&&err)InkAsync31.toast(t,true)};
 const pub=s=>{const v={};for(const k of ['Local','Vault','Provider','Endpoint','Prefix','Region'])v[k]=s.cfg[k]||'';if(['webdav','sftp'].includes(v.Provider))v.User=s.cfg.User||'';return v};
 const req=async q=>{const r=await x.api.send(q);if(!r||r.Error)throw Error(r?.Error||'未收到本机操作回执。');return r};
 const ready=()=>core.state()||null;
 function change(b,get,fn){b.onclick=async e=>{
  if(!allowed(e)||pending||op||b.disabled)return;const s=x.session(),before=get(s),want=!before,t=pending={s,b,want};b.setAttribute('aria-checked',String(want));say('');
  try{
   // Commit track/thumb intent first. Dispatch native work after a painting
   // opportunity; bound the wait when the tab is backgrounded between events.
   await new Promise(go=>{let fired=false;const next=()=>{if(!fired){fired=true;go()}};const fallback=setTimeout(next,45);requestAnimationFrame(()=>setTimeout(()=>{clearTimeout(fallback);next()},0))});
   if(disposed||x.session()!==s||x.api.vault()!==s.cfg.Local)throw Error('连接已切换，未更改设置。');
   await fn(s,want);if(x.session()===s)await core.refresh();if(x.session()===s&&get(s)!==want)throw Error('本机未确认设置变更，保留原状态。')}
  catch(err){if(x.session()===s){say(err?.message||'未能保存设置，已恢复原状态。',true);try{await core.refresh()}catch{}}}
  finally{if(pending===t)pending=null;if(!disposed)paint()}
 }}
 change(bg,s=>!!s.background,async(s,v)=>{await core.bg();if(x.session()===s&&s.background!==v)throw Error('本次后台设置未保存，请重试。')});
 change(rs,()=>!!ready()?.ResumeOnOpen,async(s,v)=>{const st=await req({Op:'persistent-state',Local:s.cfg.Local});if(x.session()!==s)throw Error('同步会话已改变。');if(st.Enabled&&(!v||st.ResumeOnOpen||!x.api.tree||s.cfg.ResumeHandle||knownPrefs.get(s)===true||st.Manual)){const q=pub(s);delete q.User;const r=await req({...q,Op:v?'persistent-resume-on33':'persistent-resume-off33',Confirm:true});if(r.ResumeOnOpen!==v)throw Error('自动恢复设置未保存。');knownPrefs.set(s,true)}
 else if(v){const r=await req({...s.cfg,Op:'persistent-start',Confirm:true,ForegroundOnly:true,ResumeOnOpen:true,JobID:s.jobID||''});if(!r.Enabled)throw Error('当前连接未完成本机授权。');if(st.Enabled){const p=pub(s);delete p.User;await req({...p,Op:'persistent-resume-on33',Confirm:true})}knownPrefs.set(s,true)}else throw Error('未找到这份本机授权。')});
 const knownPrefs=new WeakMap();
 async function hold(want){if(op||pending)return;const t=op={kind:'hold'};if(want)say('正暂停新任务，等待当前操作收尾…');try{await core.hold(want);say('')}catch(e){say(e.message||'本机未确认同步状态。',true)}finally{if(op===t)op=null;if(!disposed)paint()}}
 pause.onclick=e=>{if(allowed(e))void hold(!x.session().userHold)};
 const resumed=e=>{if(e.isTrusted&&connectable()&&x.session()?.userHold){e.preventDefault();e.stopImmediatePropagation();void hold(false)}};
 run.addEventListener('click',resumed,true);
 async function disconnect(erase,editing){if(!connectable()||op||pending)return;const s=x.session(),p=pub(s),t=op={kind:'disconnect'};open(false);try{
 if(['webdav','sftp'].includes(p.Provider)&&!p.User&&s.draft31){
  const d=(await req({Op:'draft-display33',Local:p.Local})).Config;
  if(x.session()!==s||p.Local!==x.api.vault())throw Error('笔记库或连接已切换。');
  if(d?.DraftHandle===s.draft31&&InkRoutes33.scope(d,p))p.User=d.User||'';
 }
 if(s.series?.running||s.migrationInFlight)throw Error('请等待当前备份或迁移结束后再断开。');const result=await core.detach(s,erase);if(!result?.Stopped)throw Error('连接尚未确认断开。');
  if(disposed||p.Local!==x.api.vault())return;window.dispatchEvent(new CustomEvent(erase?'ink33-connection-forget':editing?'ink33-connection-edit':'ink33-connection-recent',{detail:p}));InkAsync31.toast(erase?'已断开并清除本机连接配置':editing?'请修改连接配置':'已断开；已记住的配置仍保留')}
 catch(e){InkAsync31.toast(e.message||'断开未完成，请重新核对。',true)}
 finally{if(op===t)op=null;if(!disposed)paint()}}
 edit.onclick=e=>{if(allowed(e))void disconnect(false,true)};
 leave.onclick=e=>{if(!allowed(e)||op||dlg)return;open(false);const s=x.session(),d=dlg=$('dialog','c33-dialog'),h=$('h3','','断开当前同步？'),p=$('p','','断开后将停止多端同步，不会删除本机或远端已有的笔记。'),label=$('label','c33-confirm-opt'),ck=$('input');ck.type='checkbox';ck.dataset.c33Control='erase';label.append(ck,document.createTextNode('同时清除本机保存的服务器地址与密码'));const foot=$('div','c33-foot'),cancel=button('cancel','取消'),confirm=button('confirm','确认断开');ck.onchange=()=>{confirm.textContent=ck.checked?'断开并清除配置':'确认断开';confirm.classList.toggle('c33-red',ck.checked)};cancel.onclick=ev=>{if(ev.isTrusted)d.close()};confirm.onclick=ev=>{if(!ev.isTrusted||!allowed(ev)||s!==x.session())return;const erase=ck.checked;d.close();void disconnect(erase,false)};foot.append(cancel,confirm);d.append(h,p,label,foot);document.body.append(d);d.setAttribute('aria-label',h.textContent);d.addEventListener('close',()=>{if(dlg===d)dlg=null;d.remove();if(connectable())more.focus()},{once:true});d.showModal();cancel.focus()};
 function paint(){if(disposed)return;const s=x.session(),st=ready(),live=!!s,paused=!!s?.userHold;box.dataset.c33Paused=String(paused);pause.hidden=!live;const label33=paused?'继续同步':'暂停同步';if(pause.textContent!==label33)pause.textContent=label33;slot.hidden=!live;section.hidden=!live;meta(s);if(!live){open(false);return}
 for(const [b,v]of [[bg,!!s.background],[rs,!!st?.ResumeOnOpen]]){b.setAttribute('aria-checked',String(pending?.b===b&&pending.s===s?pending.want:v));b.disabled=!!(pending||op||s.cfg.ReadOnly||s.paused||s.disconnecting||s.pendingAdmin||s.lanOnly&&b===rs||(!st&&b===rs)||!core.bgAllowed(s)&&b===bg||!core.resumeAllowed(s)&&b===rs);b.title=b.disabled?(pending||op?'设置正在保存，请稍候':s.paused?'请先继续同步':'当前连接尚未授权或不支持该选项'):''}
 pause.disabled=!!(op||pending||s.disconnecting);more.disabled=!!(op||pending||s.disconnecting);if(paused){const pill=box.querySelector('.c31-live-pill'),label=pill?.querySelector('span:last-child'),desc=box.querySelector('.c31-live-state');
 if(pill)pill.dataset.tone='neutral';if(label&&label.textContent!=='已暂停')label.textContent='已暂停';let at=Number.isFinite(s.lastOK)&&s.lastOK>0?' · 最近成功 '+new Date(s.lastOK).toLocaleTimeString('zh-CN',{hour12:false}):'';if(desc){desc.hidden=false;desc.textContent='自动同步已暂停'+at}}
 }
 return {paint,dispose(){disposed=true;dlg?.close();document.removeEventListener('pointerdown',outside,true);run.removeEventListener('click',resumed,true)}}
}