// SPDX-License-Identifier: GPL-3.0-only
// References are held in memory per workbench. Opening or choosing a
// reference never sends note contents to a model.
(()=>{
  'use strict';
  const node=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;};
  const button=(label,cls='')=>{const n=node('button',label,cls);n.type='button';return n;};
  const core=()=>window.InkstoneMobileAgentCore, backs=new WeakMap();
  const iconPaths={
    file:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h8',
    folder:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    book:'M12 7v14 M12 7C10 4 6 4 3 5v14c3-1 7-1 9 2 2-3 6-3 9-2V5c-3-1-7-1-9 2',
    attachment:'M20 12.5l-7.7 7.7a4.7 4.7 0 0 1-6.7-6.7l9-9a3.1 3.1 0 0 1 4.4 4.4l-9 9a1.55 1.55 0 0 1-2.2-2.2l8-8',
    upload:'M12 16V4 M7 9l5-5 5 5 M4 16v4h16v-4'
  };
  function glyph(name){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.classList.add('ink-ai-ref-glyph');
    path.setAttribute('d',iconPaths[name]);svg.append(path);return svg;
  }
  function rows(q){
    const c=core();
    if(c?.inventoryAll)return c.inventoryAll(q);
    const found=[],seen=new Set();
    for(let offset=0;c?.inventory;offset+=150){
      const page=c.inventory(q,{offset,limit:150}),unique=page.filter(n=>!seen.has(n.id));
      for(const n of unique){seen.add(n.id);found.push(n);}
      if(page.length<150||!unique.length)break;
    }
    return found;
  }
  const cuts=s=>String(s??'').normalize('NFKC').toLocaleLowerCase();
  const folderContains=(parent,actual)=>actual===parent||actual.startsWith(parent+'/');
  function getFolderNames(notes){
    const names=new Set(core()?.folderInventory?.()??[]);
    for(const n of notes){
      const parts=String(n.folder||'').split('/').filter(Boolean);
      for(let i=1;i<=parts.length;i++)names.add(parts.slice(0,i).join('/'));
    }
    return [...names].filter(Boolean).sort((a,b)=>a.localeCompare(b,'zh-Hans'));
  }
  const getRows=(notes,result)=>{
    const scoped=new Set(result.noteIds);
    return notes.filter(n=>result.wholeVault||scoped.has(n.id)||result.folderKeys.some(k=>folderContains(k,n.folder||'')));
  };
  function attachmentResult(got){
    if(!got?.ok||typeof got.name!=='string'||(!got.text?.trim()&&!got.dataUrl))
      throw Error(got?.message||'未能提取可读取内容。');
    if(got.dataUrl&&(typeof got.dataUrl!=='string'||!/^data:image\/(?:png|jpeg|webp);base64,[\w+/]+={0,2}$/.test(got.dataUrl)||got.dataUrl.length>1_400_000))
      throw Error('图片过大或格式不受支持。');
    return {name:[...got.name].slice(0,120).join(''),text:typeof got.text==='string'?got.text.slice(0,3800):'',
      ...(got.dataUrl?{dataUrl:got.dataUrl}:{}),incomplete:!!got.incomplete||typeof got.text==='string'&&got.text.length>3800};
  }
  async function textFileFallback(file){
    if(!/\.(?:txt|md|markdown|csv|tsv)$/i.test(file.name))
      throw Error('当前环境不能解析此附件类型。');
    if(!file.size||file.size>2*1024*1024)throw Error('请选择 2 MB 以内的文本文件。');
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    return {ok:true,name:file.name,text};
  }
  function mount({dialog,button:trigger,chips,composer,editor,isBusy=()=>false,selectedText=''}){
    if(!dialog||!trigger||!chips||!composer||!editor)throw Error('缺少工作台引用控件。');
    let view='',vault=false,pastedText='',pending=false,bubbleTimer,work=0;
    const notes=new Map(),folders=new Set(),attachments=new Map();
    const shade=node('div','','ink-ai-pop ink-ai-ref-shade');
    const sheet=node('section','','ink-ai-ref-sheet');
    sheet.setAttribute('role','region');sheet.setAttribute('aria-label','添加引用');
    const handle=node('div','','ink-ai-ref-handle');handle.setAttribute('aria-hidden','true');
    const header=node('div','','ink-ai-ref-head ink-ai-ref-navigation'),title=node('h3','添加引用');
    title.tabIndex=-1;header.append(title);
    const focusTitle=()=> (title.querySelector('button')||title).focus({preventScroll:true});
    const body=node('div','','ink-ai-ref-body');
    sheet.append(handle,header,body);shade.append(sheet);dialog.append(shade);
    const close=(focus=false)=>{
      shade.hidden=true;trigger.setAttribute('aria-expanded','false');
      if(focus)trigger.focus({preventScroll:true});
    };
    function alertBubble(anchor,message){
      clearTimeout(bubbleTimer);
      const old=sheet.querySelector('.ink-ai-ref-bubble');old?.remove();
      const tip=node('div',String(message).slice(0,145),'ink-ai-ref-bubble');tip.setAttribute('role','status');
      anchor.append(tip);bubbleTimer=setTimeout(()=>tip.remove(),2500);
    }
    const snapshot=()=>Object.freeze({noteIds:[...notes.keys()],folderKeys:[...folders],wholeVault:vault,
      attachments:[...attachments.values()].map(a=>({...a})),pastedText});
    function paint(){
      chips.replaceChildren();
      const entries=[
        ...Array.from(notes,([id,row])=>[row.title||'无标题','file',()=>notes.delete(id)]),
        ...Array.from(folders,f=>['文件夹 · '+f,'folder',()=>folders.delete(f)]),
        ...(vault?[['笔记库','book',()=>vault=false]]:[]),
        ...Array.from(attachments,([id,a])=>[a.name,'attachment',()=>attachments.delete(id)]),
        ...(pastedText?[['选文 · '+pastedText.length+' 字','file',()=>pastedText='']]:[])
      ];
      for(const [label,kind,remove] of entries){
        const b=button('','ink-ai-chip'),x=node('span','','ink-ai-chip-delete');x.setAttribute('aria-hidden','true');
        const concise=kind==='folder'?label.slice('文件夹 · '.length):label;
        b.append(glyph(kind),node('span',concise,'ink-ai-chip-label'),x);
        b.setAttribute('aria-label','移除引用 '+label);b.title=label;b.disabled=isBusy();
        b.onclick=e=>{if(e.isTrusted&&!isBusy()){remove();paint();if(!shade.hidden)render(view);}};
        chips.append(b);
      }
    }
    function doneChange(){paint();}
    function siteValue(raw){
      let u;try{u=new URL(raw.trim());}catch{throw Error('请输入完整的 HTTPS 网页链接。');}
      if(u.protocol!=='https:'||u.username||u.password)throw Error('只接受不含账号密码的 HTTPS 网页链接。');
      return u.href;
    }
    function renderAttachment(){
      if(selectedText){
        const use=button('添加打开前的选文','ink-ai-ref-optional');
        use.onclick=e=>{if(e.isTrusted&&!isBusy()){pastedText=selectedText;doneChange();close();}};
        body.append(use);
      }
      const area=node('div','','ink-ai-ref-attachment'),files=node('input');files.type='file';files.hidden=true;
      files.accept='.docx,.pdf,.png,.jpg,.jpeg,.webp,.html,.htm,.txt,.md,.markdown,.csv,.tsv,.xlsx';files.multiple=true;
      const upload=button('','ink-ai-ref-upload'),wrap=node('div','','ink-ai-ref-web');
      const uploadText=node('span','选择本机文件','ink-ai-ref-upload-title');
      upload.setAttribute('aria-label','选择本机文件');
      upload.append(glyph('upload'),uploadText,node('small','Word / 图片 / PDF / HTML / TXT / MD','ink-ai-ref-formats'));
      const label=node('label','网页链接'),row=node('div','','ink-ai-ref-web-row'),url=node('input'),read=button('读取','ink-ai-ref-read');
      const id=(dialog.id||'ink-workbench')+'-reference-url';url.id=id;label.htmlFor=id;
      url.type='url';url.inputMode='url';url.placeholder='https://';url.maxLength=2048;
      url.addEventListener('input',()=>sheet.querySelector('.ink-ai-ref-bubble')?.remove());
      const sendUrl=async e=>{
        if(!e.isTrusted||isBusy()||pending)return;
        if(attachments.size>=4){alertBubble(wrap,'本轮最多 4 份附件或网页。');return;}
        const ticket=work;
        try{
          const address=siteValue(url.value);pending=true;read.disabled=true;read.textContent='读取中';
          if(!window.MobileAiReference?.readUrl)throw Error('当前环境不能读取网页。');
          const result=attachmentResult(await window.MobileAiReference.readUrl(window.InkstoneNet.request,address));
          if(ticket!==work||!dialog.open)return;
          attachments.set('url:'+address,result);url.value='';doneChange();
          if(wrap.isConnected)alertBubble(wrap,'已添加网页引用。');
        }catch(err){if(ticket===work&&wrap.isConnected)alertBubble(wrap,err?.message||'网页读取失败。');}
        finally{if(ticket===work){pending=false;read.disabled=false;read.textContent='读取';}}
      };
      read.onclick=sendUrl;url.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void sendUrl(e);}});
      row.append(url,read);wrap.append(label,row);area.append(files,upload,wrap);body.append(area);
      upload.onclick=e=>{if(e.isTrusted&&!isBusy()&&!pending)files.click();};
      files.onchange=async e=>{
        if(!e.isTrusted||isBusy()||pending)return;
        const all=Array.from(files.files||[]);files.value='';
        if(!all.length)return;
        if(attachments.size+all.length>4){alertBubble(wrap,'本轮最多 4 份附件或网页。');return;}
        const ticket=work;pending=true;upload.disabled=true;uploadText.textContent='正在读取…';
        let misses=[];
        try{
          for(const f of all){
            try{
              const got=attachmentResult(await (window.MobileAiReference?.extract?.(f)??textFileFallback(f)));
              if(ticket!==work||!dialog.open)return;
              const key='file:'+f.name+':'+f.size+':'+f.lastModified;
              if(got.dataUrl&&!attachments.get(key)?.dataUrl&&[...attachments.values()].filter(a=>a.dataUrl).length>=2)
                throw Error('本轮最多引用两张图片。');
              attachments.set(key,got);
            }catch(err){misses.push(f.name+'：'+(err?.message||'未能读取'));}
          }
          if(ticket===work&&dialog.open){doneChange();if(misses.length&&wrap.isConnected)alertBubble(wrap,misses.join('；'));}
        }finally{if(ticket===work){pending=false;upload.disabled=false;uploadText.textContent='选择本机文件';}}
      };
    }
    function chooseRow(label,sub,checked,change){
      const line=node('label','','ink-ai-ref-choice'),check=node('input'),copy=node('span',label,'ink-ai-ref-label');
      check.type='checkbox';check.checked=checked;check.disabled=isBusy();line.append(check,copy);
      if(sub){const small=node('small',sub,'ink-ai-ref-folder');small.title=sub;line.append(small);}
      check.onchange=e=>{if(e.isTrusted&&!isBusy()){change(check.checked);doneChange();}};
      return line;
    }
    function renderPicker(which){
      const search=node('input'),results=node('div','','ink-ai-ref-choices');
      search.type='search';search.maxLength=140;search.placeholder=which==='notes'?'搜索笔记…':'搜索文件夹…';
      search.setAttribute('aria-label',search.placeholder);
      body.append(search,results);
      function searchAndPaint(){
        const all=rows(which==='notes'?search.value:'');
        results.replaceChildren();
        const query=cuts(search.value.trim()),items=which==='notes'?all:getFolderNames(all).filter(n=>!query||cuts(n).includes(query));
        let offset=0;
        const showMore=button('显示更多','ink-ai-ref-optional');
        function paintChunk(){
          showMore.remove();
          for(const value of items.slice(offset,offset+100)){
            if(which==='notes'){
              const n=value;results.append(chooseRow(n.title||'无标题',n.folder||'未归类',notes.has(n.id),checked=>checked?notes.set(n.id,n):notes.delete(n.id)));
            }else{
              const name=value;results.append(chooseRow(name,'',folders.has(name),checked=>checked?folders.add(name):folders.delete(name)));
            }
          }
          offset+=100;
          if(offset<items.length)results.append(showMore);
        }
        showMore.onclick=e=>{if(e.isTrusted)paintChunk();};paintChunk();
        if(!results.childElementCount)results.append(node('p','没有匹配的'+(which==='notes'?'笔记':'文件夹'),'ink-ai-ref-empty'));
      }
      search.oninput=searchAndPaint;searchAndPaint();
    }
    function render(which){
      view=which;sheet.dataset.view=which||'main';body.replaceChildren();body.scrollTop=0;
      const name=({files:'附件',notes:'笔记',folders:'文件夹'})[which];
      if(name){
        const current=button(name,'ink-ai-ref-current-title');
        current.setAttribute('aria-label',name+'，返回添加引用列表');
        current.onclick=e=>{if(e.isTrusted)showRoot();};title.replaceChildren(current);
      }else title.textContent='添加引用';
      if(which==='files'){renderAttachment();return;}
      if(which){renderPicker(which);return;}
      for(const [key,label,kind] of [['files','附件','attachment'],['notes','笔记','file'],['folders','文件夹','folder'],['vault','笔记库','book']]){
        if(key==='vault'){
          const row=node('label','','ink-ai-ref-main ink-ai-ref-vault'),check=node('input');
          check.type='checkbox';check.checked=vault;check.disabled=isBusy();
          row.append(glyph(kind),node('span',label,'ink-ai-ref-main-label'),check);
          check.onchange=e=>{if(e.isTrusted&&!isBusy()){vault=check.checked;doneChange();}else check.checked=vault;};
          body.append(row);continue;
        }
        const b=button('','ink-ai-ref-main'),indicator=node('span','›','ink-ai-ref-arrow');
        indicator.setAttribute('aria-hidden','true');b.append(glyph(kind),node('span',label,'ink-ai-ref-main-label'),indicator);
        b.onclick=e=>{if(e.isTrusted&&!isBusy()){render(key);focusTitle();}};
        body.append(b);
      }
    }
    window.InkstoneAiWorkbench.panel(trigger,shade,dialog);
    const toggle=trigger.onclick;trigger.onclick=e=>{if(!e.isTrusted||isBusy())return;if(shade.hidden)render('');toggle(e);if(!shade.hidden)focusTitle();};
    shade.onclick=e=>{if(e.isTrusted&&e.target===shade)close(true);};
    const showRoot=()=>{render('');focusTitle();};
    backs.set(dialog,()=>{
      if(shade.hidden)return false;
      if(view)showRoot();
      else close(true);
      return true;
    });
    let drag;
    handle.addEventListener('pointerdown',e=>{if(e.isPrimary){drag=e.clientY;handle.setPointerCapture(e.pointerId);}});
    handle.addEventListener('pointerup',e=>{if(drag!==undefined&&e.clientY-drag>34)close(true);drag=undefined;});
    handle.addEventListener('pointercancel',()=>{drag=undefined;});
    dialog.addEventListener('close',()=>{work++;clearTimeout(bubbleTimer);},{once:true});
    return Object.freeze({getReferences:snapshot,paint,clear(){work++;clearTimeout(bubbleTimer);pending=false;notes.clear();folders.clear();attachments.clear();vault=false;pastedText='';paint();close();}});
  }
  const requestTerms=prompt=>{
    const text=cuts(prompt).slice(0,240),tokens=(text.match(/[a-z\d]+|[\p{Script=Han}]{2,}/gu)||[]).flatMap(s=>/\p{Script=Han}/u.test(s)?Array.from({length:s.length-1},(_,i)=>s.slice(i,i+2)):[s]);
    return Array.from(new Set(tokens)).slice(0,36);
  };
  // Chat is a single model invocation. Keep the reference payload bounded
  // and explicit about what it did not contain. Agent uses paginated tools.
  async function prepareChat(result,prompt){
    const available=rows(''),availableIds=new Set(available.map(n=>n.id));
    if(result.noteIds.some(id=>!availableIds.has(id)))throw Error('有引用笔记已经移除，请取消该引用后重试。');
    const candidates=getRows(available,result),terms=requestTerms(prompt),explicit=new Set(result.noteIds);
    const ranked=candidates.map(n=>({n,score:(explicit.has(n.id)?2:0)+terms.reduce((acc,w)=>acc+(cuts(n.title+' '+n.folder).includes(w)?1:0),0)})).sort((a,b)=>b.score-a.score);
    let budget=8500;
    const attachments=[];
    for(const a of result.attachments){const text=a.text.slice(0,Math.min(1350,budget));attachments.push({name:a.name,text,incomplete:a.incomplete||text.length<a.text.length||undefined});budget-=text.length;}
    const excerpt=result.pastedText.slice(0,Math.min(2100,budget));budget-=excerpt.length;
    const noteMaterials=[];
    for(const {n} of ranked.slice(0,12)){
      if(budget<450)break;
      const reader=core()?.launch({ids:[n.id],write:false});
      if(!reader)throw Error('无法读取所选笔记，请重试。');
      try{
        const limit=Math.min(2000,budget-160),got=await reader.invoke('read_note',{id:n.id,limit});
        const text=String(got.text||'').slice(0,limit);
        noteMaterials.push({title:got.title,text,incomplete:got.nextOffset!=null||undefined});budget-=text.length+160;
      }finally{reader.finish();}
    }
    const ref={notes:noteMaterials,attachments,selectedText:excerpt,matchedNotes:candidates.length,providedNotes:noteMaterials.length};
    const reference=noteMaterials.length||attachments.length||excerpt?JSON.stringify(ref):'';
    if(reference.length>10000)throw Error('参考材料中存在过长的标题或转义内容，未发送。');
    return {reference,images:result.attachments.flatMap(a=>a.dataUrl?[a.dataUrl]:[]),partial:noteMaterials.length<candidates.length||noteMaterials.some(n=>n.incomplete)||attachments.some(a=>a.incomplete)||excerpt.length<result.pastedText.length};
  }
  Object.defineProperty(window,'InkstoneAiReferences',{value:Object.freeze({mount,prepareChat,back:dialog=>backs.get(dialog)?.()??false})});
})();
