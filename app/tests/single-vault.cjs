// Real offline renderer, disposable Chromium profile; deviceScaleFactor is
// display emulation, not a test of the native Windows title bar or DPI events.
const {chromium}=require('playwright')
const {resolve}=require('node:path')
const {pathToFileURL}=require('node:url')
const {mkdirSync}=require('node:fs')
const assert=require('node:assert/strict')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
const dir=process.env.INK_WORKSPACE_SHOTS
if(dir)mkdirSync(dir,{recursive:true})
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true})
 try{
  const errors=[],external=[]
  const open=async(width,height,deviceScaleFactor=1)=>{
   const p=await b.newPage({viewport:{width,height},deviceScaleFactor,locale:'zh-CN',offline:true,timezoneId:'Asia/Shanghai'})
   p.setDefaultTimeout(6000)
   p.on('pageerror',e=>errors.push(e.message))
   p.on('request',e=>{if(/^https?:/.test(e.url()))external.push(e.url())})
   await p.goto(entry);await p.locator('.ProseMirror').waitFor()
   return p
  }
  const check=async page=>{
   await page.waitForFunction(()=>document.querySelector('#save-state')?.dataset.phase==='saved')
   await page.waitForTimeout(130)
   const issues=await page.evaluate(()=>{
    const q=s=>document.querySelector(s),out=[]
    for(const s of ['html','#app','main','#workspace','#paper','#toolbar .tools-scroll','#status-bar','.context-actions']){
     const el=q(s),r=el.getBoundingClientRect()
     if(el.scrollWidth>el.clientWidth+1||r.right>innerWidth+1||r.left< -1)out.push([s,el.clientWidth,el.scrollWidth,r.x,r.right])
    }
    const status=getComputedStyle(q('#status-bar'))
    if(status.borderTopWidth!=='0px'||status.boxShadow!=='none'||status.backgroundColor!==getComputedStyle(q('#workspace')).backgroundColor)out.push('status')
    if(q('#toolbar').offsetHeight!==44||q('#toolbar [data-act=ai]')||document.querySelectorAll('#save-state').length!==1)out.push('toolbar')
    const active=q('#tabs .selected').getBoundingClientRect(),tabs=q('#tabs').getBoundingClientRect()
    if(active.left<tabs.left-1||active.right>tabs.right+1)out.push('tab')
    return out
   })
   assert.deepEqual(issues,[])
  }
  const p=await open(1366,768),l=s=>p.locator(s),side=a=>l('#sidebar [data-act='+a+']').first()
  const key=s=>p.keyboard.press(s)
  const shot=async name=>{
   await p.mouse.move(2,3);await p.waitForTimeout(210);await check(p)
   if(dir)await p.screenshot({path:resolve(dir,name+'.png')})
  }
  const paste=html=>p.evaluate(html=>{
   const t=new DataTransfer();t.setData('text/html',html)
   document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste',{clipboardData:t,cancelable:true,bubbles:true}))
  },html)
  await check(p)
  await side('search').focus()
  for(const item of ['search','new','templates','sidebar','all','stars','daily','tasks','tag-list']){
   assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),item)
   assert.ok(await side(item).getAttribute('aria-label'));await key('Tab')
  }
  await side('stars').press('Space');assert.equal(await side('stars').getAttribute('aria-pressed'),'true')
  await side('all').press('Enter')
  const w=await l('#sidebar').evaluate(e=>e.offsetWidth)
  await side('sidebar').press('Space');await l('#expand-side').press('Enter')
  assert.equal(await l('#sidebar').evaluate(e=>e.offsetWidth),w)
  await l('#tree .note-line').filter({hasText:'知识库整理清单'}).click()
  await side('new').click();await l('#title').fill('冬日随记');await l('#title').press('Enter')
  await paste('<h2>今日计划</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><div><p>整理最近读完的两本书</p></div></li><li data-type="taskItem" data-checked="false"><div><p>给读书会挑一段开场白</p></div></li><li data-type="taskItem" data-checked="false"><div><p>沿河走到旧书店</p></div></li></ul><h2>随手记</h2><p>窗前那棵银杏只剩下几片叶子。翻开旧书，去年的车票还夹在第七页。</p><h2>留给明天</h2><blockquote><p><em>下次出门记得带上相机。</em></p></blockquote>')
  await l('.ProseMirror h2').first().waitFor()
  await p.evaluate(()=>{getSelection().removeAllRanges();document.activeElement.blur();document.querySelector('#paper').scrollTop=0})
  await shot('01-1366')
  for(const [width,height] of [[1440,900],[1920,1080]]){await p.setViewportSize({width,height});await shot('02-'+width)}
  await p.setViewportSize({width:1440,height:900});await side('theme').click();await shot('03-dark')
  await side('theme').click();await p.setViewportSize({width:1000,height:715})
  await l('.ai-trigger').click();await l('#ink-copilot').waitFor()
  assert.equal(await l('.ai-trigger').getAttribute('aria-expanded'),'true')
  await shot('04-narrow-ai')
  await l('#expand-side').press('Enter');await l('#sidebar').waitFor();await key('Escape')
  assert.ok(await l('#sidebar').isHidden())
  await l('#toolbar [data-act=insert]').press('Enter')
  await l('#popup [data-overflow]').first().waitFor()
  await key('ArrowRight');await key('Escape')
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),'insert')
  await l('.ai-trigger').click();await l('#ink-copilot').waitFor({state:'hidden'})
  assert.equal(await l('.ai-trigger').getAttribute('aria-expanded'),'false')
  await p.setViewportSize({width:1366,height:768})
  await l('.ProseMirror>p').filter({hasText:'车票'}).evaluate(el=>{
   el.parentElement.focus();const t=el.firstChild;getSelection().setBaseAndExtent(t,0,t,8)
  })
  await l('#editor-mini [data-act=ai-selection]').click();await l('.cp-passage').first().waitFor()
  assert.match(await l('.cp-passage').first().innerText(),/窗前那棵银杏/)
  assert.equal(await l('#ink-copilot textarea').inputValue(),'')
  await l('.ai-trigger').click()
  for(let i=0;i<10;i++){await side('new').click();await l('#title').fill('长中文标题及标签滚动测试'.repeat(5)+i)}
  await check(p)
  assert.ok(await l('#tabs').evaluate(e=>e.scrollWidth>e.clientWidth&&e.scrollLeft>0))
  await l('.context-actions [data-act=more]').press('Enter')
  await l('#popup [data-act=backup-menu]').press('ArrowRight')
  await l('#library-submenu').waitFor();await key('Escape');await key('Escape')
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),'more')
  await p.close()
  for(const factor of [1,1.25,1.5]){
   const page=await open(Math.round(1366/factor),Math.round(768/factor),factor)
   await check(page);await page.locator('.ai-trigger').click();await check(page);await page.close()
  }
  assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  console.log('PASS single-vault layout, navigation keyboard order, tabs, sidebar, AI selection without requests, overflow and Escape, 1366 / 1440 / 1920, dark, narrow AI and Chromium scale emulation 1 / 1.25 / 1.5')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
