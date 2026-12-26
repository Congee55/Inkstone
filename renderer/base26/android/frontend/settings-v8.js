// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const key = 'inkstone.android.agent.permissions.v1';
  const legacy = 'inkstone.android.agent.proposals.v1';
  const modes = ['readonly','confirm','auto'];
  const eventName = 'mobile-agent-permissions-changed';
  const empty = () => ({mode:'readonly',vault:false,delete:false});
  function get() {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return {...empty(),mode:localStorage.getItem(legacy)==='yes'?'confirm':'readonly'};
      const v = JSON.parse(raw);
      if (!modes.includes(v?.mode)||typeof v.vault!=='boolean'||typeof v.delete!=='boolean') return empty();
      return {mode:v.mode,vault:v.vault,delete:v.delete};
    } catch {return empty();}
  }
  function publish() {
    window.dispatchEvent(new CustomEvent(eventName,{detail:Object.freeze(get())}));
  }
  window.addEventListener('storage',e=>{if(e.key===key||e.key===legacy||e.key===null)publish();});
  function set(next) {
    localStorage.setItem(key,JSON.stringify(next));
    publish();
  }
  Object.defineProperty(window,'MobileAgentPermissions',{value:Object.freeze({get})});

  const el = (name,text='',cls='') => {
    const n=document.createElement(name);
    if (text) n.textContent=text;
    if (cls) n.className=cls;
    return n;
  };
  let toastTimer = 0;
  let toastHost;
  function toast(text,error=false) {
    const modal=document.querySelector('dialog.ink-settings[open]');
    if (!modal) return;
    if (!toastHost||toastHost.parentElement!==modal) {
      toastHost=el('div','','ink-settings-mobile-toast');
      toastHost.setAttribute('role','status');toastHost.setAttribute('aria-live','polite');
      toastHost.hidden=true;modal.append(toastHost);
      modal.addEventListener('close',()=>{clearTimeout(toastTimer);toastHost.hidden=true;});
    }
    clearTimeout(toastTimer);
    toastHost.textContent=text;
    toastHost.toggleAttribute('data-error',error);
    toastHost.hidden=false;
    toastTimer=setTimeout(()=>{toastHost.hidden=true;toastHost.textContent='';},1500);
  }

  const settingsCards = new WeakMap();
  const labels = [
    ['readonly','只读模式','可查询和阅读，不改动笔记库。'],
    ['confirm','写入需确认','查看变更清单，确认后执行。'],
    ['auto','自主执行','允许智能体直接执行已授权的改动。']
  ];
  function render(box) {
    if (!box) return false;
    if (settingsCards.get(box)?.parentElement===box) return true;
    const card=el('section','','mobile-service-card ink-ma-permissions');
    card.dataset.mobileAgentSettings='';
    card.dataset.mobileCapabilityList='1';
    const title=el('h4','智能体权限');
    const group=el('fieldset','','ink-ma-mode-group');
    group.append(el('legend','执行权限模式'));
    const modeControls=new Map(), switches=new Map();
    const modeName='ink-mobile-agent-mode';
    const save=(e,next)=>{
      if (!e.isTrusted) return paint();
      try {
        set(next);
        toast('设置已保存');
      } catch {
        paint();
        toast('未能保存设置',true);
      }
    };
    for (const [id,text,description] of labels) {
      const row=el('label','','ink-ma-mode-row');
      const input=el('input');input.type='radio';input.name=modeName;input.value=id;
      input.setAttribute('aria-label',text);
      const copy=el('span','','ink-ma-setting-copy');
      copy.append(el('strong',text),el('small',description));
      const mark=el('span','','ink-ma-radio-mark');mark.setAttribute('aria-hidden','true');
      row.append(input,copy,mark);group.append(row);modeControls.set(id,input);
      input.addEventListener('change',e=>{if(input.checked)save(e,{...get(),mode:id});});
    }
    const scope=el('div','','ink-ma-scope');
    scope.append(el('h5','扩展权限'));
    for (const [id,text,description] of [
      ['vault','允许读取整个笔记库','允许检索全库，按需读取指定笔记。相关内容可能发给模型服务。'],
      ['delete','允许删除笔记与文件夹','只允许移入回收站，不永久删除。']
    ]) {
      const row=el('label','','ink-ma-setting-switch');
      const input=el('input');input.type='checkbox';
      input.setAttribute('role','switch');input.setAttribute('aria-label',text);
      const copy=el('span','','ink-ma-setting-copy');
      copy.append(el('strong',text),el('small',description));
      row.append(copy,input);scope.append(row);switches.set(id,input);
      input.addEventListener('change',e=>save(e,{...get(),[id]:input.checked}));
    }
    const boundaries=el('ul','','ink-mobile-agent-boundaries');
    const support=el('span'), limitation=el('span');
    for (const [name,content] of [['支持',support],['限制',limitation]]) {
      const row=el('li');row.append(el('strong',name),content);boundaries.append(row);
    }
    function paint() {
      const now=get();
      for (const [id,input] of modeControls) input.checked=now.mode===id;
      for (const [id,input] of switches) input.checked=now[id];
      const read=now.vault?'可搜索整库、按需读取。':'只读取本次引用。';
      const write=now.mode==='readonly'?'不执行写入。':now.mode==='confirm'?'写入和移除需先确认。':'已授权改动可直接执行。';
      support.textContent=read+write;
      limitation.textContent=(now.delete&&now.mode!=='readonly'?'删除仅移动到回收站。':'不会删除笔记或文件夹。')+'不运行系统命令。';
    }
    const launch=el('button','打开智能体','primary');
    launch.type='button';
    launch.addEventListener('click',e=>{
      if (!e.isTrusted||window.InkstoneMobileAgent?.open(e)) return;
      toast('暂时无法打开智能体，请稍后重试。',true);
    });
    // The AI section may be rebuilt by the shared settings shell. Do not keep
    // listeners on old cards; a single window listener locates the live node.
    card.addEventListener(eventName,paint);
    paint();
    settingsCards.set(box,card);
    box.dataset.mobileService='agent-native';
    card.append(title,group,scope,boundaries,launch);
    box.replaceChildren(card);
    return true;
  }
  window.addEventListener(eventName,()=>document.querySelector('dialog.ink-settings[open] .ink-ma-permissions')?.dispatchEvent(new Event(eventName)));
  Object.defineProperty(window,'InkstoneMobilePermissionSettings',{value:Object.freeze({render,toast})});
})();
