// SPDX-License-Identifier: GPL-3.0-only
let activeDialog35=null;
function confirm35(body,cold=false){
 if(activeDialog35||document.hidden)return Promise.resolve(false);
 const owner=document.querySelector('dialog[open]'),focus=document.activeElement;
 return new Promise(resolve=>{
  const d=document.createElement('dialog');activeDialog35=d;d.className='ink-confirm35';
  const h=document.createElement('h3'),p=document.createElement('p'),row=document.createElement('footer'),cancel=document.createElement('button'),ok=document.createElement('button');
  h.id='ink-confirm35-title';h.textContent=cold?'开启退出后后台同步？':'请确认此操作';d.setAttribute('aria-labelledby',h.id);
  p.textContent=cold?'允许应用退出后继续发布本机已保存的纯文字正文（不含草稿、删除或冲突覆盖）。专用凭据将加密保存在本机，可随时在「断开连接」中清除。':String(body);
  cancel.type=ok.type='button';cancel.textContent='取消';ok.textContent=cold?'确认授权':'确认';ok.className='primary';row.append(cancel,ok);d.append(h,p,row);(focus?.closest?.('.c34-policy,.s28-sync,.ink-unified,.s27-form')||owner||document.body).append(d);
  // Top-layer dialogs keep the launcher's accent, including custom palettes.
  if(focus){const cs=getComputedStyle(focus);for(const [k,alt] of [['--accent','--brand'],['--accent-soft','--brand-soft'],['--ring','--brand-ring']]){const value=cs.getPropertyValue(k).trim()||cs.getPropertyValue(alt).trim();if(value)d.style.setProperty(k,value)}}
  let ended=false;const finish=v=>{if(ended)return;ended=true;mo.disconnect();document.removeEventListener('visibilitychange',off);activeDialog35=null;if(d.open)d.close();d.remove();if(focus?.isConnected)focus.focus({preventScroll:true});resolve(!!v)};
  const valid=()=>!document.hidden&&(!owner||owner.isConnected&&owner.open)&&(!focus||focus.isConnected);
  const off=()=>{if(!valid())finish(false)};const mo=new MutationObserver(off);mo.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});document.addEventListener('visibilitychange',off);
  ok.onclick=e=>{if(e.isTrusted)finish(valid())};cancel.onclick=()=>finish(false);d.oncancel=e=>{e.preventDefault();finish(false)};d.onclose=()=>finish(false);
  try{d.showModal();cancel.focus()}catch{finish(false)}
 })
}
function migration35(settings,btn,release,paint,session,view,busy){
 const host=document.createElement('dialog'),header=document.createElement('header'),text=document.createElement('div'),h=document.createElement('h3'),p=document.createElement('p'),x=document.createElement('button');
 host.className='ink-migration35';host.setAttribute('aria-label','独立备份与迁移');h.textContent='独立备份与迁移';p.textContent='选择与当前同步库分开的目标。退出不会删除备份。';x.type='button';x.textContent='×';x.setAttribute('aria-label','关闭独立备份与迁移');text.append(h,p);header.append(text,x);host.append(header);
 let marker=null,owner=null;const restore=()=>{if(marker?.isConnected)marker.replaceWith(settings);marker=null;if(host.open)host.close();host.remove();owner=null};
 const close=()=>{const v=view(),s=session();if(!v||v!==owner||busy())return;if(v.destination){release(s);v.destination=false;paint()}restore();if(btn.isConnected)btn.focus({preventScroll:true})};x.onclick=close;host.oncancel=e=>{e.preventDefault();close()};
 const open=()=>{if(host.open)return;owner=view();marker=document.createComment('C35 destination form');settings.before(marker,host);host.append(settings);host.showModal();x.focus();};
 return {open,restore}
}
