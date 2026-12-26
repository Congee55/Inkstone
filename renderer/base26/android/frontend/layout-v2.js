// SPDX-License-Identifier: GPL-3.0-only
// Mobile navigation only. Database, commands and selection remain owned by the original app.
(() => {
  'use strict';
  const q = (selector, scope = document) => scope.querySelector(selector);
  const root = document.documentElement;
  const app = q('#app');
  const narrow = matchMedia('(max-width: 839px), (max-height: 479px)');
  let ready = false;
  const labels = {all:'全部',stars:'星标',daily:'日记',tasks:'任务','tag-list':'标签'};
  const svg = (d) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg','svg');
    s.setAttribute('viewBox','0 0 24 24'); s.setAttribute('width','20'); s.setAttribute('height','20');
    s.setAttribute('stroke','currentColor'); s.setAttribute('stroke-width','1.7');
    s.setAttribute('stroke-linecap','round'); s.setAttribute('stroke-linejoin','round');
    s.setAttribute('fill','none'); s.setAttribute('aria-hidden','true');
    const p = document.createElementNS(s.namespaceURI,'path'); p.setAttribute('d',d); s.append(p);
    return s;
  };
  const addLabel = (button, label, cls) => {
    if (!button || q('.'+cls,button)) return;
    const text = document.createElement('span'); text.className=cls; text.textContent=label; button.append(text);
  };
  const makeButton = (id, label) => {
    const b = document.createElement('button'); b.type='button'; if (id) b.id=id;
    b.setAttribute('aria-label',label); return b;
  };
  function labelShortcuts() {
    for (const b of document.querySelectorAll('#shortcuts [data-act]')) {
      const name=labels[b.dataset.act]; if (!name) continue;
      addLabel(b,name,'mobile-filter-label');
      // Keep dynamic counts in the screen-reader name, but discard desktop key hints.
      const previous=b.getAttribute('aria-label')||name;
      b.setAttribute('aria-label',previous.replace(/\s*·\s*Alt \+ [1-5]$/,''));
      b.removeAttribute('title');
    }
  }
  let gesture=null, holdTimer=0, suppressTap=0, sheetFolder='';
  const clearHold=()=>{clearTimeout(holdTimer);holdTimer=0;};
  const heldTarget=(el)=>el?.closest?.('#tree .note-line,#tree .folder-line');
  const selectionActive=()=>{
    const sel=getSelection();
    return sel&&!sel.isCollapsed&&!!sel.anchorNode?.parentElement?.closest('#editor');
  };
  const hasNoteCaret=()=>window.InkstoneMobileEditor?.hasCaret?.()??
    !!document.activeElement?.matches('#title:not([readonly]),#editor .ProseMirror[contenteditable=true]');

  function openRowMenu(row) {
    if (!row?.isConnected || !row.getClientRects().length) return false;
    sheetFolder=row.matches('.folder-line')?(q('[data-act=toggle-folder]',row)?.title||''):'';
    const r=row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu',{
      bubbles:true,cancelable:true,clientX:Math.round(r.right-8),clientY:Math.round(r.bottom-3),button:2
    }));
    const p=q('#popup.library-menu:not([hidden])');
    if (p) {
      p.classList.add('mobile-library-sheet');
      return true;
    }
    return false;
  }
  function rowActions() {
    const tree=q('#tree');if(!tree)return;
    for (const row of tree.querySelectorAll('.note-line,.folder-line')) {
      row.draggable=false;
      const focus=row.matches('.note-line')?row:q('[data-act=toggle-folder]',row);
      if(focus)focus.setAttribute('aria-describedby','mobile-library-actions-help');
    }
  }
  function refineChildSheet() {
    const child=q('#popup:is(.mobile-library-sheet,.note-menu) #library-submenu');
    if (!child||q('.mobile-sheet-back',child)) return;
    const back=makeButton('','返回操作');
    back.className='menu-row mobile-sheet-back';
    back.append(svg('m15 18-6-6 6-6'),document.createTextNode('返回操作'));
    back.onclick=e=>{
      e.stopPropagation();
      back.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}));
    };
    child.prepend(back);
    // Keep the original file-location action reachable inside the backup group.
    const location=q('#popup.note-menu [data-more-location]');
    if(child.dataset.branch==='backup-menu'&&location){
      const button=location.cloneNode(true);
      delete button.dataset.moreLocation;button.hidden=false;button.removeAttribute('hidden');
      child.insertBefore(button,q('.pop-title',child));
    }
  }
  function ensureMoveConfirmation(target) {
    const child=target.closest('#library-submenu[data-branch=move]');
    if (!child || q('.mobile-move-review',child)) return;
    const review=document.createElement('section');
    review.className='mobile-move-review';review.setAttribute('role','alertdialog');
    const name=target.getAttribute('title')||target.innerText.trim();
    review.setAttribute('aria-label','确认移动到 '+name);
    const text=document.createElement('p');text.textContent='移动到「'+name+'」？';review.append(text);
    for (const [label,isConfirm] of [['取消',false],['确认移动',true]]) {
      const button=makeButton('',label);button.textContent=label;
      button.className=isConfirm?'primary':'neutral';
      button.addEventListener('click',(e)=>{
        e.stopPropagation();review.remove();
        if(isConfirm && target.isConnected && !target.disabled) target.click();
        else target.focus({preventScroll:true});
      });
      review.append(button);
    }
    child.append(review);q('.neutral',review).focus({preventScroll:true});
  }
  function nativeAction(action,attrs={}) {
    const trigger=document.createElement('button');trigger.type='button';trigger.hidden=true;
    trigger.dataset.act=action;Object.assign(trigger.dataset,attrs);app.append(trigger);
    try{trigger.click();return trigger.dataset.response;}finally{trigger.remove();}
  }
  function newNoteChooser(preferred='') {
    if(q('#mobile-new-note[open]'))return;
    const active=document.activeElement, unclassified='未分类';
    let folders;
    try {
      folders=JSON.parse(nativeAction('mobile-note-folders')||'null');
      if(!Array.isArray(folders))return;
    } catch { return; }
    folders=[unclassified,...new Set(folders.filter(p=>typeof p==='string'&&p&&p!==unclassified))];
    const dialog=document.createElement('dialog');dialog.id='mobile-new-note';
    dialog.setAttribute('aria-labelledby','mobile-new-note-title');
    const form=document.createElement('form');form.noValidate=true;
    const heading=document.createElement('h2');heading.id='mobile-new-note-title';heading.textContent='新建笔记';form.append(heading);
    const segment=document.createElement('fieldset');segment.className='mobile-folder-choices';
    const legend=document.createElement('legend');legend.className='mobile-visually-hidden';legend.textContent='保存方式';segment.append(legend);form.append(segment);
    const mode=(text,value,checked,path)=>{
      const label=document.createElement('label'), input=document.createElement('input'), caption=document.createElement('span');
      input.type='radio';input.name='mode';input.value=value;input.checked=checked;caption.textContent=text;
      const glyph=document.createElementNS('http://www.w3.org/2000/svg','svg');
      glyph.setAttribute('viewBox','0 0 24 24');glyph.setAttribute('aria-hidden','true');
      const stroke=document.createElementNS('http://www.w3.org/2000/svg','path');stroke.setAttribute('d',path);glyph.append(stroke);
      label.append(input,glyph,caption);segment.append(label);return input;
    };
    const folder='M3 20h18V8H11L9 5H3Z';
    mode('使用已有文件夹','existing',true,folder);
    const add=mode('新建文件夹','create',false,folder+' m9-8v5 m-2.5-2.5h5');
    const group=(name,hidden=false)=>{
      const g=document.createElement('div');g.className='mobile-note-fields';g.dataset[name]='';g.hidden=hidden;form.append(g);return g;
    };
    const existing=group('createExisting'), creating=group('createFolder',true);
    const field=(container,text,control)=>{
      const label=document.createElement('label'), caption=document.createElement('span');caption.textContent=text;label.append(caption,control);container.append(label);return control;
    };
    const select=(name,choices,value)=>{
      const list=document.createElement('select');list.name=name;
      for(const [value,label] of choices){const option=document.createElement('option');option.value=value;option.textContent=label;list.append(option);}
      list.value=value;return list;
    };
    const targets=folders.map(f=>[f,f===unclassified?'未归类':f]);
    const target=field(existing,'保存到',select('target',targets,folders.includes(preferred)?preferred:unclassified));
    const parent=field(creating,'上级文件夹',select('parent',[['','笔记库根目录'],...targets.slice(1)],''));
    const name=document.createElement('input');name.type='text';name.name='folderName';name.id='mobile-new-folder-name';
    name.maxLength=100;name.autocomplete='off';name.setAttribute('enterkeyhint','done');name.placeholder='输入新文件夹名称';field(creating,'文件夹名称',name);
    const error=document.createElement('p');error.className='mobile-new-note-error';error.setAttribute('role','alert');form.append(error);
    const footer=document.createElement('footer');
    const cancel=makeButton('','取消新建');cancel.className='neutral';cancel.textContent='取消';cancel.onclick=()=>dialog.close();
    const go=document.createElement('button');go.type='submit';go.className='primary';go.textContent='新建笔记';
    footer.append(cancel,go);form.append(footer);dialog.append(form);document.body.append(dialog);
    let confirmed=false,composing=false;
    function toggle(initial=false) {
      const create=add.checked;
      existing.hidden=create;creating.hidden=!create;
      target.disabled=create;parent.disabled=name.disabled=!create;
      error.textContent='';
      if(!initial)(create?name:target).focus();
    }
    segment.addEventListener('change',()=>toggle());
    name.addEventListener('compositionstart',()=>composing=true);
    name.addEventListener('compositionend',()=>composing=false);
    name.addEventListener('blur',()=>composing=false);
    name.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&(e.isComposing||composing||e.keyCode===229)){e.preventDefault();e.stopImmediatePropagation();}
    },true);
    form.addEventListener('input',()=>error.textContent='');
    dialog.addEventListener('close',()=>{
      dialog.remove();if(!confirmed&&active?.isConnected)active.focus({preventScroll:true});
    },{once:true});
    form.onsubmit=(e)=>{
      e.preventDefault();if(confirmed||composing)return;
      const result=nativeAction('mobile-note-create',add.checked?{mode:'create',parent:parent.value,name:name.value}:{mode:'existing',target:target.value});
      if(result!=='ok'){
        error.textContent=({invalid:'请输入有效的文件夹名称；完整路径不能超过 100 个字符。',duplicate:'此处已有同名文件夹，请改名或选择现有位置。',stale:'文件夹已变更，请关闭后重新选择。'})[result]||'未能创建笔记，请重试。';
        if(add.checked)name.focus();return;
      }
      confirmed=true;dialog.close();
      if(narrow.matches)q('#mobile-editor').click();
      q('#title')?.focus({preventScroll:true});
    };
    toggle(true);dialog.showModal();
  }
  function startTouch(e) {
    if(e.touches.length!==1){gesture=null;clearHold();return;}
    suppressTap=0;
    if(q('dialog[open],#popup:not([hidden]),#ink-copilot:not([hidden])')||
       root.classList.contains('mobile-keyboard')||selectionActive())return;
    const t=e.touches[0],target=e.target, screen=root.dataset.mobileScreen;
    const field=target.closest('input,textarea,select,a,label,[role=slider],#toolbar,pre,.tableWrapper,.ink-image,.editor-floating');
    let scrollX=false;
    for(let el=target;el&&el!==app;el=el.parentElement){
      if(el.scrollWidth>el.clientWidth+2&&/^(auto|scroll)$/.test(getComputedStyle(el).overflowX)){scrollX=true;break;}
    }
    // Long-press selection and hardware-keyboard focus still own editing gestures.
    const button=target.closest('button');
    const swipe=narrow.matches&&t.clientX>24&&t.clientX<innerWidth-24&&!field&&!scrollX&&(screen==='library'||(!hasNoteCaret()&&(!button||button.matches('.mobile-note-title-button'))));
    const row=heldTarget(target);
    gesture={x:t.clientX,y:t.clientY,x1:t.clientX,y1:t.clientY,id:t.identifier,at:performance.now(),screen,swipe,row,held:false};
    if(row&&(!button||button.matches('.note-line,[data-act=toggle-folder]'))){
      holdTimer=setTimeout(()=>{
        if(gesture?.row!==row||gesture.held||!narrow.matches&&root.classList.contains('mobile-keyboard'))return;
        gesture.held=openRowMenu(row);
        if(gesture.held)suppressTap=performance.now()+600;
      },520);
    }
  }
  function moveTouch(e) {
    const g=gesture,t=[...e.touches].find(t=>t.identifier===g?.id);
    if(!g||!t||e.touches.length!==1){gesture=null;clearHold();return;}
    g.x1=t.clientX;g.y1=t.clientY;
    const dx=Math.abs(g.x1-g.x),dy=Math.abs(g.y1-g.y);
    if(Math.hypot(dx,dy)>10)clearHold();
    if(dy>15&&dy>dx*.78)g.swipe=false;
  }
  function endTouch(e) {
    clearHold();
    const g=gesture,t=[...e.changedTouches].find(t=>t.identifier===g?.id);
    gesture=null;
    if(!g||!t)return;
    if(g.held){suppressTap=performance.now()+370;return;}
    const dx=t.clientX-g.x,dy=t.clientY-g.y;
    if(!g.swipe||root.dataset.mobileScreen!==g.screen||selectionActive()||
      root.classList.contains('mobile-keyboard')||(g.screen==='editor'&&hasNoteCaret())||performance.now()-g.at>850||
      Math.abs(dx)<62||Math.abs(dx)<1.65*Math.abs(dy))return;
    const route=g.screen==='editor'&&dx>0?'#mobile-library':g.screen==='library'&&dx<0?'#mobile-editor':'';
    if(route){q(route)?.click();suppressTap=performance.now()+300;}
  }
  function paintTitle() {
    const caption=q('#mobile-note-caption');
    const input=q('#title');
    if (!caption || !input) return;
    const active=!app.classList.contains('no-document');
    caption.textContent=active?(input.value.trim()||'无标题笔记'):'砚记';
    caption.setAttribute('aria-label',active?'当前笔记：'+caption.textContent+'，切换笔记':'砚记，切换笔记');
  }
  function focusNoteList() {
    if (narrow.matches) return;
    const selected=q('#tree .note-line[aria-current=page]')||q('#sidebar [data-act=search]');
    selected?.focus({preventScroll:true});
    selected?.scrollIntoView({block:'nearest'});
  }
  function openNoteSwitcher() {
    const dialog=q('#modal');
    if(!dialog || dialog.open || q('dialog[open]')) return;
    // Reuse the local finder and its normal note-open/save dispatcher, but
    // present it as a separate dialog. Showing the empty shell non-modally
    // for this synchronous setup keeps the finder from focusing its field.
    const caption=q('#mobile-note-caption');
    const id=q('#tabs .selected [data-act=open]')?.dataset.id;
    dialog.replaceChildren();
    dialog.show();
    try {
      nativeAction('search');
      const query=q('#query',dialog), results=q('#results',dialog);
      const heading=q('#modal-title',dialog), close=q('header [data-act=close]',dialog);
      if(!query||!results||!heading||!close) return;
      query.removeAttribute('autofocus');
      query.setAttribute('aria-label','搜索要切换的笔记');
      query.placeholder='搜索标题、正文或标签…';
      heading.textContent='切换笔记';
      dialog.classList.add('mobile-note-switcher');
      // Keep original result rows and event routing; mark the open note.
      const decorate=()=>{
        for(const row of results.querySelectorAll('.result[data-id]')) {
          const current=!!id&&row.dataset.id===id;
          row.toggleAttribute('data-mobile-current-note',current);
          if(current)row.setAttribute('aria-current','true');
        }
      };
      decorate();
      const observer=new MutationObserver(decorate);
      observer.observe(results,{childList:true});
      dialog.close();dialog.showModal();
      close.focus({preventScroll:true});
      dialog.addEventListener('close',function dismissed(){
        if(dialog.open)return;
        dialog.removeEventListener('close',dismissed);observer.disconnect();
      });
    }finally {
      if(dialog.open&&!dialog.matches(':modal')) dialog.close();
      if(!dialog.open&&caption?.isConnected) caption.focus({preventScroll:true});
    }
  }
  function refineMore() {
    const pop=q('#popup');
    const list=pop?.classList.contains('note-menu')&&q('[role=menu]',pop);
    const previous=q('#mobile-more-shade');
    if(!list||pop.hidden){previous?.remove();return;}
    if(q('.mobile-more-quick',list))return;
    const hadFocus=list.contains(document.activeElement);
    const closeSheet=()=>{
      const sendEscape=()=>{(q('.mobile-more-close',list)||list).dispatchEvent(new KeyboardEvent(
        'keydown',{key:'Escape',bubbles:true,cancelable:true}));};
      if(q('#library-submenu',list))sendEscape();
      if(!pop.hidden)sendEscape();
    };
    if(!previous) {
      const shade=document.createElement('div');shade.id='mobile-more-shade';shade.setAttribute('aria-hidden','true');
      shade.addEventListener('click',closeSheet);pop.before(shade);
    }
    const makeGroup=(cl,role,aria)=>{
      const group=document.createElement('div');group.className=cl;
      if(role)group.setAttribute('role',role);
      if(aria)group.setAttribute('aria-label',aria);
      return group;
    };
    const quick=makeGroup('mobile-more-quick','group','快捷操作');
    const body=makeGroup('mobile-more-main');
    const first=makeGroup('mobile-more-card','group','编辑与整理');
    const second=makeGroup('mobile-more-card','group','分享与备份');
    const footer=makeGroup('mobile-more-card mobile-more-danger','group','回收站');
    const head=makeGroup('mobile-more-head');
    const handle=document.createElement('span');handle.className='mobile-more-handle';handle.setAttribute('aria-hidden','true');
    const title=document.createElement('h2');title.textContent='笔记操作';title.className='mobile-more-title';
    const close=makeButton('','关闭笔记操作');close.className='mobile-more-close';close.append(svg('M6 6l12 12M18 6 6 18'));close.onclick=closeSheet;
    head.append(title,close);
    list.setAttribute('aria-label','笔记操作');
    const star=q('.context-actions [data-act=star]');
    const starLabel=(star?.getAttribute('aria-label')||star?.title||'').includes('取消')?'取消星标':'加入星标';
    const originals=[
      ['AI 助手',q('.context-actions [data-act=ai]')],
      ['文档大纲',q('.context-actions [data-act=outline]')],
      [app.classList.contains('reading')?'返回编辑':'阅读模式',q('.context-actions [data-act=read]')],
      [starLabel,star],
    ];
    function arrow(button) {
      for(const old of button.querySelectorAll(':scope > svg:nth-of-type(n + 2)'))old.remove();
      const mark=svg('m9 6 6 6-6 6');mark.classList.add('mobile-more-chevron');button.append(mark);
    }
    function proxy(group,label,original,quickAction=false) {
      if(!original)return;
      const b=makeButton('',label);
      b.dataset.mobileMore=label;
      b.className=quickAction?'mobile-more-shortcut':'menu-row';b.setAttribute('role','menuitem');
      const symbol=q('svg',original);
      if(symbol)b.append(symbol.cloneNode(true));
      if(original.getAttribute('aria-disabled')==='true'||original.disabled)b.disabled=true;
      const span=document.createElement('span');span.textContent=label;b.append(span);
      if(!quickAction)arrow(b);
      b.addEventListener('click',e=>{
        e.preventDefault();e.stopPropagation();
        if(b.disabled)return;
        closeSheet();original.click();
        if(label==='文档大纲')q('#popup:has(.ink-outline)')?.classList.add('mobile-editor-outline');
      });
      group.append(b);
    }
    originals.forEach(([label,node])=>proxy(quick,label,node,true));
    const row=act=>q(':scope > [data-act='+act+']',list);
    const take=(group,act,hasNext,label)=>{
      const original=row(act);if(!original)return;
      if(label){const text=q('span',original);if(text)text.textContent=label;}
      if(hasNext)arrow(original);
      group.append(original);
    };
    proxy(first,'插入模板',q('#sidebar [data-act=templates]'));
    for(const [act,hasNext] of [['copy',false],['versions',true],['backlinks',true],['expand-all',false],['collapse-all',false]])
      take(first,act,hasNext);
    for(const [act,label] of [['share-note'],['export-formats'],['backup-menu','备份与笔记库'],['save-health']])take(second,act,true,label);
    take(footer,'delete',true);
    const locations=row('settings-files');
    if(locations){locations.dataset.moreLocation='';locations.hidden=true;}
    // A single scroll container keeps the header and repositioned sections stable.
    // Reuse the original action nodes and branch handlers, not proxy implementations.
    for(const item of list.querySelectorAll(':scope > button[data-act]:not([data-act=move],[data-more-location])'))
      take(second,item.dataset.act,false);
    if(first.childElementCount)body.append(first);
    if(second.childElementCount)body.append(second);
    if(footer.childElementCount)body.append(footer);
    list.replaceChildren(handle,head,quick,body,...(locations?[locations]:[]));
    body.addEventListener('scroll',()=>list.dispatchEvent(new Event('scroll')),{passive:true});
    list.addEventListener('keydown',e=>{
      if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key)||q('#library-submenu',list)?.contains(e.target))return;
      const buttons=[...list.querySelectorAll('.mobile-more-head button:not(:disabled),.mobile-more-quick button:not(:disabled),.mobile-more-main button:not(:disabled)')];
      if(!buttons.length)return;
      const i=buttons.indexOf(document.activeElement);
      const target=e.key==='Home'?0:e.key==='End'?buttons.length-1:i<0?(e.key==='ArrowDown'?0:buttons.length-1):
        (i+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length;
      e.preventDefault();e.stopImmediatePropagation();buttons[target].focus();
    });
    let drag=null;
    handle.addEventListener('pointerdown',e=>{
      if(!e.isPrimary)return;
      drag={id:e.pointerId,y:e.clientY};handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointerup',e=>{
      if(drag?.id===e.pointerId&&e.clientY-drag.y>35)closeSheet();
      drag=null;
    });
    handle.addEventListener('pointercancel',()=>{drag=null;});
    if(hadFocus)(q('button:not(:disabled)',quick)||close).focus({preventScroll:true});
  }
  function boot() {
    if (ready || !q('#mobile-library') || !q('#mobile-editor')) return;
    ready=true; app.classList.add('ink-navigation-v2');
    const side=q('#sidebar'), nav=q('.side-primary'), base=q('.aside-base'), wrap=q('.context-bar');
    const appBar=q('#mobile-library');
    appBar.addEventListener('click',focusNoteList);wrap.prepend(appBar);
    // Keep the existing navigation control/gesture contract, only change its
    // visible label to an arrow. The accessible destination name is retained.
    appBar.replaceChildren();
    appBar.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 5-7 7 7 7M5 12h14"/></svg>';
    const actions=q('.context-actions');
    if(actions&&!q('[data-act=ai]',actions)){
      const ai=makeButton('mobile-editor-ai','AI 助手');ai.className='icon-btn';
      ai.dataset.act='ai';ai.setAttribute('aria-haspopup','dialog');
      ai.innerHTML='<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8c1.1 5.6 3.6 8.1 9.2 9.2-5.6 1.1-8.1 3.6-9.2 9.2-1.1-5.6-3.6-8.1-9.2-9.2 5.6-1.1 8.1-3.6 9.2-9.2Z"/></svg>';
      actions.prepend(ai);
    }

    const back=q('#mobile-editor',nav);
    const caption=makeButton('mobile-note-caption','切换笔记');caption.className='mobile-note-title-button';
    caption.setAttribute('aria-haspopup','dialog');
    caption.addEventListener('click',openNoteSwitcher);wrap.prepend(caption);
    // Blank chrome can explicitly finish editing without changing the note.
    // editor-v5 clears the caret when Android reports that the keyboard has closed.
    app.addEventListener('click',e=>{
      if(!e.isTrusted||e.defaultPrevented||!e.target.matches?.('#workspace .context-bar,#status-bar'))return;
      const focus=document.activeElement;
      if(focus?.matches('#title,#editor .ProseMirror[contenteditable=true]'))focus.blur();
      const selection=getSelection();
      if(selection?.anchorNode?.parentElement?.closest('#editor'))selection.removeAllRanges();
    });

    const heading=document.createElement('h1');heading.className='mobile-library-heading';
    const libraryTitle=makeButton('','砚记，返回正在编辑的笔记');libraryTitle.className='mobile-library-title-button';
    libraryTitle.textContent='砚记';libraryTitle.addEventListener('click',()=>back.click());heading.append(libraryTitle);
    q('.logo',nav).after(heading);
    const settings=q('[data-act=settings]',base);settings.id='mobile-settings-entry';
    const search=q('[data-act=search]',nav), create=q('[data-act=new]',nav);
    search.title='搜索笔记';search.setAttribute('aria-label','搜索笔记');
    base.prepend(create);
    for(const [action,label] of [['new','新建'],['trash','回收站'],['help','帮助'],['theme','主题'],['settings','设置']]){
      const b=q('[data-act='+action+']',base);
      b.title=action==='new'?'新建笔记':label;b.setAttribute('aria-label',b.title);addLabel(b,label,'mobile-footer-label');
    }
    const theme=q('[data-act=theme]',base);
    if(theme)new MutationObserver(()=>addLabel(theme,'主题','mobile-footer-label')).observe(theme,{childList:true});
    q('.mobile-preview-note',side)?.remove();
    const help=document.createElement('span');help.id='mobile-library-actions-help';help.className='mobile-visually-hidden';
    help.textContent='长按可管理；键盘可使用菜单键或 Shift 加 F10。';side.append(help);
    window.addEventListener('click',(e)=>{
      if(!e.isTrusted)return;
      if(performance.now()<suppressTap){e.preventDefault();e.stopImmediatePropagation();return;}
      const target=e.target.closest('#popup.mobile-library-sheet #library-submenu[data-branch=move] .tree-destination');
      if(target&&!target.disabled){e.preventDefault();e.stopImmediatePropagation();ensureMoveConfirmation(target);return;}
      const create=e.target.closest('#sidebar [data-act=new],#empty-library [data-act=new],#tree [data-act=new-in],#popup [data-tree-action=new]');
      if(create){
        e.preventDefault();e.stopImmediatePropagation();
        const preferred=create.dataset.treeAction==='new'?sheetFolder:create.dataset.act==='new-in'?q('[data-act=toggle-folder]',create.closest('.folder-line'))?.title||'':'';
        if(q('#popup:not([hidden])'))window.InkstoneMobile.back();
        newNoteChooser(preferred);return;
      }
      if(narrow.matches&&e.target.closest('#popup [data-tree-action=open],#popup [data-tree-action=duplicate]'))
        queueMicrotask(()=>{if(!q('dialog[open]'))back.click();});
    },true);
    document.addEventListener('keydown',(e)=>{
      if(e.isComposing||e.key.toLowerCase()!=='n'||(!e.ctrlKey&&!e.metaKey)||e.shiftKey||e.altKey||q('dialog[open]'))return;
      e.preventDefault();e.stopImmediatePropagation();newNoteChooser();
    },true);
    window.addEventListener('touchstart',()=>{suppressTap=0;},{passive:true,capture:true});
    app.addEventListener('touchstart',startTouch,{passive:true,capture:true});
    app.addEventListener('touchmove',moveTouch,{passive:true,capture:true});
    app.addEventListener('touchend',endTouch,{passive:true,capture:true});
    app.addEventListener('touchcancel',()=>{clearHold();gesture=null;},{passive:true,capture:true});
    labelShortcuts(); rowActions(); paintTitle();
    const rail=q('#side-resizer');
    if(rail){rail.hidden=true;rail.inert=true;rail.tabIndex=-1;}
    const tabs=q('#tabs-line');
    if (tabs) { tabs.hidden=true; tabs.inert=true; }
    const crumb=q('#crumb');
    if (crumb) {
      crumb.hidden=true;crumb.inert=true;
      new MutationObserver(paintTitle).observe(crumb,{childList:true,subtree:true});
    }
    q('#title').addEventListener('input',paintTitle);
    app.addEventListener('focusin',(e)=>{
      if (innerWidth<840 || !e.target.closest?.('#title,#editor .ProseMirror')) return;
      window.InkstoneMobile.noteFocused?.();
    });
    side.addEventListener('dragstart',(e)=>{e.preventDefault();e.stopImmediatePropagation();},true);
    side.addEventListener('contextmenu',(e)=>{
      if(!e.isTrusted)return;
      const row=heldTarget(e.target);
      if(!row)return;
      e.preventDefault();e.stopImmediatePropagation();
      if(e.pointerType==='touch'){
        if(!gesture||gesture.row!==row||gesture.held||!holdTimer)return;
        clearHold();gesture.held=openRowMenu(row);
        if(gesture.held)suppressTap=performance.now()+550;
      }else openRowMenu(row);
    },true);
    side.addEventListener('keydown',(e)=>{
      if(e.key!=='ContextMenu'&&!(e.key==='F10'&&e.shiftKey))return;
      const row=heldTarget(e.target);if(!row)return;
      e.preventDefault();e.stopImmediatePropagation();openRowMenu(row);
    },true);
    new MutationObserver(labelShortcuts).observe(q('#shortcuts'),{childList:true,subtree:true});
    new MutationObserver(rowActions).observe(q('#tree'),{childList:true,subtree:true});
    const pop=q('#popup');if(pop)new MutationObserver(()=>{refineMore();refineChildSheet();}).observe(pop,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden']});
  }
  const observer=new MutationObserver(()=>{
    boot();
    // The first overlay supplies the screen buttons during async app boot.
    if (ready) observer.disconnect();
  });
  observer.observe(app,{childList:true,subtree:true});
  boot();if(ready)observer.disconnect();
})();
