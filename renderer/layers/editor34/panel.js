// SPDX-License-Identifier: GPL-3.0-only
// Presentation layer only. Do not copy passwords, synthesize clicks, or infer authorization from UI.
function panel34(x, parts) {
 const {conn,group,menu,more,edit,leave,section,bg,rs,note,ids}=parts;
 const el=(tag,cls,txt)=>{const n=document.createElement(tag);n.className=cls;if(txt)n.textContent=txt;return n};
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','20');svg.setAttribute('height','20');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
 for(const cx of [5,12,19]){const c=document.createElementNS(svg.namespaceURI,'circle');c.setAttribute('cx',cx);c.setAttribute('cy','12');c.setAttribute('r','1.8');c.setAttribute('fill','currentColor');svg.append(c)}more.replaceChildren(svg);
 // Keep actions as native buttons. WebView2 exposes ARIA menuitems without the normal UIA Invoke path.
 const popupID='c34-actions-'+String(++panel34.seq);menu.id=popupID;more.removeAttribute('aria-haspopup');more.setAttribute('aria-controls',popupID);
 menu.setAttribute('role','group');menu.setAttribute('aria-label','连接操作');
 const sep=el('div','c34-divide');sep.setAttribute('role','separator');leave.before(sep);
 const wrap=more.parentNode;
 const close=()=>{menu.hidden=true;more.setAttribute('aria-expanded','false')};
 function keepInView(){requestAnimationFrame(()=>{if(menu.hidden||!wrap.isConnected)return;
  const b=menu.getBoundingClientRect();for(let n=wrap.parentElement;n;n=n.parentElement){const cs=getComputedStyle(n);if(!/(auto|scroll)/.test(cs.overflowY)||n.scrollHeight<=n.clientHeight)continue;const r=n.getBoundingClientRect();if(b.bottom>r.top+n.clientTop+n.clientHeight-2||b.top<r.top+n.clientTop){menu.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});break}}
 })}
 wrap.addEventListener('click',e=>{if(more.contains(e.target)&&!menu.hidden)keepInView()});
 wrap.addEventListener('keydown',e=>{if(e.key==='Tab'&&!menu.hidden)setTimeout(()=>{if(!wrap.contains(document.activeElement))close()},0)});
 wrap.addEventListener('keydown',e=>{
  if(!e.isTrusted||more.disabled)return;
  if(e.target===more&&['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();menu.hidden=false;more.setAttribute('aria-expanded','true');(e.key==='ArrowDown'?edit:leave).focus();keepInView();return}
  if(menu.hidden||!menu.contains(e.target))return;
  if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();(e.key==='Home'?edit:e.key==='End'?leave:e.target===edit?leave:edit).focus()}
 });
 const desc=(btn,txt)=>{const row=btn.parentElement,copy=el('div','c34-pref-copy'),sub=el('small','c34-help',txt);
 const id='c34-'+btn.dataset.c33Control+'-'+String(++panel34.seq);sub.id=id;btn.setAttribute('aria-describedby',id);copy.append(row.firstElementChild,sub);row.prepend(copy)};
 desc(bg,x.desktop?'最小化窗口后仍继续核对，退出应用后停止':'退到后台按系统调度预取正文，退出应用后停止');
 desc(rs,'本机加密保存连接凭据，下次打开自动续连');
 // Detach obsolete presentation, leaving controller references (and all persistence/verification paths) intact.
 const legacy=x.c30||x.mobileUI31, durable=x.durable28;
 const bgRow=legacy?.bg?.closest('.u30-swrow,.c31-pref');bgRow?.remove();x.info?.remove();
 for(const n of conn.querySelectorAll(':scope>.u30-ids,:scope>.u30-mobile-ids'))n.remove();
 legacy?.bgInfo?.remove();
 const cold=x.mobileUI31?.cold;
 // C33 only offers a trusted, explicitly confirmed one-way authorization here, not an independent "off".
 // Keep that original action, conditional on auto-resume; never mutate the saved policy on render.
 let policy=null,grant=null;
 if(cold){
   policy=el('div','c34-policy');policy.hidden=true;grant=el('small','c34-help');
   const t=el('span','', '退出后也同步已保存的正文');cold.textContent='授权';cold.setAttribute('aria-label','授权退出后同步已保存的正文');cold.classList.add('c34-grant');
   const cp=el('div','c34-pref-copy');cp.append(t,grant);policy.append(cp,cold);section.insertBefore(policy,note);
 }
 durable?.remove();
 x.actions.classList.add('c34-aux');
 // This control opens the per-connection destination wizard, distinct from the backup tab.
 const dest=conn.querySelector('.c31-options-foot>button')||x.mobileUI31?.destination;
 if(dest){const row=dest.closest('.c31-options-foot')||el('div','c31-options-foot');row.classList.add('c34-navigation');const arrow=el('span','c34-next','›');arrow.setAttribute('aria-hidden','true');dest.classList.add('c34-nav');dest.append(arrow);row.append(dest);ids.before(row)}
 const paint=s=>{
  if(!policy)return;const st=x.mobileUI31.getState();
  policy.hidden=!(s&&st?.ResumeOnOpen&&(!cold.hidden||st.PublishSaved));
  if(!policy.hidden){const t=st.PublishSaved?'已单独授权；在「断开连接」中清除配置可撤销':'独立授权，仅发布已有共同版本且无附件的已保存正文';if(grant.textContent!==t)grant.textContent=t}
 };
 return paint
}
panel34.seq=0;
