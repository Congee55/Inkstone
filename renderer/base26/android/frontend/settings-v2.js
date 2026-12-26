// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const compact = matchMedia('(max-width: 839px), (max-height: 479px)');
  const modal = document.getElementById('modal');
  if (!modal) return;
  const navigationGroups = [
    ['界面与编辑', ['general','appearance','editor']],
    ['数据与连接', ['files','sync','share-entry','network']],
    ['智能与支持', ['ai','about']]
  ];
  const searchGlyph = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 4.3 4.3"/></svg>';
  const sectionIcons = {
    'files':'<path d="M3 7h6l2 2h10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
    'export':'<path d="M5 7h14v13H5zM4 4h16v3H4zm6 7h4"/>'
  };
  const glyph = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7m-7 7h14"/></svg>';
  let canvas = null, pending = '', scroll = 0;
  const top = () => Array.from(document.querySelectorAll('dialog[open]')).at(-1) === modal;
  const page = () => modal.classList.contains('ink-settings') && modal.open;
  const q = selector => modal.querySelector(selector);
  const activeEntry = () => q('#settings-nav [aria-current=page]:not([hidden])');
  // Restore focus when the stage has changed, not on a later frame that could
  // steal an immediate tap in the settings search field.
  const focus = node => { if (node?.isConnected) node.focus({preventScroll:true}); };
  function setStage(stage, moveFocus=false) {
    if (!page()) return;
    modal.dataset.mobileSettingsStage = stage;
    const list = q('.ink-settings-shell > nav');
    const content = q('#settings-content');
    const listOnly = stage === 'list';
    const detailOnly = compact.matches && stage === 'detail';
    list?.toggleAttribute('inert', detailOnly);
    content?.toggleAttribute('inert', listOnly);
    const back = q('.mobile-settings-back');
    if (back) back.hidden = stage !== 'detail';
    paintHeader();
    if (moveFocus) {
      if (stage === 'list') {
        if (list) list.scrollTop = scroll;
        focus(activeEntry() || q('#settings-search'));
      } else {
        const title = q(':scope > header > h2');
        if (title) title.tabIndex = -1;
        focus(title || back);
      }
    }
  }
  function back() {
    if (!page() || !top() || modal.dataset.mobileSettingsStage !== 'detail') return false;
    setStage('list', true);
    return true;
  }
  function openEditor() {
    const route = document.getElementById('display');
    if (!route) return false;
    // Reuse the real desktop registry's direct editor-settings route even
    // though the mobile app has no visible display shortcut.
    pending = 'detail';
    route.click();
    return true;
  }
  Object.defineProperty(window, 'InkstoneMobileSettings', {value: Object.freeze({back,openEditor})});
  const text = (node,value) => { if(node) node.textContent=value; };
  const rpc = (op, body) => {
    const fn = window.InkstoneNet?.request;
    if (typeof fn !== 'function') return Promise.reject(new Error('No Android native bridge'));
    return Promise.resolve().then(() => fn.call(window.InkstoneNet,op,body || {}));
  };
  const native = () => !!window.InkstoneNet?.request && typeof window.InkstoneAndroid?.postMessage==='function';
  const scaleKey = 'inkstone-android-view-scale-v1';
  const sizes = {
    library: {label:'笔记库字号',min:13,max:23,initial:16,var:'--ink-mobile-library-font',step:1},
    ui: {label:'界面字号',min:13,max:23,initial:16,var:'--ink-mobile-ui-font',step:1},
    control: {label:'按钮大小',min:48,max:64,initial:48,var:'--ink-mobile-control-size',step:4}
  };
  function sizeValue(id,v) {
    const d=sizes[id], n=Number(v);
    return v!==undefined && v!==null && Number.isInteger(n) && n>=d.min && n<=d.max &&
      (n-d.min)%d.step===0?n:d.initial;
  }
  function loadSizes() {
    let stored;
    try {stored=JSON.parse(localStorage.getItem(scaleKey) || '{}');}catch{}
    return Object.fromEntries(Object.keys(sizes).map(id=>[id,sizeValue(id,stored?.[id])]));
  }
  let viewScale=loadSizes();
  function applySizes() {
    for(const [id,item] of Object.entries(sizes))document.documentElement.style.setProperty(item.var,viewScale[id]+'px');
  }
  function saveSizes(){try{localStorage.setItem(scaleKey,JSON.stringify(viewScale));}catch{}}
  applySizes();
  function addViewScale(root) {
    if (!root?.querySelector('[data-setting=theme]') || root.querySelector('#ink-mobile-view-scale')) return;
    const field = document.createElement('section');
    field.id='ink-mobile-view-scale';field.className='ink-setting-group';
    field.innerHTML='<header class="ink-mobile-scale-title"><h4>界面字号与按钮大小</h4><button type="button" class="neutral" data-mobile-reset-scale>恢复默认</button></header><div>'+Object.entries(sizes).map(([id,d])=>
      '<label class="ink-setting-row"><span>'+d.label+'</span><span class="ink-range-control"><input type="range" id="mobile-size-'+id+'" min="'+d.min+'" max="'+d.max+'" step="'+d.step+'" value="'+viewScale[id]+'" aria-label="'+d.label+'"><output for="mobile-size-'+id+'">'+viewScale[id]+' px</output></span></label>').join('')+
      '<p class="mobile-settings-hint">这些选项不改变笔记正文。正文的字体和字号在「编辑器 → 文字排版」中调整。</p></div>';
    root.append(field);
    for(const id of Object.keys(sizes)){
      const input=field.querySelector('#mobile-size-'+id),output=input.nextElementSibling;
      const update=(value)=>{input.value=String(value);output.value=value+' px';input.setAttribute('aria-valuetext',output.value);
        const d=sizes[id];input.style.setProperty('--fill',100*(value-d.min)/(d.max-d.min)+'%');};
      update(viewScale[id]);
      input.oninput=()=>{viewScale[id]=sizeValue(id,input.value);applySizes();update(viewScale[id]);};
      input.onchange=saveSizes;
      field.querySelector('[data-mobile-reset-scale]').addEventListener('click',()=>{
        viewScale[id]=sizes[id].initial;update(viewScale[id]);applySizes();saveSizes();
      });
    }
  }
  function formStatus(box,msg,kind='info') {
    const el=box.querySelector('.mobile-service-status');
    if(el) {el.dataset.kind=kind;el.textContent=msg;}
  }
  function disabled(box,value) {const fs=box.querySelector('fieldset');if(fs)fs.disabled=value;}
  function makeService(box,id,html) {
    if(!box || box.dataset.mobileService===id)return false;
    box.dataset.mobileService=id;
    box.innerHTML=html;
    return true;
  }
  function renderProxy(box) {
    if(!makeService(box,'proxy',`
    <form class="mobile-service-card" autocomplete="off">
      <h4>应用网络代理</h4><p class="mobile-settings-hint">用于本应用的更新检查和 AI 对话，不改变手机 Wi-Fi、VPN 或其他应用。默认直连。HTTP 代理不支持账号认证。</p>
      <fieldset disabled>
        <label>网络方式<select name="mode"><option value="direct">直连</option><option value="http">手动 HTTP 代理</option></select></label>
        <div class="mobile-proxy-address" hidden>
          <label>主机<input name="host" inputmode="url" spellcheck="false" placeholder="例如 192.168.1.10" maxlength="253"></label>
          <label>端口<input name="port" inputmode="numeric" pattern="[0-9]{1,5}" placeholder="例如 7890" maxlength="5"></label>
        </div>
        <button class="primary" type="submit">保存代理设置</button>
      </fieldset>
      <p class="mobile-service-status" role="status" aria-live="polite"></p>
    </form>`)) return;
    const form=box.querySelector('form'),mode=form.elements.mode, host=form.elements.host,port=form.elements.port;
    const validProxyHost=(name)=>{
      if (!name || name.length>253)return false;
      if (name.includes(':')){
        const plain=name.replace(/^\[([^\[\]]+)\]$/,'$1');
        if (!/^[0-9a-f:.]{2,64}$/i.test(plain))return false;
        try{return new URL('http://['+plain+']/').hostname.startsWith('[');}catch{return false;}
      }
      return name.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
    };
    const toggle=()=>{const hide=mode.value!=='http';box.querySelector('.mobile-proxy-address').hidden=hide;host.disabled=hide;port.disabled=hide;};
    mode.onchange=toggle;
    if (!native()){formStatus(box,'仅安卓应用可以读取并保存代理设置。');return;}
    formStatus(box,'正在读取应用代理设置…');
    rpc('getProxySettings').then(result=>{
      if(!box.isConnected)return;
      mode.value=result?.mode==='http'?'http':'direct';host.value=result?.host||'';port.value=result?.port||'';
      toggle();disabled(box,false);formStatus(box,'');
    }).catch(()=>formStatus(box,'无法读取应用代理设置。','error'));
    form.onsubmit=async e=>{
      e.preventDefault(); const manual=mode.value==='http',name=host.value.trim(),n=Number(port.value);
      if(manual&&(!validProxyHost(name)||!Number.isInteger(n)||n<1||n>65535)){
        formStatus(box,'请输入主机名或 IP 地址，以及 1–65535 的端口。不要输入协议、路径或账号。','error');return;
      }
      disabled(box,true);formStatus(box,'正在保存…');
      try{await rpc('setProxySettings',{mode:mode.value,host:manual?name:'',port:manual?n:null});formStatus(box,'已保存。设置会用于后续应用请求；尚未测试可达性。','ok');}
      catch{formStatus(box,'未能保存代理设置，请核对地址后重试。','error');}
      finally{disabled(box,false);toggle();}
    };
  }
  function renderAi(box) {
    if(!makeService(box,'ai',`
    <form class="mobile-service-card" autocomplete="off">
      <h4>模型服务</h4><p class="mobile-settings-hint">填写兼容 OpenAI 的 HTTPS 服务地址与模型名称。只有在 AI 工作台主动发送时才提交内容；密钥由安卓安全存储保存，不随笔记备份。</p>
      <fieldset disabled>
        <label>服务预设<select name="preset" aria-label="服务预设"><option value="">自定义（OpenAI 兼容）</option><option value="https://api.openai.com/v1">OpenAI</option><option value="https://api.deepseek.com/v1">DeepSeek</option><option value="https://openrouter.ai/api/v1">OpenRouter</option><option value="https://dashscope.aliyuncs.com/compatible-mode/v1">阿里云百炼（北京）</option></select></label>
        <label>服务地址<input name="endpoint" type="url" inputmode="url" spellcheck="false" placeholder="https://api.example.com/v1" maxlength="700" required></label>
        <label>API 密钥<input name="apikey" type="password" autocomplete="new-password" placeholder="输入新密钥" maxlength="1024"></label>
        <p class="mobile-key-state mobile-settings-hint"></p>
        <label>模型名称<input name="model" spellcheck="false" placeholder="填写模型 ID 或从列表选择" maxlength="200" required></label>
        <div class="mobile-settings-service-actions"><button class="neutral" type="button" data-fetch-models>获取模型列表</button><select name="modelChoice" aria-label="从列表选择模型" hidden></select></div>
        <div class="mobile-settings-service-actions"><button class="primary" type="submit">保存模型设置</button><button class="neutral" type="button" data-mobile-clear-key hidden>清除密钥</button><button class="neutral" type="button" data-mobile-open-chat>打开 AI 对话</button></div>
      </fieldset>
      <p class="mobile-service-status" role="status" aria-live="polite"></p>
    </form>`)) return;
    const form=box.querySelector('form'),fields=form.elements;
    const note=box.querySelector('.mobile-key-state'), clear=box.querySelector('[data-mobile-clear-key]');
    const openChat=box.querySelector('[data-mobile-open-chat]');
    openChat.hidden=typeof window.InkstoneNet?.openChat!=='function';
    openChat.onclick=e=>{
      if(!e.isTrusted || typeof window.InkstoneNet?.openChat!=='function')return;
      modal.querySelector(':scope > header [data-act=close]')?.click();
      window.InkstoneNet.openChat();
    };
    let original='',hasKey=false,listGeneration=0;
    const normalized=()=>fields.endpoint.value.trim().replace(/\/+$/,'');
    function paintKey() {
      const same=hasKey&&normalized()===original;
      text(note,same?'已在此设备加密保存密钥。':hasKey?'已存密钥仅用于原地址，不会发送到此服务。':'这台设备没有保存密钥。');
      fields.apikey.placeholder=same?'留空则使用已存密钥':'输入此服务的 API 密钥';clear.hidden=!hasKey;
    }
    const matchPreset=()=>fields.preset.value=[...fields.preset.options].find(x=>x.value===normalized())?.value||'';
    function resetList(){listGeneration++;fields.modelChoice.replaceChildren();fields.modelChoice.hidden=true;}
    fields.preset.addEventListener('change',e=>{
      if(!fields.preset.value)return;
      if(normalized()!==fields.preset.value){fields.endpoint.value=fields.preset.value;fields.apikey.value='';fields.model.value='';}
      resetList();paintKey();
    });
    fields.endpoint.addEventListener('input',()=>{resetList();matchPreset();paintKey();});
    fields.apikey.addEventListener('input',resetList);
    fields.modelChoice.addEventListener('change',e=>{if(fields.modelChoice.value)fields.model.value=fields.modelChoice.value;});
    box.querySelector('[data-fetch-models]').onclick=async e=>{
      if(!e.isTrusted)return;
      const endpoint=normalized(),key=fields.apikey.value.trim();
      let u;try{u=new URL(endpoint);}catch{}
      if(u?.protocol!=='https:'||u.username||u.password||u.search||u.hash){
        formStatus(box,'请填写有效的 HTTPS 服务地址。','error');fields.endpoint.focus();return;
      }
      resetList();const generation=listGeneration;
      const request={endpoint,confirmed:true};if(key)request.key=key;
      disabled(box,true);formStatus(box,'正在获取模型列表…');
      try{
        const response=await rpc('listAiModels',request);
        if(!box.isConnected||generation!==listGeneration)return;
        const values=Array.isArray(response?.models)?response.models.filter(m=>typeof m==='string'&&/^[A-Za-z0-9_.:/@+~\-]{1,200}$/.test(m)).slice(0,400):[];
        if(!values.length){formStatus(box,'服务未返回可选模型，可手动填写模型 ID。');return;}
        fields.modelChoice.append(new Option('选择模型',''),...values.map(m=>new Option(m,m)));
        fields.modelChoice.hidden=false;
        if(values.includes(fields.model.value))fields.modelChoice.value=fields.model.value;
        formStatus(box,'已获取 '+values.length+' 个模型。选择后保存设置。','ok');
      }catch(error){if(box.isConnected)formStatus(box,error?.message||'无法获取模型列表，可手动填写。','error');}
      finally{delete request.key;if(box.isConnected)disabled(box,false);}
    };
    if (!native()){formStatus(box,'仅安卓应用可以读取并保存模型设置。');return;}
    formStatus(box,'正在读取模型设置…');
    rpc('getAiSettings').then(result=>{
      if(!box.isConnected)return;
      original=fields.endpoint.value=result?.endpoint||'';
      fields.model.value=result?.model||'';hasKey=result?.hasKey===true;
      matchPreset();paintKey();disabled(box,false);formStatus(box,'');
    }).catch(()=>formStatus(box,'无法读取模型设置。','error'));
    form.onsubmit=async e=>{
      e.preventDefault();
      const endpoint=fields.endpoint.value.trim().replace(/\/+$/,''),model=fields.model.value.trim(),key=fields.apikey.value.trim();
      let url;
      try{url=new URL(endpoint);}catch{}
      if(!url || url.protocol!=='https:' || url.username || url.password || url.search || url.hash || !model || /[\r\n]/.test(model)){
        formStatus(box,'填写有效的 HTTPS 服务地址（不含账号、查询参数或片段）和模型名称。','error');return;
      }
      if(hasKey && endpoint!==original && !key){formStatus(box,'更换服务地址必须同时填写新密钥，或先清除旧密钥。','error');return;}
      const body={endpoint,model};if(key)body.key=key;
      disabled(box,true);formStatus(box,'正在保存…');
      try{
        const result=await rpc('setAiSettings',body);
        original=fields.endpoint.value=result?.endpoint||endpoint;
        hasKey=typeof result?.hasKey==='boolean'?result.hasKey:hasKey||!!key;
        fields.apikey.value='';paintKey();
        if (window.InkstoneMobilePermissionSettings) {
          formStatus(box,'');
          window.InkstoneMobilePermissionSettings.toast('模型设置已保存');
        } else formStatus(box,'已保存。尚未发送内容或测试模型服务。','ok');
      }catch{formStatus(box,'未能保存模型设置，请核对地址和模型。','error');}
      finally{delete body.key;disabled(box,false);}
    };
    clear.onclick=async()=>{
      disabled(box,true);
      try{
        await rpc('clearAiKey');hasKey=false;fields.apikey.value='';paintKey();
        if (window.InkstoneMobilePermissionSettings) {
          formStatus(box,'');window.InkstoneMobilePermissionSettings.toast('已清除设备上的 API 密钥');
        } else formStatus(box,'已清除设备上的 API 密钥。','ok');
      }
      catch{formStatus(box,'未能清除 API 密钥。','error');}
      finally{disabled(box,false);}
    };
  }
  function renderAgent(box){
    if (window.InkstoneMobilePermissionSettings?.render(box) === true) return;
    if (window.InkstoneMobileAgent?.renderSettings(box) === true) return;
    makeService(box,'agent','<section class="mobile-service-card"><h4>智能体</h4><p>可以在模型服务中配置对话。智能体执行、跨笔记写入和工具授权尚未接入本版；不会自动执行指令或修改笔记。</p></section>');
  }
  function renderSync(box){
    if (typeof window.InkstoneMobileSync?.render === 'function') { window.InkstoneMobileSync.render(box); return; }
    makeService(box,'sync','<section class="mobile-service-card"><h4>跨设备同步</h4><p>此构建未包含跨设备读取组件。</p></section>');
  }
  function updateAbout(root,about) {
    if (about.hasAttribute('data-mobile-about')) return;
    about.setAttribute('data-mobile-about','');
    text(about.querySelector('#update-edition'),'Android');
    text(about.querySelector('.about-version'),'正在读取版本');
    about.querySelector('.update-head p')?.remove();
    // Retain the original brand and author controls but replace the updater.
    const old=about.querySelector('#release-channel');if(old)old.hidden=true;
    const service=document.createElement('section');
    service.className='mobile-service-card mobile-update-card';
    service.setAttribute('aria-labelledby','mobile-update-title');
    service.innerHTML='<h4 id="mobile-update-title">软件更新</h4><div class="mobile-update-actions"><button type="button" class="primary" data-mobile-update>检查更新</button><button type="button" class="neutral" data-mobile-public="releases">查看发布页</button><button type="button" class="primary" data-mobile-update-offer hidden>打开官方下载</button></div><p class="mobile-service-status mobile-update-result" role="status" aria-live="polite" aria-atomic="true"></p>';
    (old||about.querySelector('.about-hero'))?.after(service);
    const check=service.querySelector('[data-mobile-update]');
    const offer=service.querySelector('[data-mobile-update-offer]');
    const installedPattern=/^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[a-z0-9.-]{1,20})?$/i;
    const stablePattern=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
    let installedKnown=false;
    function paintInstalled(result){
      if(typeof result?.currentVersion!=='string'||!installedPattern.test(result.currentVersion))return false;
      installedKnown=true;
      text(about.querySelector('.about-version'),result.currentVersion);
      text(about.querySelector('#update-edition'),result.stableChannel===true?'Android · 正式版':'Android · 预览版');
      return true;
    }
    const publicActions=new Map([
      [service.querySelector('[data-mobile-public]'),'releases'],
      [about.querySelector('#update-project'),'repo'],
      [about.querySelector('#update-feedback'),'issues']
    ]);
    for (const [button,destination] of publicActions) {
      if(!button)continue;
      button.onclick=null;
      button.addEventListener('click',async e=>{
        e.preventDefault();e.stopImmediatePropagation();
        if(!e.isTrusted)return;
        try{await rpc('openPublicPage',{destination});}
        catch{formStatus(service,'无法打开手机浏览器。','error');}
      },true);
    }
    if(!native()){
      check.disabled=true;for(const button of publicActions.keys())if(button)button.disabled=true;
      text(about.querySelector('.about-version'),'版本不可用');
      formStatus(service,'请在安卓应用内检查发布或打开手机浏览器。');return;
    }
    rpc('getInstalledUpdateInfo').then(result=>{
      if(!paintInstalled(result)&&!installedKnown)text(about.querySelector('.about-version'),'版本不可用');
    },()=>{if(!installedKnown)text(about.querySelector('.about-version'),'版本不可用');});
    offer.onclick=async e=>{
      if(!e.isTrusted||offer.hidden||offer.disabled)return;
      offer.disabled=true;
      try{await rpc('openPublicPage',{destination:'android-update'});}
      catch(error){
        const detail=String(error?.message||'');
        if(detail.includes('重新检查'))offer.hidden=true;
        formStatus(service,detail.includes('重新检查')?'请先重新检查 Android 正式版更新。':'无法打开手机浏览器。','error');
      }finally{offer.disabled=false;}
    };
    check.onclick=async e=>{
      if(!e.isTrusted||check.disabled)return;
      check.disabled=true;check.textContent='正在检查…';offer.hidden=true;
      service.dataset.checking='';formStatus(service,'正在连接 GitHub…');
      try{
        const result=await rpc('checkUpdate');
        if(!paintInstalled(result))throw new Error('Missing installed version');
        const latest=result.latestVersion;
        const matched=typeof latest==='string'&&stablePattern.test(latest)&&result.assetName==='Inkstone-Android-'+latest+'.apk';
        if(!matched){
          formStatus(service,'GitHub 暂未提供可识别的 Android 正式版。','ok');
        }else if(result.separatePreview===true){
          offer.textContent='查看正式版';offer.hidden=false;
          formStatus(service,'正式版 '+latest+' 与当前预览版独立安装。请先备份笔记，别卸载旧版。','ok');
        }else if(result.newer===true){
          offer.textContent='打开官方下载';offer.hidden=false;
          formStatus(service,'发现 Android '+latest+'。在浏览器下载对应 APK，之后由 Android 确认安装。','ok');
        }else{
          formStatus(service,result.stableChannel===true?'当前没有更新的 Android 正式版。':'当前公开的 Android 正式版：'+latest+'。','ok');
        }
      }catch(error){
        const detail=String(error?.message||'');
        formStatus(service,detail.includes('限制检查')?'GitHub 暂时限制检查，请稍后重试。':'未能检查更新。请检查网络或打开发布页查看。','error');
      }finally{delete service.dataset.checking;check.textContent='检查更新';check.disabled=false;}
    };
  }
  function paintHeader() {
    const title=q(':scope > header > h2'), heading=q('#settings-content > h3');
    const value=modal.dataset.mobileSettingsStage==='detail'?(heading?.textContent || '设置'):'设置';
    if(title && title.textContent!==value)title.textContent=value;
  }
  function groupNavigation() {
    const nav=q('#settings-nav');
    const search=q('#settings-search');
    if(search&&!search.closest('.ink-mobile-settings-search')) {
      const wrap=document.createElement('div');
      wrap.className='ink-mobile-settings-search';
      wrap.innerHTML=searchGlyph;
      search.before(wrap);
      wrap.append(search);
    }
    if(!nav||nav.firstElementChild?.classList.contains('ink-mobile-settings-card'))return;
    const entries=new Map(Array.from(nav.querySelectorAll('[data-settings-cat]'),b=>[b.dataset.settingsCat,b]));
    if(!entries.size)return;
    const fragment=document.createDocumentFragment();
    for(const [label,keys] of navigationGroups) {
      const group=document.createElement('div');
      group.className='ink-mobile-settings-card';group.setAttribute('role','group');group.setAttribute('aria-label',label);
      for(const key of keys) {
        const b=entries.get(key);
        if(b)group.append(b);
      }
      if(group.childElementCount)fragment.append(group);
    }
    nav.replaceChildren(fragment);
  }
  function decorateSections(root) {
    for (const b of root.querySelectorAll('[data-settings-page]')) {
      const icon=sectionIcons[b.dataset.settingsPage];
      if(icon&&!b.querySelector('svg'))b.insertAdjacentHTML('afterbegin',
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icon+'</svg>');
    }
    const box=root.querySelector('[data-mobile-agent-settings]');
    if(!box||box.dataset.mobileCapabilityList)return;
    box.dataset.mobileCapabilityList='1';
    const scope=box.querySelector('.ink-ma-setting-switch');
    if(!scope)return;
    scope.querySelector('input[type=checkbox]')?.setAttribute('role','switch');
    for(const para of box.querySelectorAll(':scope > .mobile-settings-hint'))para.remove();
    const list=document.createElement('ul');
    list.className='ink-mobile-agent-boundaries';
    const rows=[
      ['支持','搜索、读取授权笔记，新建、局部改写及移动；写前预览，写后可撤销。'],
      ['限制','默认只读。不读取整库，也不执行系统命令或删除。']
    ];
    for(const [name,description] of rows) {
      const li=document.createElement('li'), strong=document.createElement('strong');
      strong.textContent=name;
      li.append(strong,document.createTextNode(description));list.append(li);
    }
    scope.after(list);
  }
  function present() {
    if (!page()) { canvas = null; return; }
    const shell = q('.ink-settings-shell');
    if (!shell) return;
    if (canvas !== shell) {
      canvas = shell;
      scroll = 0;
      const header = q(':scope > header');
      const goBack = document.createElement('button');
      goBack.type = 'button';
      goBack.className = 'mobile-settings-back';
      goBack.setAttribute('aria-label', '返回设置分类');
      goBack.innerHTML = glyph;
      goBack.onclick = back;
      header?.prepend(goBack);
      const initial = pending === 'detail' ? 'detail' : 'list';
      pending = '';
      setStage(initial);
    }
    groupNavigation();
    paintHeader();
    const root = q('#settings-content');
    for (const item of root?.querySelectorAll('[data-setting=tabLayout],[data-setting=settingsTransparency]') || []) item.closest('.ink-setting-row')?.remove();
    root?.querySelector('#ink-desktop-settings')?.remove();
    root?.querySelector('[data-setting-action=toolbar-reset]')?.remove();
    const storage = root?.querySelector('#prefs-panel[aria-labelledby="prefs-tab-files"]');
    if(storage)window.InkstoneMobileStorage?.render(storage);
    addViewScale(root);
    if(activeEntry()?.dataset.settingsCat==='editor'){
      root?.querySelector('[data-setting=width]')?.closest('.ink-setting-row')?.remove();
      for(const slider of root?.querySelectorAll('.ink-range-control input[type=range]')||[]){
        const row=slider.closest('.ink-setting-row');
        if(row&&!row.classList.contains('ink-mobile-editor-range'))row.classList.add('ink-mobile-editor-range');
      }
    }
    const proxy=root?.querySelector('#net-offline,#ink-network');if(proxy){if(proxy.classList.contains('ink-tip'))proxy.classList.remove('ink-tip');renderProxy(proxy);}
    const sync=root?.querySelector('#sync-settings-panel');if(sync)renderSync(sync);
    const ai=root?.querySelector('#ink-ai-pane');
    if(ai){
      if(root.querySelector('[data-ai-section=agent][aria-selected=true]'))renderAgent(ai);
      else renderAi(ai);
    }
    const about=root?.querySelector('#ink-update');if(about)updateAbout(root,about);
    if(root)decorateSections(root);
  }
  document.addEventListener('click', e => {
    const b = e.target.closest?.('button');
    if (!b) return;
    if (b.matches('[data-act="settings-ai"], #display, [data-act="settings-files"], [data-act="archive-settings"]')) pending = 'detail';
    else if (b.matches('[data-act="settings"]')) pending = 'list';
    if (!page() || !b.closest('#settings-nav') || b.hidden) return;
    scroll = q('.ink-settings-shell > nav')?.scrollTop || 0;
    queueMicrotask(() => setStage('detail', true));
  }, true);
  // Preserve IME Escape/candidate handling and leave nested dialogs alone.
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && back()) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  modal.addEventListener('cancel', e => { if (back()) e.preventDefault(); });
  const mo = new MutationObserver(present);
  mo.observe(modal, {attributes:true, attributeFilter:['class','open'], childList:true, subtree:true});
  compact.addEventListener('change', () => setStage(modal.dataset.mobileSettingsStage || 'list'));
  present();
})();
