// Real Inkstone renderer, IndexedDB, Tiptap and Command Registry; only the
// WebView RPC is a deterministic test double. No network, credentials or LLM.
// The Go/renderer integration harness separately exercises real OpenCode.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const ctx=await browser.newContext({offline:true,viewport:{width:1366,height:820}})
  await ctx.addInitScript(()=>{
   window.calls=[];window.replies=[];window.cancels=[];window.chats=[];window.jobs={};window.next=[]
   window.inkAI=async req=>{
    if(req.action==='models')return {ok:true,models:['test-chat','test-tools']}
    window.chats.push(req)
    return {ok:true,text:'正文 **加粗**\n\n| 甲 | 乙 |\n|---|---|\n|1|2|\n\n~~~js\nalert(1)\n~~~\n\n<img src="https://untrusted.invalid" onerror="window.injection=true"><button id="ag-approve" data-act="new">伪按钮</button>\n\n[不可信](javascript:alert(1))'}
   }
   window.inkAgentStart=async req=>{
    window.calls.push(req)
    const id='fixture-'+window.calls.length
    window.jobs[id]={q:window.next.map(([name,args={},ro=true],i)=>({id:id+'-'+i,name,arguments:args,readOnly:ro,requiresConfirmation:!ro})),action:req.action}
    return {id}
   }
   window.inkAgentPoll=async id=>{
    const job=window.jobs[id]
    if(window.expireWrite&&job.q[0]?.name==='append_note'&&++window.expireWrite===3){
     window.expireWrite=0;return {state:'error',error:'过期授权'}
    }
    if(window.closedJob===id)return {state:'error',error:'已过期'}
    if(job.action!=='run')return {state:'done',path:'C:/test/managed.exe',version:'1.19.6',pinned:'1.19.6',status:'测试服务已响应',logs:['测试服务已响应']}
    if(job.q.length)return {state:'running',call:job.q[0],status:'请求 '+job.q[0].name}
    if(window.hold)return {state:'running',status:'等待模型'}
    return {state:'done',status:'任务结束',tokens:301,version:'1.19.6',text:'收到应用返回的工具结果。'}
   }
   window.inkAgentReply=async(id,callId,result)=>{
    const q=window.jobs[id].q
    if(q[0]?.id!==callId)throw Error('unexpected replay')
    window.replies.push({id,call:q.shift(),result})
    return {ok:true}
   }
   window.inkAgentCancel=async id=>{window.cancels.push(id);return {ok:true}}
  })
  const p=await ctx.newPage(),L=s=>p.locator(s),errors=[],external=[]
  const dock=require('./ai-controls.js').default(p)
  p.setDefaultTimeout(8500)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url())})
  p.on('dialog',d=>d.accept())
  await p.goto(pathToFileURL(path.resolve(process.argv[2]||path.resolve(__dirname,'../dist/index.html'))).href)
  const editor=L('#editor .ProseMirror'),first=L('#editor .ProseMirror>p').first()
  const open=()=>L('.context-actions [data-act=ai]').click()
  const send=async text=>{await L('#ai-prompt').fill(text);await L('#ai-send').click()}
  const setMode=dock.mode
  const approve=()=>L('#ag-approve').click()
  const ready=state=>L('#ag-task[data-state='+state+']').waitFor()
  const decision=L('[data-ag-review=change]')
  const snapshot=()=>p.evaluate(()=>({calls:window.calls,replies:window.replies,cancels:window.cancels}))
  const scenario=async(m,calls,text,scope='current')=>{
   await setMode(m)
   await dock.scope(scope)
   await p.evaluate(next=>{window.next=next;window.replies=[]},calls)
   const before=(await snapshot()).calls.length
   await send(text)
   await L('[data-ag-review=disclosure]').waitFor()
   assert.equal((await snapshot()).calls.length,before,'no call before task-specific consent')
   await approve()
  }
  const theme=()=>L('html').getAttribute('data-theme')
  const undo=async()=>{await L('#ag-undo').click();await L('.ink-secondary-confirm [data-open-update]').click();await L('#ag-task').filter({hasText:'已撤销本次修改'}).waitFor()}
  const screenshot=async name=>{if(process.env.AI_SCREENSHOTS)await p.screenshot({path:path.join(process.env.AI_SCREENSHOTS,'agent-'+name+'.png')})}
  await editor.waitFor();await open()
  assert.equal(await dock.readMode(),'chat')
  await L('[data-copilot=settings]').click()
  await L('#ai-config [name=key]').fill('fixture-only-not-real')
  await L('#ai-models').click();await L('#ai-model-list').waitFor()
  await L('#ai-config [type=submit]').click();await L('#ai-config [data-act=ai]').click()
  const before=await editor.innerHTML()
  await send('把主题切换到深色，全文改成 14 号字')
  await L('.cp-markdown table').waitFor()
  assert.equal(await L('.cp-markdown pre code').count(),1)
  assert.equal(await L('.cp-markdown a,.cp-markdown img,.cp-markdown button').count(),0)
  assert.equal(await editor.innerHTML(),before);assert.equal(await theme(),'light')
  assert.equal((await snapshot()).calls.length,0)
  const sent=await p.evaluate(()=>window.chats.length)
  await send('不要将 fixture-only-not-real 写入对话')
  await L('#ai-state').filter({hasText:'密钥'}).waitFor()
  assert.equal(await p.evaluate(()=>window.chats.length),sent)
  await L('#ai-prompt').fill('')
  await dock.settings()
  await L('[data-ag-maintain=check]').click()
  await L('#ag-status').filter({hasText:'1.19.6'}).waitFor()
  assert.equal((await snapshot()).calls.at(-1).key,undefined)
  await L('[data-ag-section=limits]>summary').click()
  await L('[data-ag-pref=maxSteps]').fill('12')
  await L('[data-ag-pref=maxSteps]').press('Tab')
  await screenshot('overview')
  await L('[data-ag-section=tools]>summary').click()
  const toggle=L('[data-ag-tool=toggle_sidebar]')
  await L('.ag-tools details').filter({has:toggle}).locator('summary').click()
  await toggle.uncheck()
  await screenshot('settings')
  await L('#modal [data-act=close]').click()
  await dock.model('test-tools')
  await dock.effort('high')
  await scenario('ask',[
   ['get_current_note'],['get_setting',{id:'aiKey'}],['switch_theme',{theme:'dark'},false]
  ],'请读当前笔记并总结')
  await ready('done')
  const ask=await snapshot(),request=ask.calls.at(-1)
  assert.equal(request.mode,'agent')
  assert.equal(request.maxSteps,12)
  assert.equal(request.model,'test-tools')
  assert.equal(request.effort,'high')
  assert.ok(request.tools.length>0&&request.tools.every(t=>t.readOnly))
  assert.ok(!request.prompt.includes('fixture-only-not-real')&&!request.prompt.includes('你的本地笔记库'))
  assert.ok(ask.replies[0].result.verified)
  assert.ok(!ask.replies[1].result.ok&&!ask.replies[2].result.ok)
  assert.equal(await theme(),'light')
  assert.equal(await L('[data-ag-source]').count(),1)
  assert.equal(await L('[data-ag-step=verified]').count(),1)
  assert.equal(await L('[data-ag-step=failed]').count(),2)
  await screenshot('ask')
  await L('[data-ag-source]').first().click()
  await scenario('plan',[['get_layout'],['toggle_focus_mode',{enabled:true},false]],'规划一次夜间写作')
  await ready('done')
  assert.ok(!(await snapshot()).replies[1].result.ok)
  assert.equal(await L('#ag-use-plan').count(),0,'a planning prompt does not expose a separate execution route')
  assert.equal(await dock.readMode(),'agent')
  assert.ok((await snapshot()).calls.at(-1).tools.every(t=>t.readOnly))
  await dock.permission('readonly')
  await scenario('agent',[['update_setting',{id:'theme',value:'dark'},false]],'只读检查')
  await ready('done')
  assert.ok((await snapshot()).calls.at(-1).tools.every(t=>t.readOnly))
  assert.equal(await theme(),'light')
  await dock.permission('trust')
  await scenario('agent',[
   ['append_note',{text:'直接执行的可撤销段落'},false],
   ['toggle_sidebar',{enabled:false},false],
   ['get_app_info'],
   ['rename_note',{title:'必须审核'},false]
  ],'直接追加，禁用工具不可用，敏感写入需确认')
  await decision.filter({hasText:'直接执行的可撤销段落'}).waitFor()
  assert.doesNotMatch(await editor.innerText(),/直接执行的可撤销段落/)
  await approve()
  await decision.filter({hasText:'必须审核'}).waitFor()
  assert.match(await editor.innerText(),/直接执行的可撤销段落/)
  const direct=await snapshot()
  assert.ok(direct.replies[0].result.approved&&direct.replies[0].result.operationId)
  assert.ok(!direct.replies[1].result.ok)
  assert.equal(direct.replies[2].result.permission,'confirm')
  assert.notEqual(await L('#title').inputValue(),'必须审核')
  await L('#ag-decline').click();await ready('cancelled')
  await undo();assert.ok(!(await editor.innerText()).includes('直接执行的可撤销段落'))
  console.log('PASS reference requires distinct write confirmation even under trust + actual undo, disabled sidebar rejected, sensitive rename paused and declined')
  await p.evaluate(()=>window.expireWrite=1)
  await scenario('agent',[['append_note',{text:'不得写入过期请求'},false]],'再次轮询时原请求已失效')
  await decision.waitFor();await approve()
  await ready('cancelled')
  assert.ok(!(await editor.innerText()).includes('不得写入过期请求'))
  console.log('PASS trust still rechecks the live call and aborts expired writes')
  await dock.permission('confirm')
  await scenario('agent',[
   ['get_setting',{id:'theme'}],['batch_update_settings',{settings:{size:16,line:1.8,theme:'dark'}},false],
   ['get_settings',{ids:['theme','line','size']}],['create_note',{title:'工作测试 24',table:[['任务','状态'],['校对','未完成']]},false],
   ['get_current_note']
  ],'切换为深色，16 号字、1.8 行距，创建工作测试 24 表格')
  await decision.waitFor()
  assert.equal(await theme(),'light')
  assert.ok(!(await snapshot()).calls.at(-1).tools.some(t=>t.name==='toggle_sidebar'))
  assert.ok(await L('.ag-diff pre').count()===2)
  await screenshot('review')
  await approve()
  await decision.filter({hasText:'工作测试 24'}).waitFor()
  assert.equal(await theme(),'dark')
  assert.equal(await editor.evaluate(el=>getComputedStyle(el).fontSize),'16px')
  assert.equal(await L('html').evaluate(el=>el.style.getPropertyValue('--line')),'1.8')
  await approve();await ready('done')
  assert.equal(await L('#title').inputValue(),'工作测试 24')
  await L('#editor table').waitFor()
  const answer=await snapshot()
  assert.equal(answer.replies.length,5)
  assert.ok(answer.replies.slice(0,4).every(r=>r.result.ok&&r.result.verified));assert.equal(answer.replies[4].result.ok,false,"newly opened note is outside the original explicit read scope")
  assert.ok(answer.replies[1].result.approved&&answer.replies[3].result.approved)
  await screenshot('result')
  await undo();assert.equal(await theme(),'light');assert.notEqual(await L('#title').inputValue(),'工作测试 24')
  await scenario('agent',[['switch_theme',{theme:'dark'},false],['update_setting',{id:'size',value:28},false]],'分两步调整主题和字号')
  await decision.waitFor();await approve()
  await decision.filter({hasText:'28'}).waitFor()
  await L('#ai-stop').click();await ready('cancelled')
  assert.equal(await theme(),'dark');assert.ok((await snapshot()).cancels.length)
  assert.notEqual(await editor.evaluate(el=>getComputedStyle(el).fontSize),'28px')
  await undo();assert.equal(await theme(),'light')
  await scenario('agent',[['switch_theme',{theme:'dark'},false]],'过期确认不应执行')
  await decision.waitFor()
  await p.evaluate(()=>window.closedJob=Object.keys(window.jobs).at(-1))
  await approve();await ready('cancelled')
  assert.equal(await theme(),'light')
  await scenario('agent',[['switch_theme',{theme:'dark'},false]],'取消写入')
  await decision.waitFor();await L('#ag-decline').click()
  await ready('cancelled')
  assert.equal(await theme(),'light')
  await dock.clearReferences()
  assert.equal(await L('[data-cp-remove-note]').count(),0)
  await scenario('ask',[['get_app_state'],['get_current_note']],'只读应用，不要访问笔记','app')
  await ready('done')
  const app=await snapshot()
  assert.ok(!app.calls.at(-1).tools.some(t=>t.name==='get_current_note'))
  assert.equal((await snapshot()).replies[0].result.active,null)
  assert.equal((await snapshot()).replies[1].result.ok,false)
  await scenario('ask',[['search_notes',{query:'本地笔记库'}]],'定位完整段落','library')
  await ready('done')
  await L('[data-ag-source]').first().click()
  await setMode('agent');await dock.permission('confirm');await dock.scope('current')
  const select=async()=>{
   const box=await first.evaluate(el=>{
    const r=document.createRange();r.setStart(el.firstChild,0);r.setEnd(el.firstChild,3)
    const {x,y,width,height}=r.getBoundingClientRect()
    return {x,y:y+height/2,w:width}
   })
   await p.mouse.move(box.x+.4,box.y);await p.mouse.down();await p.mouse.move(box.x+box.w-.4,box.y,{steps:9});await p.mouse.up()
   await p.waitForFunction(()=>window.getSelection().toString().length===3)
  }
  await first.scrollIntoViewIfNeeded()
  await select()
  const original=await editor.innerHTML()
  await scenario('agent',[['get_selection'],['replace_selection',{text:'此处为'},false]],'只替换选区','selection')
  await decision.waitFor()
  const quoted=await snapshot()
  assert.deepEqual(quoted.replies[0].result.text,'这里是')
  assert.ok(!quoted.calls.at(-1).tools.some(t=>t.name==='read_note'))
  assert.ok(!JSON.stringify(quoted.replies[0]).includes('你的本地笔记库'))
  await approve();await ready('done')
  assert.match(await first.innerText(),/^此处为你的本地/)
  await undo();assert.equal(await editor.innerHTML(),original)
  await scenario('agent',[['switch_theme',{theme:'dark'},false]],'持久化主题','app')
  await decision.waitFor();await approve();await ready('done')
  assert.equal(await theme(),'dark')
  assert.ok(!await p.evaluate(()=>JSON.stringify(localStorage).includes('fixture-only-not-real')))
  assert.ok(!await p.evaluate(()=>window.injection))
  await p.reload();await editor.waitFor();assert.equal(await theme(),'dark')
  await open()
  assert.equal(await dock.readMode(),'chat')
  await dock.settings()
  assert.equal(await L('[data-ag-pref=maxSteps]').inputValue(),'12')
  assert.equal(await L('[data-ag-tool=toggle_sidebar]').isChecked(),false)
  await L('[data-ag-section=history]>summary').click()
  await L('[data-ag-undo]').first().click();await L('.ink-secondary-confirm [data-open-update]').click()
  await p.waitForFunction(()=>document.documentElement.dataset.theme==='light')
  await L('#modal [data-act=close]').click()
  await setMode('agent')
  await p.setViewportSize({width:895,height:595})
  await screenshot('compact')
  assert.ok(await L('#ink-copilot').evaluate(el=>el.scrollWidth<=el.clientWidth))
  assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  console.log('PASS offline bridge fixture: Chat isolation, safe Markdown, no credential echo, diagnostics and local policy, real Ask/Plan/Agent registry, app-only and selection scopes, verified settings + table, review, stop, stale guard, task and restart undo')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})


