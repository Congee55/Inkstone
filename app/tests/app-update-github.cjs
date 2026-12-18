// Actual offline Chromium UI; the native desktop bridge is a recording stub.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const ctx=await browser.newContext({offline:true,viewport:{width:760,height:540}})
  const p=await ctx.newPage(),errors=[],network=[],dialogs=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  p.on('dialog',d=>{dialogs.push(d.message());void d.dismiss()})
  p.setDefaultTimeout(7500)
  await p.addInitScript(()=>{
   if(window.top!==window)return
   window.calls=[]
   window.releaseState={state:'idle',automatic:false,github:true}
   window.inkDesktopUpdateEdition=async()=>'installed'
   window.inkDesktopRelease=async a=>{
    const s=window.releaseState
    if(a!=='status')window.calls.push(a)
    if(a==='check')s.state='checking'
    if(a==='automatic-on'||a==='automatic-off')s.automatic=a==='automatic-on'
    if(a.startsWith('github-')&&window.linkFailure)throw Error('synthetic shell failure')
    if(a==='status'&&s.state==='checking'){
    if(window.forbidden403)Object.assign(s,{state:'idle',error:'GitHub 拒绝访问（403），请稍后重试。',releasePage:'',checkFailed:true})
    else if(window.private404)Object.assign(s,{state:'idle',error:'GitHub 发布源返回 404：仓库可能仍是私有的，或发布不可见。未确认版本；可以打开发布页手动查看。',releasePage:'',checkFailed:true})
    else Object.assign(s,{state:'notice',version:'1.2.12',releasePage:'https://github.com/Congee55/Inkstone/releases/tag/v1.2.12',error:'',checkFailed:false,checked:Date.now()/1000})
   }
    return {...s}
   }
  })
  await p.goto(pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href)
  await p.locator('#editor .ProseMirror').waitFor()
  await p.locator('#sidebar [data-act=settings]').click()
  await p.locator('#settings-nav [data-settings-cat=about]').click()
  const area=id=>p.locator('#release-'+id)
  await area('check').waitFor()
  for(const id of ['update-advanced','update-choose','release-source','release-preview','release-gh-token'])assert.equal(await p.locator('#'+id).count(),0)
  assert.equal(await area('automatic').isChecked(),false)
  assert.deepEqual(await p.evaluate(()=>window.calls),[])
  assert.ok(await area('description').isHidden())
  assert.ok(await area('github-page').isHidden())
  await area('automatic').check()
  await area('automatic').uncheck()
  await area('check').click()
  await p.getByText(/发现新版本 v1.2.12/).waitFor()
  assert.ok(await area('download').isHidden()&&await area('install').isHidden())
  const admitted=()=>p.evaluate(()=>window.calls)
  await area('github-page').evaluate(el=>el.click())
  assert.deepEqual(await admitted(),['automatic-on','automatic-off','check'])
  assert.ok(await area('github-page').isHidden())
  const visitPill=p.locator('#update-project .about-visit')
  assert.equal(await visitPill.locator('svg').getAttribute('stroke-linecap'),'round')
  assert.match(await visitPill.innerText(),/^访问\s*$/)
  assert.equal(await p.locator('#update-donate,#update-author').count(),0)
  const avatar=p.locator('.about-project-avatar')
  assert.equal(await avatar.getAttribute('src'),await p.locator('#inkstone-brand-icon').getAttribute('href'))
  await p.locator('#update-project').click()
  await p.waitForFunction(()=>window.calls.includes('github-project'))
  await p.evaluate(()=>{document.documentElement.dataset.theme='dark';window.linkFailure=true})
  await p.locator('#update-feedback').click()
  await p.locator('#update-link-error').filter({hasText:'https://github.com/Congee55/Inkstone/issues'}).waitFor()
  assert.equal(await p.locator('.update-link-dialog').count(),0)
  await p.evaluate(()=>{window.linkFailure=false;window.private404=true})
  await area('check').click()
  await area('warning-title').filter({hasText:'暂时无法检查版本（404）'}).waitFor()
  assert.ok(await area('check').isHidden())
  assert.ok(await area('retry').isVisible())
  assert.equal(await area('retry').innerText(),'重新检查')
  assert.ok(await area('github-page').isVisible())
  assert.equal(await area('github-page').locator('svg').count(),0)
  await area('github-page').click()
  await p.waitForFunction(()=>window.calls.includes('github-page'))
  await p.evaluate(()=>{window.private404=false;window.forbidden403=true})
  await area('retry').click()
  await area('error').filter({hasText:'GitHub 拒绝访问（403），请稍后重试。'}).waitFor()
  assert.equal(await area('error').innerText(),'GitHub 拒绝访问（403），请稍后重试。')
  await p.setViewportSize({width:520,height:480})
  const stack=await area('context').evaluate(el=>{
   const actions=el.querySelector('.release-actions'),warning=el.querySelector('.release-warning')
   return {wrapped:actions.getBoundingClientRect().top>=warning.getBoundingClientRect().bottom, shrink:getComputedStyle(actions).flexShrink}
  })
  assert.deepEqual(stack,{wrapped:true,shrink:'0'})
  await p.evaluate(()=>window.forbidden403=false)
  await area('retry').click()
  await area('warning').waitFor({state:'hidden'})
  assert.equal(await area('automatic').getAttribute('role'),'switch')
  assert.equal(await area('privacy').count(),0)
  assert.ok(await area('github-page').isHidden())
  assert.equal(await p.locator('dialog.ink-about-wish,dialog.ink-about-donate').count(),0)
  const csp=await p.locator('meta[http-equiv=Content-Security-Policy]').getAttribute('content')
  assert.ok(csp.includes("frame-src 'none'"))
  assert.deepEqual(errors,[]);assert.deepEqual(network,[]);assert.deepEqual(dialogs,[])
  console.log('PASS About: trusted fixed links, 404/403, anonymous-metadata and signature UI, no private avatar/QR or frame')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
