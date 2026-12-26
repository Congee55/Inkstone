// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const bridge=window.InkstoneAndroid;
  let serial=0;
  const bridgeReady=typeof bridge?.postMessage==='function';
  const pending=new Map();
  const operations=new Set(['getInstalledUpdateInfo','checkUpdate','openPublicPage','getProxySettings','setProxySettings',
    'getAiSettings','setAiSettings','listAiModels','clearAiKey','askAi','storageGet','storageChoose','storageReset','archiveChoose','archiveAction','syncPickTree','syncUnified','syncLinkPreference','syncRead','syncCredentialState','syncCredentialSave','syncCredentialErase','syncAutoSet','syncAutoGet','syncAutoClear','syncAutoPull','syncAutoPush','manageMobileShare','shareCredentialState','shareCredentialSave','shareCredentialErase','manageMobileAiReference']);
  function request(op,payload={}) {
    if(!bridgeReady||!operations.has(op))return Promise.reject(Error('需要运行安卓应用，浏览器预览不执行此操作。'));
    if(pending.size>=5)return Promise.reject(Error('请等待正在进行的操作。'));
    const id='mobile-'+(++serial);
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{
        pending.delete(id);reject(Error(op==='storageChoose'?'尚未收到所选文件夹。请完成或取消系统面板。':'没有收到结果，请稍后再试。'));
      },['syncPickTree','storageChoose','archiveChoose'].includes(op)?180000:op==='getAiSettings'?5000:op==='syncUnified'?(payload.unified?.Confirm===true&&['backup','replicate','rotate','migration-copy','migration-switch'].includes(payload.unified.Op)?1810000:130000):op==='syncAutoPush'?90000:48000);
      pending.set(id,{timeout,resolve,reject});
      try{bridge.postMessage(JSON.stringify({...payload,id,op}));}
      catch{clearTimeout(timeout);pending.delete(id);reject(Error('本机连接不可用。'));}
    });
  }
  if(bridgeReady){
    const downloadReceiver=bridge.onmessage;
    bridge.onmessage=(event)=>{
      let reply;
      try{reply=JSON.parse(event.data);}catch{}
      const job=pending.get(reply?.id);
      if(job){
        clearTimeout(job.timeout);pending.delete(reply.id);
        if(reply.ok)job.resolve(reply.value);else job.reject(Error(String(reply.error||'未完成操作。').slice(0,240)));
      } else if (typeof downloadReceiver==='function') downloadReceiver.call(bridge,event);
    };
  }
  const node=(tag,text='',cls='')=>{const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el;};
  const icons={
    more:'M4 10h.1 M10 10h.1 M16 10h.1',spark:'M10 2 12 8 18 10 12 12 10 18 8 12 2 10 8 8 10 2 M18 2V6 M16 4H20',
    edit:'M10 4H4v14h14v-6 M15 4l3 3 M9 13l2-.4 8.3-8.3a1.4 1.4 0 0 0-2-2L9 10.7 9 13',
    history:'M2 9a8 8 0 1 1 2 6 M2 4v5h5 M10 5v5l3 2',
    settings:'M2 5h4 M10 5h8 M2 14h8 M14 14h4 M6 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M10 14a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
    back:'m11 5-5 5 5 5 M6 10h10',close:'m5 5 10 10 M15 5 5 15',shield:'M10 2 17 5v4c0 4-3 7-7 9-4-2-7-5-7-9V5l7-3 M7 10l2 2 4-4',
    model:'M5 5h10v10H5z M8 2v3 M12 2v3 M8 15v3 M12 15v3 M2 8h3 M2 12h3 M15 8h3 M15 12h3 M8 10h4',
    effort:'M3 15V9 M8 15V5 M13 15V7 M18 15V3',
    add:'M11 2H4v16h6 M11 2l4 4h-4V2 M7 8h5 M7 11h4 M15 10v8 M11 14h8',
    template:'M4 4h12l2 2v10H2V6l2-2 M5 8l2 2-2 2 M10 12h4',
    plus:'M10 3v14 M3 10h14',
    send:'M10 16V4 M5 9l5-5 5 5'
  };
  function icon(name){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('aria-hidden','true');path.setAttribute('d',icons[name]);svg.append(path);return svg;
  }
  function button(label,name,visible=''){
    const b=node('button','','ink-ai-tool');b.type='button';b.title=label;b.setAttribute('aria-label',label);b.append(icon(name));
    if(visible)b.append(node('span',visible));return b;
  }
  function sendButton(b){b.classList.add('ink-ai-send');b.setAttribute('aria-label',b.textContent);b.prepend(icon('send'));}
  const history=[]; // Deliberately not persisted or transmitted.
  function record(mode,prompt,answer){
    if(!answer)return;
    history.unshift({mode,prompt:String(prompt).slice(0,160),answer:String(answer).slice(0,8000)});
    history.splice(12);
  }
  function panel(button,box,near){button.setAttribute('aria-expanded','false');box.hidden=true;button.onclick=e=>{
    if(!e.isTrusted)return;
    const next=box.hidden;
    for(const p of near.querySelectorAll('.ink-ai-pop:not([hidden])')){p.hidden=true;p.previousControl?.setAttribute('aria-expanded','false');}
    box.hidden=!next;button.setAttribute('aria-expanded',String(next));
    if(next)box.querySelector('button,input,textarea,summary')?.focus({preventScroll:true});
  };box.previousControl=button;}
  function closePanels(near){
    for(const p of near.querySelectorAll('.ink-ai-pop:not([hidden])')){p.hidden=true;p.previousControl?.setAttribute('aria-expanded','false');}
  }
  function header(title,close,dialog,mode,onReset,onHistory,onSettings){
    title.textContent='';title.classList.add('ink-ai-title');title.append(icon('spark'),node('span','砚记 AI'));
    close.textContent='';close.className='ink-ai-tool ink-ai-close';close.setAttribute('aria-label','返回笔记');close.title='返回笔记';
    close.append(icon('close'));
    const wrapper=node('header','','ink-ai-head');
    const actions=node('div','','ink-ai-head-actions');
    const fresh=button('新建对话','edit'),past=button('本次会话记录','history'),settings=button('模型设置','settings');
    const list=node('section','','ink-ai-pop ink-ai-history');
    list.setAttribute('aria-label','本次会话记录');
    const rows=node('div','','ink-ai-history-items');
    list.append(node('h3','本次会话记录'),rows);panel(past,list,dialog);
    const showHistory=past.onclick;
    past.onclick=e=>{
      if(!e.isTrusted)return;
      if(list.hidden){
        rows.replaceChildren();
        for(const row of history){
          const b=node('button',(row.mode==='agent'?'智能体 · ':'对话 · ')+row.prompt);b.type='button';
          b.onclick=event=>{if(event.isTrusted){closePanels(dialog);onHistory(row);}};
          rows.append(b);
        }
        if(!history.length)rows.append(node('p','还没有记录'));
      }
      showHistory(e);
    };
    fresh.onclick=e=>{if(e.isTrusted){closePanels(dialog);onReset(e);}};
    settings.onclick=e=>{if(e.isTrusted){closePanels(dialog);onSettings(e);}};
    actions.append(fresh,past,settings,close);wrapper.append(title,actions,list);
    return wrapper;
  }
  function emptyState(copy){
    const area=node('div','','ink-ai-welcome');
    area.append(icon('spark'),node('h3','有什么想一起完成？'),node('p',copy));
    return area;
  }
  function modelBanner(onSettings,onRetry){
    const banner=node('div','','ink-ai-model-banner');banner.hidden=true;
    const copy=node('span','还没配置模型'),actions=node('div','','ink-ai-model-actions');
    const configure=node('button','去配置 ›');configure.type='button';
    configure.onclick=e=>{if(e.isTrusted)onSettings(e);};actions.append(configure);
    let retry;
    if(onRetry){
      retry=node('button','重试');retry.type='button';retry.hidden=true;
      retry.onclick=e=>{if(e.isTrusted)onRetry(e);};actions.append(retry);
    }
    banner.append(copy,actions);
    return {banner,set(state){
      banner.hidden=state!=='missing'&&state!=='error';
      copy.textContent=state==='error'?'无法读取模型配置':'还没配置模型';
      if(retry)retry.hidden=state!=='error';
    }};
  }
  function modes(agent){
    const bar=node('div','','ink-ai-modes'),tabs=node('div','','ink-ai-tabs');tabs.setAttribute('aria-label','AI 模式');
    const chat=node('button','对话'),work=node('button','智能体');
    chat.type=work.type='button';
    chat.setAttribute('aria-pressed',String(!agent));work.setAttribute('aria-pressed',String(agent));
    tabs.append(chat,work);bar.append(tabs);return {bar,chat,work};
  }
  const promptTemplateKey='inkstone.android.ai.prompt-templates.v1';
  const promptTemplateLimit=40;
  function templateButton(text,cls=''){
    const b=node('button',text,cls);b.type='button';return b;
  }
  function toolbarSheet(dialog,trigger,title,{closeButton=false}={}){
    const shade=node('div','','ink-ai-pop ink-ai-ref-shade ink-ai-tool-shade');
    const sheet=node('section','','ink-ai-ref-sheet ink-ai-tool-sheet');
    sheet.setAttribute('role','region');sheet.setAttribute('aria-label',title);
    const handle=node('div','','ink-ai-ref-handle');handle.setAttribute('aria-hidden','true');
    const head=node('div','','ink-ai-ref-head');
    const heading=node('h3',title);heading.tabIndex=-1;head.append(heading);
    const dismiss=closeButton?button('关闭'+title,'close'):null;
    if(dismiss){dismiss.classList.add('ink-ai-sheet-dismiss');head.append(dismiss);}
    const body=node('div','','ink-ai-ref-body ink-ai-tool-body');
    sheet.append(handle,head,body);shade.append(sheet);dialog.append(shade);
    const close=(focus=true)=>{
      shade.hidden=true;trigger.setAttribute('aria-expanded','false');
      if(focus)trigger.focus({preventScroll:true});
    };
    if(dismiss)dismiss.onclick=e=>{if(e.isTrusted)close();};
    shade.onclick=e=>{if(e.isTrusted&&e.target===shade)close();};
    dialog.addEventListener('cancel',e=>{
      // Native Back is translated to cancel. Leave command commit guards alone.
      if(!shade.hidden&&!dialog.hasAttribute('data-mobile-agent-commit')){
        e.preventDefault();close();
      }
    },true);
    let drag;
    handle.addEventListener('pointerdown',e=>{
      if(e.isPrimary){drag=e.clientY;handle.setPointerCapture(e.pointerId);}
    });
    handle.addEventListener('pointerup',e=>{
      if(drag!==undefined&&e.clientY-drag>34)close();
      drag=undefined;
    });
    handle.addEventListener('pointercancel',()=>{drag=undefined;});
    panel(trigger,shade,dialog);
    return {shade,body,head,heading,close};
  }
  function templates(buttonHost,list,dialog,question){
    const trigger=button('提示词模板','template');
    const {shade,body,head,heading,close}=toolbarSheet(dialog,trigger,'提示词模板');
    const create=button('新建模板','plus');
    create.classList.add('ink-ai-template-new');head.append(create);
    create.onclick=e=>{if(e.isTrusted)showEditor();};
    buttonHost.append(trigger);
    function read(){
      const raw=JSON.parse(localStorage.getItem(promptTemplateKey)||'[]');
      if(!Array.isArray(raw))throw Error();
      const seen=new Set();
      return raw.slice(0,promptTemplateLimit).filter(r=>{
        if(!r||typeof r.id!=='string'||!r.id||r.id.length>64||seen.has(r.id)||
          typeof r.title!=='string'||!r.title.trim()||r.title.length>40||
          typeof r.prompt!=='string'||!r.prompt.trim()||r.prompt.length>4000)return false;
        seen.add(r.id);return true;
      });
    }
    function commit(next){localStorage.setItem(promptTemplateKey,JSON.stringify(next));}
    function message(text,cls='ink-ai-tool-note'){return node('p',text,cls);}
    function use(record){
      if(question.disabled)return;
      const next=(question.value?question.value+'\n':'')+record.prompt;
      if(question.maxLength>=0&&next.length>question.maxLength){
        body.querySelector('.ink-ai-template-status').textContent='输入内容过长，请先缩短后再插入。';return;
      }
      close(false);question.value=next;
      question.dispatchEvent(new Event('input',{bubbles:true}));question.focus({preventScroll:true});
      question.setSelectionRange(next.length,next.length);
    }
    function showList(messageText=''){
      body.replaceChildren();body.scrollTop=0;
      create.hidden=false;create.disabled=false;heading.textContent='提示词模板';
      let values;
      try{values=read();}catch{create.disabled=true;body.append(message('无法读取本机提示词模板。'));return;}
      create.disabled=values.length>=promptTemplateLimit;
      if(!values.length){
        const blank=node('div','','ink-ai-template-empty');
        blank.append(icon('template'),node('strong','还没有自定义模板。'),node('p','点击右上角 + 新建，选用时会填入输入框。'));
        body.append(blank);
      }
      for(const record of values){
        const row=node('div','','ink-ai-template-record');
        const apply=templateButton('','ink-ai-tool-row ink-ai-template-apply');
        apply.title=record.title;
        apply.append(icon('template'),node('span',record.title,'ink-ai-template-label'));
        apply.onclick=e=>{if(e.isTrusted)use(record);};
        const edit=button('编辑模板：'+record.title,'edit');
        edit.classList.add('ink-ai-template-edit');edit.onclick=e=>{if(e.isTrusted)showEditor(record);};
        row.append(apply,edit);body.append(row);
      }
      const status=message(messageText,'ink-ai-template-status');status.setAttribute('role','status');body.append(status);
    }
    function showEditor(record){
      create.hidden=true;heading.textContent=record?'编辑模板':'新建模板';
      body.replaceChildren();body.scrollTop=0;
      const name=node('input'),prompt=node('textarea'),fields=node('div','','ink-ai-template-fields');
      const nameLabel=node('label','名称'),promptLabel=node('label','提示词');
      name.type='text';name.maxLength=40;name.value=record?.title||'';
      prompt.rows=4;prompt.maxLength=4000;prompt.value=record?.prompt||'';
      nameLabel.append(name);promptLabel.append(prompt);fields.append(nameLabel,promptLabel);
      const controls=node('div','','ink-ai-template-edit-actions'),save=templateButton('保存模板','ink-ai-template-save'),cancel=templateButton('取消');
      const status=message('','ink-ai-template-status');status.setAttribute('role','status');
      cancel.onclick=e=>{if(e.isTrusted)showList();};
      save.onclick=e=>{
        if(!e.isTrusted)return;
        const title=name.value.trim(),text=prompt.value.trim();
        if(!title||!text||title.length>40||text.length>4000){status.textContent='请输入有效的名称和提示词。';return;}
        try{
          const values=read(),entry={id:record?.id||crypto.randomUUID(),title,prompt:text};
          if(record&&!values.some(r=>r.id===record.id))throw Error();
          if(!record&&values.length>=promptTemplateLimit){status.textContent='最多保存 40 个模板。';return;}
          commit(record?values.map(r=>r.id===record.id?entry:r):[entry,...values]);
        }catch{status.textContent='保存未完成，请重试。';return;}
        showList('模板已保存。');
      };
      if(record){
        const remove=templateButton('删除模板','ink-ai-template-remove');
        remove.onclick=e=>{
          if(!e.isTrusted)return;
          // Explicit second action, scoped to this user-created template.
          remove.hidden=true;const confirm=templateButton('确认删除','ink-ai-template-remove');
          confirm.onclick=event=>{
            if(!event.isTrusted)return;
            try{commit(read().filter(r=>r.id!==record.id));}catch{status.textContent='删除未完成，请重试。';return;}
            showList('模板已删除。');
          };
          remove.before(confirm);confirm.focus({preventScroll:true});
        };
        controls.append(remove);
      }
      controls.append(cancel,save);body.append(fields,controls,status);
      name.focus({preventScroll:true});
    }
    const toggle=trigger.onclick;
    trigger.onclick=e=>{if(!e.isTrusted)return;if(shade.hidden)showList();toggle(e);};
  }
  function reasoning(buttonHost,list,dialog){
    let selected='';
    const toggle=button('思考强度：默认','effort');
    const {body,close}=toolbarSheet(dialog,toggle,'思考强度',{closeButton:true});
    const options=[['','默认'],['none','关闭'],['low','低'],['medium','中'],['high','高']];
    const group=node('div','','ink-ai-effort-segments');
    group.setAttribute('role','group');group.setAttribute('aria-label','思考强度档位');
    toggle.dataset.effort='default';
    for(const [value,label] of options){
      const b=templateButton(label,'ink-ai-effort-segment');
      b.setAttribute('aria-pressed',String(value===selected));
      b.onclick=e=>{
        if(!e.isTrusted)return;selected=value;toggle.dataset.effort=value||'default';
        toggle.setAttribute('aria-label','思考强度：'+label);toggle.title='思考强度：'+label;
        for(const row of group.children)row.setAttribute('aria-pressed',String(row===b));
        close();
      };
      group.append(b);
    }
    body.append(group);buttonHost.append(toggle);
    return ()=>selected?{reasoningEffort:selected}:{};
  }
  function modelSettings(){
    const route=document.querySelector('[data-act=settings]');if(!route)return;
    route.click();
    document.querySelector('#modal[open].ink-settings [data-settings-cat=ai]')?.click();
    const tab=document.querySelector('#modal[open] [data-ai-section=ai]');
    if(tab && tab.getAttribute('aria-selected')!=='true')tab.click();
  }
  const locked=dialog=>dialog.hasAttribute('data-mobile-agent-commit');
  function selectionText(){
    const sel=window.getSelection?.(),editor=document.querySelector('#editor .ProseMirror');
    return editor&&sel?.anchorNode&&sel.focusNode&&editor.contains(sel.anchorNode)&&editor.contains(sel.focusNode)?sel.toString().slice(0,10000):'';
  }
  function openChat(){
    if(!bridgeReady)return false;
    const existing=document.querySelector('#ink-mobile-chat');
    if(existing?.open)return true;
    const cited=selectionText();
    const agent=document.querySelector('#ink-mobile-agent[open]');
    if(agent&&locked(agent)) return false;
    agent?.close();
    const popup=document.querySelector('#popup');
    if(popup&&!popup.hidden)window.InkstoneMobile?.back?.();
    const settings=document.querySelector('#modal');
    if(settings?.open)settings.requestClose?.();
    const dialog=node('dialog');
    dialog.id='ink-mobile-chat';
    dialog.classList.add('ink-ai-workbench');
    dialog.setAttribute('aria-labelledby','ink-mobile-chat-title');
    const title=node('h2');title.id='ink-mobile-chat-title';
    const close=node('button');close.type='button';close.onclick=()=>dialog.close();
    const form=node('form');form.autocomplete='off';
    const progress=node('p','正在读取模型配置…','ink-ai-status');progress.setAttribute('role','status');
    const question=node('textarea');question.id='ink-mobile-question';question.rows=3;question.maxLength=8000;question.required=true;
    question.placeholder='输入问题，或添加引用…';question.setAttribute('aria-label','问题');
    const send=node('button','发送','primary');send.type='submit';send.disabled=true;sendButton(send);
    const syncSendState=()=>{send.disabled=busy||!profile||!question.value.trim();};
    question.addEventListener('input',syncSendState);
    const answer=node('p','','mobile-chat-answer');answer.setAttribute('aria-live','polite');answer.hidden=true;
    const scroll=node('div','','ink-ai-scroll');
    const welcome=emptyState('直接提问，或添加笔记与附件。');
    scroll.append(welcome,answer);
    let generation=0,profile=null,busy=false;
    const settingsAction=()=>{dialog.close();modelSettings();};
    const modelNotice=modelBanner(settingsAction,()=>void loadProfile());
    const heading=header(title,close,dialog,'chat',()=>{
      generation++;busy=false;question.value='';syncSendState();references.clear();welcome.hidden=false;
      answer.textContent='';answer.hidden=true;progress.textContent='';closePanels(dialog);
    },row=>{welcome.hidden=true;answer.textContent=row.answer;answer.hidden=false;},settingsAction);
    const mode=modes(false);mode.work.dataset.inkMobileOpenAgent='';
    mode.work.onclick=e=>window.InkstoneMobileAgent?.open(e,{selectedText:cited});
    const bottom=node('div','','ink-ai-composer'), controls=node('div','','ink-ai-controls');
    const model=button('模型服务','model'), quote=button('添加引用','add');
    model.onclick=e=>{if(e.isTrusted)settingsAction();};
    const picked=node('div','','ink-ai-chips');
    controls.append(model);const effort=reasoning(controls,bottom,dialog);controls.append(quote);templates(controls,bottom,dialog,question);
    controls.append(send);bottom.append(picked,question,controls);
    const references=window.InkstoneAiReferences.mount({dialog,button:quote,chips:picked,composer:bottom,editor:question,isBusy:()=>busy,selectedText:cited});
    form.append(bottom);
    dialog.append(heading,modelNotice.banner,mode.bar,scroll,progress,form);
    dialog.addEventListener('close',()=>{generation++;dialog.remove();},{once:true});
    dialog.addEventListener('cancel',e=>{
      if(window.InkstoneAiReferences.back(dialog)){e.preventDefault();return;}
      if(dialog.querySelector('.ink-ai-pop:not([hidden])')){e.preventDefault();closePanels(dialog);}
    });
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(!e.isTrusted||send.disabled||!profile||!question.value.trim())return;
      const own=++generation,task=question.value,scope=references.getReferences(),binding=profile;
      busy=true;references.paint();send.disabled=true;answer.hidden=true;welcome.hidden=true;progress.textContent='正在请求模型…';closePanels(dialog);
      try{
        const {reference,images,partial}=await window.InkstoneAiReferences.prepareChat(scope,task);
        if(!dialog.open||generation!==own)return;
        const got=await request('askAi',{prompt:task,reference,...binding,...(images.length?{images}:{}),...effort()});
        if(!dialog.open||generation!==own)return;
        if(typeof got?.text!=='string')throw Error('模型未返回文字结果。');
        progress.textContent=partial?'已回复 · 只使用了检索到的部分引用内容':'已收到回复。';answer.textContent=got.text;answer.hidden=false;record('chat',task,got.text);
      }catch(err){if(dialog.open&&generation===own)progress.textContent=err.message;}
      finally{if(dialog.open&&generation===own){busy=false;references.paint();syncSendState();}}
    });
    document.body.append(dialog);dialog.showModal();
    let checking=false;
    async function loadProfile(){
      if(checking||!dialog.open)return;
      checking=true;modelNotice.set('loading');progress.textContent='正在读取模型配置…';
      try{
        const settings=await request('getAiSettings');
        if(!dialog.open)return;
        if(!settings||typeof settings.endpoint!=='string'||typeof settings.model!=='string')throw Error();
        let destination;
        try{destination=new URL(settings.endpoint);}catch{}
        profile=destination?.protocol==='https:'&&settings.model.trim()
          ? Object.freeze({expectedEndpoint:settings.endpoint,expectedModel:settings.model}) : null;
        progress.textContent='';modelNotice.set(profile?'ready':'missing');
      }catch{
        if(dialog.open){progress.textContent='暂时无法读取安卓模型配置。可以重试，或返回确认配置。';modelNotice.set('error');}
      }finally{checking=false;if(dialog.open)syncSendState();}
    }
    void loadProfile();
    return true;
  }
  Object.defineProperty(window,'InkstoneAiWorkbench',{value:Object.freeze({node,icon,button,header,emptyState,modelBanner,modes,panel,closePanels,templates,reasoning,sendButton,modelSettings,record,references:options=>window.InkstoneAiReferences.mount(options)})});
  window.addEventListener('click',event=>{
    if(!bridgeReady)return;
    const trigger=event.target.closest?.('[data-act=ai],[data-mobile-v3-ai-chat],[data-mobile-open-chat]');
    if(!trigger||!openChat())return;
    event.preventDefault();event.stopImmediatePropagation();
  },true);
  Object.defineProperty(window,'InkstoneNet',{value:Object.freeze({request,openChat,available:bridgeReady})});
})();
