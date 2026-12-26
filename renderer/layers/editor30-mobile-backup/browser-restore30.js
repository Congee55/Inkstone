   const cold=document.createElement('details'),coldSummary=el('summary','从已有备份目录恢复'),coldPick=el('button','选择已有备份目录'),coldList=el('select'),coldPrev=el('button','上一页'),coldNext=el('button','下一页'),coldCheck=el('button','校验恢复点'),coldExport=el('button','导出独立 ZIP'),coldMsg=el('p');
   cold.append(coldSummary,coldPick,coldList,coldPrev,coldNext,coldCheck,coldExport,coldMsg);group.append(cold);
   cold.querySelectorAll('button').forEach(b=>{b.type='button';b.className='neutral'});coldList.setAttribute('aria-label','所选目录中的增量恢复点');coldMsg.setAttribute('role','status');
   coldMsg.textContent='换机或重装后，选择 Inkstone-Backups- 开头的目录即可核验。只会另存 ZIP，不会改动当前笔记。';
   let coldOffset=0,coldTotal=0,coldVerified='',coldBusy=false;
   function coldPaint(){const has=!!coldList.value;coldPick.disabled=coldBusy;coldList.disabled=coldBusy;coldList.hidden=!has;coldPrev.hidden=coldOffset===0;coldNext.hidden=coldOffset+40>=coldTotal;coldPrev.disabled=coldNext.disabled=coldBusy;coldCheck.hidden=!has;coldCheck.disabled=coldBusy;coldExport.hidden=!has||coldVerified!==coldList.value;coldExport.disabled=coldBusy;}
   function coldOptions(r){coldList.replaceChildren();coldVerified='';coldOffset=r.offset;coldTotal=r.total;for(const v of r.items){const t=v.modified?new Date(v.modified).toLocaleString():'时间未知';coldList.add(new Option(t+' · '+v.id.slice(0,8),v.id))}
    coldMsg.textContent='已发现 '+r.total+' 个候选恢复点。请选择一项核验，核验前不视为可恢复。';}
   async function coldRun(e,mode){if(!e.isTrusted||coldBusy)return;const l=api.vault(),hash=coldList.value;coldBusy=true;coldPaint();try{
    const res=mode==='pick'?await window.InkstoneNet.request('archiveChoose',{local:l,recovery30:true}):await api.archive(l,mode==='prev'?'browsePage30:'+Math.max(0,coldOffset-40):mode==='next'?'browsePage30:'+(coldOffset+40):mode==='check'?'browsePreview30:'+hash:'browseExport30:'+hash);
    if(!group.isConnected||api.vault()!==l||!res)return;if(res.items)coldOptions(res);else if(mode==='check'){coldVerified=hash;coldMsg.textContent='已逐项核验：'+res.notes+' 篇笔记，'+res.originals+' 个原件。';}else coldMsg.textContent='已另存到该备份目录：'+res.fileName+'。从「本机备份与导入」恢复为新副本。';
   }catch(err){coldVerified='';coldMsg.textContent='未完成恢复：'+(String(err?.message||'请重新选择目录并校验。').slice(0,180));}
   finally{coldBusy=false;coldPaint();}}
   coldPick.onclick=e=>coldRun(e,'pick');coldPrev.onclick=e=>coldRun(e,'prev');coldNext.onclick=e=>coldRun(e,'next');coldCheck.onclick=e=>coldRun(e,'check');coldExport.onclick=e=>coldRun(e,'export');coldList.onchange=()=>{coldVerified='';coldPaint()};coldPaint();

