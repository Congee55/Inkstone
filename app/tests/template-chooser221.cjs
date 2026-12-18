const {chromium}=require('playwright'),{resolve}=require('node:path'),{pathToFileURL}=require('node:url'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']})
 try{
  const p=await browser.newPage({offline:true,viewport:{width:1360,height:820},locale:'zh-CN'})
  const errors=[];p.setDefaultTimeout(5000);p.on('pageerror',e=>errors.push(e.message))
  await p.goto(pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href)
  await p.locator('.ProseMirror').waitFor()
  const box=p.locator('#modal'),show=async()=>{
   const button=p.locator('#sidebar [data-act=templates]')
   if(await button.isVisible())await button.click();else await p.keyboard.press('Alt+t')
   await box.waitFor()
  }
  for(const width of [1360,425]){
   await p.setViewportSize({width,height:700});await show()
   assert.equal(await box.locator('.templates small,.nt-home footer').count(),0)
   assert.ok(await box.locator('.template[data-built]').count()>0)
   const align=await box.locator('[data-built]').evaluateAll(rows=>rows.map(row=>{
    const [a,b]=[row.querySelector('svg'),row.querySelector('strong')].map(e=>e.getBoundingClientRect())
    return Math.abs((a.top+a.bottom-b.top-b.bottom)/2)
   }))
   assert.ok(align.every(n=>n<=1),String(align))
   const create=box.locator('[data-nt=create]')
   assert.equal(await create.locator('svg').count(),0)
   assert.equal(await create.textContent(),'新建模板')
   assert.ok(await create.evaluate(el=>parseInt(getComputedStyle(el).borderRadius)>el.offsetHeight))
   assert.equal(await box.locator('header [data-act=close]').count(),1)
   // Forged backdrop event and real pointer ending inside are not light-dismiss.
   await box.evaluate(d=>d.click());assert.equal(await box.getAttribute('open'),'')
   const rect=await box.boundingBox()
   assert.ok(rect.width<=560)
   await p.mouse.move(rect.x+30,rect.y+16);await p.mouse.down();await p.mouse.move(3,3);await p.mouse.up()
   assert.equal(await box.getAttribute('open'),'')
   await p.mouse.click(3,3);await box.waitFor({state:'hidden'})
   await show();await p.keyboard.press('Escape');await box.waitFor({state:'hidden'})
   await show();await box.locator('header [data-act=close]').click();await box.waitFor({state:'hidden'})
   if(width===1360)await p.locator('#sidebar [data-act=theme]').click()
  }
  assert.deepEqual(errors,[])
  console.log('PASS templates: compact icon-aligned home, light/dark chooser, trusted backdrop/×/Esc, inert synthetic clicks and drag')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
