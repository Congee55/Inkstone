// Windows 0.2.24 repair: navigation only. No credential reads or network writes.
const takeoverCard = node('section','s27-card'), takeoverCopy=node('p'), takeoverButton=node('button','neutral');
takeoverCard.classList.add('desktop-takeover');takeoverCard.hidden=true;
takeoverCard.setAttribute('aria-label','旧版同步接管');takeoverCopy.setAttribute('role','status');takeoverButton.type='button';
takeoverCard.append(takeoverCopy,takeoverButton);state.after(takeoverCard);
let takeoverView=null;
function paintTakeover(){
 const v=takeoverView;takeoverCard.hidden=!v||(!v.pending&&(!v.archived||!!x.session()));
 if(takeoverCard.hidden)return;
 const msg=v.pending?'旧定时任务已在本次运行停止，但设置尚未安全归档。请检查本机权限和磁盘空间后重试。本地笔记不受影响。':'旧版定时和启动同步已停用，笔记与原凭据已保留。旧增量库不能直接用作新版同步库。若其他设备已配置新版，请加入同一个库；否则先备份，再选择独立的新位置。';
 if(takeoverCopy.textContent!==msg)takeoverCopy.textContent=msg;
 takeoverButton.textContent=v.pending?'重试接管':'核对连接设置';
}
async function readTakeover(retry){
 if(typeof window.inkSyncTakeover!=='function')return;
 try{takeoverView=await window.inkSyncTakeover(retry)}catch{takeoverView={pending:true}}
 paintTakeover();
}
takeoverButton.onclick=async e=>{
 if(!e.isTrusted||takeoverButton.disabled)return;
 if(takeoverView?.pending){takeoverButton.disabled=true;try{await readTakeover(true)}finally{takeoverButton.disabled=false}return}
 const pane=x.settings;for(let el=pane;el&&el!==x.box;el=el.parentElement){if(el.tagName==='DETAILS')el.open=true}
 pane.scrollIntoView({block:'start'});pane.tabIndex=-1;pane.focus({preventScroll:true});
};
void readTakeover(false);
