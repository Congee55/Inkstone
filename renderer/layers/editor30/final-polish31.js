// SPDX-License-Identifier: GPL-3.0-only. Layout and safe copy only; does not modify sync engine state.
const InkFinalUI30=(()=>{
'use strict';
const one=(n,s)=>n?.querySelector(s),el=(tag,c='',t='')=>{const d=document.createElement(tag);if(c)d.className=c;if(t)d.textContent=t;return d};
function mobileIdentity(x){
 const out=el('div','u30-mobile-ids'),live=()=>x.box.isConnected&&x.session()?.cfg?.Local===x.api.vault(),status=el('span','u30-mobile-copy-sr');status.setAttribute('role','status');x.info.classList.add('u30-mobile-source');x.info.after(out);out.hidden=true;let owner=null,fingerprint='';
 return ()=>{const s=x.session(),next=(s?.cfg?.Vault||'')+'|'+(s?.device||'')+'|'+(s?.cfg?.Local||'');if(!s||!s.device||!s.cfg?.Vault||!live()){owner=null;fingerprint='';out.hidden=true;out.replaceChildren(status);status.textContent='';return}if(s===owner&&next===fingerprint&&!out.hidden)return;owner=s;fingerprint=next;out.replaceChildren(status);status.textContent='';for(const [title,value]of [['库 ID',s.cfg.Vault],['本机 ID',s.device]]){const row=el('div','u30-mobile-id'),label=el('span','',title),short=el('code','',String(value).slice(0,8)),copy=el('button','u30-mobile-copy','复制');copy.type='button';copy.setAttribute('aria-label','复制完整'+title);copy.onclick=async e=>{if(!e.isTrusted||x.session()!==s||!live()||!row.isConnected)return;try{await navigator.clipboard.writeText(value);if(live()&&x.session()===s)status.textContent=title+' 已复制'}catch{if(!live()||x.session()!==s||!row.isConnected)return;const field=el('input','u30-mobile-full');field.type='text';field.readOnly=true;field.value=value;field.setAttribute('aria-label','完整'+title+'，请长按复制');const shrink=el('button','u30-mobile-copy','收起');shrink.type='button';shrink.onclick=ev=>{if(ev.isTrusted&&row.isConnected&&x.session()===s){row.replaceChildren(label,short,copy);copy.focus()}};row.replaceChildren(label,field,shrink);field.focus();field.select();status.textContent='请长按复制完整'+title} };row.append(label,short,copy);out.append(row)}out.hidden=false}
}
function desktopGroup(x){
 const card=one(x.backup,'.s28-local'),area=one(card,'.u30-local-actions'),now=one(area,'button.u30-primary'),bar=one(card,'.s27-buttons');if(now){now.textContent='立即备份';now.setAttribute('aria-label','立即执行本机增量备份');if(bar){now.hidden=true;bar.prepend(now);bar.classList.add('u30-final-actions')}}
 const select=one(x.panels,'select');if(!select)return ()=>{};function empty(){if(!select.options.length)select.add(new Option('暂无恢复点，可在下方输入编号',''))}
 const observer=new MutationObserver(empty);observer.observe(select,{childList:true});empty();return ()=>observer.disconnect()
}
function board(x,build){const bridge=build(x);const cleanup=x.desktop?desktopGroup(x):null,draw=x.desktop?()=>{}:mobileIdentity(x);const prev=bridge.sync,dispose=bridge.dispose;bridge.sync=i=>{prev(i);draw()};bridge.dispose=()=>{cleanup?.();dispose()};draw();return bridge}
return {board}
})();