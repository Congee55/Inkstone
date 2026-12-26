// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const h=(tag,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
  const button=(text,cls='neutral',type='button')=>{
    const n=h('button',text);n.type=type;n.className=cls;return n;
  };
  function field(text,type,max,placeholder=''){
    const outer=h('label',text),input=h('input');
    input.type=type;input.maxLength=max;input.autocomplete='off';input.spellcheck=false;input.placeholder=placeholder;
    if(['text','url','password'].includes(type))input.autocapitalize='off';
    outer.append(input);return {outer,input};
  }
  function chevron(){
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('aria-hidden','true');
    svg.setAttribute('width','16');svg.setAttribute('height','16');svg.classList.add('ink-sync-chevron');
    path.setAttribute('d','m4 6 4 4 4-4');path.setAttribute('fill','none');
    path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.6');
    path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
    svg.append(path);return svg;
  }
  function selectControl(label,select){
    const wrapper=h('span');wrapper.className='ink-mobile-sync-select-control';
    wrapper.append(select,chevron());label.append(wrapper);
  }
  function drawer(title){
    const details=h('details');details.className='ink-mobile-sync-drawer';
    const summary=h('summary');summary.append(h('span',title),chevron());details.append(summary);
    return details;
  }
  function handoff(notes) {
    const target=document.querySelector('#files');
    if(!(target instanceof HTMLInputElement)||target.type!=='file'||typeof target.onchange!=='function')
      throw Error('当前编辑器无法打开副本导入。笔记未修改。');
    const backup=JSON.stringify({kind:'inkstone-vault',version:1,notes});
    const files=new DataTransfer();
    files.items.add(new File([backup],'砚记同步副本.json',{type:'application/json'}));
    target.files=files.files;
    const changed=new Event('change',{bubbles:true});
    try{target.dispatchEvent(changed);}finally{target.value='';}
  }
  function render(box) {
    if(!box||box.dataset.mobileSyncV4==='true')return true;
    box.dataset.mobileSyncV4='true';
    const layout=h('div');layout.className='ink-mobile-sync-layout ink-mobile-sync';
    const card=h('section');card.className='ink-mobile-sync-card ink-mobile-sync-connection';
    const title=h('h4','连接配置');
    const details=h('p','填写与 Windows 相同的同步目标，再检测兼容性。');
    details.className='mobile-settings-hint';
    const local=drawer('只在局域网内同步');local.classList.add('ink-mobile-lan');
    const localText=h('p','电脑或 NAS 可在局域网内运行 WebDAV，无需把笔记传到公网。手机和电脑连到同一网络，两端都填同一个 HTTPS 地址，再检测兼容性。服务需使用设备信任的证书，并支持防覆盖的条件写入。');
    const localChoice=button('用局域网 WebDAV');
    local.append(localText,localChoice);
    const form=h('form');form.autocomplete='off';form.className='ink-mobile-sync-form';
    const providerLabel=h('label','同步方式'),provider=h('select');
    for(const [id,text] of [['webdav','WebDAV'],['s3','S3 / Cloudflare R2']]){
      const o=h('option',text);o.value=id;provider.append(o);
    }
    selectControl(providerLabel,provider);
    const modeLabel=h('label','操作类型'),mode=h('select');
    for(const [id,text] of [['check','检测兼容性'],['pull','拉取笔记副本']]){
      const o=h('option',text);o.value=id;mode.append(o);
    }
    selectControl(modeLabel,mode);
    const endpoint=field('同步地址','url',2048,'与 Windows 同步设置中的地址一致');endpoint.input.required=true;
    const vault=field('预期库编号（可选）','text',80);
    const key=field('用户名（可选）','text',256);
    const secret=field('应用密码（可选）','password',1024);
    const region=field('S3 区域（R2 可留空）','text',48);
    const session=field('会话令牌（可选）','password',8192);
    const limitLabel=h('label','每批读取'),limit=h('select');
    for(const i of [1,3,5,10]){const o=h('option',i+' 篇');o.value=String(i);limit.append(o);}
    limit.value='3';selectControl(limitLabel,limit);
    const notice=h('p','可单独加密记住手动检测和预览凭据，不会开启自动同步或上传。自动同步设置独立。');
    notice.className='mobile-settings-hint';
    const actions=h('div');actions.className='mobile-settings-service-actions';
    const submit=button('检测兼容性','primary','submit'),next=button('下一批');
    next.hidden=true;actions.append(submit,next);
    const savedBar=h('div');savedBar.className='mobile-settings-service-actions';
    const remember=button('加密记住凭据'),use=button('使用已存凭据'),forget=button('清除已存凭据');
    remember.disabled=use.disabled=forget.disabled=true;savedBar.append(remember,use,forget);
    const status=h('p');status.className='mobile-service-status';status.setAttribute('role','status');
    const review=h('section');review.className='ink-mobile-sync-review';review.hidden=true;
    const advanced=drawer('高级选项');advanced.classList.add('ink-mobile-sync-advanced');advanced.append(vault.outer);
    actions.classList.add('ink-mobile-sync-check');
    form.append(providerLabel,modeLabel,endpoint.outer,key.outer,secret.outer,region.outer,session.outer,limitLabel,local,advanced,notice,savedBar,actions);
    card.append(title,details,form,status,review);layout.append(card);box.replaceChildren(layout);
    const inputs=[provider,mode,endpoint.input,vault.input,key.input,secret.input,region.input,session.input,limit,submit,next];
    let hasBridge=!!window.InkstoneNet?.available, busy=false, stamp='', start=0, nextOffset=0, epoch=0, detection=null, usingSaved=false, saved=null, credentialBusy=false;
    const readConfig=()=>({provider:provider.value, endpoint:endpoint.input.value,vaultId:vault.input.value,
      key:key.input.value,secret:secret.input.value,region:region.input.value,session:session.input.value,useSavedSyncCredential:usingSaved});
    const owner=box.closest('dialog');
    const clearSecrets=()=>{key.input.value='';secret.input.value='';session.input.value='';};
    async function refreshSaved(){
      try {
        const r=await window.InkstoneNet.request('syncCredentialState');
        saved=r?.saved?r:null;
        remember.disabled=false;use.disabled=forget.disabled=!saved;
      } catch {}
    }
    if(hasBridge)void refreshSaved();
    remember.onclick=async e=>{
      if(!e.isTrusted||credentialBusy||busy||!hasBridge||!endpoint.input.value)return;
      credentialBusy=true;
      try{
        const cfg=readConfig();
        if(await window.InkstoneNet.request('syncCredentialSave',{...cfg,confirmed:true})!==true)throw Error('未确认凭据保存。');
        if(owner?.open&&cfg.endpoint===endpoint.input.value&&cfg.key===key.input.value&&cfg.secret===secret.input.value&&cfg.session===session.input.value){
          clearSecrets();usingSaved=true;reset();update();status.textContent='已加密保存，仅用于手动读取；未开启自动同步。';
        }
        await refreshSaved();
      }catch(err){status.textContent=String(err?.message||'未能保存凭据。');}finally{credentialBusy=false;}
    };
    use.onclick=e=>{
      if(!e.isTrusted||busy||credentialBusy||!saved)return;
      provider.value=saved.provider;endpoint.input.value=saved.endpoint;region.input.value=saved.region||'';
      vault.input.value=saved.vaultId||'';clearSecrets();usingSaved=true;reset();update();
      status.textContent='接下来的手动读取将使用已存凭据。';
    };
    forget.onclick=async e=>{
      if(!e.isTrusted||busy||credentialBusy||!saved)return;
      credentialBusy=true;
      try{
        if(await window.InkstoneNet.request('syncCredentialErase')!==true)throw Error('未确认清除。');
        usingSaved=false;reset();update();status.textContent='已删除手动同步凭据。';await refreshSaved();
      }catch(err){status.textContent=String(err?.message||'未能清除凭据。');}finally{credentialBusy=false;}
    };
    const reset=()=>{detection=null;epoch++;review.replaceChildren();review.hidden=true;next.hidden=true;stamp='';start=0;nextOffset=0;status.textContent='';};
    owner?.addEventListener('close',()=>{clearSecrets();usingSaved=false;reset();update();});
    function update(){
      const isS3=provider.value==='s3';
      region.outer.hidden=session.outer.hidden=!isS3;
      key.outer.firstChild.nodeValue=isS3?'Access Key ID':'用户名（可选）';
      secret.outer.firstChild.nodeValue=isS3?'Secret Access Key':'应用密码（可选）';
      key.input.type=isS3?'password':'text';key.input.required=secret.input.required=isS3&&!usingSaved;
      limitLabel.hidden=mode.value!=='pull';
      submit.textContent=mode.value==='pull'?'读取预览':'检测兼容性';
    }
    localChoice.onclick=e=>{
      if(!e.isTrusted||busy||!hasBridge)return;
      if(provider.value!=='webdav'){
        usingSaved=false;provider.value='webdav';clearSecrets();region.input.value='';endpoint.input.value='';reset();update();
      }
      endpoint.input.placeholder='填写局域网 WebDAV 的 HTTPS 地址';
      endpoint.input.focus();
    };
    form.addEventListener('input',e=>{
      if([provider,endpoint.input,vault.input,region.input,key.input,secret.input,session.input].includes(e.target))usingSaved=false;
      if(e.target===provider){clearSecrets();region.input.value='';endpoint.input.placeholder='与 Windows 同步设置中的地址一致';}
      if(inputs.includes(e.target)){reset();update();}
    });
    async function run(offset){
      if(busy||!hasBridge||!form.reportValidity())return;
      busy=true; const ticket=++epoch;
      const pull=mode.value==='pull';
      inputs.forEach(i=>i.disabled=true);
      review.replaceChildren();review.hidden=true;next.hidden=true;
      status.textContent=pull?'正在读取并校验远端笔记…':'正在检测同步清单…';
      try{
        const result=await window.InkstoneNet.request('syncRead',{...readConfig(),pull,offset,limit:Number(limit.value),stamp:offset?stamp:''});
        if(ticket!==epoch||!box.isConnected||owner&&!owner.open)return;
        if(!result||typeof result.vaultId!=='string'||!Number.isSafeInteger(result.generation)||!Number.isSafeInteger(result.total))throw Error('没有收到可用的同步结果。');
        status.textContent='远端库 '+result.vaultId+' · 第 '+result.generation+' 代 · '+result.total+' 篇可读取笔记。';
        if(!pull){detection={stamp:result.stamp,vaultId:result.vaultId};return;}
        if(!result.total)return;
        if(!Array.isArray(result.notes)||!result.notes.length)throw Error('没有可预览的笔记。');
        stamp=result.stamp;start=result.offset;nextOffset=result.next;next.hidden=nextOffset>=result.total;
        const header=h('h5','选择要导入的副本（'+(start+1)+'–'+nextOffset+'）'),list=h('div');list.className='ink-mobile-sync-select';
        const marked=[];
        result.notes.forEach((n,i)=>{
          const row=h('label'),check=h('input'),caption=h('span'),name=h('strong',n.title||'未命名笔记');
          check.type='checkbox';check.checked=true;check.id='ink-sync-note-'+i;
          check.addEventListener('change',()=>apply.disabled=!marked.some(x=>x.check.checked));
          caption.append(name,h('small',n.folder||'未分类'));row.append(check,caption);
          list.append(row);marked.push({n,check});
        });
        const warning=h('p','同一笔记再次导入会新增副本。下一步会显示原有的导入确认。');
        warning.className='mobile-settings-hint';
        const apply=button('继续确认导入','primary');
        apply.onclick=e=>{
          if(!e.isTrusted||ticket!==epoch||busy||apply.disabled||!box.isConnected)return;
          const selected=marked.filter(x=>x.check.checked).map(x=>x.n);
          if(!selected.length)return;
          try{handoff(selected);apply.disabled=true;}
          catch(err){status.textContent=err.message||'未能打开导入确认。';}
        };
        review.append(header,list,warning,apply);review.hidden=false;
      }catch(err){
        if(ticket===epoch&&box.isConnected)status.textContent=String(err?.message||'读取未完成。');
      }finally{
        busy=false;inputs.forEach(i=>i.disabled=false);
      }
    }
    form.onsubmit=e=>{e.preventDefault();if(e.isTrusted)run(0);};
    next.onclick=e=>{if(e.isTrusted&&nextOffset>0)run(nextOffset);};
    update();
    const legacy=h('details'),legacyHead=h('summary','旧版连接与定期上传');legacy.append(legacyHead,...layout.children);layout.append(legacy);
    window.InkstoneSyncCore?.unified?.mount(layout);
    window.InkstoneForegroundSync?.mount({card:legacy,verified:()=>detection,readConfig});
    if(!hasBridge){localChoice.disabled=true;inputs.forEach(i=>i.disabled=true);status.textContent='在安卓应用中可使用同步。';}
    return true;
  }
  Object.defineProperty(window,'InkstoneMobileSync',{value:Object.freeze({render})});
})();

