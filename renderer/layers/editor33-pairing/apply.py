# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import hashlib,base64,re,sys,shutil
R=Path(sys.argv[1] if len(sys.argv)>1 else '.').resolve()
P=Path(__file__).parent.resolve()
def rep(s,a,b):
 if s.count(a)!=1:raise RuntimeError(('expected 1',s.count(a),a[:140]))
 return s.replace(a,b)
def persist(p,s):p.write_bytes(s.encode('utf8'))
src=R/'sync-adapters/client/client.go'
s=src.read_text('utf8')
if 'VaultFound33 ' not in s:
 s=rep(s,'type Reply struct {','type Reply struct {\n VaultFound33 string \x60json:",omitempty"\x60')
 s=rep(s,'archive := q.BackupID != ""','if q.Op=="vault-identify33" { return discover33(ctx,root,q) }; archive := q.BackupID != ""')
 persist(src,s)
shutil.copy(P/'discover33.go',src.parent/'discover33.go')
def render(d,m):
 d=rep(d,'const InkSyncUI29=',(P/'recent33.js').read_text('utf8')+'\nconst InkSyncUI29=')
 d=rep(d,"const destination=el('header','s29-destination');",(P/'board33.js').read_text('utf8')+"\n const destination=el('header','s29-destination');")
 d=rep(d,"function show(i,focus=false){step=i;","function show(i,focus=false){step=i;paintRecent33();")
 d=rep(d,"oldMode=button('已有同步库',()=>setIntent('join'))","oldMode=button('已有同步库',()=>{setIntent('join');void identify33()})")
 d=rep(d,"'填写另一端的库编号。先核对本机和远端项目，再决定是否双向同步。'","'优先使用本机保存的位置与库编号；新设备只读识别所选目录，也可扫码。'")
 d=rep(d,"fail('请填写另一台设备显示的库编号。',vault)","fail(discovering33?'正在识别库编号，请稍候。':'请核对服务器授权与目录，或扫码/在另一端「设备与连接选项」复制库 ID。',vault)")
 d=rep(d,'loadWatch?.disconnect();destroyFav?.();dispose()',"""window.removeEventListener('ink33-connection-edit',onEdit33);window.removeEventListener('ink33-connection-recent',onRecent33);window.removeEventListener('ink33-connection-forget',onForget33);loadWatch?.disconnect();destroyFav?.();dispose()""")
 # An explicit form event replaces language-dependent toast watching.
 i=d.index('if(prof){prof.addEventListener',d.index('let pendingLoad=false'));j=d.index(" box.addEventListener('click'",i);d=d[:i]+d[j:]
 d=rep(d,'c.saved=v;row.dataset.',"c.saved=v;if(v.User&&['webdav','sftp'].includes(v.Provider))user.value=v.User;row.dataset.")
 d=rep(d,"show(2,false);\n });","show(2,false);setIntent(vault.value?'join':'create');\n });")
 d=rep(d,"const choice=c.choice,local=c.local,match=c.saved", """if(c.saved&&equal(cfg,c.saved)&&cfg.User&&cfg.User===c.saved.User&&!cfg.Password)cfg.User='';
  const choice=c.choice,local=c.local,match=c.saved""")
 st=d.index("if(!match){const r=await c.work("); end=d.index("if(op!=='view')planned.set",st)
 d=d[:st]+"""if(!match){
   if(!cfg.Password&&!cfg.Token&&!cfg.SFTPKey&&cfg.User&&c.saved)throw Error('账号已变化，请填写此账号的凭据。');
   if(op!=='view')waiting33.set(cfg,{c,choice,local})
  }else if(op!=='view'){InkSession31.remember(cfg,c.saved)}
  """+d[end:]
 d=rep(d,'return {bind,prepare,confirmed}',"""const waiting33=new WeakMap();
 async function verified33(api,cfg){const w=waiting33.get(cfg);if(!w)return;waiting33.delete(cfg);const {c,choice,local}=w,live=()=>api.vault()===local&&owners.get(api)===c&&c.remember.checked&&!c.busy&&choice===c.choice;
  if(!live()||cfg.ReadOnly){planned.delete(api);return}
  try{await c.work(async()=>{if(!live())return;const res=await api.send({...cfg,Op:'draft-save',Local:local,Confirm:true});if(!res?.Enabled||!live())throw Error();c.stored=true;c.forget.hidden=false;const info=await api.send({Op:'draft-info',Local:local});if(!live()||!info?.Enabled||!equal(cfg,info.Config))throw Error();InkSession31.remember(cfg,info.Config);c.status.textContent='此连接已核验并加密保存在本机。'})}
  catch{planned.delete(api);c.status.textContent='此会话可用，但凭据未确认已保存。'}
 }
 function adopt33(api,v){const c=owners.get(api);if(!c||c.busy||api.vault()!==c.local||v.Local!==c.local||!v.DraftHandle||!c.remember.checked)return false;c.saved=v;c.stored=true;c.forget.hidden=false;
 c.x.settings.querySelector('[data-ink29-credential-row]').dataset.ink29UsesSaved='true';if(v.User)c.x.user.value=v.User;c.x.pass.placeholder='已加密保存，留空则沿用原密码';c.x.key.placeholder='沿用本机已保存的设置';c.status.textContent='本机已保存此位置和账号的凭据。';return true}
 return {bind,prepare,verified33,adopt33,drop33:api=>{const c=owners.get(api);if(c){c.saved=null;c.stored=false;c.forget.hidden=true}},confirmed}""")
 d=rep(d,"const p=planned.get(api);if(!p||","const p=planned.get(api);if(p&&p.owner.remember.checked&&s.firstConfirmed&&s.lastOK&&!s.cfg.ReadOnly&&!s.downgraded&&s.cfg.Local===api.vault()&&equal(s.cfg,p.route))InkRoutes33.write({...s.cfg,User:s.cfg.User||p.owner.saved?.User||''});if(!p||")
 if m:
  d=rep(d,'controller31.began(s,cfg,remote.Heads||{})',"await InkCredentials29.verified33(api,cfg);controller31.began(s,cfg,remote.Heads||{})")
  d=rep(d,'region.value=data.region||\'\'}',"region.value=data.region||'';settings.dispatchEvent(new CustomEvent('ink33-fill'))}")
  d=rep(d,'providers28:providerNames,',"""join33:()=>setup('join'),purge33:async d=>{await mutateProfiles(d.Local,rows=>rows.filter(r=>!InkRoutes33.scope(d,{Local:d.Local,Provider:r.data.provider,Vault:r.data.vault,Region:r.data.region,Prefix:r.data.prefix,Endpoint:r.data.endpoint})));await refreshProfiles()},providers28:providerNames,""")
  st=d.index("report((r.DeviceHandle?");end=d.index('\n',st)
  d=d[:st]+"""settings.dispatchEvent(new CustomEvent('ink33-fill'));
    const local33=api.vault(),same=()=>local33===api.vault()&&!session&&box.isConnected&&vault.value===c.Vault&&endpoint.value===c.Endpoint&&provider.value===c.Provider;
    if(r.DeviceHandle&&!c.Encrypted&&same()){await setup('join');return}
    const saved33=await InkRoutes33.known(api,{...c,Local:local33});
    if(saved33&&!c.Certificate&&same()&&InkCredentials29.adopt33(api,saved33)){await setup('join');return}
    if(same())report('地址与库编号已从配对设备填好。'+(c.Encrypted?'请提供本机授权与此库密钥。':'此服务需在新设备上单独授权。')+'已有本机凭据或独立设备授权时可直接加入。')"""+d[end:]
 else:
  d=rep(d,'controller31.began(De,V,He.Heads||{})','await InkCredentials29.verified33(M,V),controller31.began(De,V,He.Heads||{})')
  d=rep(d,'_t.value=me.region||""}Os.ontoggle','_t.value=me.region||"",De.dispatchEvent(new CustomEvent("ink33-fill"))}Os.ontoggle')
  d=rep(d,'providers28:U,',"""join33:()=>pl("join"),purge33:async d=>{await H(d.Local,rows=>rows.filter(r=>!InkRoutes33.scope(d,{Local:d.Local,Provider:r.data.provider,Vault:r.data.vault,Region:r.data.region,Prefix:r.data.prefix,Endpoint:r.data.endpoint})));await Ku()},providers28:U,""")
  d=rep(d,'if(!me)Le(Xr,"更换地址或发现方式"',"""if(!me&&["s3","webdav"].includes(Me.cfg.Provider))Le(Xr,"手机没有云端账号？本次经电脑直连",async()=>{await mA();return fC(true,true)});if(!me)Le(Xr,"更换地址或发现方式" """.rstrip())
 return d
for m,f in [(False,'windows/dist/index.html'),(True,'android/android-shell/app/src/main/assets/index.html')]:
 p=R/f;s=p.read_text('utf8')
 if 'const InkRoutes33=' in s:continue
 # UI library and runtime may live in distinct inline script tags, hash all touched blocks individually.
 rx=list(re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S))
 blocks=[x for x in rx if 'const InkSyncUI29=' in x[1] or 'controller31.began(' in x[1]]
 joined='\n/* === SPLIT33 === */\n'.join(x[1] for x in blocks);patched=render(joined,m).split('\n/* === SPLIT33 === */\n')
 def sri(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
 for x,y in reversed(list(zip(blocks,patched))):
  if s.count(sri(x[1]))!=1:raise Exception('CSP')
  s=s[:x.start(1)]+y+s[x.end(1):];s=s.replace(sri(x[1]),sri(y))
 s=s.replace('</head>','<style>.s29-recent33:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0}.s29-recent33 select{min-width:0;max-width:100%;flex:1 1 190px}.s29-recent33>small:empty{display:none}</style></head>',1)
 persist(p,s)

