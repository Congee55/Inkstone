// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const q = (selector, base = document) => base.querySelector(selector);
  const root = document.documentElement;
  root.setAttribute('data-mobile-ime-owned','');
  const modal = q('#modal');
  let snapshot, hardwareContext = null, frame = 0, revealFrame = 0;
  let nativeInsets = typeof window.InkstoneAndroidImeVisible === 'boolean' ?
    {imeVisible:window.InkstoneAndroidImeVisible} : window.InkstoneAndroidInsets || null;
  let lastWidth = 0, maxHeight = 0;
  const editing = () => q('#editor .ProseMirror[contenteditable=true]');
  const toolbarAction = (target) => target.closest?.('#toolbar .tools button[data-act]');
  const touchBelt = (target) => target.closest?.('#toolbar .tools-scroll');
  const editableTarget = (target) => target.closest?.('#editor .ProseMirror[contenteditable=true],#title:not([readonly])');

  // Do not call preventDefault here: Chromium/WebView still needs its own
  // long-press word selection, drag handles and selection action mode.
  // Window capture is before the upstream document-capture desktop handler.
  window.addEventListener('contextmenu', (event) => {
    const field=editableTarget(event.target);
    if(!field)return;
    // Touch selection can be followed by a trusted mouse-shaped contextmenu
    // (button=-1, firesTouchEvents=false). Only a preceding, actual secondary
    // mouse/pen press on this editable is admitted to the desktop context menu.
    const actual=hardwareContext;
    hardwareContext=null;
    if(event.isTrusted&&actual?.field===field&&performance.now()-actual.at<1200&&event.button===2)return;
    window.dispatchEvent(new Event('inkstone-mobile-editor-native-selection'));
    event.stopImmediatePropagation();
  }, {capture: true});
  function capture(button) {
    snapshot = undefined;
    const element = editing();
    const editor = element?.editor;
    if (!editor?.isEditable || editor.isDestroyed || editor.view.composing) return;
    const {doc,selection} = editor.state;
    if (selection.toJSON().type !== 'text') return; // keep explicit node/cell selections structural
    const native = window.getSelection();
    let chosen = selection;
    if (native?.anchorNode && native.focusNode && element.contains(native.anchorNode) &&
        element.contains(native.focusNode) && !native.isCollapsed) {
      // Android handles can change the DOM range before ProseMirror's observer
      // commits it. Resolve the live anchor and head at the moment a tool is
      // tapped, and preserve direction, rather than restoring an older range.
      try {
        const a=editor.view.posAtDOM(native.anchorNode,native.anchorOffset,-1);
        const h=editor.view.posAtDOM(native.focusNode,native.focusOffset,-1);
        if (a!==h && doc.resolve(a).parent.inlineContent && doc.resolve(h).parent.inlineContent) {
          chosen=selection.constructor.create(doc,a,h);
        }
      } catch (_) { /* bail out to the existing editor model on invalid DOM */ }
    }
    if (!chosen.empty) snapshot={editor,doc,selection:chosen,button,time:performance.now()};
  }
  window.addEventListener('pointerdown', (event) => {
    if(event.isTrusted){
      const field=editableTarget(event.target);
      hardwareContext=field&&event.button===2&&['mouse','pen'].includes(event.pointerType)&&!event.sourceCapabilities?.firesTouchEvents
        ?{field,at:performance.now()}:null;
    }
    const button = toolbarAction(event.target);
    if (button && event.button === 0) capture(button);
    else snapshot = undefined;
    // The mobile toolbar is a scroller, not a press-to-reorder surface.
    // Stopping propagation, without cancelling the pointer's default,
    // disables the upstream toolbar's reorder long-press but retains pan-x.
    if (touchBelt(event.target)) event.stopImmediatePropagation();
  }, {capture: true, passive: true});
  window.addEventListener('pointercancel', () => { snapshot = undefined; }, true);
  window.addEventListener('mousedown', (event) => {
    const button = toolbarAction(event.target);
    if (!button || event.button !== 0) return;
    if (!snapshot) capture(button);
    // A real tap must keep the editor (and IME) in focus. No touchstart
    // cancellation, preventDefault on mousedown only.
    event.preventDefault();
  }, true);
  window.addEventListener('click', (event) => {
    const button = toolbarAction(event.target);
    const memo = snapshot;
    if (!button || !memo || memo.button !== button) { snapshot = undefined; return; }
    snapshot = undefined;
    const {editor,doc,selection,time} = memo;
    if (performance.now() - time > 1500 || editing()?.editor !== editor ||
        editor.isDestroyed || editor.view.composing || editor.state.doc !== doc) return;
    if (!editor.state.selection.eq(selection)) {
      editor.view.dispatch(editor.state.tr.setSelection(selection));
    }
  }, true);
  window.addEventListener('keydown', (event) => {
    if (event.target.closest?.('#toolbar') && event.altKey && event.shiftKey &&
        ['ArrowLeft','ArrowRight'].includes(event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  function toolbar() {
    const scroller=q('#toolbar .tools-scroll');
    const actions=q('#toolbar .toolbar-order');
    const configure=actions && q('[data-act=toolbar-order]',actions);
    if (!scroller || !actions || !configure || actions.parentElement===scroller) return;
    configure.id='mobile-toolbar-settings';
    configure.title='自定义工具栏';
    configure.setAttribute('aria-label','自定义工具栏');
    scroller.append(actions);
  }
  function addSelectionGrip() {
    const row=q('.tool-order-row[data-order-key=mobileSelection]',modal);
    if(!row||q('.mobile-order-grip',row))return;
    const icon=q('svg',row);
    if(!icon)return;
    const grip=document.createElement('button');
    grip.className='mobile-order-grip';grip.type='button';
    grip.setAttribute('aria-label','拖动以排序选区工具');grip.title='拖动以排序选区工具';
    grip.textContent='⠿';icon.replaceWith(grip);
    let pointer=null,target=null;
    const list=()=>[...modal.querySelectorAll('.tool-order-row:not([hidden])')];
    const clear=()=>{target?.removeAttribute('data-mobile-drop');target=null;};
    grip.onpointerdown=e=>{
      if(!e.isTrusted||!e.isPrimary||e.button!==0)return;
      pointer=e.pointerId;
      try{grip.setPointerCapture(pointer);}catch(_){pointer=null;}
    };
    grip.onpointermove=e=>{
      if(pointer!==e.pointerId)return;
      clear();
      const hit=document.elementFromPoint(e.clientX,e.clientY)?.closest('.tool-order-row');
      if(hit&&modal.contains(hit)&&hit!==row&&!hit.hidden){
        target=hit;target.dataset.mobileDrop='';
      }
    };
    grip.onpointercancel=grip.onlostpointercapture=()=>{pointer=null;clear();};
    grip.onpointerup=e=>{
      if(pointer!==e.pointerId)return;
      const rows=list(),from=rows.indexOf(row),to=rows.indexOf(target);
      pointer=null;clear();
      if(from<0||to<0||to===from)return;
      const delta=to<from?-1:1;
      // Route every move through the existing save/restore path, preserving
      // other tools and using the same preference as the accessible arrows.
      for(let n=Math.min(Math.abs(to-from),rows.length);n;n--){
        const move=q('[data-order-key=mobileSelection] [data-dir="'+delta+'"]:not(:disabled)',modal);
        if(!move)break;
        move.click();
      }
    };
  }
  function customize() {
    if (!modal?.classList.contains('order-modal')) return;
    // Reuse the editor's real settings, undo-safe storage, accessible arrows
    // and reset action. Legacy "move into More" assignments are consolidated
    // only when the user opens this customization panel. Each move is made
    // through the existing command, not a separate preference database.
    const more=[...modal.querySelectorAll('.tool-order-row [data-act=editor-toolbar-location][data-into=main]')];
    const keys=more.map(b=>b.dataset.key);
    for (const key of keys.slice(0,64)) {
      const current=[...modal.querySelectorAll('.tool-order-row [data-act=editor-toolbar-location][data-into=main]')]
        .find(b=>b.dataset.key===key);
      current?.click();
    }
    const hint=q('.tool-order-hint',modal);
    if (hint && !hint.hasAttribute('data-mobile-order')) {
      hint.dataset.mobileOrder='';
      hint.textContent='工具同排滑动。可拖动选区工具，或用上移、下移调整顺序。';
    }
    for (const row of modal.querySelectorAll('.tool-order-row')) {
      if (row.draggable) row.draggable=false;
      if (row.dataset.orderKey==='insert') row.hidden=true;
    }
    addSelectionGrip();
  }
  const app=q('#app');
  if (app) {
    new MutationObserver(toolbar).observe(app,{childList:true,subtree:true});
    toolbar();
  }
  if (modal) new MutationObserver(customize).observe(modal,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});
  customize();

  function revealCaret() {
    if (revealFrame) cancelAnimationFrame(revealFrame);
    revealFrame = requestAnimationFrame(() => {
      revealFrame = 0;
      const ed = editing();
      const paper = q('#paper');
      if (!root.classList.contains('mobile-keyboard') || !ed || !paper ||
          !ed.contains(document.activeElement) || ed.editor?.view?.composing) return;
      const sel = window.getSelection();
      if (!sel?.isCollapsed || !sel.anchorNode || !ed.contains(sel.anchorNode) || !sel.rangeCount) return;
      const cursor = sel.getRangeAt(0).getBoundingClientRect(), box = paper.getBoundingClientRect();
      if (!cursor.height || box.height < 56) return;
      if (cursor.bottom > box.bottom - 12) paper.scrollTop += cursor.bottom - box.bottom + 16;
      else if (cursor.top < box.top + 10) paper.scrollTop += cursor.top - box.top - 14;
    });
  }
  function updateInsets() {
    frame = 0;
    const visual = window.visualViewport, width = innerWidth, height = innerHeight;
    if (Math.abs(width - lastWidth) > 24) { lastWidth = width; maxHeight = height; }
    maxHeight = Math.max(maxHeight,height);
    const focused = document.activeElement?.matches('input:not([type=checkbox]):not([type=range]):not([type=button]):not([type=file]),textarea,[contenteditable=true]');
    const diff = visual && Math.abs(visual.scale - 1) < .01 ? height - visual.height : 0;
    const heuristic = !!focused && Math.max(diff, maxHeight - height) > 110;
    const visible = typeof nativeInsets?.imeVisible === 'boolean' ? nativeInsets.imeVisible : heuristic;
    // v1 measures the actual viewport. Only replace its keyboard class here,
    // not its height. Native inset compensation is already applied by Android.
    root.classList.toggle('mobile-keyboard',visible);
    if (visible) revealCaret();
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(updateInsets);
  }
  const reportInsets = (event) => {
    if (typeof event.detail?.imeVisible === 'boolean') nativeInsets = event.detail;
    if (typeof event.detail?.visible === 'boolean') nativeInsets = {imeVisible:event.detail.visible};
    schedule();
  };
  window.addEventListener('inkstoneandroidinsets',reportInsets);
  window.addEventListener('inkstone-ime',reportInsets);
  window.visualViewport?.addEventListener('resize',schedule,{passive:true});
  window.addEventListener('resize',schedule,{passive:true});
  document.addEventListener('focusin',schedule);
  document.addEventListener('focusout',schedule);
  document.addEventListener('input',(event) => {if (editableTarget(event.target) && !event.isComposing) revealCaret();});
  document.addEventListener('compositionend',revealCaret);
  schedule();
})();
