// SPDX-License-Identifier: GPL-3.0-only
// UI only. All account, capability, authorization and data operations stay in their native handlers.
const InkSyncUI29=(()=>{
'use strict';
const el=(t,c='',v='')=>{const n=document.createElement(t);if(c)n.className=c;if(v)n.textContent=v;return n};
const button=(v,fn,c='')=>{const b=el('button','s29-button '+c,v);b.type='button';b.onclick=e=>{if(e.isTrusted)fn()};return b};
const text=(e,v)=>{if(e&&e.textContent!==v)e.textContent=v};
const fieldLabel=(node,v)=>{const l=node?.closest('label');if(l?.firstChild?.nodeType===3&&l.firstChild.nodeValue!==v)l.firstChild.nodeValue=v};
const fold=(v,c='')=>{const d=el('details','s29-fold '+c);d.append(el('summary','',v));return d};
const slim=(v,n=48)=>Array.from(v).slice(0,n).join('');
function favorites(f,x,nickname){
 if(!f)return;const body=f.querySelector(':scope>div'),sel=body?.querySelector('select'),name=body?.querySelector('input'),ta=body?.querySelector('textarea');if(!body||!sel||!name||!ta)return;
 const bs=[...body.querySelectorAll('button')],save=bs.find(b=>b.textContent==='另存为新配置'),load=bs.find(b=>b.textContent==='载入配置'),del=bs.find(b=>b.textContent==='移除此配置'),ex=bs.find(b=>b.textContent.startsWith('导出非敏感')),im=bs.find(b=>b.textContent==='预填导入配置');if(![save,load,del,ex,im].every(Boolean))return;
 text(f.querySelector('summary'),'连接收藏与导入');f.classList.add('s29-favorites');body.classList.add('s29-favbody');
 const h=el('div','s29-fieldrow'),actions=el('div','s29-tools'),add=fold('收藏当前位置','s29-subfold'),saveRow=el('div','s29-group'),exchange=fold('跨设备传递位置','s29-subfold'),exchangeRow=el('div','s29-tools'),lab=el('label','s29-fieldlabel','名称（可选）'),hint=el('p','s29-caption','只复制服务类型、公开主机和库编号，不含账号、密码、密钥或目录。');
 const id='s29-fn-'+Math.random().toString(36).slice(2,10);name.id=id;lab.htmlFor=id;name.placeholder='留空将使用服务名称';ta.rows=3;ta.spellcheck=false;ta.placeholder='在此粘贴另一台设备导出的位置文本';ta.setAttribute('aria-label','跨设备连接位置');
 for(const node of [sel,name,ta])node.removeAttribute('style');text(load,'使用');text(del,'移除');text(save,'收藏');text(ex,'生成位置文本');text(im,'填入此页');
 // The existing saved-profile validator still checks uniqueness and length. Derive only from a fixed provider label,
 // never from a URL / username, and only when explicitly saving with no name.
 save.addEventListener('click',e=>{if(!e.isTrusted||name.value.trim())return;const base=slim(nickname()+' 同步',35),used=new Set(Array.from(sel.options,o=>o.text));let v=base;for(let k=2;used.has(v);k++)v=base+' '+k;name.value=v},true);
 h.append(sel,actions);actions.append(load,del);saveRow.append(name,save);add.append(lab,saveRow);exchangeRow.append(ex,im);exchange.append(hint,ta,exchangeRow);body.replaceChildren(h,add,exchange);
 const update=()=>{load.disabled=del.disabled=!sel.value};sel.addEventListener('change',update);const watch=new MutationObserver(update);watch.observe(sel,{childList:true});update();
 exchange.addEventListener('toggle',()=>{if(!exchange.open)ta.value=''});
 return ()=>{watch.disconnect();ta.value=''}
}
function board(x,create){
 const b=create(x),{box,settings,select,connect,endpoint,pass,user,vault,active,session}=x;box.classList.add('s29');
 const prof=settings.querySelector('.s28-profile'),adv=settings.querySelector('.s28-advanced'),pick=settings.querySelector('.s27-provider')||select.closest('label'),oldHeading=settings.querySelector(':scope>.s28-title');if(oldHeading)oldHeading.hidden=true;
 select.closest('label').classList.add('s29-provider-label');
 const provider=()=>x.providers28?.[select.value]||select.selectedOptions[0]?.textContent||'同步服务';
 const destroyFav=favorites(prof,x,provider),actions=[...connect.querySelectorAll('button')],newBtn=actions.find(z=>z.textContent==='新建独立库'),joinBtn=actions.find(z=>z.textContent==='加入已有库'),viewBtn=actions.find(z=>z.textContent.includes('只读核对'));if(!pick||!newBtn||!joinBtn||!viewBtn)return b;
 const section=el('div','s29-welcome'),k=el('div','s29-eyebrow','连接向导'),title=el('h3','s29-head'),sub=el('p','s29-copy'),count=el('span','s29-counter'),headrow=el('div','s29-headrow');headrow.append(title,count);section.append(k,headrow,sub);
 const steps=el('div','s29-steps');steps.setAttribute('aria-label','连接步骤');const stepLabels=['选择服务','填写连接','开始同步'];const stepSpans=stepLabels.map((t,i)=>{const a=el('span','',t);a.prepend(el('i','',String(i+1)));steps.append(a);return a});section.append(steps);
 const presets=el('div','s29-presets'),presetTitle=el('span','s29-label','WebDAV 服务'),choices=el('div','s29-chips');presets.append(presetTitle,choices);const presetBtns=[];
 let step=1,inf=false,intent='create',autoInferred=false;const guide=el('div','s29-guide'),guideTitle=el('b'),guideText=el('p');guide.append(guideTitle,guideText);
 const backing=el('div','s29-connect-mode'),modes=el('div','s29-segments'),reason=el('p','s29-hint');modes.setAttribute('role','group');modes.setAttribute('aria-label','连接目标');const newMode=button('第一次同步',()=>setIntent('create')),oldMode=button('已有同步库',()=>setIntent('join'));modes.append(newMode,oldMode);backing.append(modes,reason);
 const issue=el('p','s29-issue');issue.setAttribute('role','alert');issue.hidden=true;const nav=el('div','s29-nav'),next=button('下一步',()=>{if(step===2&&!valid())return;show(Math.min(3,step+1),true)},'s29-next'),back=button('上一步',()=>show(Math.max(1,step-1),true));nav.append(back,next);
 // Keep actual inputs and click targets (including WebDAV capability testing) rather than mirroring values.
 const place=n=>{if(n)n.classList.add('s29-keep')};for(const n of [pick,select.closest('label'),connect,prof,section,presets,guide,nav,issue,backing])place(n);
 section.classList.add('s29-keep');settings.prepend(section);pick.after(presets,guide);connect.before(backing,issue);connect.after(nav);if(prof)settings.append(prof);const idLabel=vault.closest('label'),anchor=document.createComment('library-id-home');idLabel.before(anchor);
 const fail=(v,node)=>{issue.textContent=v;issue.hidden=false;node?.setAttribute('aria-invalid','true');node?.focus();issue.scrollIntoView({block:'nearest'});return false};const clear=()=>{issue.hidden=true;issue.textContent='';for(const n of [vault,endpoint])n.removeAttribute('aria-invalid')};
 const baseHints=[endpoint,user,pass].map(n=>n.placeholder);
 const isWebdav=()=>select.value==='webdav';const official=h=>/^(?:[a-z0-9-]+\.)+(?:infini-cloud\.net|teracloud\.jp)$/i.test(h);
 function valid(){clear();const v=endpoint.value.trim();if(!v)return fail(['folder','saf'].includes(select.value)?'请先选择一个专用同步目录。':'请先填写同步位置。',endpoint);
 if(isWebdav()){let u;try{u=new URL(v)}catch{return fail('请输入完整的 HTTPS 目录地址。',endpoint)}if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search)return fail('请填写 HTTPS 目录地址，不要附带登录信息或查询参数。',endpoint);
 if((inf||official(u.hostname))&&!official(u.hostname))return fail('这不是 InfiniCLOUD 主机。若使用其他服务，请返回选择「其他 WebDAV」。',endpoint);
 if((inf||official(u.hostname))&&(!/^\/dav\/.+/.test(u.pathname)||/\.json\/?$/i.test(u.pathname)))return fail('请使用 My Page 的 /dav/ 地址加专用子目录，不要填 /v2/dav/ 或 .json 文件。',endpoint);}
 return true}
 const setPreset=val=>{inf=val;autoInferred=false;clear();paintPreset()};for(const [v,label] of [[false,'其他 WebDAV'],[true,'InfiniCLOUD']]){const a=button(label,()=>setPreset(v),'s29-chip');choices.append(a);presetBtns.push(a)}
 function paintPreset(){const dav=isWebdav(),hasSaved=!!settings.querySelector('[data-ink29-uses-saved="true"]')||[user,pass].some(n=>n.placeholder.startsWith('使用本机已记住'));if(!dav){const byType={s3:['https://存储服务/专用桶','Access Key ID','Secret Access Key'],sftp:['sftp://主机/专用目录','SFTP 用户名','SFTP 密码'],hub:['https://你的砚记同步服务','','此设备的访问令牌'],github:['https://github.com/用户/私有仓库','','仅此仓库的访问令牌'],gitea:['https://主机/用户/私有仓库','','仅此仓库的访问令牌'],forgejo:['https://主机/用户/私有仓库','','仅此仓库的访问令牌'],onedrive:['例如 inkstone-sync','OAuth 客户端编号',''],googledrive:['例如 inkstone-sync','OAuth 客户端编号',''],dropbox:['例如 inkstone-sync','OAuth 客户端编号','']};const ph=byType[select.value]||baseHints;[endpoint,user,pass].forEach((n,i)=>{if(!i||!hasSaved)n.placeholder=ph[i]||''});}presets.hidden=!dav||step!==1;guide.hidden=!dav||step!==2;for(let i=0;i<2;i++)presetBtns[i].setAttribute('aria-pressed',String(i===Number(inf)));if(dav){fieldLabel(endpoint,inf?'WebDAV 专用目录地址':'WebDAV 目录地址');fieldLabel(user,inf?'Connection ID':'用户名');fieldLabel(pass,inf?'Apps Password':'密码或应用密码');endpoint.placeholder=inf?'https://服务器.infini-cloud.net/dav/InkstoneSync/':'https://服务器/笔记同步目录/';if(!hasSaved){user.placeholder=inf?'My Page 显示的 Connection ID':'服务提供的用户名';pass.placeholder=inf?'My Page 生成的应用密码':'输入服务密码或应用密码';}text(guideTitle,inf?'InfiniCLOUD · Apps Connection':'使用独立目录');text(guideText,inf?'在 My Page 开启 Apps Connection，复制 WebDAV Connection URL，再加上专用子目录，例如 InkstoneSync/。':'填写同步目录，不要使用备份目录、网盘分享链接或单个文件。')}}
 function setIntent(v){intent=v;newMode.setAttribute('aria-pressed',String(v==='create'));oldMode.setAttribute('aria-pressed',String(v==='join'));reason.textContent=v==='create'?'选择空目录，在这里建立同步库。其他设备稍后加入。':'填写另一端的库编号。先核对本机和远端项目，再决定是否双向同步。';newBtn.classList.toggle('s29-off',v!=='create');joinBtn.classList.toggle('s29-off',v!=='join');newBtn.classList.toggle('s29-primary',v==='create');joinBtn.classList.toggle('s29-primary',v==='join');viewBtn.classList.toggle('s29-off',v!=='join');viewBtn.setAttribute('title','只读查看，不向远端写入');if(step===3&&intent==='join'){idLabel.classList.add('s29-join-id','s29-keep');backing.after(idLabel)}else{anchor.after(idLabel);idLabel.classList.remove('s29-join-id','s29-keep')} }
 function show(i,focus=false){step=i;settings.dataset.s29Step=String(i);clear();text(title,['选择同步服务','填写连接信息','核对并开始同步'][i-1]);text(sub,[ '选两台设备都能访问的位置，笔记仍保存在本机。','账户只用于当前服务。请勿填写分享链接。','先选择你在这台设备上要做的事。'][i-1]);text(count,i+' / 3');stepSpans.forEach((v,k)=>{v.classList.toggle('s29-done',k<i-1);if(k===i-1)v.setAttribute('aria-current','step');else v.removeAttribute('aria-current')});pick.classList.toggle('s29-off',i!==1);if(pick!==select.closest('label'))select.closest('label').classList.toggle('s29-off',i!==1);backing.hidden=i!==3;connect.classList.toggle('s29-off',i!==3);back.hidden=i===1;next.hidden=i===3;text(next,i===1?'下一步：填写连接':'下一步：核对');setIntent(intent);paintPreset();if(focus){title.tabIndex=-1;title.focus({preventScroll:true});section.scrollIntoView({block:'nearest'})}}
 nav.classList.add('s29-keep');settings.addEventListener('input',e=>{if(e.target===endpoint||e.target===vault)clear()});select.addEventListener('change',()=>{inf=false;autoInferred=false;paintPreset()});endpoint.addEventListener('blur',()=>{if(isWebdav()&&!inf&&!autoInferred)try{if(official(new URL(endpoint.value).hostname)){inf=true;autoInferred=true;paintPreset()}}catch{}});
 const validateAction=e=>{const t=e.target.closest('button');if(!t||!e.isTrusted)return;if(t!==joinBtn&&t!==newBtn&&t!==viewBtn)return;if(!valid()){e.stopImmediatePropagation();show(2,true);valid();return}if(t!==newBtn&&!vault.value.trim()){e.stopImmediatePropagation();fail('请填写另一台设备显示的库编号。',vault)}};connect.addEventListener('click',validateAction,true);
 // Favorites live outside the stepped form flow, so loading one must never leave stale provider labels or identity hints.
 let pendingLoad=false,loadWatch=null;
 if(prof){prof.addEventListener('click',e=>{if(e.isTrusted)pendingLoad=['使用','填入此页'].includes(e.target.closest('button')?.textContent)},true);
 loadWatch=new MutationObserver(()=>{if(!pendingLoad||!box.isConnected)return;const msg=x.message?.textContent||'';if(!/^(已填入连接位置|已预填公开配置)/.test(msg)){pendingLoad=false;return}pendingLoad=false;inf=false;autoInferred=false;if(isWebdav())try{inf=official(new URL(endpoint.value).hostname)}catch{};show(2,true);setIntent(vault.value.trim()?'join':'create')});if(x.message)loadWatch.observe(x.message,{childList:true})}
 box.addEventListener('click',e=>{if(e.isTrusted&&e.target.closest('.s28-pair-guide button')?.textContent==='配置同步位置')show(1)},true);
 let touched29=false;for(const mode of ['pointerdown','keydown','click','input'])settings.addEventListener(mode,e=>{if(e.isTrusted)touched29=true},{capture:true});
 const localSlot29=x.api.vault();settings.addEventListener('ink29-draft-loaded',event=>{const r=event.detail;if(!r||r.local!==localSlot29||x.api.vault()!==localSlot29||r.provider!==select.value||r.endpoint!==endpoint.value||(r.vault||'')!==vault.value||(r.region||'')!==(x.region?.value||'')||(r.prefix||'')!==(x.prefix?.value||''))return;if(!box.isConnected||x.active()!==0||session()||touched29||step!==1||!settings.querySelector('[data-ink29-uses-saved="true"]'))return;
  if(isWebdav())try{inf=official(new URL(endpoint.value).hostname)}catch{};show(2,false);
 });
 const destination=el('header','s29-destination');destination.append(el('strong','','备份或迁移位置'),el('p','s29-caption','请选择与当前同步库分开的新目录。不会清空原位置。'));settings.prepend(destination);
 const previous=b.sync,dispose=b.dispose;let wasConnected=false;show(1);b.sync=i=>{previous(i);const live=!!session();settings.classList.toggle('s29-connected',live);if(live){issue.hidden=true;destination.hidden=false;if(idLabel.classList.contains('s29-join-id')){anchor.after(idLabel);idLabel.classList.remove('s29-join-id','s29-keep')}}else{destination.hidden=true;if(wasConnected)show(1)}wasConnected=live};destination.hidden=true;b.dispose=()=>{loadWatch?.disconnect();destroyFav?.();dispose()};return b;
}
return Object.freeze({board});
})();
