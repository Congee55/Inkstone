// Real packaged UI, registry, permission switches and persistence. Only the
// native runner and model transport are substituted, in an isolated profile.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const fs=require('node:fs')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const ctx=await browser.newContext({offline:true,viewport:{width:1366,height:768}})
  await ctx.addInitScript(()=>{
   const mock=window.policy29={requests:[],results:[],queue:[],rejectStorage:false}
   const write=Storage.prototype.setItem
   Storage.prototype.setItem=function(key,value){
    if(mock.rejectStorage&&key.startsWith('inkstone.agent.settings.1.'))throw new DOMException('test','QuotaExceededError')
    return write.call(this,key,value)
   }
   window.inkAI=()=>({ok:true,models:['model-fixture'],text:'离线测试'})
   window.inkAgentStart=async request=>{
    mock.requests.push(request)
    return {id:'policy-'+mock.requests.length}
   }
   window.inkAgentPoll=async()=>mock.requests.at(-1).action==='status'?
    {state:'done',status:'本机校验通过',version:'1.19.6',pinned:'1.19.6',path:'C:\\测试路径\\opencode.exe'}:mock.requests.at(-1).action==='check'?
    {state:'done',status:'OpenCode 1.19.6 与砚记 MCP 已通过连接检查，独立进程已释放',version:'1.19.6',pinned:'1.19.6',path:'C:\\测试路径\\opencode.exe'}:
    mock.queue.length?{state:'running',call:mock.queue[0]}:{state:'done',text:'测试任务结束'}
   window.inkAgentReply=async(id,callId,result)=>{
    if(mock.queue.shift().id!==callId)throw Error('mismatched reply')
    mock.results.push(result)
    return {ok:true}
   }
   window.inkAgentCancel=id=>{mock.cancelled=id;return {ok:true}}
  })
  const p=await ctx.newPage(),errors=[],net=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',req=>{if(/^https?:/.test(req.url()))net.push(req.url())})
  p.setDefaultTimeout(7000)
  const L=s=>p.locator(s),dock=require('./ai-controls.js').default(p)
  const close=()=>L('#modal [data-act=close]').first().click()
  const open=async()=>{
   await L('.ProseMirror').waitFor()
   await L('.context-actions [data-act=ai],#toolbar [data-act=ai]').first().click()
  }
  const manage=async()=>{
   await dock.mode('agent')
   await dock.open('access')
   await dock.open('tools')
   await L('[data-ag-section=tools][open]').waitFor()
   assert.ok(await L('[data-ag-tool-search]').evaluate(el=>el===document.activeElement))
  }
  const shot=async name=>{
   if(process.env.AI_SCREENSHOTS)await L('#modal').screenshot({path:path.join(process.env.AI_SCREENSHOTS,'29-'+name+'.png')})
  }
  const choice=(kind,value)=>L(`[data-ag-choice="${kind}"][data-value="${value}"]`).click()
  const filter=key=>L(`[data-ag-filter="${key}"]`).click()
  const search=L('[data-ag-tool-search]')
  const tool=name=>L(`[data-ag-tool="${name}"]`)
  const row=name=>L('.ag-tool').filter({has:tool(name)})
  const ids=()=>L('.ag-tool:visible [data-ag-tool]').evaluateAll(items=>items.map(e=>e.dataset.agTool))
  const config=()=>p.evaluate(()=>{const v=JSON.parse(Object.entries(localStorage).find(([k])=>k.startsWith('inkstone.agent.settings.1.'))[1]);return {...v,disabled:v.disabled.filter(id=>id!=='request_empty_trash')}})
  const group=label=>L(`[data-ag-module="${label}"]`)
  const batch=(label,key)=>group(label).locator(`[data-ag-batch="${key}"]`).click()
  const confirm=()=>L('[data-ag-batch-apply]').click()
  const checkWidth=async()=>{
   assert.deepEqual(await L('#settings-content,.ag-settings,.ag-authorization,.ag-tool-controls,.ag-tools').evaluateAll(
    list=>list.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className||n.id)),[])
  }
  await p.goto(pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href)
  await open();await dock.open('settings')
  await L('#ai-config [name=key]').fill('not-a-real-key-29')
  await L('#ai-models').click();await L('#ai-model-list').waitFor()
  await L('#ai-config [type=submit]').click()
  await L('#ai-connection[data-state=ok]').waitFor()
  await L('[data-ai-section=agent]').click()
  await L('[data-ag-maintain=check]').click()
  await L('[data-ag-badge][data-state=ok]').waitFor()
  const status=await L('#ag-status').textContent()
  assert.equal(status.match(/1\.19\.6/g).length,1)
  assert.ok(!status.includes('测试路径'))
  assert.ok((await L('[data-ag-detected]').textContent()).includes('测试路径'))
  await shot('permissions-home')
  await close();await manage()
  const go=fs.readFileSync(path.resolve(__dirname,'../agent_mcp.go'),'utf8')
  const native=kind=>go.split('const agent'+kind+'IDs = '+String.fromCharCode(96))[1].split(String.fromCharCode(96))[0].trim().split(/\s+/).sort()
  assert.deepEqual((await L('[data-ag-tool]').evaluateAll(rows=>rows.map(el=>el.dataset.agTool))).sort(),[...native('Read'),...native('Write')].sort())
  assert.deepEqual(await L('[data-ag-tool]:not(:checked)').evaluateAll(rows=>rows.map(n=>n.dataset.agTool)),['request_empty_trash'])
  await search.fill('request_empty_trash')
  assert.match(await row('request_empty_trash').innerText(),/不可撤销/)
  assert.ok(await group('应用').locator('[data-ag-batch=enable]').isDisabled(),'no bulk enable for irreversible review')
  await tool('request_empty_trash').click()
  await L('.ag-batch-dialog').waitFor()
  assert.match(await L('.ag-batch-dialog').innerText(),/不允许自动或直接清空/)
  await confirm()
  assert.equal((await config()).allowTrashReview,true)
  assert.ok(await tool('request_empty_trash').isChecked())
  await tool('request_empty_trash').uncheck()
  assert.equal((await config()).allowTrashReview,false)
  await search.fill('')
  assert.equal(await L('.ag-settings select').count(),0)
  await checkWidth();await shot('permissions')
  await filter('read');assert.deepEqual((await ids()).sort(),native('Read'))
  await filter('write');assert.deepEqual((await ids()).sort(),native('Write'))
  await filter('limited')
  assert.ok((await ids()).includes('read_pdf'))
  assert.match(await row('read_pdf').textContent(),/不开放笔记/)
  assert.equal(await L('[data-ag-scope]').count(),0)
  await L('[data-ag-pref=attachments]').check()
  // Toggling attachment permission does not grant any note in the absence of references.
  assert.ok((await ids()).includes('read_pdf'))
  assert.ok((await ids()).includes('read_note'))
  await choice('permission','readonly')
  assert.ok((await ids()).includes('switch_theme'))
  await choice('permission','confirm')
  await L('[data-ag-pref=attachments]').uncheck()
  await filter('all')
  await group('布局').locator('summary').click()
  await search.fill('切换主题')
  assert.deepEqual(await ids(),['switch_theme'])
  await search.press('Escape')
  assert.equal(await search.inputValue(),'')
  assert.equal(await group('布局').getAttribute('open'),'')
  await search.fill('SWITCH_')
  assert.deepEqual((await ids()).sort(),['switch_note_tab','switch_theme'])
  await L('[data-ag-descriptions]').click()
  await row('switch_theme').locator('.ag-tool-meta').waitFor()
  await shot('permissions-filter')
  await batch('布局','disable')
  assert.equal(await L('.ag-batch-dialog li').count(),2)
  assert.ok(await L('[data-ag-batch-cancel]').evaluate(el=>el===document.activeElement))
  await p.keyboard.press('Escape')
  assert.equal(await tool('switch_theme').isChecked(),true)
  assert.equal(await L('#modal').isVisible(),true)
  await batch('布局','disable')
  await shot('permissions-review')
  await confirm()
  assert.deepEqual((await config()).disabled.sort(),['switch_note_tab','switch_theme'])
  assert.ok(await tool('toggle_focus_mode').isChecked())
  await L('[data-ag-undo-permissions]').click()
  await confirm()
  assert.deepEqual((await config()).disabled,[])
  await tool('switch_theme').uncheck()
  assert.deepEqual((await config()).disabled,['switch_theme'])
  await search.fill('')
  await filter('off')
  assert.deepEqual((await ids()).sort(),['request_empty_trash','switch_theme'])
  await search.fill('switch_theme')
  await p.evaluate(()=>window.policy29.rejectStorage=true)
  await tool('switch_theme').click()
  assert.ok(!await tool('switch_theme').isChecked())
  assert.match(await L('[data-ag-feedback]').textContent(),/未保存/)
  await p.evaluate(()=>window.policy29.rejectStorage=false)
  await tool('switch_theme').check()
  assert.ok(await search.evaluate(el=>document.activeElement===el),'after last filtered tool disappears, search regains focus')
  await L('[data-ag-undo-permissions]').click()
  assert.deepEqual((await config()).disabled,['switch_theme'])
  await search.fill('不存在此工具')
  await L('[data-ag-no-tools]').waitFor()
  await L('[data-ag-reset]').click()
  assert.equal(await search.inputValue(),'')
  await close()
  await p.reload();await open();await manage()
  assert.equal(await tool('switch_theme').isChecked(),false)
  await p.setViewportSize({width:620,height:544})
  await p.evaluate(()=>document.documentElement.dataset.theme='dark')
  await search.fill('read_pdf')
  await L('[data-ag-descriptions]').click()
  await checkWidth();await shot('permissions-dark')
  await close()
  await p.setViewportSize({width:1366,height:768})
  await p.evaluate(()=>{
   document.documentElement.dataset.theme='light'
   window.policy29.queue=[
    {id:'one',name:'switch_theme',arguments:{theme:'dark'},readOnly:false,requiresConfirmation:true},
    {id:'two',name:'execute_command',arguments:{id:'switch_theme',args:{theme:'dark'}},readOnly:false,requiresConfirmation:true},
    {id:'three',name:'get_setting',arguments:{id:'theme'},readOnly:true,requiresConfirmation:false}
   ]
  })
  await L('#ai-prompt').fill('测试授权范围')
  await L('#ai-send').click()
  await L('[data-ag-review=disclosure] #ag-approve').click()
  await L('#ag-task[data-state=done]').waitFor()
  const receipts=await p.evaluate(()=>({tools:window.policy29.requests.at(-1).tools.map(t=>t.name),results:window.policy29.results}))
  assert.ok(!receipts.tools.includes('switch_theme')&&!receipts.tools.includes('read_pdf'))
  assert.ok(receipts.tools.includes('execute_command'))
  assert.deepEqual(receipts.results.map(r=>r.ok),[false,false,true])
  assert.equal(await L('html').getAttribute('data-theme'),'light')
  // Opening the main settings is still possible while the sidebar is busy.
  // Revoking a tool must invalidate a pending confirmation and abort the RPC.
  await p.evaluate(()=>window.policy29.queue=[
   {id:'revoked',name:'toggle_focus_mode',arguments:{enabled:true},readOnly:false,requiresConfirmation:true}
  ])
  await L('#ai-prompt').fill('准备进入专注模式')
  await L('#ai-send').click()
  await L('[data-ag-review=disclosure] #ag-approve').click()
  await L('[data-ag-review=change]').waitFor()
  await L('#sidebar [data-act=settings]').click()
  await L('[data-settings-cat=ai]').click()
  await L('[data-ai-section=agent]').click()
  await L('[data-ag-section=tools]>summary').click()
  await search.fill('toggle_focus_mode')
  await tool('toggle_focus_mode').uncheck()
  await close()
  await L('#ag-task[data-state=cancelled]').waitFor()
  assert.equal(await L('#ag-approve').count(),0)
  assert.ok(await p.evaluate(()=>window.policy29.cancelled==='policy-'+window.policy29.requests.length))
  assert.equal(await p.evaluate(()=>window.policy29.results.length),3,'no affirmative response after revocation')
  assert.ok(await L('#app').evaluate(el=>!el.classList.contains('focus')))
  assert.deepEqual(net,[]);assert.deepEqual(errors,[])
  console.log('PASS AI 0.2.9: all registered tools, policy-aware filters, batch preview/cancel/undo, quota rollback, persistent disables, direct and nested denial, revocation during review, narrow dark layout, offline bridge.')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
