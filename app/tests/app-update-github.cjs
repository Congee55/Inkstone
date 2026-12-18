// Actual offline Chromium UI; the native desktop bridge is a recording stub.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
const fs=require('node:fs'),crypto=require('node:crypto')
;(async()=>{
 const file=path.resolve(__dirname,'../src/about-donation.png'),hasDonation=fs.existsSync(file)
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
    if(window.holdCheck)return {...s}
    if(window.sameVersion){Object.assign(s,{state:'listed',version:'0.2.23',releasePage:'https://github.com/Congee55/Inkstone/releases/tag/v0.2.23',error:'',checkFailed:false,checked:Date.now()/1000});return {...s}}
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
  const inspectOutline=n=>{const s=getComputedStyle(n);return {style:s.outlineStyle,width:s.outlineWidth,offset:s.outlineOffset,color:s.outlineColor}}
  const assertPointerAndKeyboard=async el=>{
   await p.locator('#release-title').click()
   await el.hover()
   assert.equal((await el.evaluate(inspectOutline)).style,'none','pointer must not draw an inset white ring')
   await p.keyboard.press('Tab')
   await el.focus()
   assert.ok(await el.evaluate(n=>n.matches(':focus-visible')))
   const ring=await el.evaluate(inspectOutline)
   assert.equal(ring.style,'solid')
   assert.ok(parseFloat(ring.width)>=2&&parseFloat(ring.offset)>=0,'positive keyboard focus ring')
   await p.mouse.down()
   const pressed=await el.evaluate(inspectOutline)
   assert.ok(pressed.style==='none'||parseFloat(pressed.offset)>=0,'mouse press must not reintroduce inset white ring')
   // Move away before releasing so this styling test does not submit an action.
   const title=await p.locator('#release-title').boundingBox()
   await p.mouse.move(title.x+4,title.y+4)
   await p.mouse.up()
  }
  await assertPointerAndKeyboard(area('check'))
  // Exercise the same real stylesheet against both filled and text danger
  // variants; fixture controls have no app handler and cannot delete anything.
  await p.evaluate(()=>{
   const row=document.createElement('div');row.className='share-window';row.id='hover-fixture'
   Object.assign(row.style,{position:'fixed',top:'68px',left:'68px',zIndex:'99999',display:'flex',gap:'8px'})
   for(const name of ['danger','share-danger','primary']){
    const b=document.createElement('button');b.type='button';b.className=name;b.textContent='样式 '+name;row.append(b)
   }
   document.querySelector('dialog[open]').append(row)
  })
  for(const name of ['danger','share-danger','primary'])await assertPointerAndKeyboard(p.locator('#hover-fixture .'+name))
  await p.evaluate(()=>document.querySelector('#hover-fixture').remove())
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
  assert.match(await area('description').innerText(),/未验证发布者签名，不能应用内安装/)
  await p.evaluate(()=>{window.sameVersion=true;window.holdCheck=true})
  await area('check').click()
  await area('check').filter({hasText:'正在检查…'}).waitFor()
  assert.equal(await area('check').isEnabled(),false)
  await area('check').hover()
  assert.equal((await area('check').evaluate(inspectOutline)).style,'none')
  await p.evaluate(()=>{window.holdCheck=false})
  await area('title').filter({hasText:'版本一致 · v0.2.23'}).waitFor()
  assert.equal(await area('description').textContent(),'')
  assert.ok(await area('description').isHidden())
  assert.ok(await area('download').isHidden()&&await area('install').isHidden())
  await p.evaluate(()=>{window.sameVersion=false})
  const visitPill=p.locator('#update-project .about-visit')
  assert.equal(await visitPill.locator('svg').getAttribute('stroke-linecap'),'round')
  assert.match(await visitPill.innerText(),/^访问\s*$/)
  const author=p.getByRole('button',{name:'查看作者祝福'}), originalPortrait=author.locator('img')
  await originalPortrait.waitFor()
  await p.waitForFunction(()=>document.querySelector('#update-author img')?.naturalWidth===168)
  const portraitBytes=Buffer.from((await originalPortrait.getAttribute('src')).split(',',2)[1],'base64')
  assert.equal(crypto.createHash('sha256').update(portraitBytes).digest('hex'),'d6983711c802817992faaeefd8cd2ca39b522d11d2795cbb06036c29375386e2')
  assert.equal(await author.getAttribute('title'),null)
  const donate=p.getByRole('button',{name:'捐赠',exact:true})
  assert.equal(await donate.count(),hasDonation?1:0)
  if(hasDonation){
   assert.equal(await donate.locator('svg').getAttribute('width'),'14')
   const light=await donate.evaluate(n=>{const s=getComputedStyle(n);return [s.backgroundColor,s.height,s.borderRadius]})
   assert.equal(light[0],'rgb(251, 232, 240)')
   for(const [k,i] of [['height',1],['borderRadius',2]])
    assert.equal(light[i],await visitPill.evaluate((n,k)=>getComputedStyle(n)[k],k))
   await donate.evaluate(el=>el.click())
   assert.equal(await p.getByRole('dialog',{name:'捐赠'}).count(),0)
   await donate.focus()
   await donate.press('Enter')
   const dialog=p.getByRole('dialog',{name:'捐赠'}),img=dialog.locator('img')
   await dialog.waitFor()
   await p.waitForFunction(()=>{const img=document.querySelector('.ink-about-donate img');return img?.naturalWidth===1086&&img.naturalHeight===1448})
   const exact=Buffer.from((await img.getAttribute('src')).split(',',2)[1],'base64')
   assert.equal(crypto.createHash('sha256').update(exact).digest('hex'),'ee7851267ab13b3d5b3dfdc6421bc92dc53ef57d01ecc1207abc47d3a0133bfd')
   assert.deepEqual(exact,fs.readFileSync(file))
   const layout=await dialog.evaluate(n=>{const a=n.getBoundingClientRect(),b=n.querySelector('img').getBoundingClientRect();return {ok:Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1&&a.top>=12&&a.bottom<=innerHeight-12, radius:getComputedStyle(n).borderRadius}})
   assert.deepEqual(layout,{ok:true,radius:'18px'})
   await p.keyboard.press('Escape')
   await dialog.waitFor({state:'detached'})
   assert.ok(await donate.evaluate(el=>document.activeElement===el))
   await donate.click()
   await dialog.getByRole('button',{name:'关闭捐赠'}).click()
   await dialog.waitFor({state:'detached'})
   assert.ok(await donate.evaluate(el=>document.activeElement===el))
  }

  await p.locator('#update-project').click()
  await p.waitForFunction(()=>window.calls.includes('github-project'))
  await p.evaluate(()=>{document.documentElement.dataset.theme='dark';window.linkFailure=true})
  await assertPointerAndKeyboard(area('check'))
  await p.locator('#update-feedback').click()
  await p.locator('#update-link-error').filter({hasText:'https://github.com/Congee55/Inkstone/issues'}).waitFor()
  assert.equal(await p.locator('.update-link-dialog').count(),0)
  await p.evaluate(()=>{window.linkFailure=false;window.private404=true})
  await area('check').click()
  await area('warning-title').filter({hasText:'暂时无法检查版本（404）'}).waitFor()
  assert.ok(await area('check').isHidden())
  assert.ok(await area('retry').isVisible())
  assert.equal(await area('retry').innerText(),'重新检查')
  await assertPointerAndKeyboard(area('retry'))
  assert.ok(await area('github-page').isVisible())
  assert.equal(await area('github-page').locator('svg').count(),0)
  await area('github-page').click()
  await p.waitForFunction(()=>window.calls.includes('github-page'))
  await p.evaluate(()=>{window.private404=false;window.forbidden403=true})
  await area('retry').click()
  await area('error').filter({hasText:'GitHub 拒绝访问（403），请稍后重试。'}).waitFor()
  assert.equal(await area('error').innerText(),'GitHub 拒绝访问（403），请稍后重试。')
  await p.setViewportSize({width:520,height:480})
  if(hasDonation){
   await donate.click()
   const dialog=p.getByRole('dialog',{name:'捐赠'})
   await dialog.waitFor()
   assert.ok(await dialog.evaluate(n=>{const a=n.getBoundingClientRect();return a.top>=18&&a.bottom<=innerHeight-18&&a.left>=12&&a.right<=innerWidth-12}))
   await p.keyboard.press('Escape');await dialog.waitFor({state:'detached'})
  }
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
  await author.click()
  assert.equal(await p.locator('.ink-about-wish').count(),0,'single click is not the Easter egg')
  await author.evaluate(n=>n.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,button:0})))
  assert.equal(await p.locator('.ink-about-wish').count(),0,'synthetic double click is not trusted')
  await author.dblclick()
  const wish=p.getByRole('dialog',{name:'所愿必至，所愿必成'}), iframe=wish.locator('iframe')
  await wish.waitFor()
  assert.equal(await iframe.getAttribute('sandbox'),'allow-scripts')
  assert.equal(await iframe.getAttribute('referrerpolicy'),'no-referrer')
  const frame=iframe.contentFrame(),stage=frame.locator('dialog'),canvas=stage.locator('canvas')
  await canvas.waitFor()
  assert.ok(await canvas.evaluate(c=>c.width>0&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x>0)))
  assert.deepEqual(await stage.evaluate(async()=>{
   let storage,outer,transport,networkBlocked,topBlocked
   try{void localStorage}catch(e){storage=e.name}
   try{void window.parent.document}catch(e){outer=e.name}
   try{await fetch('https://inkstone-audit.invalid/no-network')}catch(e){networkBlocked=e.name}
   try{window.top.location='https://inkstone-audit.invalid/no-top-navigation'}catch(e){topBlocked=e.name}
   transport=[typeof window.external?.invoke,typeof window.chrome?.webview?.postMessage,typeof window.inkDesktopRelease]
   return {origin:window.origin,storage,outer,transport,networkBlocked,topBlocked}
  }),{origin:'null',storage:'SecurityError',outer:'SecurityError',transport:['undefined','undefined','undefined'],networkBlocked:'TypeError',topBlocked:'SecurityError'})
  await iframe.evaluate(el=>window.dispatchEvent(new MessageEvent('message',{origin:'null',source:el.contentWindow,data:'inkstone-wish-done'})))
  assert.ok(await wish.isVisible(),'forged message from outside the frame must not close it')
  await p.keyboard.press('Escape')
  await wish.waitFor({state:'detached'})
  assert.ok(await author.evaluate(n=>n===document.activeElement))
  await p.emulateMedia({reducedMotion:'reduce'})
  await author.press('Enter')
  await canvas.waitFor()
  assert.ok(await canvas.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches))
  await stage.click()
  await wish.waitFor({state:'detached'})
  assert.ok(await author.evaluate(n=>n===document.activeElement))

  // A frame-local attempted HTTP navigation cannot fetch an external
  // destination and must not leave a different document displayed.
  await author.press('Enter')
  await canvas.waitFor()
  await stage.evaluate(()=>{window.location.href='https://inkstone-audit.invalid/no-frame-navigation'})
  await wish.waitFor({state:'detached',timeout:3500})
  assert.deepEqual(network,[])
  assert.ok(await author.evaluate(n=>n===document.activeElement))

  // Inject only a transport marker (no actual native handler or data) into
  // the child fixture. The fail-closed path must dismiss the overlay itself.
  await ctx.addInitScript(()=>{if(window.top!==window)Object.defineProperty(window,'_rpc',{value:{fixture:true}})})
  await p.evaluate(()=>{
   window.closedWhenBridgeVisible=0
   const changes=new MutationObserver(ms=>{
    for(const m of ms)for(const n of m.removedNodes)
     if(n.nodeType===1&&n.matches('.ink-about-wish'))window.closedWhenBridgeVisible++
   })
   changes.observe(document.body,{childList:true})
  })
  await author.dblclick()
  await p.waitForFunction(()=>window.closedWhenBridgeVisible===1,null,{timeout:4000})
  assert.equal(await wish.count(),0)
  assert.ok(await author.evaluate(n=>n===document.activeElement))
  const csp=await p.locator('meta[http-equiv=Content-Security-Policy]').getAttribute('content')
  assert.ok(csp.includes("frame-src 'none'"))
  assert.deepEqual(errors,[]);assert.deepEqual(network,[]);assert.deepEqual(dialogs,[])
  console.log('PASS About: trusted fixed links, 404/403, anonymous-metadata and signature UI, same-version summary has no redundant body; light/dark pointer and keyboard borders, original local QR/portrait/opaque animation, browser restrictions and fail-closed bridge')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
