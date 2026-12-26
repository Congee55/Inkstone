/* C32: one state owner, one visible control label, one retry action. */
 const slow=node('aside','c32-slow');slow.setAttribute('role','status');slow.hidden=true;alert.after(slow);
 let tSlow=0,progressKey=null,nowSlow=false;
 const clearSlow=()=>{clearTimeout(tSlow);progressKey=null;nowSlow=false;slow.hidden=true};
 function freeRun(s,sess){return !!sess&&!s?.loading&&!s?.localSaving&&!sess.cfg.ReadOnly&&!sess.pendingAdmin&&!sess.series?.running&&!sess.disconnecting&&!sess.leaving&&(!s?.busy||s.listening||sess.watching31)}
 run.addEventListener('click',e=>{const s=current();if(run.disabled||s?.loading||s?.localSaving||!freeRun(s,x.session())){e.preventDefault();e.stopImmediatePropagation();return}localIssue=''},true);
 function draw(){if(disposed)return;const s=current(),sess=x.session(),phase=s?.phase||'local',saving=!!s?.localSaving,items=Number.isSafeInteger(s?.items)&&s.items>=0?s.items:null;
 const checking=!!(s?.loading||(s?.busy&&!s?.listening&&!sess?.watching31)||clicked||recovering),isErr=!saving&&!!(s?.error||localIssue),risk=String(s?.risk||'');
 const pending=!saving&&!checking&&(phase==='pending'||!!risk);
 const forks32=Number.isSafeInteger(sess?.forks32)&&sess.forks32>0?sess.forks32:0;
 const reviewedForks=!!(forks32&&sess&&phase==='active'&&s.confirmed&&!saving&&!isErr&&!checking&&!items&&!s.queued32);
 const proof=!forks32&&!!(sess&&phase==='active'&&s.confirmed&&s.consistent&&!isErr&&!saving&&!checking&&!s.queued32&&items===0);
 const view=!!s&&(!!sess||phase==='closed'||phase==='retry'||isErr);
 state.classList.toggle('c31-live',view);hide(copy,!view);sync.classList.toggle('c31-with-error',isErr);
 sync.classList.toggle('c32-summary-only',view&&(pending||saving||checking||isErr||proof)&&(!x.message?.textContent||/远端.*本机|确认后|核对|本机笔记尚未保存|后台操作已返回/.test(x.message.textContent)));
 const retriable=!!(sess&&isErr&&!risk&&!saving&&!sess.cfg.ReadOnly&&s?.recoverLabel);
 hide(alert,!isErr||checking);if(isErr){set(alertText,String(s?.error||localIssue));set(recover,s?.recoverLabel||'重新连接');hide(recover,!!sess);recover.disabled=checking;recover.setAttribute('aria-busy','false')}
 if(checking&&!saving&&sess){const stamp=[sess.device||'',phase,sess.textDone||0,sess.mediaDone||0,sess.lastOK||0].join(':');if(stamp!==progressKey){clearSlow();progressKey=stamp;tSlow=setTimeout(()=>{if(!disposed&&progressKey===stamp){nowSlow=true;set(slow,'核对耗时较长，仍在后台进行。你可以继续编辑笔记。');slow.hidden=false}},60000)}}else clearSlow();
 const tone=saving?'neutral':checking?'accent':isErr||pending||phase==='paused'||items>0?'warn':proof?'ok':'neutral';
 pill.dataset.tone=tone;
 set(name,sess?(x.providers28?.[sess.cfg.Provider]||'同步服务'):'尚未连接');
 set(pillLabel,saving?'等待本机保存':checking?'正在核对':isErr?(phase==='closed'?'会话已关闭':phase==='pending'?'等待重新确认':'连接需处理'):pending?'等待确认':phase==='paused'?'已暂停':items>0?'有项目待核对':proof?'已同步':reviewedForks?'已完成核对':s?.queued32?'等待推送':phase==='active'&&s?.confirmed?'已开启自动同步':phase==='readonly'?'只读连接':phase==='connecting'?'连接中':'尚未连接');
 const at=Number.isFinite(s?.lastOK)&&s.lastOK>0?'最近成功 '+new Date(s.lastOK).toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
 let desc;if(saving)desc='等待本机保存完成，随后自动核对';else if(pending){const remote=Number.isSafeInteger(sess?.count31)?'远端 '+sess.count31+' 项':'';const local=x.api.notes?.()?.filter(n=>!n.trash)?.length;desc=[remote,Number.isSafeInteger(local)?'本机 '+local+' 篇':'','确认后开始前台自动同步'].filter(Boolean).join(' · ')}
 else if(checking)desc=['正在核对变更',at].filter(Boolean).join(' · ');else if(isErr)desc=at||'本机笔记已保留';else if(s?.queued32)desc='本机已保存 · '+s.queued32+' 项等待推送';else desc=[at,s?.listening?'实时监听中':s?.polling?'定期核对中':phase==='active'?'前台自动同步':phase==='readonly'?'仅预览远端数据':''].filter(Boolean).join(' · ');
 set(status,desc);status.title=desc;hide(status,!desc);
 if(view&&sess){const label=saving?'等待保存':checking?'核对中…':retriable?(s.recoverLabel==='重新连接'?'重新连接':'立即重试'):risk?'核对并确认风险':pending?'确认并开始自动同步':phase==='paused'?'继续同步':'立即核对';
 set(run,label);run.title=label;run.disabled=!freeRun(s,sess)||checking;run.setAttribute('aria-busy',String(checking&&!saving));run.setAttribute('aria-label',label)}
 hide(review,!sess&&!isErr);set(count,items===null?'尚未核对':items+' 项待处理');count.dataset.tone=items>0?'warn':'neutral';
 hide(info,true);hide(empty,!!items&&!saving&&!checking&&!risk);const kind=checking?'busy':proof?'ok':'info';empty.dataset.c32=kind;empty.dataset.checking=String(checking);set(check,checking?'':proof?'✓':'ⓘ');set(emptyCopy,saving?'等待本机保存完成…':checking?'正在核对本地与远端…':risk?risk:reviewedForks?'核对已完成，已保留 '+forks32+' 篇笔记的冲突副本。':proof?'所有项目已完成核对，本地与远端数据保持一致，暂无冲突项':pending?'确认同步前，将重新核对本地与远端。':isErr?'尚未核实本轮结果。':s?.queued32?'本机已保存，等待后台推送。':phase==='readonly'?'当前为只读连接，尚未确认双端一致。':'尚未完成本轮核对。');set(rfTitle,'刷新核对');refresh.disabled=checking||saving||!proof;hide(refresh,!checking&&!proof);refresh.title=checking?'核对进行中':'';refresh.setAttribute('aria-busy','false');
 paintMobile();displayCapabilities();if(capMeta&&capVerified>0)set(capMeta,capVerified+' 项已验证');if(capMeta){const ok=!isErr&&!!sess&&/^\d+ 项已验证$/.test(capMeta.textContent);capMeta.dataset.tone=ok?'ok':'neutral'}
 }