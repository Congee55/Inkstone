// SPDX-License-Identifier: GPL-3.0-only
const InkDirectory32=(()=>{
 let entryBtn=null,originNote='',active=null,box=null,stamp='',priority='',page=0,opening='',busyQR=false;const trusted=new Map();
 const node=(tag,cls,txt)=>{const n=document.createElement(tag);n.className=cls;if(txt)n.textContent=txt;return n};
 function clear(s){if(s&&active?.s!==s)return;entryBtn?.remove();entryBtn=null;box?.remove();box=null;stamp='';priority='';opening='';page=0;active=null}
 function entry(s,count){
 const modal=document.querySelector('dialog.ink-settings[open]'),card=modal?.querySelector('.s27-state'),close=modal?.querySelector('header [data-act="close"]');
 if(!card||!close)return;
 if(!entryBtn?.isConnected){entryBtn=node('button','ink-dir32-open','查看笔记目录');entryBtn.type='button';card.after(entryBtn)}
 entryBtn.textContent='查看笔记目录 · '+count+' 篇待接收';
 entryBtn.onclick=()=>{if(!active?.alive()||active.s!==s||!modal.open||modal.querySelector('header [data-act="close"]')!==close)return;close.click();if(modal.open)return;const nav=document.querySelector('#mobile-library');if(nav?.offsetWidth&&!document.querySelector('#tree')?.offsetWidth)nav.click();box?.scrollIntoView({block:'nearest'});box?.querySelector('button')?.focus({preventScroll:true})}
 }
 function paint(){
  if(!active||!active.alive()){clear();return}
  const {s,rows,api}=active,tree=document.querySelector('#tree');if(!tree)return;
  const local=new Set(api.notes().filter(n=>!n.trash).map(n=>n.id));
  const list=rows.filter(x=>!local.has(x.NoteID)&&!(s.rows?.[x.Item]?.id&&local.has(s.rows[x.Item].id)))
  if(!list.length){entryBtn?.remove();entryBtn=null;box?.remove();box=null;stamp='';return}
  entry(s,list.length);if(!box?.isConnected){box=node('section','ink-index32');tree.before(box);stamp=''}
  page=Math.min(page,Math.floor((list.length-1)/40));
  const slice=list.slice(page*40,page*40+40),sig=JSON.stringify([list.length,priority,page,slice.map(x=>[x.Item,x.Rev])]);
  if(stamp===sig)return;stamp=sig;box.replaceChildren(node('strong','','正在接收 · '+list.length+' 篇'),node('small','','目录已载入，点按可优先获取正文'));
  let folder=null;for(const x of slice){
   const path=x.Folder||'未分类';if(path!==folder){box.append(node('div','ink-dir32-folder',path));folder=path}
   const b=node('button','ink-dir32-item',(x.Title||('笔记 '+x.Item.slice(0,8)))+' · '+(priority===x.Item?'已优先':'待下载'));b.type='button';
   b.onclick=()=>{if(!active?.alive())return;priority=x.Item;opening=x.Item;originNote=String(api.current?.()||'');paint();active.wake()};box.append(b)
  }
  if(list.length>40)for(const [label,d] of [['上一页',-1],['下一页',1]]){const b=node('button','',label);b.disabled=d<0?page===0:(page+1)*40>=list.length;b.onclick=()=>{page+=d;paint()};box.append(b)}
 }
 function accept(s,a,alive,wake,rows){if(!alive()||!Array.isArray(rows))return;
  if(active?.s!==s)clear();const clean=rows.filter(x=>x&&typeof x.Item==='string'&&typeof x.Rev==='string');
  active={s,api:a,alive,wake,todo:new Set(clean.map(x=>x.Item)),rows:clean.sort((x,y)=>(x.Folder||'').localeCompare(y.Folder||'')||(x.Title||'').localeCompare(y.Title||''))};paint()}
 async function preview(s,a,alive,wake){if(s.cfg.BackupID||s.cfg.ResumeHandle||s.cfg.ReadOnly||!alive())return;
  try{const r=await a.send({...s.cfg,Op:'index-preview32',ReadOnly:true});if(!r.Error)accept(s,a,alive,wake,r.JoinIndex32)}catch{}}
 function align(s,heads){if(active?.s!==s)return;active.rows=active.rows.filter(x=>heads[x.Item]?.length===1&&!heads[x.Item][0].deleted&&heads[x.Item][0].rev===x.Rev);paint()}
 function *order(s,list){const remaining=new Set(list);for(const k of list){if(active?.s===s&&priority&&remaining.has(priority)){const p=priority;priority='';remaining.delete(p);yield p}if(remaining.delete(k))yield k}}
 function done(s,k){if(active?.s!==s||!active.todo?.has(k))return;const id=s.rows?.[k]?.id;if(id&&opening===k){opening='';const b=[...document.querySelectorAll('#tree [data-act="open"][data-id]')].find(v=>v.dataset.id===id);if(b&&active.alive()&&String(active.api.current?.()||'')===originNote&&!document.activeElement?.closest('[contenteditable=true]')&&!document.querySelector('dialog[open]'))b.click()}if(id){active.todo.delete(k);if(!active.timer)active.timer=setTimeout(()=>{if(active?.s!==s)return;active.timer=0;paint()},60)}}
 const scope=s=>JSON.stringify([s.cfg.Local,s.cfg.Vault,s.cfg.Provider,s.cfg.Endpoint,s.cfg.Prefix,s.cfg.Region,s.cfg.User]);
 function ip(s){const e=trusted.get(scope(s));return e&&e.until>Date.now()?e.ip:''}
 function trust(s,value){trusted.clear();trusted.set(scope(s),{ip:value,until:Date.now()+180000})}
 async function warm(s,alive,addresses){try{const r=await addresses(),ips=r?.Pair?.Addresses;if(alive()&&ips?.length===1&&!ip(s))trust(s,ips[0])}catch{}}
 return {warm,accept,preview,align,order,done,clear,ip,trust,forget:s=>trusted.delete(scope(s)),guard:async fn=>{if(busyQR)return;busyQR=true;try{return await fn()}finally{busyQR=false}}}
})();