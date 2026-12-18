// The real offline renderer and browser storage, isolated from the network.
// Only native desktop methods are fixtures. These tests must not read real
// keys, contact a provider, install software or launch an agent.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')

;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const context=await browser.newContext({offline:true,viewport:{width:1300,height:825}})
  await context.addInitScript(()=>{
   const stored=new Set()
   const s=window.ai12={calls:[],jobs:[],credentials:[],updates:[],probe:'ready'}
   window.inkAICredential=async({action,endpoint,key})=>{
    s.credentials.push({action,endpoint,provided:!!key})
    if(action==='save'&&key)stored.add(endpoint)
    if(action==='forget')stored.delete(endpoint)
    return {saved:stored.has(endpoint)}
   }
   window.inkAI=async({action,endpoint,key,model,useStored})=>{
    s.calls.push({action,endpoint,provided:!!key,model,stored:!!useStored})
    if(action==='models'&&s.hold)return new Promise(resolve=>window.returnLate=()=>resolve({ok:true,models:['late-model']}))
    if(action==='models')return {ok:true,models:['sample-embed','demo-chat']}
    return {ok:true,text:'合成测试'}
   }
   window.inkAgentStart=async request=>{
    s.jobs.push(request)
    return {id:String(s.jobs.length)}
   }
   window.inkAgentPoll=async id=>{
    const job=s.jobs[Number(id)-1]
    if(job.action!=='check'&&job.action!=='status')throw Error('unexpected native job')
    if(s.probe==='missing')return {state:'error',error:'本机未找到兼容程序。',errorCode:'not-installed'}
    if(s.probe==='untrusted')return {state:'error',error:'OpenCode 版本或 SHA-256 不受信任，未运行。'}
    if(s.probe==='incomplete')return {state:'done'}
    if(s.probe==='hold')return {state:'running',status:'正在检查本机文件'}
    return {state:'done',version:'1.19.6',path:job.path||'D:\\测试安装\\opencode.exe',
     status:job.action==='check'?'本地连接已验证':'完成校验'}
   }
   window.inkAgentCancel=window.inkAgentReply=()=>({ok:true})
   window.inkDesktopUpdateEdition=async()=>'installed'
   window.inkDesktopGitHubUpdate=async()=>{throw Error('unexpected GitHub setup call')}
   window.inkDesktopRelease=async action=>{
    if(action!=='status')s.updates.push(action)
    return {state:'idle',github:true,automatic:false}
   }
  })
  const p=await context.newPage(),errors=[],net=[],dialogs=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/.test(r.url()))net.push(r.url())})
  p.on('dialog',d=>{dialogs.push(d.message());d.dismiss()})
  p.setDefaultTimeout(8500)
  const L=s=>p.locator(s)
  const shot=async name=>{
   if(process.env.AI_SCREENSHOTS)await L('#modal').screenshot({path:path.join(process.env.AI_SCREENSHOTS,'12-'+name+'.png')})
  }
  const width=async()=>assert.deepEqual(await L('#modal,#settings-content,.ink-ai-provider,.ag-settings,#ink-update,#release-channel').evaluateAll(nodes=>
    nodes.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.id||el.className)),[])
  const preset=async name=>{
   await L('[data-ai-preset='+name+']').click()
   await L('#ai-config [name=remember]:enabled').waitFor()
   assert.equal(await L('[data-ai-preset][aria-pressed=true]').getAttribute('data-ai-preset'),name)
  }
  const pane=target=>L('[data-ai-section='+target+']').click()
  const category=target=>L('#settings-nav [data-settings-cat='+target+']').click()
  const get=()=>p.evaluate(()=>window.ai12)
  const field=name=>L('#ai-config [name='+name+']')
  const addr=field('endpoint'),key=field('key'),model=field('model')
  const badge=L('[data-ai-model-state]')
  const setProbe=mode=>p.evaluate(mode=>window.ai12.probe=mode,mode)
  const status=state=>L('[data-ag-badge][data-state='+state+']').waitFor()
  const settings=()=>p.evaluate(()=>JSON.parse(Object.entries(localStorage).find(([name])=>name.startsWith('inkstone.agent.settings.1.'))[1]))
  await p.goto(pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href)
  await L('#editor .ProseMirror').waitFor()
  await L('#sidebar [data-act=settings]').click();await category('ai')
  assert.deepEqual(await L('[data-ai-preset]').allTextContents(),['DeepSeek','OpenAI','通义千问','Ollama 本地','自定义'])
  await preset('openai')
  assert.equal(await addr.inputValue(),'https://api.openai.com/v1')
  assert.notEqual(await badge.getAttribute('data-state'),'ok')
  const secret='ui12-not-a-real-saved-secret'
  await key.fill(secret)
  await field('remember').check()
  await L('#ai-models').click()
  await L('#ai-model-list').waitFor()
  assert.equal(await model.inputValue(),'demo-chat')
  await L('#ai-config [type=submit]').click()
  await L('[data-ai-model-state][data-state=ok]').waitFor()
  assert.equal(await badge.innerText(),'已配置模型')
  assert.equal(await key.inputValue(),'')
  assert.deepEqual((await get()).credentials.filter(r=>r.action==='save'),[{action:'save',endpoint:'https://api.openai.com/v1',provided:true}])
  assert.ok(!(await p.evaluate(()=>JSON.stringify(localStorage))).includes(secret))
  await width();await shot('provider')
  const before=(await get()).calls.length
  await key.fill('ui12-unsaved-test-value')
  await preset('deepseek')
  assert.equal(await badge.innerText(),'尚未保存')
  assert.equal(await addr.inputValue(),'https://api.deepseek.com')
  assert.equal(await key.inputValue(),'')
  assert.equal(await model.inputValue(),'')
  assert.ok(await L('#ai-model-list').isHidden())
  assert.ok(!(await field('remember').isChecked()))
  await p.evaluate(()=>window.ai12.hold=true)
  await L('#ai-models').click()
  await p.waitForFunction(()=>typeof window.returnLate==='function')
  assert.deepEqual((await get()).calls.slice(before),[{action:'models',endpoint:'https://api.deepseek.com',provided:false,model:'',stored:false}])
  await preset('qwen')
  assert.equal(await addr.inputValue(),'https://dashscope.aliyuncs.com/compatible-mode/v1')
  assert.match(await L('#ai-preset-hint').innerText(),/北京/)
  await p.evaluate(()=>{window.ai12.hold=false;window.returnLate()})
  assert.equal(await model.inputValue(),'')
  assert.ok(await L('#ai-model-list').isHidden())
  await preset('ollama')
  assert.equal(await addr.inputValue(),'http://localhost:11434/v1')
  assert.match(await L('#ai-preset-hint').innerText(),/本机 Ollama/)
  await preset('custom')
  assert.equal(await addr.inputValue(),'')
  assert.ok(await addr.evaluate(el=>el===document.activeElement))
  await addr.fill('https://example.invalid/custom')
  await field('remember').waitFor()
  await preset('openai')
  assert.equal((await get()).calls.length,before+1,'preset selection must not initiate model requests')
  assert.equal(await model.inputValue(),'demo-chat')
  assert.ok(await field('remember').isChecked())
  assert.equal(await key.inputValue(),'')
  await L('#ai-test').click()
  await L('#ai-connection[data-state=ok]').filter({hasText:'连接成功'}).waitFor()
  assert.deepEqual((await get()).calls.at(-1),{action:'test',endpoint:'https://api.openai.com/v1',provided:false,stored:true,model:'demo-chat'})
  await addr.fill('https://api.deepseek.com/v1')
  await field('remember').waitFor()
  await model.fill('legacy-route')
  await L('#ai-config [type=submit]').click()
  await L('[data-ai-model-state][data-state=ok]').waitFor()
  await preset('ollama');await preset('deepseek')
  assert.equal(await addr.inputValue(),'https://api.deepseek.com/v1','retain the exact saved path when returning to a known provider')
  assert.equal(await model.inputValue(),'legacy-route')
  assert.ok(!await field('remember').isChecked())
  assert.equal((await get()).jobs.length,0)
  await pane('agent');await status('ok')
  assert.equal(await L('[data-ag-badge]').innerText(),'已就绪')
  assert.deepEqual((await get()).jobs,[{action:'status',path:'',timeoutSec:30}])
  assert.ok(!(await L('#ag-status').innerText()).includes('测试安装'))
  assert.ok(await L('[data-ag-cancel]').isHidden())
  assert.deepEqual(await L('[data-ag-choice=permission]').allTextContents(),['只读模式','全部确认','安全自动','完全信任'])
  assert.equal(await L('[data-ag-scope]').count(),0,'Reference selection no longer belongs to settings')
  await width();await shot('agent')
  await L('[data-ag-choice=permission][data-value=readonly]').click()
  assert.equal((await settings()).permission,'readonly')
  await pane('ai');await setProbe('missing');await pane('agent');await status('missing')
  assert.equal(await L('[data-ag-badge]').innerText(),'未安装')
  assert.equal(await L('[data-ag-choice=permission][aria-pressed=true]').innerText(),'只读模式')
  assert.ok(await L('[data-ag-maintain=install]').isEnabled())
  for(const mode of ['untrusted','incomplete']){
   await pane('ai');await setProbe(mode);await pane('agent');await status('error')
   assert.equal(await L('[data-ag-badge]').innerText(),'未通过')
   assert.match(await L('#ag-status').innerText(),mode==='untrusted'?/SHA-256/:/不完整/)
  }
  await pane('ai');await setProbe('hold');await pane('agent');await status('pending')
  const queued=(await get()).jobs.length
  await pane('ai');await pane('agent');await status('pending')
  assert.equal((await get()).jobs.length,queued)
  await setProbe('ready');await status('ok')
  assert.ok((await get()).jobs.every(o=>o.action==='status'&&Object.keys(o).length===3))
  await L('[data-ag-maintain=check]').click()
  await L('#ag-status').filter({hasText:'本地连接已验证'}).waitFor()
  assert.equal((await get()).jobs.at(-1).action,'check')
  await category('about')
  await L('#release-check').waitFor()
  assert.ok(await L('#release-gh-token').isHidden())
  assert.ok(await L('#release-source').isHidden())
  assert.ok(await L('#update-choose').isHidden())
  assert.ok(await L('#ink-update img.update-mark').evaluate(el=>el.src===document.querySelector('#inkstone-brand-icon').href&&el.naturalWidth>0))
  assert.deepEqual((await get()).updates,[])
  await L('#release-check').click()
  assert.deepEqual((await get()).updates,['check'])
  await width();await shot('about')
  await p.setViewportSize({width:625,height:545})
  await p.evaluate(()=>document.documentElement.dataset.theme='dark')
  await L('#update-project').click()
  await p.waitForFunction(()=>!document.querySelector('.update-link-dialog'))
  await width();await shot('about-dark')
  await category('ai');await status('ok');await width()
  await shot('agent-dark')
  await pane('ai');await preset('qwen')
  await width();await shot('provider-dark')
  assert.deepEqual(errors,[]);assert.deepEqual(net,[]);assert.deepEqual(dialogs,[])
  console.log('PASS AI & About settings: five endpoint presets, credential isolation, stale response rejection, local health statuses and single-flight, no global reading scope, permission persistence, real product icon, no external-link overlay, one-click configured updates, narrow dark mode. Chromium offline + native fixtures.')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
