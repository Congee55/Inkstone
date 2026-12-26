// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const q = (selector) => document.querySelector(selector);
  const app = q('#app');
  const root = document.documentElement;
  const compact = matchMedia('(max-width: 839px), (max-height: 479px)');
  let current = 'library', ready = false;
  let userAction = false, touchBatch = false;
  const phone = matchMedia('(max-width: 599px)');
  const notice = (text) => {
    const n = q('#mobile-announcement');
    if (!n) return;
    n.textContent = text; n.hidden = false;
    clearTimeout(notice.timer);
    notice.timer = setTimeout(() => { n.hidden = true; }, 4000);
  };
  const chooseBatch = (on) => {
    touchBatch = on;
    q('#mobile-batch')?.setAttribute('aria-pressed', String(on));
    if (!on) q('[data-batch-clear]')?.click();
  };
  const selected = () => q('#tabs .selected [data-act=open]')?.dataset.id || '';
  let latest = '';
  const within = (el, selector) => !!el?.closest?.(selector);
  const textInput = (el) => within(el, 'textarea,input:not([type=button]):not([type=file]):not([type=checkbox]):not([type=range]),[contenteditable=true]');
  const show = (screen, focus = false) => {
    current = screen;
    root.dataset.mobileScreen = screen;
    const inLibrary = compact.matches && screen === 'library';
    const aiOpen = document.body.classList.contains('cp-open');
    const sidebar = q('#sidebar');
    const editor = q('#app > main');
    if (sidebar) {
      sidebar.toggleAttribute('inert', aiOpen || (compact.matches && !inLibrary));
    }
    if (editor) editor.toggleAttribute('inert', aiOpen || inLibrary);
    if (focus && compact.matches && !aiOpen) {
      const button = inLibrary ? q('#sidebar [data-act=search]') : q('#mobile-library');
      button?.focus({preventScroll: true});
    }
  };
  const toggle = (screen) => show(screen, true);
  const tap = (action) => {
    const button = q(action);
    if (!button || button.disabled) return false;
    button.click();
    return true;
  };
  const escape = (target) => target?.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
  }));
  function referenceRoot() {
    const portal = q('.cp-reference-portal[data-ref-detail=true]');
    if (!phone.matches || !portal || portal.hasAttribute('data-mobile-reference-root')) return false;
    portal.setAttribute('data-mobile-reference-root','');
    portal.querySelector('[data-cp-ref-tab][aria-expanded=true]')?.focus({preventScroll:true});
    return true;
  }
  function back() {
    if (window.InkstoneMobileSettings?.back?.()) return true;
    if (document.querySelector('dialog[open]')) {
      // Let the upstream modal enforce its cancel guards; never close the dialog directly.
      const dialog = q('dialog[open]');
      if (typeof dialog.requestClose === 'function') dialog.requestClose();
      else if (dialog.dispatchEvent(new Event('cancel', {cancelable:true})) && !dialog.hasAttribute('data-clearing')) dialog.close();
      return true;
    }
    if (!q('#popup').hidden) { escape(document.activeElement || document.body); return true; }
    if (q('#editor-menu:not([hidden]),#editor-mini:not([hidden])')) {
      escape(document.activeElement || document.body); return true;
    }
    const panel = q('#ink-copilot:not([hidden])');
    if (panel) {
      if (referenceRoot()) return true;
      if (q('#cp-picker')) { escape(panel); return true; }
      tap('[data-copilot=close]');
      return true;
    }
    if (app.classList.contains('focus')) return tap('.context-actions [data-act=focus]');
    if (app.classList.contains('reading')) return tap('.context-actions [data-act=read]');
    if (compact.matches && current === 'editor') { toggle('library'); return true; }
    if (touchBatch || q('#tree.batching')) { chooseBatch(false); return true; }
    return false;
  }
  Object.defineProperty(window, 'InkstoneMobile', {value: Object.freeze({back,noteFocused:()=>show('editor',false)})});
  function viewport() {
    const visual = window.visualViewport;
    const layoutHeight = window.innerHeight;
    const height = visual && Math.abs(visual.scale - 1) < .01 ? visual.height : layoutHeight;
    root.style.setProperty('--ink-mobile-height', Math.floor(height) + 'px');
    if (!root.hasAttribute('data-mobile-ime-owned')) root.classList.toggle('mobile-keyboard',
      textInput(document.activeElement) && visual && layoutHeight - visual.height > 110);
  }
  function boot() {
    if (ready || !q('#app > main')) return;
    ready = true;
    const tabs = q('#tabs-line');
    const library = document.createElement('button');
    library.type = 'button'; library.id = 'mobile-library';
    library.className = 'mobile-only';
    library.textContent = '笔记库';
    library.setAttribute('aria-label', '返回笔记库');
    library.addEventListener('click', () => toggle('library'));
    tabs.prepend(library);
    const nav = q('.side-primary');
    const editor = document.createElement('button');
    editor.type = 'button'; editor.id = 'mobile-editor';
    editor.className = 'mobile-only';
    editor.textContent = '编辑区';
    editor.setAttribute('aria-label', '返回编辑区');
    editor.addEventListener('click', () => toggle('editor'));
    nav.append(editor);
    const notice = document.createElement('p');
    notice.className = 'mobile-preview-note';
    notice.textContent = 'Android 移植预览 · 笔记仅保存在本应用内，不使用 Windows 笔记库。请用副本测试。';
    nav.after(notice);
    const announce = document.createElement('p');
    announce.id = 'mobile-announcement';
    announce.setAttribute('role','status');
    announce.hidden = true;
    document.body.append(announce);
    const batch = document.createElement('button');
    batch.id = 'mobile-batch';
    batch.type = 'button';
    batch.textContent = '多选';
    batch.setAttribute('aria-label','多选笔记');
    batch.setAttribute('aria-pressed','false');
    batch.addEventListener('click', () => {
      chooseBatch(!touchBatch);
      if (touchBatch) {
        const first = q('#tree .note-line');
        first?.focus({preventScroll:true});
        first?.scrollIntoView({block:'nearest'});
      }
    });
    q('.tree-head').append(batch);
    latest = selected(); show(current);
    new MutationObserver(() => {
      const id = selected();
      const changed = id && latest !== id;
      latest = id;
      if (changed && userAction) show('editor');
    }).observe(q('#tabs'), {childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current']});
    new MutationObserver(() => show(current)).observe(document.body, {attributes: true, attributeFilter: ['class']});
  }
  const bootWatch = new MutationObserver(() => { boot(); if (ready) bootWatch.disconnect(); });
  bootWatch.observe(app, {childList: true});
  boot(); if (ready) bootWatch.disconnect();
  document.addEventListener('click', (event) => {
    const target = event.target;
    const button = target.closest?.('button');
    const row = target.closest?.('.note-line[data-act=open]');
    if (event.isTrusted && touchBatch && row && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      // Upstream note selection stays in charge of ordering and destructive-action guards.
      const first = !q('#tree .note-line[aria-pressed=true]');
      const select = (el) => el.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true, ctrlKey:true}));
      select(row);
      // Desktop Ctrl+click seeds the current note as its range anchor. Touch
      // multi-select is explicit: a first tap must not include another note.
      if (first) {
        for (const extra of document.querySelectorAll('#tree .note-line[aria-pressed=true]')) {
          if (extra !== row) select(extra);
        }
        if (row.isConnected) row.focus({preventScroll:true});
      }
      return;
    }
    if (event.isTrusted && button?.matches('[data-batch-clear]')) {
      touchBatch = false; q('#mobile-batch')?.setAttribute('aria-pressed','false');
    }
    if (button?.matches('[data-cp-ref-tab]:not([data-cp-ref-tab=library])')) {
      button.closest('.cp-reference-portal')?.removeAttribute('data-mobile-reference-root');
    }
    if (button?.matches('[data-cp-ref-tab=library]')) {
      button.closest('.cp-reference-portal')?.removeAttribute('data-mobile-reference-root');
    }
    if (event.isTrusted && button?.matches('#ai-send,[data-copilot=preview-web],[data-act=export-zip],[data-act=print]')) {
      event.preventDefault();event.stopImmediatePropagation();
      notice(button.matches('[data-act=print]') ? 'Android 预览版尚未接入系统打印。' :
        button.matches('[data-act=export-zip]') ? 'Android 预览版尚未接入 ZIP 备份。' :
        'Android 预览版未连接模型或网页服务，不会发送你的内容。');return;
    }
    const el = target.closest?.('[data-act]');
    if (!el || !event.isTrusted) return;
    userAction = true;
    setTimeout(() => { userAction = false; }, 300);
    if (el.matches('[data-act=open], [data-act=new], [data-act=daily]') &&
        !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      // Run after the app's library selection/click dispatcher.
      queueMicrotask(() => { if (!q('dialog[open]') && !event.defaultPrevented) show('editor'); });
    }
  }, {capture: true});
  document.addEventListener('keydown', (event) => {
    // Make hardware Escape and Android's system Back share behavior, but never interrupt IME.
    if (!event.isTrusted || event.key !== 'Escape' || event.isComposing || event.keyCode === 229 ||
        q('dialog[open]') || !q('#popup').hidden || q('#ink-copilot:not([hidden])')) return;
    if (compact.matches && current === 'editor' &&
        !app.classList.contains('focus') && !app.classList.contains('reading')) {
      event.preventDefault(); event.stopPropagation(); toggle('library');
    }
  }, {capture: true});
  document.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter') return;
    if (event.target.matches?.('#ai-prompt,[data-cp-web-url]') && !event.shiftKey) {
      const isPrompt = event.target.id === 'ai-prompt';
      if (!isPrompt) event.preventDefault();
      event.stopImmediatePropagation();
      if (!isPrompt) notice('Android 预览版尚未接入网页读取。');
    }
  }, {capture:true});
  const adaptAI = (nodes) => {
    for (const n of nodes) {
      if (!(n instanceof HTMLElement)) continue;
      for (const form of [...(n.matches('#ai-config') ? [n] : []), ...n.querySelectorAll('#ai-config')]) {
        if (form.hasAttribute('data-android-restricted')) continue;
        form.setAttribute('data-android-restricted','');
        form.querySelectorAll('input,button,select').forEach((el) => {
          if (el.matches('[data-act=ai]')) return;
          if (el.name === 'key') el.remove();
          else el.disabled = true;
        });
        const msg=document.createElement('p');
        msg.className='mobile-preview-note';
        msg.textContent='本预览不连接模型、不执行智能体命令，也不读取网页。无需填写 API 密钥。';
        form.prepend(msg);
      }
      const bar=n.matches('.cp-modebar')?n:n.querySelector('.cp-modebar');
      if(bar&&!bar.previousElementSibling?.matches('.mobile-ai-notice')) {
        const msg=document.createElement('p'); msg.className='mobile-ai-notice';
        msg.textContent='界面预览 · 不连接模型、不执行命令、不读取网页';
        bar.before(msg);
      }
      const cards=n.matches('.cp-ref-columns')?n:n.querySelector('.cp-ref-columns');
      if(cards&&!cards.querySelector('.mobile-reference-back')) {
        const detail=cards.querySelector('#cp-ref-body');
        if(detail) {
          const button=document.createElement('button');
          button.type='button';
          button.className='mobile-reference-back';
          button.textContent='‹ 返回引用来源';
          button.addEventListener('click', (e) => { e.stopPropagation(); referenceRoot(); });
          detail.prepend(button);
        }
      }
    }
  };
  new MutationObserver((records) => {
    records.forEach((record) => adaptAI(record.addedNodes));
  }).observe(document.body,{childList:true,subtree:true});
  compact.addEventListener('change', () => show(current));
  window.visualViewport?.addEventListener('resize', viewport, {passive: true});
  window.addEventListener('resize', viewport, {passive: true});
  document.addEventListener('focusin', viewport);
  document.addEventListener('focusout', () => requestAnimationFrame(viewport));
  viewport();
})();
