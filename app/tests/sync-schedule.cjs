// Settings / timing faults against an offline controlled bridge. Native
// scheduler, transport, DPAPI format and leases have independent Go tests.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {resolve}=require('node:path')
const {pathToFileURL}=require('node:url')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const context=await browser.newContext({offline:true,viewport:{width:960,height:670}})
  const page=await context.newPage(),errors=[],network=[]
  page.setDefaultTimeout(6000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  await page.addInitScript(()=>{
   const w=window
   w.calls=[]
   w.readyCount=0
   w.ticket=0
   w.policy={enabled:true,provider:'git',minutes:5,onOpen:true,target:'当前库 · 本机 Git'}
   w.inkSync=Object.assign(async q=>{
    w.calls.push(q.action)
    if(q.action==='delta-prepare'){
     const ticket='preview-'+(++w.ticket)
     return {ok:true,delta:{ticket,noteCount:2,trashCount:0,assets:1,bytes:600}}
    }
    if(q.action==='delta-push'){
     if(q.deltaTicket!=='preview-'+w.ticket)return {ok:false,error:'旧票据被错误重用'}
     if(w.ticket===1)return {ok:false,error:'上传后回读：响应中途断开（unexpected EOF）'}
     return {ok:true,info:'重试已核验'}
    }
    if(q.action==='schedule-run'){
     w.policy.busy=true
     return new Promise(resolve=>{w.late=()=>resolve({ok:true})})
    }
    if(q.action==='schedule-enable'){
     w.policy={enabled:true,minutes:q.autoMinutes,onOpen:q.autoOnOpen,target:'当前库 · 本机 Git',provider:'git'}
     return {ok:true}
    }
    return {ok:false,error:'unexpected fixture request: '+q.action}
   },{
    delta:true,
    cancel(){w.cancelled=true},
    schedule:{
     ready:async()=>{w.readyCount++;return true},
     status:async()=>({...w.policy}),
     disable:async()=>{
      w.calls.push('off')
      if(w.failOff){w.policy={enabled:false,offPending:true,reason:'无法删除本机配置。'};throw Error('无法删除本机配置。')}
      w.policy={enabled:false,minutes:15,onOpen:true}
     }
    }
   })
  })
  const el=s=>page.locator(s)
  await page.goto(pathToFileURL(resolve(process.env.INKSTONE_TEST_HTML||'dist/index.html')).href)
  await el('#editor .ProseMirror').waitFor()
  await el('#sidebar [data-act=settings]').click()
  await el('[data-settings-cat=sync]').click()
  await el('[data-sync-tab=git]').click()
  await el('#sync-schedule-now').click()
  await page.waitForFunction(()=>!!window.late)
  assert.ok(await el('#sync-schedule-off').isEnabled(),'disable must stay available during an active run')
  await el('#sync-schedule-off').click()
  await page.waitForFunction(()=>!window.policy.enabled)
  await page.evaluate(()=>window.late())
  await el('.ink-schedule-state[data-phase=关闭]').waitFor()
  assert.doesNotMatch(await el('#sync-status').textContent(),/已完成本次/)
  assert.deepEqual(await page.evaluate(()=>window.calls),['schedule-run','off'])
  console.log('PASS disable remains live during schedule-run, a late success does not re-enable or overwrite the result')
  assert.equal(await page.evaluate(()=>window.readyCount),1,'exactly one vault-ready notification')
  assert.equal(await el('#sync-schedule-onopen').isChecked(),true)
  await el('#sync-schedule-interval').fill('2')
  await el('#sync-schedule-unit').selectOption('60',{force:true})
  await el('#sync-schedule-onopen').uncheck()
  await el('#sync-schedule-prepare').click()
  assert.match(await el('.ink-schedule-confirm').textContent(),/每 2 小时.*启动时不立即同步/)
  assert.equal(await page.evaluate(()=>window.policy.enabled),false,'preview is not consent')
  await el('#sync-schedule-confirm').click()
  await el('.ink-schedule-state[data-phase=已开启]').waitFor()
  assert.equal(await page.evaluate(()=>window.policy.minutes),120)
  assert.equal(await page.evaluate(()=>window.policy.onOpen),false)
  assert.equal(await el('#sync-schedule-onopen').isChecked(),false)
  await el('#sync-schedule-interval').fill('190')
  await el('#sync-schedule-prepare').click()
  await el('#sync-status[data-kind=error]').waitFor()
  assert.match(await el('#sync-status').textContent(),/最长 7 天/)
  assert.equal(await page.evaluate(()=>window.policy.minutes),120)
  console.log('PASS custom hours, startup opt-out, confirmation, invalid interval leaves existing policy untouched')
  await page.evaluate(()=>{window.failOff=true})
  await el('#sync-schedule-off').click()
  await el('.ink-schedule-state[data-phase=未确认关闭]').waitFor()
  assert.match(await el('#sync-schedule-off').textContent(),/重试关闭/)
  assert.match(await el('#sync-status').textContent(),/无法删除/)
  await page.evaluate(()=>{window.failOff=false})
  await el('#sync-schedule-off').click()
  await el('.ink-schedule-state[data-phase=关闭]').waitFor()
  assert.equal(await page.evaluate(()=>window.policy.enabled),false)
  console.log('PASS failed native cleanup offers retry even though the in-process policy is now inactive')
  await el('[data-sync-tab=webdav]').click()
  for(const [key,value] of Object.entries({endpoint:'https://fixture.test/dav/',username:'demo',password:'fixture-only'})){
   await el('#sync-connection [name='+key+']').fill(value)
  }
  await el('#sync-push-review').click()
  await el('#confirm-push').click()
  await el('#sync-resume').waitFor()
  assert.match(await el('#sync-status').textContent(),/unexpected EOF/)
  await el('#sync-resume').click()
  await el('#confirm-push').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.calls.slice(-3)),['delta-prepare','delta-push','delta-prepare'])
  await el('#confirm-push').click()
  await page.getByText('重试已核验',{exact:true}).waitFor()
  assert.equal(await el('#sync-resume').isVisible(),false)
  console.log('PASS resume requests a fresh preview and cannot reuse the first write ticket')
  assert.deepEqual(errors,[])
  assert.deepEqual(network,[])
  await checkChannelScope(browser)
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

// One policy with a saved R2 target, five independent manual tabs. No
// configured test account, native Windows key store or public network.
async function checkChannelScope(browser){
 const context=await browser.newContext({offline:true,viewport:{width:1160,height:830}})
 try{
  const page=await context.newPage(),errors=[],network=[]
  page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  await page.addInitScript(()=>{
   const profile={provider:'s3',split:true,endpoint:'https://sample.r2.cloudflarestorage.com/work/inkstone.json',region:'auto',accessKey:'example',remember:true}
   const webdav={provider:'webdav',endpoint:'https://dav.fixture.test/inkstone.json',username:'demo',remember:true}
   window.requests=[]
   window.policy={enabled:true,provider:'s3',minutes:15,onOpen:true,target:profile.endpoint+'.v2/manifest.json'}
   window.inkSync=Object.assign(async q=>{
    window.requests.push(q)
    if(q.action==='profile-load')return {ok:true,profile:{s3:profile,webdav}[q.provider]}
    if(q.action==='schedule-enable'){
     Object.assign(window.policy,{provider:q.provider,target:q.endpoint+'.v2/manifest.json',minutes:q.autoMinutes,onOpen:q.autoOnOpen})
     return {ok:true}
    }
    if(q.action==='schedule-run')return {ok:true}
    return {ok:false,error:'Unexpected '+q.action}
   },{delta:true,profiles:true,schedule:{
    status:async()=>{if(window.failStatus)throw Error('status fixture unavailable');return {...window.policy}},
    disable:async()=>{window.policy={enabled:false,minutes:15,onOpen:true}}
   }})
  })
  const el=s=>page.locator(s)
  const tab=async key=>{
   await el('[data-sync-tab='+key+']').click()
   await page.waitForFunction(()=>document.querySelector('#sync-check,#git-save')?.disabled===false)
  }
  const select=async channel=>{
   await el('#sync-schedule-channel').click()
   await el('#ink-choices [role=option]').filter({hasText:channel}).click()
  }
  const shot=async name=>{
   if(process.env.INKSTONE_SYNC_SHOTS)await el('dialog.ink-settings').screenshot({path:resolve(process.env.INKSTONE_SYNC_SHOTS,'sync-'+name+'.png')})
  }
  await page.goto(pathToFileURL(resolve(process.env.INKSTONE_TEST_HTML||'dist/index.html')).href)
  await el('#editor .ProseMirror').waitFor()
  await el('#sidebar [data-act=settings]').click()
  await el('[data-settings-cat=sync]').click()
  await el('[data-sync-tab=s3][data-auto-sync=on]').waitFor()
  assert.equal(await el('#ink-sync-manual #ink-schedule-card').count(),0)
  assert.equal(await el('#sync-schedule-channel option[value=gitee]').count(),0)
  assert.equal(await el('#sync-schedule-off').innerText(),'定期同步')
  assert.equal(await el('#sync-schedule-off').getAttribute('aria-checked'),'true')
  assert.equal(await el('#sync-schedule-channel').inputValue(),'s3')
  await page.evaluate(()=>{window.originalCard=document.querySelector('#ink-schedule-card')})
  await el('#sync-schedule-interval').fill('27')
  for(const k of ['git','github','s3','webdav','gitee']){
   await tab(k)
   assert.equal(await page.evaluate(()=>window.originalCard===document.querySelector('#ink-schedule-card')),true)
   assert.equal(await el('[data-sync-tab][data-auto-sync]').count(),1)
   assert.equal(await el('[data-auto-sync]').getAttribute('data-sync-tab'),'s3')
   assert.equal(await el('[data-sync-tab=s3]').evaluate(el=>getComputedStyle(el,'::before').backgroundColor),'rgb(34, 161, 106)')
   assert.match(await el('.ink-schedule-channel').textContent(),/当前自动同步通道：S3 \/ R2/)
   assert.equal(await el('#sync-schedule-channel').inputValue(),'s3')
   assert.equal(await el('#sync-schedule-interval').inputValue(),'27')
   assert.match(await el('#sync-schedule-now').innerText(),/S3 \/ R2/)
   assert.equal(await el('#ink-sync-manual #sync-schedule-now').count(),0)
   assert.equal(await el('#settings-content').evaluate(n=>n.scrollWidth<=n.clientWidth),true)
   if(k==='s3'){
    const dims=await el('#sync-save,#sync-forget').evaluateAll(list=>list.map(n=>[n.offsetWidth,n.offsetHeight]))
    assert.equal(dims.length,2)
    assert.deepEqual(dims[0],dims[1])
    assert.equal(await el('#sync-legacy').isVisible(),false)
    assert.equal(await el('.ink-sync-actions button').count(),3)
    await shot('r2')
   }
  }
  assert.match(await el('#ink-gitee-warning').innerText(),/只读取旧版快照.*不支持自动同步[\s\S]*只读令牌.*查询参数/)
  assert.equal(await el('#ink-gitee-warning').evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(255, 248, 223)')
  assert.equal(await el('#sync-push-review').count(),0)
  await shot('gitee')
  await el('#sync-connection [name=endpoint]').fill('example/meeting')
  await el('#sync-connection [name=token]').fill('synthetic-private-token')
  await el('#sync-schedule-prepare').click()
  await el('#sync-schedule-confirm').waitFor()
  assert.match(await el('.ink-schedule-confirm').textContent(),/S3 \/ R2.*sample\.r2.*每 27 分钟/s)
  assert.equal(await page.evaluate(()=>window.requests.some(q=>q.action==='schedule-enable')),false)
  // Returning a changed interval to its previous value must require a new
  // preview and must not leave its confirmation button detached.
  await el('#sync-schedule-interval').fill('29')
  await el('#sync-schedule-interval').fill('27')
  assert.equal(await el('#sync-schedule-confirm').count(),0)
  await el('#sync-schedule-prepare').click()
  await el('#sync-schedule-confirm').click()
  await page.waitForFunction(()=>window.policy.minutes===27)
  const request=await page.evaluate(()=>window.requests.find(q=>q.action==='schedule-enable'))
  assert.equal(request.provider,'s3')
  assert.equal(request.useStored,true)
  assert.ok(!('token' in request||'password' in request||'secretKey' in request||'sessionToken' in request))
  assert.doesNotMatch(JSON.stringify(request),/meeting|synthetic-private-token/)
  assert.equal(await el('#sync-connection [name=endpoint]').inputValue(),'example/meeting')
  await select('WebDAV')
  assert.match(await el('#sync-schedule-prepare').innerText(),/切换到 WebDAV/)
  assert.match(await el('#sync-schedule-now').innerText(),/S3 \/ R2/)
  await el('#sync-schedule-now').click()
  await page.waitForFunction(()=>window.requests.some(q=>q.action==='schedule-run'))
  assert.deepEqual(await page.evaluate(()=>window.requests.find(q=>q.action==='schedule-run')),{action:'schedule-run'})
  assert.equal(await page.evaluate(()=>window.policy.provider),'s3')
  await el('#sync-schedule-prepare').click()
  await el('#sync-schedule-confirm').waitFor()
  assert.match(await el('.ink-schedule-confirm').innerText(),/WebDAV[\s\S]*dav\.fixture\.test/)
  await el('#sync-schedule-confirm').click()
  await el('[data-sync-tab=webdav][data-auto-sync=on]').waitFor()
  assert.match(await el('#sync-schedule-now').innerText(),/WebDAV/)
  assert.equal(await el('[data-sync-tab=s3][data-auto-sync]').count(),0)
  await page.evaluate(()=>{window.failStatus=true})
  await el('.ink-schedule-state[data-phase=状态待核对]').waitFor()
  assert.equal(await el('[data-auto-sync]').count(),0)
  assert.equal(await el('#sync-schedule-now').count(),0)
  await page.evaluate(()=>{window.failStatus=false})
  await el('[data-sync-tab=webdav][data-auto-sync=on]').waitFor()
  assert.equal(await el('#sync-schedule-off').getAttribute('aria-checked'),'true')
  await page.evaluate(()=>{window.policy.paused=true;window.policy.reason='远端有新版本，请先拉取。'})
  await el('[data-sync-tab=webdav][data-auto-sync=paused]').waitFor()
  assert.equal(await el('#sync-schedule-now').count(),0)
  assert.doesNotMatch(await el('#sync-status').textContent(),/已启用/)
  await page.evaluate(()=>{document.documentElement.dataset.theme='dark'})
  await page.setViewportSize({width:620,height:650})
  await el('#ink-gitee-warning').scrollIntoViewIfNeeded()
  await shot('gitee-dark-narrow')
  assert.equal(await el('#settings-content').evaluate(n=>n.scrollWidth<=n.clientWidth),true)
  const countBeforeReview=await page.evaluate(()=>window.requests.length)
  assert.match(await el('#sync-schedule-review').innerText(),/前往 WebDAV 手动核对/)
  await el('#sync-schedule-review').click()
  await el('[data-sync-tab=webdav][aria-selected=true]').waitFor()
  await page.waitForFunction(()=>document.querySelector('#sync-check')?.disabled===false)
  assert.deepEqual(await page.evaluate(from=>window.requests.slice(from).filter(x=>x.action!=='profile-load'),countBeforeReview),[])
  assert.equal(await page.evaluate(()=>window.policy.paused),true)
  await el('#sync-schedule-off').click()
  await el('.ink-schedule-state[data-phase=关闭]').waitFor()
  assert.equal(await el('[data-sync-tab][data-auto-sync]').count(),0)
  assert.equal(await el('#sync-schedule-prepare').innerText(),'定期同步')
  assert.equal(await el('#sync-schedule-prepare').getAttribute('aria-checked'),'false')
  assert.deepEqual(errors,[])
  assert.deepEqual(network,[])
  console.log('PASS one global timer, explicit R2 target across 5 manual tabs, warning, credential isolation, verified channel change, pause/off, keyboard-ready themed dropdown and narrow layout')
 }finally{await context.close()}
}
