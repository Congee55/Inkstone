const A=require('node:assert/strict'),{chromium}=require('playwright'),{resolve}=require('node:path'),{pathToFileURL}=require('node:url')
;(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH})
 try{
  const ctx=await b.newContext({offline:true,viewport:{width:1100,height:700},deviceScaleFactor:1.5})
  await ctx.addInitScript(()=>{
   window.calls=[];window.reads=[]
   window.inkAI=async q=>q.action==='models'?{ok:true,models:['fixture-221']}:(window.calls.push(q),{ok:true,text:'模拟回执'})
   window.inkAIWebStart=async address=>(window.reads.push(address),'fixture-web')
   window.inkAIWebPoll=async()=>({state:'ready',label:'example.test',kind:'text/html',text:'<p>合成网页文字221</p>'})
  })
  const p=await ctx.newPage(),L=s=>p.locator(s),errors=[],external=[]
  p.setDefaultTimeout(9000);p.on('pageerror',e=>errors.push(e.message));p.on('request',q=>{if(/^https?:/.test(q.url()))external.push(q.url())})
  await p.goto(pathToFileURL(resolve('dist/index.html')).href);await L('.ProseMirror').waitFor()
  await L('.context-actions [data-act=ai]').click()
  const split=L('.cp-divider'),panel=L('#ink-copilot'),opener=L('[data-copilot=references]'),layer=L('.cp-reference-portal')
  const nav=x=>L('[data-cp-ref-tab='+x+']'),side=L('#cp-ref-body')
  await split.focus()
  for(let i=0;i<13;i++)await split.press('ArrowRight')
  A.ok((await panel.boundingBox()).width<=300,'actual workbench resized with accessible splitter')
  await L('[data-copilot=settings]').click();await L('#ai-models').click();await L('#ai-model-list').waitFor()
  await L('#ai-config [type=submit]').click();await L('#ai-config [data-act=ai]').click()
  const box=()=>layer.evaluate(root=>{
   const rect=n=>{const r=n.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height,end:r.right,bottom:r.bottom}}
   const sidebar=document.querySelector('#ink-copilot'),right=root.querySelector('#cp-ref-body')
   const field=right?.querySelector('[data-cp-web-url]'),read=right?.querySelector('.cp-web-row button')
   return {body:root.parentElement===document.body,style:getComputedStyle(root).position,menu:rect(root.querySelector('.cp-ref-main')),
    right:right?rect(right):null,field:field?rect(field):null,read:read?rect(read):null,view:rect(sidebar),
    xScroll:right?right.scrollWidth>right.clientWidth:false,yScroll:right?right.scrollHeight>right.clientHeight:false,inner:innerWidth,high:innerHeight}
  })
  await opener.click()
  let a=await box()
  A.ok(a.body&&a.style==='fixed');A.equal(a.right,null);A.equal(a.menu.w,176)
  A.equal(await panel.locator('.cp-reference-portal').count(),0)
  await nav('attachments').click()
  let b2=await box()
  A.equal(b2.right.w,284);A.equal(b2.view.w,280)
  A.ok(b2.menu.x<b2.view.x&&b2.menu.x<a.menu.x,JSON.stringify({a,b2}))
  A.equal(b2.right.x-b2.menu.end,10)
  A.ok(b2.right.end<=1100-20&&Math.abs(b2.menu.bottom-b2.right.bottom)<=1)
  A.equal(b2.xScroll,false);A.equal(b2.yScroll,false)
  A.equal(b2.field.h,b2.read.h);A.ok(b2.field.w>180)
  A.match(await side.innerText(),/网页链接/)
  A.equal(await L('.cp-ref-cascade [role=tab]').count(),0)
  if(process.env.INKSTONE_221_PREVIEW){
   await L('#toast.show').waitFor({state:'detached'})
   await p.screenshot({path:resolve(process.env.INKSTONE_221_PREVIEW,'Inkstone-0.2.21-Portal-280.png')})
  }
  await L('[data-cp-web-url]').fill('https://example.test/page')
  await L('[data-copilot=preview-web]').click()
  await L('.cp-attachment-preview').getByText('合成网页文字221').waitFor()
  A.equal(await p.evaluate(()=>window.calls.length),0)
  await L('[data-copilot=add-web-result]').click()
  A.equal(await L('[data-cp-remove-tool]').count(),1)
  await nav('notes').click()
  const search=L('[data-cp-find]')
  A.ok(await search.evaluate(n=>n===document.activeElement))
  await search.fill('砚记')
  await search.press('ArrowDown')
  A.ok(await L('.cp-ref-choice').first().evaluate(n=>n===document.activeElement))
  await p.keyboard.press('Space');A.equal(await L('[data-cp-remove-note]').count(),1)
  A.equal(await layer.count(),1)
  await p.keyboard.press('Escape');A.equal(await layer.count(),0)
  A.ok(await opener.evaluate(n=>n===document.activeElement))
  await opener.press('ArrowDown')
  await nav('attachments').press('Shift+Tab');A.equal(await layer.count(),0)
  await opener.click();await nav('folders').click()
  for(const [width,height] of [[930,600],[565,490],[380,405],[255,340],[1090,720]]){
   await p.setViewportSize({width,height})
   await p.waitForFunction(({width,height})=>{
    const root=document.querySelector('.cp-reference-portal'),r=root?.getBoundingClientRect(),right=root?.querySelector('#cp-ref-body')
    return r&&right&&Math.abs(innerWidth-width)<1&&r.left>=7&&r.top>=7&&r.right<=width-7&&r.bottom<=height-7&&right.scrollWidth<=right.clientWidth
   },{width,height})
   const g=await box()
   A.equal(g.right.x-g.menu.end,10);A.equal(g.menu.y,g.right.y)
   A.equal(g.xScroll,false)
   if(width>=565){A.equal(g.menu.w,176);A.equal(g.right.w,314)}
  }
  await L('.ProseMirror').first().click({position:{x:5,y:25}})
  await layer.waitFor({state:'detached'})
  await opener.click();await nav('notes').click()
  await L('[data-cp-tab=agent]').click();await layer.waitFor({state:'detached'})
  await opener.click();await nav('attachments').click()
  await L('[data-copilot=close]').click();await layer.waitFor({state:'detached'})
  await L('.context-actions [data-act=ai]').click()
  for(let i=0;i<8;i++){
   await opener.click();A.equal(await layer.count(),1);await p.keyboard.press('Escape');A.equal(await layer.count(),0)
  }
  A.deepEqual(errors,[]);A.deepEqual(external,[])
  console.log('PASS 280px workbench at 1100 viewport: fixed body portal, 284px content, no scrollbars, equal link height; resize/keyboard/outside/switch/lifecycle and source privacy')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
