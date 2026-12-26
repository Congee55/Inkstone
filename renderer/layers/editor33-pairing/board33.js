// Event-based form reconciliation; no dependence on a toast's translated text.
const slot33=x.api.vault(), open33=()=>box.isConnected&&x.active()===0&&!session()&&slot33===x.api.vault();
const values33=()=>({Local:slot33,Provider:select.value,Endpoint:endpoint.value.trim(),Prefix:x.prefix?.value.trim()||'',Region:x.region?.value.trim()||'',Vault:vault.value.trim(),User:user.value.trim()});
let fillEpoch33=0;function changed33(){fillEpoch33++}
settings.addEventListener('input',changed33,true);settings.addEventListener('change',changed33,true);
function apply33(v){
 if(!open33()||v.Local!==slot33||![...select.options].some(o=>o.value===v.Provider))return false;
 if(select.value!==v.Provider){select.value=v.Provider;select.dispatchEvent(new Event('change',{bubbles:true}))}
 for(const [a,k]of [[endpoint,'Endpoint'],[x.prefix,'Prefix'],[x.region,'Region'],[vault,'Vault'],[user,'User']])if(a)a.value=v[k]||'';
 for(const a of [pass,x.token,x.cert,x.key])if(a)a.value='';changed33();return true
}
async function bindDraft33(){
 if(!open33())return false;const before=fillEpoch33,v=values33(),d=await InkRoutes33.known(x.api,v);
 if(!open33()||before!==fillEpoch33||!InkRoutes33.scope(v,values33())||!d||[pass,x.key,x.cert,x.token].some(a=>a?.value))return false;
 return InkCredentials29.adopt33(x.api,d);
}
let pickedRoute33='';const pin33=el('div','s29-recent33 s29-keep'),recentBtn=button('重新连接',()=>void reconnect33()),recentPick=el('select','s29-recent-pick'),recentText=el('small','s29-caption');let recentList33=[],connecting33=false,sealedRoute33=null,readOnce33=false,epochRoute33=0;
recentPick.addEventListener('change',()=>{const d=recentList33[Number(recentPick.value)];pickedRoute33=d?InkRoutes33.k(d):''});recentPick.setAttribute('aria-label','最近使用的已验证连接');pin33.append(recentPick,recentBtn,recentText);section.after(pin33);
function paintRecent33(){recentList33=InkRoutes33.read(slot33);
 if(sealedRoute33){const saved=sealedRoute33;recentList33=[saved,...recentList33.filter(d=>InkRoutes33.k(d)!==InkRoutes33.k(saved)&&!(saved.User&&!d.User&&InkRoutes33.scope(saved,d)))];}
 if(!readOnce33&&!session()){readOnce33=true;const gen=epochRoute33;setTimeout(async()=>{if(!box.isConnected||slot33!==x.api.vault())return;
 try{const d=(await x.api.send({Op:'draft-display33',Local:slot33})).Config;if(gen!==epochRoute33||!box.isConnected||slot33!==x.api.vault()||!d?.DraftHandle||d.Local!==slot33)return;
 sealedRoute33=InkRoutes33.clean(d);if(sealedRoute33)paintRecent33()}catch{}},120)}
 pin33.hidden=!recentList33.length||!!session()||![1,2].includes(step);recentPick.replaceChildren();for(const [i,d]of recentList33.entries()){const o=new Option((x.providers28?.[d.Provider]||d.Provider)+' · '+(d.User?d.User+' · ':'')+d.Endpoint+' · '+d.Vault.slice(0,8),String(i));recentPick.add(o)}const pos=recentList33.findIndex(d=>InkRoutes33.k(d)===pickedRoute33);if(pos>=0)recentPick.selectedIndex=pos}
async function reconnect33(){if(connecting33||!open33())return;const raw=recentList33[Number(recentPick.value)];if(!raw||!apply33(raw))return;connecting33=true;recentBtn.disabled=true;try{if(await bindDraft33()){show(3);setIntent('join');await x.join33()}else{show(2,true);setIntent('join');pass.focus();reason.textContent='位置和库编号已填入。请在此设备登录后加入。'}}catch(e){fail(e.message||'无法重连，请核对位置与本机授权。',endpoint)}finally{connecting33=false;recentBtn.disabled=false}}
const onEdit33=e=>{const v=e.detail;if(v?.Local!==slot33||!apply33(v))return;show(2,true);setIntent('join');void bindDraft33()};
const onRecent33=e=>{const d=e.detail;if(d?.Local!==slot33)return;if(d.User||!['webdav','sftp'].includes(d.Provider)||!InkRoutes33.read(slot33).some(r=>r.User&&InkRoutes33.scope(r,d)))InkRoutes33.write(d);paintRecent33()};
const onForget33=e=>{const d=e.detail;if(d?.Local!==slot33)return;epochRoute33++;sealedRoute33=null;InkRoutes33.write(d,true);InkCredentials29.drop33(x.api);if(x.purge33&&!InkRoutes33.read(slot33).some(r=>InkRoutes33.scope(r,d)&&r.User!==d.User))void x.purge33(d).catch(()=>{if(open33())fail('已清除凭据，移除本地收藏时失败。可在收藏列表中重试。',endpoint)});paintRecent33()};
window.addEventListener('ink33-connection-edit',onEdit33);window.addEventListener('ink33-connection-recent',onRecent33);window.addEventListener('ink33-connection-forget',onForget33);
settings.addEventListener('ink33-fill',()=>{if(!open33())return;changed33();inf=false;autoInferred=false;try{inf=isWebdav()&&official(new URL(endpoint.value).hostname)}catch{};show(2,true);setIntent('join');void bindDraft33()});
const discoverHelp33=el('small','s29-caption');idLabel.append(discoverHelp33);let discovering33=false;
async function identify33(force=false){
 if(!open33()||discovering33||vault.value||intent!=='join'||!valid())return;
 const before=fillEpoch33,v=values33(),still=()=>open33()&&before===fillEpoch33&&intent==='join'&&!vault.value&&step===3;discovering33=true;
 try{
  let d;try{d=(await x.api.send({Op:'draft-info',Local:slot33})).Config}catch{}
  if(!still())return;const match=t=>['Provider','Endpoint','Region','Prefix'].every(k=>(t?.[k]||'')===(v[k]||''))&&(!['webdav','sftp'].includes(v.Provider)||!!v.User&&v.User===t.User);
  let found=[...new Set([...InkRoutes33.read(slot33),...(d?.Local===slot33?[d]:[])].filter(match).map(t=>t.Vault).filter(Boolean))];
  if(found.length>1){discoverHelp33.textContent='此位置记录了多个库，请从最近连接中选择或扫码核对。';return}
  if(found.length===1){vault.value=found[0];await bindDraft33();discoverHelp33.textContent='已从本机匹配位置填入编号，加入时将验证远端身份。';return}
  if(!['webdav','s3','folder','hub'].includes(v.Provider)||x.key?.value){discoverHelp33.textContent='请扫描电脑配对码，或在已连接设备的「设备与连接选项」复制库 ID。';return}
  discoverHelp33.textContent='正在只读识别所选位置的库编号…';
  const rep=await x.api.send({...v,Password:pass.value,Token:x.token?.value||'',Certificate:x.cert?.value.trim()||'',ReadOnly:true,Op:'vault-identify33'});
  if(!still())return;if(rep?.VaultFound33&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(rep.VaultFound33)){vault.value=rep.VaultFound33;discoverHelp33.textContent='已从远端库标记识别。加入时会再次核验。'}else{discoverHelp33.textContent=rep?.Diagnostic==='DAV_UNAUTHORIZED'?'未能验证账号。请检查应用密码。':'未能只读识别。请核对独立目录和授权，或扫描配对码/复制另一端库 ID。'}
 }catch{if(still())discoverHelp33.textContent='识别未完成。请检查网络或复制另一端库 ID。'}finally{discovering33=false}
}

