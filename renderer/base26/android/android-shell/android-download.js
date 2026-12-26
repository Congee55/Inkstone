// SPDX-License-Identifier: GPL-3.0-only
// Android-only adapter for existing Inkstone blob downloads. Explicit SAF save, not a desktop RPC.
(() => {
  'use strict';
  const bridge = window.InkstoneAndroid;
  if (!bridge || typeof bridge.postMessage !== 'function') return;
  const MAX_BYTES = 12 * 1024 * 1024;
  const assets = new Map();
  const create = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = function (blob) {
    const url = create(blob);
    if (blob instanceof Blob) {
      if (assets.size >= 32) assets.delete(assets.keys().next().value);
      assets.set(url, blob);
    }
    return url;
  };
  URL.revokeObjectURL = function (url) {
    assets.delete(String(url));
    return revoke(url);
  };
  let active = '', seq = 0, timer;
  const announce = (text) => {
    let node = document.getElementById('ink-mobile-export-status');
    if (!node) {
      node = document.createElement('div');
      node.id = 'ink-mobile-export-status';
      node.setAttribute('role', 'status');
      node.style.cssText = 'position:fixed;z-index:2147483646;left:12px;right:12px;bottom:12px;margin:auto;max-width:400px;padding:12px 14px;background:#292037;color:white;border-radius:14px;text-align:center;pointer-events:none';
      document.body.append(node);
    }
    node.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => node.remove(), 4200);
  };
  bridge.onmessage = (event) => {
    let result;
    try { result = JSON.parse(event.data); } catch (_) { return; }
    if (!active || result?.id !== active) return;
    active = '';
    announce(result.ok ? result.value === true ? '文件已保存' : '已取消保存' : result.error || '保存文件失败');
  };
  function save(blob, filename, category='') {
    if (active) { announce('请先完成或取消当前保存'); return; }
    if (!(blob instanceof Blob) || !blob.size) { announce('文件内容为空或已过期，请重试'); return; }
    if (blob.size > MAX_BYTES) { announce('安卓预览仅支持 12 MiB 以内的文件导出'); return; }
    const id = active = 'export-' + (++seq);
    const name = String(filename || 'Inkstone-export').slice(0, 170);
    const reader = new FileReader();
    const failed = () => { if (active === id) active = ''; announce('文件内容无法读取，请重试'); };
    reader.onerror = failed;
    reader.onabort = failed;
    reader.onload = () => {
      const encoded = String(reader.result).split(',', 2)[1];
      if (!encoded) { failed(); return; }
      try { bridge.postMessage(JSON.stringify({id, op:'exportBlob', name, base64:encoded, category})); }
      catch (_) { failed(); }
    };
    reader.readAsDataURL(blob);
  }
  Object.defineProperty(window,'InkstoneMobileSave',{value:(blob,name,category)=>{
    if(category==='agentDownloads' && navigator.userActivation?.isActive) save(blob,name,category);
  }});
  document.addEventListener('click', (event) => {
    const anchor = event.target?.closest?.('a[download][href]');
    if (!anchor || !anchor.href.startsWith('blob:')) return;
    event.preventDefault();
    save(assets.get(anchor.href),anchor.download,anchor.dataset.inkDownloadKind==='attachments'?'attachments':'');
  }, true);
})();
