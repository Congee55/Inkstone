// SPDX-License-Identifier: GPL-3.0-only
// Read only scoped sync engine data. No toast, backup report or generic message argument.
const InkCloud33=(()=>{
 function state(s,m,busy,held,toggling,holdError,provider){
  const online=navigator.onLine!==false||s?.cfg?.Provider==='folder',phase=m.phase,err=String(m.error||''),items=m.items||0,stamp=Number(m.lastOK)||0;
  const pending=!!s&&(phase==='pending'||!!m.risk),paused=!!(s?.userHold||held),checking=!!s&&!paused&&!pending&&!holdError&&(busy||s.working||s.quiet33||m.busy||phase==='refresh');
  const backedOff=m.tries32||s?.backoff32?.attempt||0,waiting=!!s?.holdForLink||!online;
  const queued=m.queued32||s?.queued32,checked=!!s&&!err&&!waiting&&!paused&&!pending&&(m.consistent||(!checking&&!queued&&!items&&!backedOff&&s.lastOK&&s.full31&&!s.remotePending29))&&phase==='active';
  const ud=s?.heldUploads?.size||0,dd=s?.heldDownloads?.size||0,heldMedia=s?.heldMedia?.size||Math.max(ud,dd);
  const currentPass=checking&&s?.cloudScan33,reported=!!s?.cloudMedia33;
  const attachment=reported&&s.partTotal>0?{done:s.partDone||0,total:s.partTotal}:null;
  let label,desc,action='run';
  if(toggling){label='正在切换同步状态';desc='正在保存本机设置';action=null}
  else if(holdError){label='暂停状态待确认';desc='设备尚未确认暂停';action='hold'}
  else if(paused){label='已暂停';desc='自动同步已暂停';action='resume'}
  else if(!s||phase==='closed'||err){label=err?'同步需处理':'未连接';desc=err||'尚无连接';action=s&&m.recoverLabel?'recover':null}
  else if(phase==='readonly'){label='只读预览';desc='此连接未启用双向写入';action=null}
  else if(pending){label='等待确认';desc='请在多端同步设置中核对';action=null}
  else if(phase==='paused'){label='同步已暂停';desc='请在多端同步设置中核对';action=null}
  else if(m.localSaving){label='等待本机保存';desc='保存完成后核对';action=null}
  else if(waiting){label='已离线保存';desc='等待可用网络'}
  else if(checking){label='正在同步';desc=attachment&&attachment.done<attachment.total?'正在传输附件':currentPass&&s.textTotal>0?'正在核对正文变更':'正在核对设备清单';action='hold'}
  else if(items){label=items+' 项需核对';desc='查看多端同步设置'}
  else if(backedOff){label=backedOff>=3?'同步待重试':'等待重试';desc='等待下一次核对'}
  else if(heldMedia){label='附件待传输';desc='正文与附件分别核对'}
  else if(checked){label='已同步';desc='最近一轮核对完成'}
  else if(queued||s.remotePending29){label='已保存到本机';desc='等待推送更改'}
  else{label='待核对';desc='尚无本轮核对结果'}
  function row(name,fraction=null,kind='neutral'){return {name,fraction,kind}}
  let body=checked?row('✓ 已完成',1,'done'):row('待核对');
  if(checking){const total=Number(s.textTotal)||0,done=Number(s.textDone)||0;body=currentPass&&total>0?row(Math.min(total,done)+' / '+total,Math.min(1,done/total),'work'):row('进行中',null,'work')}
  else if(paused)body=row('已暂停');else if(err)body=row('待重试');
  let files=row('待核对');
  if(checking&&currentPass&&attachment){files=row(attachment.done+' / '+attachment.total+' 分块',Math.min(1,attachment.done/attachment.total),'work')}
  else if(heldMedia){files=row(heldMedia+' 项待传输')}
  else if(checked)files=reported?row('✓ 已完成',1,'done'):row('暂无待传输附件');
  else if(paused)files=row('已暂停');
  return {label,desc,checking:checking&&!err&&phase!=='readonly'&&!toggling,action,provider:provider||'此笔记库',time:stamp?new Date(stamp).toLocaleTimeString([],{hour12:false}):'',body,files};
 }
 function make(host,command,close){
  const el=(t,c,txt='')=>{const e=document.createElement(t);e.className=c;e.textContent=txt;return e};
  const head=el('header','cloud33-head'),lead=el('div','cloud33-title'),title=el('strong',''),spin=el('span','cloud33-spin'),tag=el('span','cloud33-provider'),sub=el('p','cloud33-sub');
  spin.setAttribute('aria-hidden','true');lead.append(title,spin);head.append(lead,tag);
  const makeRow=label=>{const section=el('div','cloud33-row'),line=el('div','cloud33-line'),text=el('span','',label),value=el('span','cloud33-value'),meter=el('div','cloud33-meter'),bar=el('span','');meter.setAttribute('role','progressbar');meter.setAttribute('aria-label',label);meter.append(bar);line.append(text,value);section.append(line,meter);return {section,value,meter,bar}};
  const b=makeRow('正文核对'),f=makeRow('附件传输'),foot=el('footer','cloud33-foot'),act=el('button','neutral cloud33-action'),exit=el('button','neutral','关闭');
  act.type=exit.type='button';foot.append(act,exit);exit.onclick=close;
  let lastCmd=null,pending=false;
  act.onclick=async e=>{if(!e.isTrusted||pending||act.disabled||!lastCmd)return;pending=true;act.disabled=true;try{await command(lastCmd)}finally{pending=false;act.disabled=false}};
  host.append(head,sub,b.section,f.section,foot);
  const paint=(d,r)=>{d.section.dataset.kind=r.kind;d.value.textContent=r.name;d.meter.setAttribute('aria-valuetext',r.name);
   if(r.fraction===null){d.meter.removeAttribute('aria-valuenow');d.bar.style.width='0'}else{const n=Math.round(r.fraction*100);d.meter.setAttribute('aria-valuenow',String(n));d.bar.style.width=n+'%'}}
  return v=>{title.textContent=v.label;spin.hidden=!v.checking;tag.textContent=v.provider;sub.textContent=(v.time?'最近成功 '+v.time+' · ':'')+v.desc;sub.title=sub.textContent;paint(b,v.body);paint(f,v.files);lastCmd=v.action;act.hidden=!v.action;act.textContent=({run:'立即同步',hold:'暂停同步',resume:'继续同步',recover:'重试同步'})[v.action]||'';act.disabled=pending||!v.action}
 }
 return {state,make}
})();
