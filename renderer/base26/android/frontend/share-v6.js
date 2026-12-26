// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const net=window.InkstoneNet;
  if(!net?.available)return;
  const key='inkstone.android.share.origin.v1',jobs=new Map();
  const root=value=>{
    const raw=String(value||'').trim();
    if(!/^https:\/\/[a-z0-9.-]+(?::443)?\/?$/i.test(raw))return '';
    try{
      const u=new URL(raw);
      return u.hostname.includes('.')&&/[a-z]/i.test(u.hostname.split('.').pop())&&
        !/\.(localhost|local|internal|home|lan|test|invalid|example|onion)$/i.test(u.hostname)?u.origin:'';
    }catch{return '';}
  };
  const validSecret=value=>/^[a-f0-9]{64}$/.test(value);
  const glyphs={
    globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18m-9-9a15 15 0 0 1 0 18 15 15 0 0 1 0-18z"/>',
    key:'<path d="M14 4a5 5 0 0 0-4.73 6.63L3 17v4h4v-3h3l2.6-2.6A5 5 0 1 0 14 4Z"/><path d="M16 8h.01"/>',
    eye:'<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
    hiddenEye:'<path d="m3 3 18 18M10.5 6.1A11 11 0 0 1 12 6c6 0 10 6 10 6a16 16 0 0 1-2.4 2.6M17 16.7a10 10 0 0 1-5 1.3C6 18 2 12 2 12a16 16 0 0 1 3.9-3.8"/>',
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>'
  };
  const icon=name=>'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+glyphs[name]+'</svg>';
  const node=(tag,style,copy='')=>{const el=document.createElement(tag);if(style)el.className=style;el.textContent=copy;return el;};
  let savedOrigin='';
  Object.defineProperty(window,'InkstoneShareRemembered',{value:origin=>!!savedOrigin&&savedOrigin===origin});
  const current=()=>document.querySelector('dialog[open] .share-window');
  const read=()=>{try{return root(localStorage.getItem(key));}catch{return '';}};
  function apply(){
    const box=current(),server=box?.querySelector('#share-server'),input=box?.querySelector('#share-secret');
    if(!server||!input||server.dataset.inkMobileShare)return;
    server.dataset.inkMobileShare='ready';
    server.value=read();
    server.placeholder='https://share.yourdomain.com';
    input.placeholder='输入 64 位发布密钥';
    input.inputMode='text';
    input.spellcheck=false;
    const panel=box.querySelector('#share-online'),group=panel.querySelector('.share-service');
    const hint=panel.querySelector(':scope > .share-hint');
    hint.classList.add('mobile-share-hint');
    hint.innerHTML=icon('info')+'<span>公开链接需配合自托管砚记分享服务使用</span>';
    const field=(input,title,symbol)=>{
      const old=input.closest('label'),wrap=node('div','mobile-share-field'),row=node('div','mobile-share-input');
      const label=node('label','',title),prefix=node('span','mobile-share-prefix');
      label.htmlFor=input.id;prefix.innerHTML=icon(symbol);
      row.append(prefix,input);wrap.append(label,row);old.replaceWith(wrap);
      return {wrap,row};
    };
    const serverField=field(server,'分享服务地址','globe');
    const secretField=field(input,'专用发布密钥（64位）','key');
    const eye=node('button','mobile-share-eye');eye.type='button';secretField.row.append(eye);
    function mask(show=false){
      input.type=show?'text':'password';
      eye.innerHTML=icon(show?'hiddenEye':'eye');
      eye.setAttribute('aria-label',show?'隐藏发布密钥':'显示发布密钥');
      eye.setAttribute('aria-pressed',String(show));
    }
    mask();
    eye.onclick=e=>{if(e.isTrusted)mask(input.type==='password');};
    const prefs=node('div','ink-mobile-share-server-actions');
    function check(text){
      const label=node('label','mobile-share-check');
      const ctrl=node('input');ctrl.type='checkbox';
      label.append(ctrl,node('span','',text));return {label,ctrl};
    }
    const addr=check('记住服务地址'),secret=check('本地加密记住密钥');
    const erase=node('button','mobile-share-clear','清除凭据');erase.type='button';erase.disabled=true;
    prefs.append(addr.label,secret.label,erase);
    const state=node('p','mobile-share-form-status');
    state.setAttribute('role','status');state.id='mobile-share-form-status';state.hidden=true;
    for(const field of [server,input])field.setAttribute('aria-describedby',state.id);
    secretField.wrap.after(prefs,state);
    let busy=false,loaded=false,revision=0;
    function linked(){return !!savedOrigin&&root(server.value)===savedOrigin;}
    function mark(message='',error=false,focus=null){
      state.hidden=!message;state.textContent=message;state.classList.toggle('is-error',error);
      for(const field of [server,input])field.removeAttribute('aria-invalid');
      if(focus){focus.setAttribute('aria-invalid','true');focus.focus({preventScroll:false});}
    }
    function update(){
      const origin=root(server.value),local=read(),match=linked();
      input.placeholder=match?'已加密保存，可留空':'输入 64 位发布密钥';
      addr.ctrl.checked=!!origin&&local===origin;
      if(!busy)secret.ctrl.checked=match;
      prefs.setAttribute("aria-busy",String(busy));
      addr.ctrl.disabled=busy;secret.ctrl.disabled=busy||!loaded;
      erase.disabled=busy||(!savedOrigin&&!local);
    }
    const reset=()=>{revision++;mark();update();};
    server.addEventListener('input',reset);
    input.addEventListener('input',reset);
    new MutationObserver(()=>{if(panel.hidden)mask();}).observe(panel,{attributes:true,attributeFilter:['hidden']});
    async function refresh(){
      try {
        const result=await net.request('shareCredentialState');
        savedOrigin=result?.saved?root(result.origin):'';
        if(current()!==box)return;
        if(!server.value&&savedOrigin&&revision===0)server.value=savedOrigin;
        loaded=true;update();
      }catch{if(current()===box)update();}
    }
    update();void refresh();
    addr.ctrl.onchange=e=>{
      if(!e.isTrusted||current()!==box||busy){update();return;}
      const enabled=addr.ctrl.checked,origin=root(server.value);
      if(enabled&&!origin){mark('请输入分享服务的 HTTPS 根地址。',true,server);update();return;}
      try{
        if(enabled)localStorage.setItem(key,origin);
        else if(read()===origin)localStorage.removeItem(key);
        mark(enabled?'已记住此设备的服务地址。':'已清除保存的服务地址。');
      }catch{mark('未能更新服务地址。',true);}
      update();
    };
    secret.ctrl.onchange=async e=>{
      if(!e.isTrusted||current()!==box||busy||!loaded){update();return;}
      const enabled=secret.ctrl.checked,origin=root(server.value),token=input.value.trim(),before=revision;
      if(!enabled){await clear(false);return;}
      if(!origin||!validSecret(token)){
        mark('请填写服务根地址和 64 位发布密钥。',true,!origin?server:input);update();return;
      }
      if(savedOrigin&&!linked()){
        mark('这台设备已为另一个地址保存密钥。请先清除凭据。',true);update();return;
      }
      busy=true;update();
      try{
        if(!await net.request('shareCredentialSave',{server:origin,secret:token,confirmed:true}))throw Error();
        savedOrigin=origin;
        if(current()===box&&before===revision&&root(server.value)===origin&&input.value.trim()===token){
          input.value='';mask();input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        mark('已在本机加密保存，仅此地址可用。');
      }catch{mark('未能在本机加密保存发布密钥。',true);}
      finally{busy=false;update();}
    };
    async function clear(includeAddress){
      if(busy||current()!==box)return;
      busy=true;update();
      try{
        const hasSaved=savedOrigin&&(includeAddress||linked());
        if(hasSaved){
          if(!await net.request('shareCredentialErase'))throw Error();
          savedOrigin='';
        }
        if(includeAddress&&read())localStorage.removeItem(key);
        input.value='';mask();input.dispatchEvent(new Event('input',{bubbles:true}));
        mark(includeAddress?'已清除本机保存的地址与密钥。':'已删除本机保存的发布密钥。');
      }catch{mark('未能清除本机凭据，请重试。',true);}
      finally{busy=false;update();}
    }
    erase.onclick=e=>{if(e.isTrusted)void clear(true);};
    group.addEventListener('click',e=>{
      if(!e.isTrusted||!e.target.closest('#share-prepare,#share-connect,#share-all'))return;
      const origin=root(server.value),token=input.value.trim();
      if(busy||!origin||!(validSecret(token)||(!token&&linked()))){
        e.preventDefault();e.stopImmediatePropagation();
        if(!busy)mark(!origin?'请输入分享服务的 HTTPS 根地址。':'请输入 64 位发布密钥（小写十六进制）。',true,!origin?server:input);
      }else mark();
    },true);
  }
  new MutationObserver(apply).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
  apply();
  Object.defineProperties(window,{
    inkShareStart:{value:async q=>{
      const box=current(),source=box?.querySelector('#share-server'),secret=box?.querySelector('#share-secret');
      if(!box||box.querySelector('#share-online')?.hidden||q?.server!==root(source?.value)||
        q?.secret!==secret?.value.trim()||jobs.size>=1)throw Error('请在管理分享中填写独立服务地址及密钥。');
      const id=crypto.randomUUID(),job={box,result:{pending:true}};jobs.set(id,job);
      void net.request('manageMobileShare',q).then(
        result=>{job.result={result};},
        error=>{job.result={error:error.message};}
      );
      setTimeout(()=>jobs.delete(id),50000);
      return id;
    }},
    inkSharePoll:{value:async id=>{
      const job=jobs.get(id);
      if(!job||job.box!==current())return {error:'分享窗口已关闭，请重新查询。'};
      if(!job.result.pending)jobs.delete(id);
      return job.result;
    }},
    inkShareCancel:{value:async id=>jobs.delete(id)}
  });
})();
