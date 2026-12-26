// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const kinds = [
    ['attachments','附件另存位置']
  ];
  const el=(tag,content)=>{const node=document.createElement(tag);if(content)node.textContent=content;return node;};
  function render(box) {
    if (box.dataset.mobileFileLocations==='1') return;
    box.dataset.mobileFileLocations='1';
    const card=el('section');
    card.className='mobile-service-card ink-mobile-file-locations';
    const message=el('p');
    message.className='mobile-service-status';
    message.setAttribute('role','status');
    const hint=el('p','这里仅用于另存附件，不会迁移笔记或库内原件。');
    hint.className='mobile-settings-hint';
    card.append(hint);
    const vault=el('section');
    vault.className='mobile-service-card ink-mobile-vault-location';
    const address=el('code','应用私有存储');
    address.className='ink-mobile-vault-path';
    address.setAttribute('aria-label','应用数据目录');
    vault.append(el('h4','笔记与库内附件'),el('p','保存在砚记的私有笔记库，两者都不是可在文件管理器直接浏览的普通文件。'),address);
    const rows = new Map();
    const rpc=(op,payload)=>window.InkstoneNet.request(op,payload);
    const native=window.InkstoneNet?.available && !!window.InkstoneNet.request;
    let running=true;
    const setBusy=value=>{
      running=value;
      for(const row of rows.values()) {
        row.pick.disabled=value;
        row.reset.disabled=value;
      }
    };
    const write=(value)=>{
      if(typeof value?.attachments!=='string')throw Error('无法读取当前保存位置。');
      address.textContent=typeof value.privateRoot==='string'&&value.privateRoot.startsWith('/')?
        value.privateRoot.slice(0,360):'应用私有存储';
      for(const [kind,row] of rows) {
        const label=value[kind].slice(0,280);
        const isDefault=!label||label==='每次询问';
        row.path.textContent=isDefault?'每次保存时选择':label;
        row.reset.hidden=isDefault;
      }
    };
    const status=(text='',kind='info')=>{message.textContent=text;message.dataset.kind=kind;};
    const change=async(e,kind,op)=>{
      if(!e.isTrusted||running||!native)return;
      setBusy(true);status(op==='storageChoose'?'正在选择目录…':'正在恢复默认…');
      try {
        const value=await rpc(op,{kind});
        if(value===null){status('未更改保存位置。');return;}
        write(value);status(op==='storageChoose'?'已更改后续保存位置。':'已恢复每次保存时选择。','ok');
      }catch{status('未能更改保存位置，请重新选择。','error');}
      finally{setBusy(false);}
    };
    for (const [kind,heading] of kinds) {
      const row=el('div');row.className='ink-mobile-file-row';
      const h=el('h4',heading),path=el('p','正在读取…');
      path.className='ink-mobile-file-path';
      const actions=el('div');actions.className='mobile-settings-service-actions';
      const pick=el('button','选择目录'), reset=el('button','恢复默认');
      for(const button of [pick,reset]) {
        button.type='button';button.className='neutral';button.disabled=true;
        button.setAttribute('aria-label',heading+'：'+button.textContent);
      }
      reset.hidden=true;
      pick.addEventListener('click',e=>void change(e,kind,'storageChoose'));
      reset.addEventListener('click',e=>void change(e,kind,'storageReset'));
      const summary=el('div');summary.className='ink-mobile-file-summary';
      summary.append(h,path);
      actions.append(pick,reset);row.append(summary,actions);card.append(row);
      rows.set(kind,{path,pick,reset});
    }
    card.append(message);box.replaceChildren(vault,card);
    if(!native) {
      for(const row of rows.values())row.path.textContent='仅安卓应用可读取';
      return;
    }
    rpc('storageGet',{}).then(value=>{write(value);setBusy(false);}).catch(()=>{
      for(const row of rows.values())row.path.textContent='未能读取';
      setBusy(false);status('无法读取保存位置。也可以重新选择目录。','error');
    });
  }
  Object.defineProperty(window,'InkstoneMobileStorage',{value:Object.freeze({render})});
})();
