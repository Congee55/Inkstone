const InkCredentials29=(()=>{
 const providers=new Set(['webdav','s3','hub','sftp','github','gitea','forgejo']),owners=new WeakMap(),planned=new WeakMap();
 const equal=(a,b)=>['Provider','Endpoint','Vault','Prefix','Region'].every(k=>(a[k]||'')===(b[k]||''));
 function bind(x){const {api,settings,select,endpoint,user,pass,key,cert,vault,prefix,region,token}=x;
  const local=api.vault(),row=document.createElement('div'),lab=document.createElement('label'),remember=document.createElement('input'),forget=document.createElement('button'),status=document.createElement('small');row.dataset.ink29CredentialRow='';remember.dataset.ink29Remember='';remember.type='checkbox';remember.checked=true;lab.append(remember,document.createTextNode(' 在本机加密记住连接，首次同步后自动重连'));forget.type='button';forget.dataset.ink29Forget='';forget.textContent='清除此设备已记住的连接';forget.hidden=true;row.append(lab,forget,status);settings.append(row);
  const c={x,local,remember,status,forget,saved:null,serial:0};owners.set(api,c);
  const current=()=>owners.get(api)===c&&api.vault()===local;
  const pref='inkstone-remember-connection29/'+local;
  const opt=v=>{try{if(v)localStorage.removeItem(pref);else localStorage.setItem(pref,'off')}catch{}};
  try{remember.checked=localStorage.getItem(pref)!=='off'}catch{}
  c.tail=Promise.resolve();c.work=task=>(c.tail=c.tail.catch(()=>{}).then(task));
  c.choice=0;c.busy=false;c.stored=false;
  const placeholders=new Map(),defaults=()=>{const inf=select.value==='webdav'&&/\.(?:teracloud\.jp|infini-cloud\.net)(?:[:/]|$)/i.test(endpoint.value);return [inf?'Connection ID':'用户名或 Access Key ID',inf?'Apps Password':'密码或访问密钥','可选的端到端加密密钥']};
  const changedPlaceholder=()=>{const normal=defaults();[user,pass,key].forEach((f,i)=>{if(['使用本机已记住的账号','使用本机已记住的凭据','沿用本机已保存的设置'].includes(f.placeholder))f.placeholder=placeholders.get(f)||normal[i]})};
  const change=()=>{c.serial++;c.saved=null;row.dataset.ink29UsesSaved='false';changedPlaceholder();row.hidden=!providers.has(select.value)};
  [select,endpoint,user,pass,key,cert,vault,prefix,region,token].forEach(a=>{a.addEventListener('input',change);a.addEventListener('change',change)});
  change();let serial=c.serial,touchedBeforeFill=false;
  const firstTouch=e=>{if(e.isTrusted)touchedBeforeFill=true};for(const type of ['pointerdown','keydown','click','input'])settings.addEventListener(type,firstTouch,{capture:true});
  let fill=(v)=>{if(!current()||!v||v.Local!==local||!providers.has(v.Provider)||!v.DraftHandle)return;
    forget.hidden=false;c.stored=true;if(touchedBeforeFill||!remember.checked||c.serial!==serial||x.session()||[endpoint,user,pass,key,vault].some(e=>e.value.trim()))return;
    if(![...select.options].some(o=>o.value===v.Provider))return;select.value=v.Provider;select.dispatchEvent(new Event('change',{bubbles:true}));for(let [f,k]of [[endpoint,'Endpoint'],[prefix,'Prefix'],[region,'Region'],[vault,'Vault']])f.value=v[k]||'';
    c.saved=v;row.dataset.ink29UsesSaved='true';[user,pass,key].forEach(f=>placeholders.set(f,f.placeholder));user.placeholder='使用本机已记住的账号';pass.placeholder='使用本机已记住的凭据';key.placeholder='沿用本机已保存的设置';row.hidden=false;settings.dispatchEvent(new CustomEvent('ink29-draft-loaded',{bubbles:true,detail:{local,provider:v.Provider,endpoint:v.Endpoint,vault:v.Vault||'',region:v.Region||'',prefix:v.Prefix||''}}));status.textContent='此连接已加密保存在本机。'};
  api.send({Op:'draft-info',Local:local}).then(r=>{if(current()&&r?.Enabled)fill(r.Config)}).catch(()=>{});
  async function revoke(e,fromSwitch){
   if(!e.isTrusted||!current()||c.busy)return;
   if(fromSwitch&&remember.checked){++c.choice;opt(true);status.textContent='下次连接时会在本机加密保存。';return}
   ++c.choice;++c.serial;planned.delete(api);const prev=!fromSwitch?remember.checked:true;
   c.busy=true;remember.disabled=forget.disabled=true;
   try{await c.work(async()=>{
    if(!current())return;
    const [d,profile]=await Promise.all([api.send({Op:'draft-info',Local:local}),api.send({Op:'persistent-state',Local:local})]);
    if(!current())return;
    if(d?.Error||profile?.Error||!d||!profile)throw Error();
    const has=c.stored||d.Enabled||profile.Enabled;
    if(has&&x.session()){remember.checked=prev;status.textContent='请先断开当前连接，再关闭记住或清除凭据。';return}
    if(has&&!window.confirm('清除这个笔记库在此设备记住的连接与自动重连授权？本机笔记和远端文件不会删除。')){remember.checked=prev;if(prev&&d.Enabled&&!c.saved){serial=c.serial;fill(d.Config)}return}
    if(has){let a=await api.send({Op:'persistent-stop',Local:local,Confirm:true});if(!a?.Stopped)throw Error();let b=await api.send({Op:'draft-forget',Local:local,Confirm:true});if(!b?.Stopped)throw Error()}
    opt(false);if(!current())return;c.stored=false;change();if(has)for(const a of [user,pass,key,token])a.value='';remember.checked=false;forget.hidden=true;status.textContent=has?'已清除此设备的连接。':'此库仅在当前会话使用凭据。';
   })}catch{if(current()){remember.checked=prev;status.textContent='未确认已清除，请重试。'}}finally{c.busy=false;remember.disabled=forget.disabled=false}
  }
  forget.onclick=e=>void revoke(e,false);remember.onchange=e=>void revoke(e,true);
 }
 async function prepare(api,cfg,op){const c=owners.get(api);if(!c||api.vault()!==c.local||!providers.has(cfg.Provider))return;if(c.busy)throw Error('正在更改凭据设置，请稍后重试。');const choice=c.choice,local=c.local,match=c.saved&&equal(cfg,c.saved)&&!['User','Password','Token','Key','Certificate','SFTPKey'].some(k=>cfg[k]);if(match&&c.remember.checked){cfg.DraftHandle=c.saved.DraftHandle}
  if(!c.remember.checked){planned.delete(api);return}
  if(!match){const r=await c.work(()=>api.send({...cfg,Local:local,Op:'draft-save',Confirm:true}));if(r?.Enabled)c.stored=true;if(choice!==c.choice||c.busy)throw Error('记住设置已更改，请重新连接。');if(!r?.Enabled)throw Error('未能在本机加密记住连接。可取消勾选，仅在本次会话使用。');if(api.vault()!==local||owners.get(api)!==c)throw Error('笔记库已切换。');c.forget.hidden=false;c.status.textContent='连接已保存在本机；尚未授权自动同步。'}
  if(op!=='view')planned.set(api,{local,route:{Provider:cfg.Provider,Endpoint:cfg.Endpoint,Vault:cfg.Vault,Region:cfg.Region,Prefix:cfg.Prefix},owner:c});else planned.delete(api)
 }
 function confirmed(api,s){const p=planned.get(api);if(!p||!p.owner.remember.checked||p.owner.busy||s.remotePending29||s.cfg.ReadOnly||s.cfg.ResumeHandle||s.cfg.Local!==p.local||api.vault()!==p.local||!equal(s.cfg,p.route)||s.downgraded||!s.firstConfirmed||!s.lastOK)return;planned.delete(api);
  p.owner.work(()=>p.owner.remember.checked&&!p.owner.busy&&api.vault()===p.local?api.send({...s.cfg,Op:'persistent-start',ResumeOnOpen:true,ForegroundOnly:true,Confirm:true,JobID:s.jobID||''}):{}).then(r=>{if(api.vault()===p.local)p.owner.status.textContent=r?.Enabled?'下次打开此库时将自动核对并重连。':'凭据已加密保存；下次请手动连接。'}).catch(()=>{p.owner.status.textContent='自动重连未启用；已保存的连接仍可使用。'})
 }
 return {bind,prepare,confirmed}
})();