// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const q=(s,p=document)=>p.querySelector(s);
  const editable='#editor .ProseMirror[contenteditable=true]';
  const dom=()=>q(editable);
  const barAction='#toolbar .tools button[data-act],#mobile-block-actions';
  const launchAction='#mobile-library,#mobile-note-caption,#mobile-toolbar-settings,.context-actions button:is([data-act=ai],[data-act=more],[data-act=outline],[data-act=read])';
  const paletteAction='#editor-menu button[data-mobile-selection-tool],#popup:is([data-owner=color],[data-owner=background],[data-owner=sizes],[data-owner=style]) button[data-act]';
  const keepWithEditor='#toolbar,#editor-menu,#editor-submenu,#popup';
  const ownField=e=>e?.closest?.(editable)&&!e.closest('input,textarea,select,button,[contenteditable=false]');
  const showing=f=>!!f?.isConnected&&f.getClientRects().length>0&&!f.closest('[hidden],[inert]');
  let scope=false, gesture=null, generation=0, pendingHide=0;
  let nativeInsets=typeof window.InkstoneAndroidImeVisible==='boolean';
  let ime=nativeInsets?window.InkstoneAndroidImeVisible:document.documentElement.classList.contains('mobile-keyboard');
  let customizationOpen=false, preparedCustomization=false, blockingOverlay=false, nativeOverlay=false, overlaySelection=null, restoringAction=false;
  function clearNativeEditorRange(editor){
    const host=editor?.view?.dom, live=window.getSelection();
    if(host&&live?.anchorNode&&(host.contains(live.anchorNode)||host.contains(live.focusNode)))
      live.removeAllRanges();
  }
  function publishScope(active){
    if(scope===active)return;
    scope=active;
    window.InkstoneAndroid?.postMessage(JSON.stringify({id:'editor-selection-scope',op:'editorSelectionScope',active}));
  }
  function snapshot(editor=dom()?.editor){
    if(!editor?.isEditable||editor.isDestroyed||editor.view.composing||!showing(editor.view.dom))return null;
    const f=editor.view.dom, {doc,selection}=editor.state;
    let selected=selection;
    const n=window.getSelection();
    if(selection.toJSON().type==='text'&&n?.anchorNode&&n.focusNode&&f.contains(n.anchorNode)&&f.contains(n.focusNode)){
      try{
        const a=editor.view.posAtDOM(n.anchorNode,n.anchorOffset,-1);
        const h=editor.view.posAtDOM(n.focusNode,n.focusOffset,-1);
        if(doc.resolve(a).parent.inlineContent&&doc.resolve(h).parent.inlineContent)selected=selection.constructor.create(doc,a,h);
      }catch(_){/* Fall back to the editor's logical selection. */}
    }
    return {editor,doc,selected};
  }
  function stillValid(s){
    return !!s&&s.editor===dom()?.editor&&showing(s.editor.view.dom)&&!s.editor.isDestroyed&&
      !s.editor.view.composing&&s.doc===s.editor.state.doc;
  }
  function restore(s){
    if(!stillValid(s))return false;
    const {editor,selected}=s;
    const live=window.getSelection(),host=editor.view.dom;
    const integrated=document.activeElement===host&&host.contains(live?.anchorNode)&&host.contains(live?.focusNode)&&
      snapshot(editor)?.selected.eq(selected);
    if(!editor.state.selection.eq(selected))editor.view.dispatch(editor.state.tr.setSelection(selected));
    // When the toolbar tap has already preserved the real range, do not
    // call view.focus(): selectionToDOM can restart an Android input connection.
    if(!integrated)editor.view.focus();
    return true;
  }
  function hasCaret(){
    const f=document.activeElement;
    if(!f||!showing(f))return false;
    if(f.matches('#title:not([readonly])'))return true;
    if(!ownField(f))return false;
    const e=f.editor;
    if(!e?.isEditable||e.isDestroyed||!document.hasFocus())return false;
    if(e.view.composing||!e.state.selection.empty)return true;
    try{
      const c=e.view.coordsAtPos(e.state.selection.head), box=q('#paper').getBoundingClientRect();
      return c.bottom>=box.top&&c.top<=box.bottom&&c.right>=box.left&&c.left<=box.right;
    }catch(_){return false;}
  }
  window.InkstoneMobileEditor=Object.freeze({hasCaret});

  function touchOwner(target){
    return !!target.closest?.(keepWithEditor);
  }
  function pointerScope(e){
    const target=e.target;
    if(ownField(target)){
      ++generation;
      publishScope(true);
    }else if(!touchOwner(target)){
      generation++;
      publishScope(false);
    }
  }
  window.addEventListener('pointerdown',e=>{if(e.isTrusted&&e.isPrimary)pointerScope(e);},true);
  window.addEventListener('focusin',e=>{
    if(ownField(e.target)){
      publishScope(true);
    }else if(!touchOwner(e.target)){
      generation++;
      publishScope(false);
    }
  },true);
  window.addEventListener('pagehide',()=>publishScope(false));
  window.addEventListener('inkstone-foreground',()=>{
    const current=!!ownField(document.activeElement)&&showing(dom())&&!q('dialog[open]');
    scope=!current;publishScope(current);
  });
  const nav=q('#app');
  if(nav)new MutationObserver(()=>{
    if(!showing(dom())||q('dialog[open]'))publishScope(false);
  }).observe(nav,{attributes:true,attributeFilter:['class','data-mobile-screen','inert']});
  const overlaySelectors='dialog[open],#editor-menu:not([hidden]),#editor-submenu:not([hidden]),#popup:not([hidden]),#ink-copilot:not([hidden]),[data-ink-selection-overlay]:not([hidden])';
  const covered=()=>[...document.querySelectorAll(overlaySelectors)].some(showing);
  const preservesSelection=()=>showing(q('#editor-menu'))||showing(q('#popup:is([data-owner=color],[data-owner=background],[data-owner=sizes],[data-owner=style])'));
  const keepsEditorInput=()=>{
    if(!preservesSelection()||!ownField(document.activeElement)||q('dialog[open]'))return false;
    const pop=q('#popup:not([hidden])');
    if(showing(pop)&&!pop.matches('[data-owner=color],[data-owner=background],[data-owner=sizes],[data-owner=style]'))return false;
    const copilot=q('#ink-copilot:not([hidden]),[data-ink-selection-overlay]:not([hidden])');
    if(showing(copilot))return false;
    const editor=dom()?.editor, native=window.getSelection();
    if(!editor?.isEditable)return false;
    // Context and format popovers are adjacent to the editor, not a new input
    // surface. While Android's keyboard is up keep both the DOM selection and
    // its ActionMode attached. A real dialog still tears down the old range.
    if(ime||showing(q('#editor-menu[data-mobile-editor-keep-input]')))return true;
    return editor.state.selection.toJSON().type==='text'&&editor.state.selection.empty&&native?.isCollapsed!==false;
  };
  function updateNativeOverlay(active){
    if(active===nativeOverlay)return;
    nativeOverlay=active;
    window.InkstoneAndroid?.postMessage(JSON.stringify({id:'editor-selection-overlay',op:'editorSelectionOverlay',active}));
  }
  function restoreBeforeAction(s){
    restoringAction=true;
    requestAnimationFrame(()=>{restoringAction=false;if(blockingOverlay)hideNativeSelection(!!q('dialog[open]'));});
    return restore(s);
  }
  function hideNativeSelection(blur=false) {
    const editor=dom()?.editor, field=document.activeElement, host=editor?.view?.dom;
    if(editor?.view?.composing){
      host?.addEventListener('compositionend',()=>{
        if(covered())requestAnimationFrame(()=>hideNativeSelection(blur));
      },{once:true});
      return;
    }
    // Neither collapse nor finish an editor input session for a nearby popover.
    if(!blur&&keepsEditorInput())return;
    if(blur&&ownField(field))field.blur();
    // ProseMirror stores the logical range independently from WebView’s
    // selection handles, which are drawn outside CSS stacking contexts.
    // Do not refocus, dispatch, or hide the keyboard for the block menu.
    clearNativeEditorRange(editor);
    window.InkstoneAndroid?.postMessage(JSON.stringify({id:'editor-dismiss-selection',op:'editorDismissSelection'}));
  }
  function refreshOverlaySelection(){
    const next=covered(), oldNative=nativeOverlay, shouldSuppress=next&&!keepsEditorInput();
    if(next===blockingOverlay){
      if(next&&!preservesSelection())overlaySelection=null;
      updateNativeOverlay(shouldSuppress);
      if(shouldSuppress&&!oldNative)hideNativeSelection(!!q('dialog[open]'));
      return;
    }
    blockingOverlay=next;
    overlaySelection=next&&preservesSelection()?snapshot():null;
    updateNativeOverlay(shouldSuppress);
    if(shouldSuppress) {
      hideNativeSelection(!!q('dialog[open]'));
      // A WebView may post a deferred selection while an overlay animates in.
      const overlayGeneration=generation;
      requestAnimationFrame(()=>{
        if(blockingOverlay&&overlayGeneration===generation)
          hideNativeSelection(!!q('dialog[open]'));
      });
    }
  }
  const overlayObserver=new MutationObserver(refreshOverlaySelection);
  overlayObserver.observe(document.body,{subtree:true,childList:true,attributes:true,
    attributeFilter:['open','hidden','inert','data-ink-selection-overlay','data-mobile-editor-keep-input']});
  document.addEventListener('selectionchange',()=>{
    if(!blockingOverlay||restoringAction||keepsEditorInput())return;
    const editor=dom()?.editor, selected=window.getSelection();
    if(editor?.view?.dom?.contains(selected?.anchorNode)&&!selected.isCollapsed){
      updateNativeOverlay(true);
      hideNativeSelection(false);
    }
  });
  window.addEventListener('inkstone-foreground',()=>{
    blockingOverlay=!covered();
    refreshOverlaySelection();
  });
  function suppressCustomizationSelection(){
    hideNativeSelection(true);publishScope(false);
  }
  const dlg=q('#modal');
  function prepareCustomization(trigger){
    if(!trigger||trigger.disabled||customizationOpen)return;
    // Clear before showModal remembers the currently focused editor.
    preparedCustomization=true;suppressCustomizationSelection();
    setTimeout(()=>{preparedCustomization=false;},0);
  }
  window.addEventListener('click',e=>{
    if(e.isTrusted)prepareCustomization(e.target.closest?.('#mobile-toolbar-settings'));
  },true);
  if(dlg)new MutationObserver(()=>{
    const open=dlg.open&&dlg.classList.contains('order-modal');
    if(open&&!customizationOpen){
      customizationOpen=true;
      if(!preparedCustomization)suppressCustomizationSelection();
    }else if(!open&&customizationOpen){
      customizationOpen=false;
      const turn=generation;
      // WebView or the underlying dialog manager can restore focus when a
      // native dialog closes. Do not reintroduce the caret or IME session.
      requestAnimationFrame(()=>{
        const active=document.activeElement;
        if(turn!==generation||ime||q('dialog[open]')||!ownField(active)||active.editor?.view?.composing)return;
        active.blur();clearNativeEditorRange(active.editor);publishScope(false);
      });
    }
  }).observe(dlg,{attributes:true,attributeFilter:['open','class']});
  if(!q('dialog[open]')&&ownField(document.activeElement))publishScope(true);

  function applyIme(next){
    if(ime===next)return;
    ime=next;
    const frame=++pendingHide;
    if(next)return;
    const field=document.activeElement, editor=dom()?.editor, turn=generation;
    // Ignore unrelated controls. If Android already blurred the note, clear
    // a surviving editor range without taking focus from the next control.
    if(!editor?.isEditable||editor.isDestroyed||
       (!field?.matches('#title:not([readonly])')&&!ownField(field)&&field!==document.body))return;
    function clearAfterIme(){
      if(frame!==pendingHide||ime||turn!==generation||q('dialog[open]')||
         editor!==dom()?.editor||editor.isDestroyed||!showing(editor.view.dom))return;
      const active=document.activeElement, host=editor.view.dom;
      if(active!==field&&active!==document.body)return;
      // Do not interrupt an unfinished composing transaction.
      if(editor.view.composing){
        host.addEventListener('compositionend',()=>requestAnimationFrame(clearAfterIme),{once:true});
        return;
      }
      const {selection}=editor.state;
      if(selection.toJSON().type==='text'&&!selection.empty) {
        try{editor.view.dispatch(editor.state.tr.setSelection(
          selection.constructor.create(editor.state.doc,selection.head)));}catch(_){}
      }
      if(active!==document.body)active.blur();
      clearNativeEditorRange(editor);
      publishScope(false);
    }
    // Wait for WebView to finish its inset/focus callbacks; a pending new
    // tap or a newly shown keyboard cancels stale blur.
    requestAnimationFrame(()=>requestAnimationFrame(clearAfterIme));
  }
  function onIme(event){
    const next=event.detail?.visible??event.detail?.imeVisible;
    if(typeof next!=='boolean')return;
    nativeInsets=true;applyIme(next);
  }
  // Android 8–10 use adjustResize; use the v2 viewport class only when
  // native WindowInsets have never supplied an authoritative signal.
  new MutationObserver(()=>{
    if(!nativeInsets)applyIme(document.documentElement.classList.contains('mobile-keyboard'));
  }).observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  window.addEventListener('inkstone-ime',onIme);
  window.addEventListener('inkstoneandroidinsets',onIme);

  function candidate(target){
    const button=target?.closest?.(barAction+','+paletteAction+','+launchAction);
    if(!button||button.disabled)return null;
    // Explicit clipboard and attachment pickers keep genuine click handling.
    if(['image','attachment','insert','editor-paste','editor-paste-plain'].includes(button.dataset.act))return null;
    return button;
  }
  window.addEventListener('touchstart',e=>{
    if(!e.isTrusted)return;
    pointerScope(e);
    gesture=null;
    const button=candidate(e.target), t=e.touches[0];
    const saved=button?.matches(paletteAction)?overlaySelection:null;
    if(!button||e.touches.length!==1||!t||(!stillValid(saved)&&!ownField(document.activeElement)))return;
    const s=stillValid(saved)?saved:snapshot();
    if(button.matches(launchAction)&&(!s||s.selected.empty))return;
    if(s)gesture={button,s,id:t.identifier,x:t.clientX,y:t.clientY,at:performance.now()};
  },{capture:true,passive:true});
  window.addEventListener('touchmove',e=>{
    if(!gesture)return;
    const t=e.touches[0];
    if(e.touches.length!==1||!t||t.identifier!==gesture.id||Math.hypot(t.clientX-gesture.x,t.clientY-gesture.y)>10)gesture=null;
  },{capture:true,passive:true});
  window.addEventListener('click',e=>{
    if(!e.target.closest?.(paletteAction)||!stillValid(overlaySelection)||restoringAction)return;
    restoreBeforeAction(overlaySelection);
  },true);
  window.addEventListener('touchcancel',()=>{gesture=null;},{capture:true,passive:true});
  window.addEventListener('touchend',e=>{
    const g=gesture;gesture=null;
    const t=e.changedTouches[0];
    if(!g||!e.isTrusted||!e.cancelable||e.touches.length||!t||t.identifier!==g.id||
       Math.hypot(t.clientX-g.x,t.clientY-g.y)>10||performance.now()-g.at>420||!stillValid(g.s))return;
    const at=document.elementFromPoint(t.clientX,t.clientY);
    if(candidate(at)!==g.button)return;
    // This is an actual short tap. On WebView the default synthesized click
    // can terminate Selection ActionMode and blur the editor before command
    // dispatch. Suppress just this completed tap, never touchstart or pan.
    e.preventDefault();
    // Forwarded clicks are synthetic. Perform modal preparation here while
    // the originating touchend is known to be real, before showModal runs.
    if(g.button.matches('#mobile-toolbar-settings'))prepareCustomization(g.button);
    else restoreBeforeAction(g.s);
    g.button.click();
  },{capture:true,passive:false});
})();

