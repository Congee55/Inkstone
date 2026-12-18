import { $, $$, esc, icon } from './ui.js'
import { aiPrefs } from './ai-provider.js'

// These controls never write into the document, the agent, localStorage or
// notebook preferences. The bridge does not return a decrypted password.
const modes={direct:'直接连接',system:'跟随 Windows 系统代理',http:'手动 HTTP 代理',socks5:'手动 SOCKS5 代理'}
const modules={ai:'AI 服务',agent:'智能体',web:'网页搜索与读取',webdav:'WebDAV',s3:'对象存储 · S3 / R2',github:'GitHub',gitee:'Gitee',update:'更新与下载'}
const policies={global:'跟随全局',direct:'直接连接',proxy:'使用代理'}
const services={port:'代理端口',handshake:'代理握手',ai:'AI 服务',webdav:'WebDAV',s3:'对象存储',github:'GitHub',gitee:'Gitee',update:'更新服务器'}
const stages={proxy_config:'代理配置',proxy_tcp:'代理端口',proxy_handshake:'代理握手',proxy_auth:'代理认证',proxy_dns:'代理地址解析',dns:'域名解析',connect:'建立连接',tls:'TLS 验证',send:'发送请求',headers:'等待响应',http:'服务响应'}
const routeNames={direct:'直连',http:'HTTP 代理',https:'HTTPS 代理',socks5:'SOCKS5 代理'}
const reasons={global:'全局',local:'本机',policy:'独立策略',bypass:'直连规则',manual:'手动',system:'系统',system_direct:'系统直连',system_static_no_wpad:'仅 Windows 手动代理',system_bypass:'系统例外'}
const native=()=>typeof globalThis.inkNetwork==='function'
const options=items=>Object.entries(items).map(([id,label])=>'<option value="'+id+'">'+esc(label)+'</option>').join('')
const btn=(id,text,kind='neutral')=>'<button type="button" id="net-'+id+'" class="'+kind+'">'+text+'</button>'
const row=(text,field)=>'<label class="ink-setting-row"><span>'+text+'</span>'+field+'</label>'
const details=(id,name,glyph,content)=>'<details class="net-disclosure" id="net-'+id+'"><summary>'+icon(glyph,16)+'<span>'+name+'</span><small id="net-'+id+'-count"></small>'+icon('ChevronRight',16)+'</summary>'+content+'</details>'

export function networkSettingsHTML(){
 if(!native())return '<div class="ink-tip" id="net-offline"><strong>网络设置仅用于 Windows 桌面版</strong><p>离线网页不会发起外部请求，也不能读取或更改 Windows 代理。请在砚记桌面版中配置。</p></div>'
 const list=Object.entries(modules).map(([id,name])=>row(name,'<select aria-label="'+name+'连接策略" data-net-policy="'+id+'">'+options(policies)+'</select>')).join('')
 return `<div id="ink-network">
 <fieldset id="net-fields" disabled>
  <section class="ink-setting-group net-base"><div>
   <div class="net-main-line">
    <label class="ink-setting-field">全局连接方式<select id="net-mode">${options(modes)}</select></label>
    <label class="ink-setting-field">连接超时（秒）<input type="number" id="net-timeout" min="1" max="120" required></label>
   </div>
   <p id="net-mode-hint" class="net-hint"></p>
   <div id="net-manual" hidden>
    <label class="ink-setting-field" id="net-type-line" hidden>独立代理协议<select id="net-type"><option value="http">HTTP</option><option value="socks5">SOCKS5</option></select></label>
    <div class="net-main-line">
     <label class="ink-setting-field">代理地址<input id="net-host" autocomplete="off" spellcheck="false" placeholder="127.0.0.1" maxlength="255" required></label>
     <label class="ink-setting-field">端口<input type="number" id="net-port" placeholder="客户端端口" min="1" max="65535" required></label>
    </div>
    <div class="net-credentials">
     <label class="ink-setting-field">用户名<input id="net-username" placeholder="可选" maxlength="255" autocomplete="off" spellcheck="false"></label>
     <label class="ink-setting-field">代理密码<input id="net-password" placeholder="可选" type="password" maxlength="255" autocomplete="new-password" spellcheck="false"></label>
    </div>
    <p class="net-hint">填写 Clash Verge、Mihomo 或 v2rayN 开放的对应端口，无需订阅地址。</p>
   </div>
   <label id="net-erase" class="ink-check" hidden><input id="net-forget" type="checkbox">保存时清除已存的代理账户与密码</label>
  </div></section>
  <section class="ink-setting-group net-overrides"><div>
   ${details('rules','绕过代理','Waypoints',`
    <p class="net-hint">本机回环地址与内部资源始终直连。以下规则优先于分服务代理。</p>
    ${row('局域网 IP 直连','<input type="checkbox" id="net-lan" class="ink-pref-toggle" role="switch">')}
    <label class="ink-setting-field">额外直连地址<textarea id="net-bypass" rows="3" spellcheck="false" maxlength="65536" placeholder="nas.local&#10;*.example.org&#10;192.168.1.0/24"></textarea></label>
    <p class="net-hint">每行一个域名、IP 或 CIDR；&lt;local&gt; 匹配不含点的主机名。局域网开关只匹配私有或链路本地 IP。</p>`)}
   ${details('policies','分服务策略','SlidersHorizontal',`
    <p class="net-hint">全局直连时也能单独指定代理。代理失败不会改走直连。</p>
    ${list}
    <p class="net-hint">本机 Git 只做本地版本管理。智能体安装与模型请求用智能体策略，MCP 回环直连。公开网页和更新会拒绝非公网地址（含 Fake-IP）。</p>`)}
  </div></section>
 </fieldset>
 <div id="net-commit">
  <div id="net-controls">
   <div class="net-current">
    <p id="net-status" role="status" aria-live="polite">正在读取本机设置…</p>
    <p class="net-hint" id="net-test-hint" hidden>仅测试当前输入，不保存 · 目标 api.github.com:443</p>
    <label class="ink-check" id="net-replace-line" hidden><input type="checkbox" id="net-replace">确认替换无法读取的网络设置</label>
   </div>
   <div class="net-actions">
    ${btn('retry','重试读取')}${btn('reload','放弃修改','net-discard')}
    ${btn('test-proxy','测试代理')}${btn('stop-proxy','取消测试')}${btn('save','保存并应用','primary')}
   </div>
  </div>
  <div id="net-test-report" aria-live="polite" role="status"></div>
 </div>
 <section class="ink-setting-group" id="net-diag">
  <h4>连接诊断 <small>使用已保存的设置</small></h4><div>
   <div class="net-actions">
    <select aria-label="诊断目标" id="net-service">${options(services)}</select>
    ${btn('probe','测试连接')}${btn('compare','对比直连与代理')}${btn('cancel','取消测试')}
   </div>
   <p class="net-hint" id="net-service-hint"></p>
   <div id="net-consent" hidden>
    <p id="net-consent-text"></p><div class="net-actions">${btn('decline','取消')}${btn('allow','允许这一次','primary')}</div>
   </div>
   <div id="net-report" aria-live="polite" role="status"></div>
  </div>
 </section>
 <p class="net-local">${icon('ShieldCheck',15)}<span>设置和密码由当前 Windows 账户加密保存，不进入笔记或同步包。新请求立即生效，不改变系统设置。</span></p>
 </div>`
}

function reportLine(r){
 const reason=reasons[r.reason],mode=routeNames[r.mode]||'未建立连接'
 const facts=[reason?mode+' · '+reason:mode,stages[r.stage]||'连接检查']
 if(Number.isFinite(r.latencyMs))facts.push(r.latencyMs+' ms')
 if(r.status)facts.push('HTTP '+r.status)
 const text=r.ok?(r.stage==='proxy_tcp'?'端口可达':r.stage==='proxy_handshake'?'握手成功':'服务可达'):r.reachable?'可达':'未通过'
 const kind=r.ok?'ok':r.reachable?'limited':'error'
 return '<div class="net-result" data-kind="'+kind+'"><div><strong>'+text+'</strong> '+esc(facts.join(' · '))+'</div><p>'+esc(r.message)+'</p></div>'
}

function comparisonSummary(results){
 if(results.length!==2)return ''
 const [direct,proxy]=results
 if(!direct.ok||!proxy.ok||direct.mode!=='direct'||!['http','socks5'].includes(proxy.mode)||direct.status!==proxy.status)return ''
 const ms=proxy.latencyMs-direct.latencyMs
 if(!Number.isFinite(ms))return ''
 const line=!ms?'本次耗时相同':(ms>0?'直连':'代理')+'本次快 '+Math.abs(ms)+' ms'
 return '<p class="net-hint">'+line+'。计时到响应头，不代表文件传输速度。</p>'
}

export function bindNetworkSettings(container){
 const box=$('#ink-network',container)
 if(!box||!native())return
 const el=id=>$('#net-'+id,box),entries=$$('[data-net-policy]',box)
 const dialog=box.closest('dialog')
 let state=null,baseline='',dirty=false,busy=false,testing='',disposed=false,pending='',challenge='',timer
 let needsReload=false
 const active=()=>!disposed&&box.isConnected&&(!dialog||dialog.open)
 const manual=()=>['http','socks5'].includes(el('mode').value)||
   (el('mode').value==='direct'&&entries.some(e=>e.value==='proxy'))
 function status(text,kind=''){
  el('status').textContent=text
  el('status').dataset.kind=kind
 }
 function clearReports(){
  el('test-report').textContent=''
  el('test-report').dataset.kind=''
  el('report').textContent=''
 }
 function syncDisabled(){
  const ready=!!state?.revision&&!busy&&!testing
  const canTest=!!state&&!state.blocked&&(manual()||el('mode').value==='system')
  const quick=testing==='test-proxy'
  el('fields').disabled=!ready
  el('reload').disabled=!ready||!dirty
  el('retry').hidden=busy||(!needsReload&&!state?.blocked&&!!state)
  el('retry').disabled=busy||!!testing
  el('test-hint').hidden=!canTest
  el('test-proxy').hidden=!canTest||quick
  el('test-proxy').disabled=!ready||!!challenge||!canTest||needsReload
  el('stop-proxy').hidden=!quick
  el('replace').disabled=!ready
  el('save').disabled=!ready||needsReload||(!state.blocked&&!dirty)||(state.blocked&&!el('replace').checked)
  el('cancel').hidden=!testing||quick
  el('probe').hidden=!!testing&&!quick
  el('compare').hidden=(!!testing&&!quick)||['port','handshake'].includes(el('service').value)
  el('compare').disabled=el('probe').disabled=!ready||dirty||needsReload||state.blocked||!!challenge
  if(ready&&state.config.mode==='direct'&&(!state.config.host||!state.config.port)){
   el('compare').disabled=true
   if(['port','handshake'].includes(el('service').value))el('probe').disabled=true
  }
  el('service').disabled=!ready||state.blocked||dirty||needsReload
 }
 function serviceHint(){
  const name=el('service').value
  let line='向已保存的服务地址发起只读请求，不发送服务密钥、同步凭据或笔记内容。'
  if(name==='port')line=state?.config.mode==='direct'&&(!state.config.host||!state.config.port)?
    '尚未配置代理。可切换诊断目标，直接测试已配置的服务。':'只连接配置的代理端口。端口可用不代表代理握手成功。'
  if(name==='handshake')line=state?.config.mode==='direct'&&(!state.config.host||!state.config.port)?
    '请先配置代理并保存，再测试协议握手。':'通过代理建立到 api.github.com:443 的隧道，验证 HTTP CONNECT 或 SOCKS5。'
  if(name==='github'||name==='gitee')line='只读访问 '+(name==='github'?'api.github.com':'gitee.com')+'，不发送账户令牌。'
  el('service-hint').textContent=dirty?'请先保存或放弃修改，再诊断已保存的连接。':line
 }
 function refresh(){
  const mode=el('mode').value,show=manual()
  el('manual').hidden=!show
  el('type-line').hidden=mode!=='direct'
  el('mode-hint').textContent=mode==='system'?'仅使用 Windows 手动代理，不执行 PAC / 自动检测。无法支持的配置会阻止相关请求。':
    mode==='direct'?(show?'只有指定为「使用代理」的服务会走下方代理。':'默认直连。可在分服务策略中为指定服务设置独立代理。'):
    '本机模型与应用内资源直连。代理不可用时不会自动改为直连。'
  const forget=el('forget').checked
  if(!show||forget)el('password').value=''
  el('username').disabled=el('password').disabled=forget
  const cfg=currentConfig(),prev=state.config
  const same=['proxyType','host','port','username'].every(k=>cfg[k]===prev[k])
  el('password').placeholder=forget?'不使用密码':!state.hasPassword?'可选':same?'已加密保存，留空沿用':'地址或账户已变，请重新输入'
  const count=entries.filter(e=>e.value!=='global').length
  el('policies-count').textContent=count?count+' 项独立设置':'全部跟随全局'
  const rules=el('bypass').value.split(/[\n,，;；]/).filter(s=>s.trim()).length
  el('rules-count').textContent=[el('lan').checked?'局域网':'',rules?rules+' 条规则':''].filter(Boolean).join(' · ')||'无额外规则'
  syncDisabled()
 }
 function show(s,saved){
  if(!s?.config||!Object.hasOwn(modes,s.config.mode))throw Error()
  state=s;dirty=false;needsReload=false
  const cfg=s.config
  for(const id of ['mode','host','port','timeout','username'])el(id).value=cfg[id]||''
  el('type').value=cfg.proxyType||'http'
  el('erase').hidden=!s.hasPassword
  el('password').value=''
  el('replace').checked=el('forget').checked=false
  el('replace-line').hidden=!s.blocked||!s.revision
  el('lan').checked=(cfg.bypass||[]).includes('<lan>')
  el('bypass').value=(cfg.bypass||[]).filter(s=>s!=='<lan>').join('\n')
  for(const e of entries)e.value=cfg.policies?.[e.dataset.netPolicy]||'global'
  baseline=fingerprint()
  serviceHint()
  status(s.error||(saved?'已保存，后续请求使用新设置。':'当前：'+modes[cfg.mode]),s.error?'error':saved?'ok':'')
  refresh()
 }
 function dismiss(){
  challenge=''
  el('consent').hidden=true
  syncDisabled()
 }
 async function read(action){
  if(busy||testing||!active())return
  busy=true;dismiss();clearReports()
  try{
   const s=await globalThis.inkNetwork({action})
   if(active())show(s,false)
  }catch{
   el('password').value=''
   state=null;status('未能读取本机网络设置，请重试。','error')
  }finally{busy=false;if(active())syncDisabled()}
 }
 // Compare the submitted values, not the occurrence of an input event.
 // Never serialize the password into the baseline, logs or browser storage.
 function fingerprint(){
  return JSON.stringify([currentConfig(),el('forget').checked,el('replace').checked])
 }
 function changed(){
  if(!state||busy||testing)return
  dirty=fingerprint()!==baseline||!!(manual()&&!el('forget').checked&&el('password').value)
  dismiss();clearReports()
  if(state.blocked||needsReload)status(state.error||'请重试读取本机网络设置。','error')
  else status(dirty?'有未保存的修改':'当前：'+modes[state.config.mode])
  serviceHint()
  refresh()
 }
 function discard(){
  if(!dirty||busy||testing||!state)return
  dismiss();clearReports()
  // Discard only the local edit; reloading a profile would replace live pools.
  const stale=needsReload
  show(state,false)
  if(stale){needsReload=true;status('请重试读取本机网络设置。','error');syncDisabled()}
 }
 function invalid(id,text){
  status(text,'error')
  el(id).focus()
 }
 function currentConfig(){
  const prev=state.config,mode=el('mode').value,showManual=manual()
  const forget=el('forget').checked
  const cfg={
   mode,timeout:Number(el('timeout').value),
   proxyType:showManual?(mode==='direct'?el('type').value:mode):prev.proxyType,
   host:showManual?el('host').value.trim():prev.host,
   port:showManual?Number(el('port').value):prev.port,
   username:forget?'':showManual?el('username').value:prev.username,
   bypass:el('bypass').value.split(/[\n,，;；]/).map(s=>s.trim()).filter(Boolean),
   policies:{...prev.policies}
  }
  if(el('lan').checked)cfg.bypass.push('<lan>')
  for(const e of entries)cfg.policies[e.dataset.netPolicy]=e.value
  return cfg
 }
 function submission(action){
  const cfg=currentConfig(),showManual=manual(),forget=el('forget').checked
  const password=forget||!showManual?'':el('password').value
  if(!el('timeout').checkValidity())return invalid('timeout','连接超时应为 1 至 120 秒的整数。')
  if(showManual&&!cfg.host)return invalid('host','请填写代理主机名或 IP。')
  if(showManual&&!el('port').checkValidity())return invalid('port','端口应为 1 至 65535 的整数。')
  return {action,revision:state.revision,config:cfg,secretAction:forget?'forget':password?'replace':'keep',password,
   replaceDamaged:action==='save'&&state.blocked&&el('replace').checked}
 }
 async function save(){
  if(!active()||el('save').disabled)return
  const request=submission('save')
  if(!request)return
  busy=true;dismiss();clearReports();status('正在验证并保存…')
  try{
   const result=await globalThis.inkNetwork(request)
   if(!active())return
   if(result?.error&&!result.config){needsReload=!!result.reload;status(result.error,'error')}
   else show(result,true)
  }catch{if(active()){needsReload=true;status('未确认保存结果，请重试读取。','error')}}
  finally{busy=false;if(active())syncDisabled()}
 }
 const stop=id=>{if(id)void Promise.resolve(globalThis.inkNetwork({action:'cancel',id})).catch(()=>{})}
 function cancel(){
  clearTimeout(timer)
  const id=pending;pending=''
  const output=el(testing==='test-proxy'?'test-report':'report')
  testing='';stop(id)
  if(active()){output.textContent='已取消测试。';syncDisabled()}
 }
 async function test(action){
  const quick=action==='test-proxy'
  if(!active()||busy||testing||(!quick&&dirty)||!state||state.blocked)return
  const service=el('service').value
  const output=el(quick?'test-report':'report')
  const report=text=>{output.textContent=text}
  const request=quick?submission(action):{action,revision:state.revision}
  if(!request)return
  if(action==='compare'){
   if(!challenge)return
   request.id=challenge;request.allowDirect=true
  }else if(!quick){
   request.service=service
   if(service==='ai')request.aiEndpoint=aiPrefs().endpoint
  }
  testing=action;dismiss();clearReports()
  report(quick?'正在用当前输入测试代理握手…':action==='prepare'?'正在核对测试目标…':'正在测试连接…')
  // Every run has its own token. An old response must never replace a new
  // result after cancellation or switching settings categories.
  const run=Symbol()
  currentRun=run
  async function check(q){
   try{
    const r=await globalThis.inkNetwork(q)
    if(!active()||!testing||currentRun!==run){if(r?.pending)stop(r.id);return}
    if(r?.pending&&r.id){
     pending=r.id
     timer=setTimeout(()=>check({action:'poll',id:r.id}),125)
     return
    }
    if(r?.error){
     if(r.reload){needsReload=true;status(r.error,'error');report('')}
     else {if(quick)output.dataset.kind='error';report(r.error)}
    }else if(action==='prepare'&&r?.id&&r.target){
     challenge=r.id
     report('')
     el('consent-text').textContent='即使已指定代理，也将先直连 '+r.target+' 一次，再单独测量代理。直连会向服务暴露本机出口 IP。是否继续？'
     el('consent').hidden=false
     el('decline').focus()
    }else if(r?.results?.length){
     output.innerHTML=r.results.map(reportLine).join('')+comparisonSummary(r.results)
    }else report('未收到有效的诊断结果。')
   }catch{
    if(!active()||!testing||currentRun!==run)return
    stop(pending);report('未能获取诊断结果，请重试。')
   }
   pending='';testing='';syncDisabled()
   if(quick&&output.textContent){
    const controls=el('controls').getBoundingClientRect(),panel=container.getBoundingClientRect()
    if(controls.bottom>panel.top&&controls.top<panel.bottom)output.scrollIntoView({block:'nearest'})
   }
  }
  void check(request)
 }
 let currentRun
 const on=(id,fn)=>{el(id).onclick=e=>{if(e.isTrusted&&active()&&!el(id).hidden&&!el(id).disabled)void fn()}}
 on('save',save);on('reload',discard);on('retry',()=>read('reload'))
 on('test-proxy',()=>test('test-proxy'));on('stop-proxy',cancel)
 on('probe',()=>test('probe'));on('compare',()=>test('prepare'))
 on('allow',()=>test('compare'));on('decline',dismiss);on('cancel',cancel)
 el('service').onchange=()=>{dismiss();clearReports();serviceHint()}
 el('fields').oninput=changed
 el('fields').onchange=changed
 el('replace').onchange=changed
 function dispose(){
  if(disposed)return
  disposed=true
  el('password').value=''
  if(testing)cancel()
  observer.disconnect()
  dialog?.removeEventListener('close',dispose)
 }
 const observer=new MutationObserver(()=>{if(!active())dispose()})
 if(dialog){
  dialog.addEventListener('close',dispose,{once:true})
  observer.observe(dialog,{childList:true})
 }
 observer.observe(container,{childList:true})
 serviceHint()
 void read('state')
 return dispose
}
