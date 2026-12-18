const {chromium}=require('playwright'),{pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict')
;(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']})
 try{
  const ctx=await b.newContext({offline:true,viewport:{width:1430,height:920}})
  await ctx.addInitScript(()=>{
   window.modelCalls=[];window.webCalls=[];window.webPolicy=[]
   document.addEventListener('securitypolicyviolation',e=>window.webPolicy.push(e.violatedDirective))
   window.inkAI=async q=>{
    window.modelCalls.push(q)
    if(q.action==='models')return {ok:true,models:['sandbox-chat']}
    if(q.action==='test')return {ok:true}
    return {ok:true,text:'模型收到本轮用户主动发送的资料。'}
   }
   window.inkAIWebStart=async address=>{window.webCalls.push(address);return 'job-demo'}
   window.inkAIWebPoll=async()=>({state:'ready',kind:'text/html',label:'example.org',text:'<article><img src="https://untrusted.example.invalid/w.png" onerror="window.__scriptRan=2"><p onclick="window.__scriptRan=3">外部资料标记 W23-ONE</p><script>window.__scriptRan=1</script></article>'})
  })
  const p=await ctx.newPage(),errors=[]
  const dock=require('./ai-controls.js').default(p)
  p.setDefaultTimeout(8500);p.on('pageerror',e=>errors.push(e.message))
  await p.goto(pathToFileURL(path.resolve(process.argv[2]||path.resolve(__dirname,'../dist/index.html'))).href)
  await p.locator('#editor .ProseMirror').waitFor()
  await p.locator('.context-actions [data-act=ai]').click()
  await p.locator('[data-copilot=settings]').click()
  await p.locator('#ai-config [name=model]').fill('sandbox-chat')
  await p.locator('#ai-config [type=submit]').click()
  await p.locator('#ai-config [data-act=ai]').click()
  const picker=async()=>{
   await dock.references('attachments')
   await p.locator('[data-cp-web-url]').fill('https://example.org/article')
   const before=await p.evaluate(()=>window.webCalls.length)
   await p.locator('[data-copilot=preview-web]').click()
   await p.locator('[data-copilot=add-web-result]').waitFor()
   assert.equal(await p.evaluate(()=>window.webCalls.length),before+1)
   assert.equal(await p.evaluate(()=>window.__scriptRan),undefined)
   await p.locator('[data-copilot=add-web-result]').click()
   await p.locator('[data-cp-remove-tool]').waitFor()
  }
  const send=async s=>{
   await p.locator('#ai-prompt').fill(s);await p.locator('#ai-send').click()
   await p.locator('#ai-prompt').filter({visible:true}).waitFor()
   await p.waitForFunction(()=>!document.querySelector('#ai-stop'))
  }
  await send('/网页 https://example.org/never-auto-read')
  assert.equal(await p.evaluate(()=>window.webCalls.length),0)
  await p.evaluate(()=>{window.modelCalls=window.modelCalls.filter(r=>r.action!=='chat')})
  await picker()
  assert.equal(await p.evaluate(()=>window.modelCalls.filter(r=>r.action==='chat').length),0)
  await send('请总结我附上的资料')
  assert.match(await p.evaluate(()=>JSON.stringify(window.modelCalls.at(-1).messages)),/W23-ONE/)
  await p.locator('[data-cp-remove-tool]').waitFor({state:'detached'})
  await send('今天午饭吃什么？')
  assert.doesNotMatch(await p.evaluate(()=>JSON.stringify(window.modelCalls.at(-1).messages)),/W23-ONE/)
  await picker()
  await p.locator('[data-cp-remove-tool]').click()
  await send('这次不带资料')
  assert.doesNotMatch(await p.evaluate(()=>JSON.stringify(window.modelCalls.at(-1).messages)),/W23-ONE/)
  assert.deepEqual(errors,[])
  assert.deepEqual(await p.evaluate(()=>window.webPolicy),[])
  console.log('PASS integrated workbench: explicit webpage read, one-turn context, remove before sending, no page code')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

