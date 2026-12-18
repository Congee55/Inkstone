import { $,esc,icon,toast } from './ui.js'

let cfg={endpoint:'https://api.openai.com/v1',model:'',key:'',useStored:true}
let available=[]

// These are only endpoint suggestions, not a claim that any particular
// model exists or that this installation has a valid key. In particular,
// changing a preset must never send a probe with the previous credentials.
const presets=[
 ['deepseek','DeepSeek','https://api.deepseek.com'],
 ['openai','OpenAI','https://api.openai.com/v1'],
 ['qwen','通义千问','https://dashscope.aliyuncs.com/compatible-mode/v1'],
 ['ollama','Ollama 本地','http://localhost:11434/v1'],
 ['custom','自定义','']
]
function presetFor(endpoint){
 const base=String(endpoint??'').trim().replace(/\/+$/,'')
 if(base==='https://api.deepseek.com/v1')return 'deepseek'
 if(base==='http://127.0.0.1:11434/v1')return 'ollama'
 return presets.find(([, ,address])=>address===base)?.[0]||'custom'
}
function presetHTML(endpoint){
 const selected=presetFor(endpoint)
 return '<div class="ai-presets" role="group" aria-label="模型服务商">'+presets.map(([id,name])=>
   '<button type="button" data-ai-preset="'+id+'" aria-pressed="'+(id===selected)+'">'+name+'</button>').join('')+
  '</div><p id="ai-preset-hint" class="subtle" hidden></p>'
}
const canRemember=()=>typeof window.inkAICredential==='function'
async function credential(action,endpoint,key){
 const result=await window.inkAICredential({action,endpoint,...(key?{key}:{})})
 if(typeof result?.saved!=='boolean'||result?.error)throw Error(result?.error||'无法访问 Windows 密钥保护。')
 return result.saved
}
export const aiAvailable=()=>typeof window.inkAI==='function'
// Never expose an actual key to the panel, conversation history, note storage
// or the in-app commands that can change appearance.
export const aiPrefs=()=>({endpoint:cfg.endpoint,model:cfg.model,models:[...available]})
// This predicate never returns the secret. The native broker independently
// checks credentials held by the operating system after reopening the app.
export function scrubCredentials(value,pending=''){
 let text=String(value??'')
 for(const secret of [cfg.key,pending]){
  if(secret&&(text===secret||secret.length>=8))text=text.replaceAll(secret,'[密钥已隐藏]')
 }
 return text
}
export function guardCredentials(value,pending=''){
 const text=String(value??'')
 if([cfg.key,pending].some(k=>k&&(text===k||k.length>=8&&text.includes(k)))||
   /\b(?:sk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._~+/=-]{16,})/i.test(text))
  throw Error('内容可能包含密钥，已阻止发送或保存。请先移除敏感字串。')
}
export function configureAI(values){
 const reset=values.endpoint!=null&&values.endpoint!==cfg.endpoint
 const key=values.key??(reset?'':cfg.key)
 if(reset||key!==cfg.key)available=[]
 cfg={endpoint:values.endpoint??cfg.endpoint,model:values.model??cfg.model,key,useStored:values.useStored??(reset?true:cfg.useStored)}
 if(values.models)available=values.models.slice()
 if(reset||values.key!==undefined)document.dispatchEvent(new Event('ink-ai-connection'))
}
export async function providerCall(messages,signal,effort,model=cfg.model,{images=[]}={}){
 for(const m of messages)guardCredentials(m.content)
 const result=await request({...cfg,model,action:'chat',messages,...(images.length?{images}:{}),...(effort?{effort}:{})},signal)
 if(typeof result.text!=='string'||!result.text.trim())throw Error('模型没有返回可用文字。')
 guardCredentials(result.text)
 return result.text
}
// Credentials stay in this module and the trusted native bridge. They are
// never added to the agent's prompt, tool metadata, receipts or local history.
export function startAgentRequest(request){
 const {endpoint,key,useStored}=cfg
 guardCredentials(request.prompt)
 if(request.endpoint!==endpoint)throw Error('接口地址已改变，请重新确认发送。')
 return window.inkAgentStart({...request,action:'run',endpoint:readEndpoint(endpoint),key,useStored:!key&&!!useStored&&canRemember()})
}
async function request(payload,signal){
 if(!aiAvailable())throw Error('浏览器版本不能连接模型，请使用 Windows 程序。')
 let token=''
 const cancel=()=>{if(token&&window.inkAICancel)Promise.resolve(window.inkAICancel(token)).catch(()=>{})}
 signal.addEventListener('abort',cancel,{once:true})
 try{
  signal.throwIfAborted()
  if(!canRemember()||payload.key)delete payload.useStored
  let result=await window.inkAI(payload)
  token=result?.pending||''
  if(signal.aborted)cancel()
  while(result?.pending){
   signal.throwIfAborted()
   await new Promise(resolve=>setTimeout(resolve,120))
   signal.throwIfAborted()
   result=await window.inkAIPoll(token)
  }
  signal.throwIfAborted()
  if(!result?.ok)throw Error(result?.error||'请求模型失败，请检查配置。')
  return result
 }finally{signal.removeEventListener('abort',cancel)}
}
function readEndpoint(raw){
 if(!raw||/[?#\\]/.test(raw))throw Error('请填写完整的 API 地址，不要在地址里放入账号、密钥或查询参数。')
 let u
 try{u=new URL(raw)}catch{throw Error('请填写完整的 API 地址，例如 https://api.openai.com/v1。')}
 if(u.username||u.password||!(u.protocol==='https:'||u.protocol==='http:'&&/^(?:localhost|127(?:\.\d+){3}|\[::1\])$/i.test(u.hostname)))throw Error('远程 API 要用 HTTPS，仅本机回环地址可用 HTTP。请勿在 URL 中填写密钥。')
 return raw
}
function preferChat(models){
 const ids=models.filter(m=>!/(?:embed|(?:^|[-/])tts|whisper|realtime|audio|image|moderation|dall-e|transcri|rerank|(?:^|[-/])vision-only|video)/i.test(m))
 return ids.find(m=>/(?:^|[-/:])chat(?:$|[-/:])|[-:]instruct\b/i.test(m))||ids[0]||''
}
export function providerHTML(){
 const cfg=aiPrefs(),disabled=aiAvailable()?'':' disabled'
 return '<section class="ink-ai-provider"><div class="ag-hero"><span class="ag-glyph">'+icon('Sparkles',20)+'</span><div><strong>模型接口</strong><p>对话与智能体共用；密钥不会进入笔记、备份或同步。</p></div><span class="ag-badge" data-ai-model-state role="status" data-state="'+(cfg.model?'ok':'')+'">'+ (cfg.model?'已配置模型':'尚未配置')+'</span></div>'+
 (!aiAvailable()?'<p class="ink-tip">浏览器版支持本地格式和外观修改；连接模型请使用 Windows 桌面版。</p>':'')+
 '<form id="ai-config" autocomplete="off">'+presetHTML(cfg.endpoint)+
 '<label class="ink-setting-field">API 基础地址<input name="endpoint" value="'+esc(cfg.endpoint)+'" placeholder="https://api.openai.com/v1" spellcheck="false" required></label>'+
 '<label class="ink-setting-field">API 密钥<input name="key" type="password" placeholder="本机免密服务可留空" maxlength="4096" autocomplete="new-password" spellcheck="false"></label>'+
 (canRemember()?'<div class="ink-key-option"><label class="ink-check"><input type="checkbox" name="remember">在这台电脑上记住密钥</label><span id="ai-key-state" role="status">正在检查…</span></div>':'<p class="subtle">仅本次运行有效。</p>')+
 '<div class="ink-model-field"><label class="ink-setting-field">模型名<input name="model" value="'+esc(cfg.model)+'" placeholder="自动获取或手动输入模型名" spellcheck="false"></label>'+
 '<button type="button" class="neutral" id="ai-models"'+disabled+'>获取模型</button>'+
 '<button type="button" class="neutral" id="ai-test"'+disabled+'>测试连接</button></div>'+
 '<details id="ai-model-list" hidden><summary>可用模型列表</summary><div role="group" aria-label="可用模型"></div></details>'+
 '<p class="subtle ink-ai-probe-hint">输入密钥后会向上方地址读取模型列表。测试连接会发送一句不含笔记的测试消息，服务商可能计费。</p>'+
 '<div id="ai-connection" role="status" aria-live="polite"></div>'+
 '<div class="ink-settings-actions"><button type="submit" class="primary">保存配置</button><button type="button" class="neutral ai-key-clear" data-setting-action="ai-clear">清除此地址的密钥</button><button data-act="ai" type="button" class="neutral ai-open-assistant">打开 AI 助手'+icon('ArrowUpRight',15)+'</button></div>'+
 '</form></section>'
}
export function bindProvider(root,ctx){
 const f=$('#ai-config',root)
 if(!f)return
 const {endpoint,key,model,remember}=f.elements
 const list=$('#ai-model-list',f),status=$('#ai-connection',f)
 const hint=$('#ai-key-state',f),submit=$('button[type=submit]',f),clear=$('[data-setting-action=ai-clear]',f)
 const badge=$('[data-ai-model-state]',root),presetHint=$('#ai-preset-hint',f)
 let remembered=false,lookup=0
 function previewBadge(){
  const changed=endpoint.value.trim()!==cfg.endpoint||model.value.trim()!==cfg.model||!!key.value.trim()||
   !!(remember&&!remember.disabled&&remember.checked!==remembered)
  badge.textContent=changed?'尚未保存':cfg.model?'已配置模型':'尚未配置'
  badge.dataset.state=!changed&&cfg.model?'ok':''
 }
 function updatePresets(){
  const selected=presetFor(endpoint.value)
  for(const el of f.querySelectorAll('[data-ai-preset]'))el.setAttribute('aria-pressed',String(el.dataset.aiPreset===selected))
  presetHint.textContent=selected==='qwen'?'默认使用北京地域。其他地域或专属业务空间，请填写密钥对应的兼容地址。':
   selected==='ollama'?'请先启动本机 Ollama，再点击「获取模型」。通常无需填写密钥。':''
  presetHint.hidden=!presetHint.textContent
  previewBadge()
 }
 function keyHint(){
  if(!remember)return
  const session=endpoint.value.trim()===cfg.endpoint&&!!cfg.key
  hint.textContent=remembered?(remember.checked?'已由当前 Windows 账户加密保存':'保存配置后将删除已记住的密钥'):(remember.checked?'仅当前 Windows 账户可使用':'仅本次运行有效')
  key.placeholder=remembered&&remember.checked||session?'已有密钥，留空沿用，输入新值可替换':'本机免密服务可留空'
 }
 async function checkKey(){
  if(!remember)return
  const turn=++lookup
  remembered=false;remember.checked=false;remember.disabled=submit.disabled=true
  hint.textContent='正在检查…'
  try{
   if(!endpoint.value.trim())return
   const address=readEndpoint(endpoint.value.trim())
   const stored=await credential('status',address)
   if(turn!==lookup||!f.isConnected)return
   remembered=remember.checked=stored
  }catch(err){if(turn===lookup)state(err.message||'无法读取密钥状态','error')}
  finally{if(turn===lookup){remember.disabled=submit.disabled=false;keyHint();previewBadge()}}
 }
 if(remember)remember.onchange=()=>{stop();keyHint();previewBadge();if(key.value.trim())autoDiscover()}
 let models=available.slice(),run=null,timer=null,serial=0
 function state(text='',kind=''){status.textContent=text;status.dataset.state=kind}
 function stop(){
  clearTimeout(timer);run?.abort();run=null;serial++
  f.removeAttribute('aria-busy')
 }
 function show(){
  list.hidden=!models.length
  const box=list.querySelector('[role=group]')
  box.replaceChildren()
  list.querySelector('summary').textContent='选择可用模型（'+models.length+'）'
  if(list.hidden){list.open=false;return}
  const nodes=document.createDocumentFragment()
  for(const id of models){
   const button=document.createElement('button')
   button.type='button';button.textContent=button.title=id
   button.setAttribute('aria-pressed',String(id===model.value))
   button.onclick=()=>{
    stop();model.value=id;previewBadge();list.open=false;state('已选模型，可测试连接或保存。')
    show()
   }
   nodes.append(button)
  }
  box.append(nodes)
 }
 function inputs(){
  const address=readEndpoint(endpoint.value.trim())
  // A retained key is usable only at the exact endpoint for which the user
  // supplied it. Editing the address never forwards another service's key.
  return {endpoint:address,key:key.value.trim()||(address===cfg.endpoint?cfg.key:''),model:model.value.trim(),useStored:!!(remembered&&remember?.checked)}
 }
 function invalidate(){
  stop();models=[];show();state()
 }
 function changeAddress(){
  invalidate()
  key.value='';key.placeholder='本机免密服务可留空';model.value=''
  if(endpoint.value.trim()===cfg.endpoint){
   model.value=cfg.model;models=available.slice();show()
  }else if(endpoint.value.trim())state('地址已更改，不会沿用原服务的密钥。')
  updatePresets();checkKey()
 }
 endpoint.oninput=changeAddress
 for(const button of f.querySelectorAll('[data-ai-preset]'))button.onclick=()=>{
  const id=button.dataset.aiPreset
  if(presetFor(endpoint.value)!==id){
   // Restore the exact previously configured path (e.g. DeepSeek /v1)
   // rather than borrowing its saved key for an equivalent-looking URL.
   endpoint.value=presetFor(cfg.endpoint)===id?cfg.endpoint:presets.find(([key])=>key===id)[2]
   changeAddress()
  }
  if(id==='custom'){endpoint.focus();endpoint.select()}
 }
 key.oninput=()=>{invalidate();previewBadge()}
 model.oninput=()=>{stop();list.open=false;state();previewBadge()}
 list.ontoggle=()=>{if(list.open)show()}
 function autoDiscover(){
  clearTimeout(timer)
  if(!aiAvailable())return
  timer=setTimeout(()=>{
   if(!f.isConnected||models.length||run)return
   if(key.value.trim()||/^http:\/\/(?:localhost|127\.|\[::1\])/i.test(endpoint.value.trim()))connect('models')
  },220)
 }
 key.onchange=autoDiscover
 endpoint.onchange=()=>{if(/^http:\/\/(?:localhost|127\.|\[::1\])/i.test(endpoint.value.trim()))autoDiscover()}
 async function connect(action){
  stop()
  const turn=serial
  run=new AbortController()
  f.setAttribute('aria-busy','true')
  const current=()=>turn===serial&&f.isConnected
  try{
   const input=inputs()
   guardCredentials(input.model,input.key);guardCredentials(input.endpoint,input.key)
   if(action==='models'||!input.model){
    state('正在读取模型列表…')
    const got=await request({...input,action:'models'},run.signal)
    if(!current())return
    const names=[...new Set((got.models||[]).filter(x=>typeof x==='string'&&x.length>0&&x.length<=256&&!/[\u0000-\u001f]/.test(x)))].slice(0,2500)
    for(const name of names)guardCredentials(name,input.key)
    models=names
    if(!models.length)throw Error('未获取到模型，请手动填写模型名后测试连接。')
    // Do not overwrite a manually entered, custom-routed model name.
    if(!input.model){model.value=preferChat(models);input.model=model.value;previewBadge()}
    show()
    state('已获取 '+models.length+' 个模型。'+(input.model?'请确认模型名后保存。':'请选择支持对话的模型。'),'ok')
    if(action==='models')return true
   }
   if(!input.model)throw Error('请先选择或填写聊天模型名。')
   if(action==='test'){
    state('正在测试 '+input.model+'…')
    await request({...input,action:'test'},run.signal)
    if(current())state('连接成功 · '+input.model+' 已响应。','ok')
   }else{
    if(remember){
     if(remember.disabled)throw Error('请稍候，正在检查密钥。')
     if(remember.checked&&!input.key&&!remembered)throw Error('请输入要记住的密钥。')
     if(remember.checked&&input.key){
      const saved=await credential('save',input.endpoint,input.key)
      if(!current())return false
      if(!saved)throw Error('未能保存密钥。')
      remembered=true
     }else if(!remember.checked&&remembered){
      const saved=await credential('forget',input.endpoint)
      if(!current())return false
      if(saved)throw Error('未能删除已记住的密钥。')
      remembered=false
     }
    }
    // Once protected, the key stays on the native side. The only web state
    // which persists is the provider address and model, never a secret.
    configureAI({...input,key:remembered?'':input.key,useStored:remembered,models})
    ctx.update('aiEndpoint',input.endpoint);ctx.update('aiModel',input.model)
    key.value='';keyHint();previewBadge();state(remembered?'已保存配置，重新打开后可直接使用。':input.key?'已保存配置。密钥仅本次运行有效。':'已保存配置。','ok');toast('已保存接口与模型配置')
   }
   return true
  }catch(err){
   if(current())state(scrubCredentials(err.message,key.value.trim())||'请求失败，请检查地址、密钥和模型名。','error')
   return false
  }finally{if(current()){run=null;f.removeAttribute('aria-busy')}}
 }
 $('#ai-models',f).onclick=()=>connect('models')
 $('#ai-test',f).onclick=()=>connect('test')
 f.onsubmit=e=>{e.preventDefault();connect('save')}
 clear.onclick=async()=>{
  invalidate();key.value=''
  const turn=serial
  const generation=++lookup
  try{
   const address=readEndpoint(endpoint.value.trim())
   if(remember){
    clear.disabled=submit.disabled=remember.disabled=true
    if(await credential('forget',address))throw Error('未能删除已记住的密钥。')
   }
   if(address===cfg.endpoint)configureAI({key:'',useStored:false,models:[]})
   if(generation!==lookup||!f.isConnected)return
   if(remember)remember.checked=remembered=false
   keyHint();previewBadge();if(turn===serial)state('已清除此地址的密钥。','ok')
  }catch(err){if(turn===serial)state(err.message||'清除密钥失败。','error')}
  finally{clear.disabled=false;if(remember&&generation===lookup)submit.disabled=remember.disabled=false}
 }
 const dialog=f.closest('dialog')
 dialog?.addEventListener('close',stop,{once:true})
 updatePresets();show();checkKey()
 return ()=>{dialog?.removeEventListener('close',stop);stop()}
}
