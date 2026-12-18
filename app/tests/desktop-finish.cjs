const { chromium }=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const href=pathToFileURL(path.resolve('dist/index.html')).href
;(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const offline=await b.newPage()
  await offline.goto(href)
  await offline.locator('#display').waitFor()
  assert.equal(await offline.locator('#window-caption').isVisible(),false)
  assert.equal(await offline.locator('#status-sync').isVisible(),true)
  await offline.getByRole('button',{name:'打开同步设置',exact:true}).click()
  await offline.locator('#modal[open]').waitFor()
  await offline.close()

  const page=await b.newPage({viewport:{width:1150,height:800}})
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
   window.frameCalls=[]
   window.inkWindowFrameAction=async name=>window.frameCalls.push(name)
   window.inkWindowFrameReady=async()=>dispatchEvent(new CustomEvent('ink-window-frame',{detail:{integrated:true,maximized:false}}))
   window.inkSync={delta:true,schedule:{status:async()=>window.badgeSchedule||{enabled:false}}}
  })
  await page.goto(href);await page.locator('#window-caption').waitFor()
  for(const [name,label] of [['minimize','最小化'],['maximize','最大化'],['close','关闭窗口']]){
   await page.getByRole('button',{name:label,exact:true}).click()
   assert.equal(await page.evaluate(()=>window.frameCalls.at(-1)),name)
  }
  await page.locator('#caption-drag').dblclick()
  assert.equal(await page.evaluate(()=>window.frameCalls.at(-1)),'maximize')
  await page.locator('#tabs .tab.selected button').first().click()
  const count=await page.evaluate(()=>window.frameCalls.length)
  assert.equal(count,4,'clicking a note tab is not a native window action')
  await page.evaluate(()=>dispatchEvent(new CustomEvent('ink-window-frame',{detail:{integrated:true,maximized:true}})))
  assert.equal(await page.getByRole('button',{name:'还原窗口',exact:true}).count(),1)
  await page.keyboard.press('F9')
  assert.equal(await page.locator('#window-caption').isVisible(),true,'focus mode retains window controls')
  await page.keyboard.press('F9')
  await page.evaluate(()=>dispatchEvent(new CustomEvent('ink-window-frame',{detail:{integrated:false,maximized:true}})))
  assert.equal(await page.locator('#window-caption').isVisible(),false)
  assert.match(await page.locator('#created time').innerText(),/^\d{4}-\d{2}-\d{2}\s周[一二三四五六日]$/)
  const sync=page.locator('#status-sync')
  for(const [phase,pattern] of [['busy',/正在传输/],['error',/未完成/],['verified',/最近同步完成/]]){
   await page.evaluate(detail=>dispatchEvent(new CustomEvent('ink-sync-activity',{detail})),{phase,label:'正在传输'})
   assert.equal(await sync.getAttribute('data-sync'),phase)
   assert.match(await sync.getAttribute('title'),pattern)
  }
  const zoom=page.locator('#display');assert.equal(await zoom.textContent(),'100%')
  await zoom.hover();await page.getByRole('button',{name:'放大正文',exact:true}).click()
  assert.equal(await zoom.textContent(),'110%')
  assert.equal(await page.locator('#tabs-line #save-state').count(),0)
  await page.locator('#save-state[data-phase=saved]').waitFor({state:'attached'})
  assert.equal(await page.locator('#save-state').isVisible(),false)
  assert.deepEqual(errors,[])
  console.log('PASS: integrated frame bridge, fallback, focus mode, safe caption drag targets, status icons, date and compact zoom')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
