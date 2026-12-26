// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const q=(s,p=document)=>p.querySelector(s), root=document.documentElement;
  const app=q('#app');
  if(!app)return;
  const fieldSelector='#editor .ProseMirror[contenteditable=true],#title:not([readonly]),#font-size,#editor-submenu input:is([type=text],[type=number])';
  const editorDOM=()=>q('#editor .ProseMirror[contenteditable=true]');
  const originalMode=new WeakMap();
  let enabledField=null, press=null, releasedTap=null, stoppedLongPress=0, pendingTap=0;
  const cancelPendingTap=()=>{clearTimeout(pendingTap);pendingTap=0;};
  let nativeVisible=typeof window.InkstoneAndroidImeVisible==='boolean'?window.InkstoneAndroidImeVisible:null;
  let observedVisible=false;
  function fieldAt(target){
    const f=target?.closest?.(fieldSelector);
    if(!f)return null;
    if(f.matches('.ProseMirror')&&target.closest('button,input,select,textarea,a,[contenteditable=false]'))return null;
    return f;
  }
  function blockSoftInput(field){
    if(!originalMode.has(field))originalMode.set(field,field.getAttribute('inputmode'));
    if(field.getAttribute('inputmode')!=='none')field.setAttribute('inputmode','none');
  }
  function closeGate(){
    if(enabledField)blockSoftInput(enabledField);
    enabledField=null;observedVisible=false;
  }
  function openGate(field){
    if(enabledField!==field)closeGate();
    if(!originalMode.has(field))originalMode.set(field,field.getAttribute('inputmode'));
    const original=originalMode.get(field);
    if(original!==null&&original!=='none')field.setAttribute('inputmode',original);
    else if(field.type==='number')field.setAttribute('inputmode','numeric');
    else field.removeAttribute('inputmode');
    enabledField=field;observedVisible=visible();
  }
  function visible(){return nativeVisible??root.classList.contains('mobile-keyboard');}
  function refreshFields(){
    if(enabledField&&!enabledField.isConnected)closeGate();
    for(const field of document.querySelectorAll(fieldSelector))if(field!==enabledField)blockSoftInput(field);
  }
  // The original renderer moves ProseMirror focus as part of formatting and
  // after creating notes. Retain that focus for selection and hardware keys,
  // while allowing soft input only from a physically completed single tap.
  window.addEventListener('focusin',e=>{
    if(e.target.matches?.(fieldSelector)&&e.target!==enabledField)blockSoftInput(e.target);
  },true);
  window.addEventListener('pointerdown',e=>{
    if(!e.isTrusted||!e.isPrimary||e.button!==0)return;
    cancelPendingTap();
    const field=fieldAt(e.target), now=performance.now();
    const paired=!!field&&field===releasedTap?.field&&now-releasedTap.at<=305&&
      Math.hypot(e.clientX-releasedTap.x,e.clientY-releasedTap.y)<=20;
    if(paired||releasedTap?.field!==field)releasedTap=null;
    press=field?{field,id:e.pointerId,x:e.clientX,y:e.clientY,at:now,released:false,paired}:null;
    if(!visible())closeGate();
    if(field&&field!==enabledField)blockSoftInput(field);
    stoppedLongPress=0;
  },true);
  window.addEventListener('pointermove',e=>{
    if(press?.id===e.pointerId&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>11)press=null;
  },{capture:true,passive:true});
  window.addEventListener('pointercancel',e=>{if(press?.id===e.pointerId)press=null;},true);
  window.addEventListener('pointerup',e=>{
    if(press?.id!==e.pointerId)return;
    if(Math.hypot(e.clientX-press.x,e.clientY-press.y)>11||performance.now()-press.at>420)press=null;
    else {
      press.released=true;
      if(!press.paired)releasedTap={field:press.field,at:performance.now(),x:e.clientX,y:e.clientY};
    }
  },true);
  window.addEventListener('inkstone-mobile-editor-native-selection',()=>{
    press=null;cancelPendingTap();stoppedLongPress=performance.now();
  });
  window.addEventListener('contextmenu',e=>{
    if(!fieldAt(e.target))return;
    if(e.pointerType==='touch'||(e.pointerType==='pen'&&e.button!==2)||e.sourceCapabilities?.firesTouchEvents||press){
      press=null;cancelPendingTap();stoppedLongPress=performance.now();
    }
  },true);
  window.addEventListener('click',e=>{
    const field=fieldAt(e.target), memo=press;press=null;
    if(!field||!e.isTrusted||!memo?.released||memo.paired||memo.field!==field||e.detail!==1||
       performance.now()-memo.at>650||(stoppedLongPress&&performance.now()-stoppedLongPress<500))return;
    if(document.activeElement!==field)field.focus({preventScroll:true});
    // Wait briefly for a second touch so a double tap can select rather
    // than open the soft keyboard. Never re-focus if another control won.
    pendingTap=setTimeout(()=>{
      pendingTap=0;
      if(!field.isConnected||document.activeElement!==field||!field.matches(fieldSelector))return;
      openGate(field);
      if(!visible())window.InkstoneAndroid?.postMessage(JSON.stringify({id:'editor-ime-tap',op:'editorImeTap'}));
    },305);
  },true);
  const report=e=>{
    const val=e.detail?.visible??e.detail?.imeVisible;
    if(typeof val!=='boolean')return;
    nativeVisible=val;
    if(val&&enabledField)observedVisible=true;
    if(!val&&observedVisible)closeGate();
  };
  window.addEventListener('inkstone-ime',report);
  window.addEventListener('inkstoneandroidinsets',report);
  window.addEventListener('pagehide',()=>{cancelPendingTap();closeGate();});

  let contextTarget=null, anchoredMenu=null;
  function saveContext(){
    const dom=editorDOM(),editor=dom?.editor;
    if(!editor?.isEditable||editor.isDestroyed||editor.view.composing){contextTarget=null;return;}
    const {doc,selection}=editor.state;
    let chosen=selection;
    const live=window.getSelection();
    if(selection.toJSON().type==='text'&&live?.anchorNode&&live.focusNode&&
       dom.contains(live.anchorNode)&&dom.contains(live.focusNode)){
      try{
        const a=editor.view.posAtDOM(live.anchorNode,live.anchorOffset,-1);
        const h=editor.view.posAtDOM(live.focusNode,live.focusOffset,-1);
        if(doc.resolve(a).parent.inlineContent&&doc.resolve(h).parent.inlineContent)
          chosen=selection.constructor.create(doc,a,h);
      }catch(_){/* preserve the current model selection for a native UI node */}
    }
    contextTarget={editor,doc,selection:chosen};
  }
  function placeMenu(menu,button){
    if(menu.hidden||!button?.isConnected)return;
    const viewport=window.visualViewport;
    const bounds=q('#paper')?.getBoundingClientRect(),bar=q('#toolbar')?.getBoundingClientRect();
    let top=Math.max(8,(viewport?.offsetTop||0)+8,bounds?.top??0);
    let bottom=Math.min((viewport?.offsetTop||0)+(viewport?.height||innerHeight),bar?.top??Infinity)-8;
    const left=(viewport?.offsetLeft||0)+8,right=(viewport?.offsetLeft||0)+(viewport?.width||innerWidth)-8;
    if(bottom<=top||right<=left)return;
    const width=Math.min(menu.offsetWidth,right-left);
    // WebView's native selection handles draw above page z-index. Keep them
    // live with the IME and avoid them in geometry, not by finishing ActionMode.
    const editor=editorDOM()?.editor, chosen=editor?.state.selection;
    if(menu.hasAttribute('data-mobile-editor-keep-input')&&chosen?.toJSON().type==='text'&&!chosen.empty){
      try {
        const a=editor.view.coordsAtPos(chosen.from),b=editor.view.coordsAtPos(chosen.to);
        const above=Math.min(a.top,b.top)-8, below=Math.max(a.bottom,b.bottom)+28;
        const areaAbove=Math.max(0,Math.min(bottom,above)-top);
        const areaBelow=Math.max(0,bottom-Math.max(top,below));
        if(Math.max(areaAbove,areaBelow)>=72) {
          if(areaBelow>=areaAbove)top=Math.max(top,below);
          else bottom=Math.min(bottom,above);
        }
      }catch(_){/* Stay viewport-contained if the selection is being relaid out. */}
    }
    menu.style.maxHeight=Math.max(1,Math.floor(bottom-top))+'px';
    menu.style.left=Math.round(left+(right-left-width)/2)+'px';
    menu.style.top=Math.round(Math.max(top,bottom-menu.offsetHeight))+'px';
  }
  const selectedFormat=[['bold','加粗'],['italic','斜体'],['underline','下划线'],['sizes','字号'],['color','文字颜色'],['background','文字背景色']];
  function addSelectionActions(menu,editor){
    const sel=editor.state.selection;
    if(sel.empty||sel.toJSON().type!=='text'||menu.dataset.kind==='codeBlock'||
       !editor.state.doc.textBetween(sel.from,sel.to).trim())return;
    const fragment=document.createDocumentFragment();
    for(const [act,label] of selectedFormat){
      const tool=q('#toolbar .tools button[data-act="'+act+'"]');
      if(!tool)continue;
      const row=document.createElement('button');
      row.type='button';row.className='menu-row';row.dataset.act=act;row.dataset.mobileSelectionTool='';
      row.setAttribute('role','menuitem');
      const icon=tool.querySelector('svg');
      if(icon)row.append(icon.cloneNode(true));
      const title=document.createElement('span');
      title.textContent=label;row.append(title);fragment.append(row);
    }
    fragment.append(document.createElement('hr'));
    menu.prepend(fragment);
  }
  window.addEventListener('pointerdown',e=>{
    if(e.button===0&&e.target.closest?.('#mobile-block-actions'))saveContext();
    else contextTarget=null;
  },true);
  window.addEventListener('pointercancel',()=>{contextTarget=null;},true);
  window.addEventListener('mousedown',e=>{
    if(e.button===0&&e.target.closest?.('#mobile-block-actions'))e.preventDefault();
  },true);
  window.addEventListener('click',e=>{
    const button=e.target.closest?.('#mobile-block-actions');
    if(!button)return;
    e.preventDefault();e.stopImmediatePropagation();
    const menu=q('#editor-menu');
    if(menu&&!menu.hidden){
      (q('button:not(:disabled)',menu)||editorDOM())?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true}));
      contextTarget=null;return;
    }
    if(!contextTarget)saveContext();
    const snapshot=contextTarget;contextTarget=null;
    if(!snapshot||snapshot.editor!==editorDOM()?.editor||snapshot.doc!==snapshot.editor.state.doc)return;
    const {editor,selection}=snapshot;
    const keepFocus=visible()&&editor.view.dom===document.activeElement;
    if(!keepFocus)closeGate();
    if(!editor.state.selection.eq(selection))editor.view.dispatch(editor.state.tr.setSelection(selection));
    const open=new KeyboardEvent('keydown',{key:'ContextMenu',code:'ContextMenu',bubbles:true,cancelable:true});
    if(keepFocus)Object.defineProperty(open,'inkstoneMobileKeepFocus',{value:true});
    editor.view.dom.dispatchEvent(open);
    if(menu&&!menu.hidden){
      anchoredMenu=menu;
      menu.dataset.mobileEditorMenu='';
      menu.toggleAttribute('data-mobile-editor-keep-input',keepFocus);
      menu.setAttribute('aria-label','选区和块操作');
      addSelectionActions(menu,editor);
      placeMenu(menu,button);
    }
  },true);
  // Hardware Escape must close the toolbar menu before the old mobile
  // library shortcut sees it. Overlay/native Back already uses that menu.
  window.addEventListener('keydown',e=>{
    if(!e.isTrusted||e.key!=='Escape'||e.isComposing||!anchoredMenu||anchoredMenu.hidden||q('dialog[open]'))return;
    e.preventDefault();e.stopImmediatePropagation();
    const target=anchoredMenu.contains(e.target)?e.target:anchoredMenu;
    target.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true}));
  },true);
  function arrange(){
    const button=q('#mobile-block-actions');
    if(!button)return;
    button.setAttribute('aria-label','选区和块操作');
    button.setAttribute('aria-controls','editor-menu');
    button.title='选区和块操作';
    const menu=q('#editor-menu');
    button.setAttribute('aria-expanded',String(!!menu&&menu===anchoredMenu&&!menu.hidden));
    if(anchoredMenu?.hidden){
      anchoredMenu.style.removeProperty('max-height');
      delete anchoredMenu.dataset.mobileEditorMenu;
      anchoredMenu.removeAttribute('data-mobile-editor-keep-input');
      anchoredMenu=null;
    }
  }
  new MutationObserver(()=>{refreshFields();arrange();}).observe(app,{subtree:true,childList:true,attributes:true,attributeFilter:['contenteditable','readonly']});
  const menuObserver=new MutationObserver(()=>{refreshFields();arrange();});
  menuObserver.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
  const refit=()=>{if(anchoredMenu&&!anchoredMenu.hidden)placeMenu(anchoredMenu,q('#mobile-block-actions'));};
  window.addEventListener('resize',refit,{passive:true});
  window.visualViewport?.addEventListener('resize',refit,{passive:true});
  refreshFields();arrange();
})();

