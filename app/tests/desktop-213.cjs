const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const {resolve}=require('node:path')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
 const ctx=await browser.newContext({viewport:{width:1376,height:840},locale:'zh-CN',offline:true})
 await ctx.addInitScript(()=>{
  window.reads=[]
  Object.defineProperty(navigator,'clipboard',{get(){window.webRead=true;throw Error('forbidden')}})
  window.inkPasteCurrent=async plain=>{window.reads.push(plain);return plain?{text:'纯文本测试'}:{html:window.fixtureHTML}}
  window.inkWindowFrameAction=async()=>{}
  window.inkWindowFrameReady=async()=>dispatchEvent(new CustomEvent('ink-window-frame',{detail:{integrated:true,maximized:false}}))
 })
 const page=await ctx.newPage(),errors=[]
 page.on('pageerror',err=>errors.push(err.message))
 page.setDefaultTimeout(6000)
 const L=s=>page.locator(s),click=s=>L(s).click(),key=k=>page.keyboard.press(k)
 const save=()=>L('#save-state[data-phase=saved]').waitFor({state:'attached'})
 const shot=async name=>{if(process.env.INK_QA)await page.screenshot({path:resolve(process.env.INK_QA,name+'.png')})}
 const newNote=async name=>{await click('.side-primary [data-act=new]');await L('#title').fill(name);await L('#title').press('Enter');await save()}
 const paste=async(plain=false)=>{
  await L('#editor .ProseMirror p').first().click({button:'right'});await L('#editor-menu:visible').waitFor()
  await click('#editor-menu [data-act=editor-paste'+(plain?'-plain':'')+']')
 }
 const item=(text,nested='',done=false)=>'<li data-type="taskItem" data-checked="'+done+'"><div><p>'+text+'</p>'+nested+'</div></li>'
 const list=body=>'<ul data-type="taskList">'+body+'</ul>'
 const inject=async html=>{await page.evaluate(v=>window.fixtureHTML=v,html);await paste();await save()}
 const tasks=async()=>{await key('Alt+4');await L('.task-view').waitFor()}
 const row=(name,book)=>L('[data-task]').filter({hasText:name}).filter({hasText:book})
 try{
  await page.goto(pathToFileURL(resolve('dist/index.html')).href);await save()
  await newNote('甲库测试')
  await inject(list(item('留存甲')+item('同名事项')+item('任务乙')+item('父项',list(item('留存子项')))+item('已办甲','',true)))
  await L('#editor').filter({hasText:'留存子项'}).waitFor()
  await newNote('乙库测试')
  await inject(list(item('同名事项')+item('任务丙')+item('留存乙')))
  await tasks()
  await row('同名事项','甲库测试').click({modifiers:['Control']})
  await row('任务乙','甲库测试').click({modifiers:['Shift']})
  await row('任务丙','乙库测试').click({modifiers:['Control']})
  assert.equal(await L('[data-task][aria-pressed=true]').count(),3)
  await shot('tasks')
  await row('任务丙','乙库测试').click({button:'right'})
  await click('.task-menu')
  assert.equal(await L('.task-review li').count(),3)
  await click('.task-review .neutral')
  await row('父项','甲库测试').click({button:'right'})
  await click('.task-menu');assert.equal(await L('.task-review li').count(),1)
  await click('.task-review .danger')
  assert.equal(await row('父项','甲库测试').count(),0)
  assert.equal(await row('留存子项','甲库测试').count(),1)
  await row('同名事项','甲库测试').click({modifiers:['Control']})
  await row('任务乙','甲库测试').click({modifiers:['Shift']})
  await row('任务丙','乙库测试').click({modifiers:['Control']})
  await click('[data-remove]');await click('.task-review .danger')
  assert.equal(await row('同名事项','甲库测试').count(),0)
  assert.equal(await row('同名事项','乙库测试').count(),1)
  assert.equal(await row('任务丙','乙库测试').count(),0)
  await row('留存乙','乙库测试').click({modifiers:['Control']})
  await click('[data-change]');await click('[data-filter="1"]')
  assert.equal(await row('留存乙','乙库测试').count(),1)
  assert.equal(await row('已办甲','甲库测试').count(),1)
  await click('[data-filter="0"]')
  assert.equal(await L('[data-task][aria-pressed=true]').count(),0)
  await key('Escape');await save();await page.reload();await save();await tasks()
  assert.equal(await row('任务乙','甲库测试').count(),0)
  assert.equal(await row('留存子项','甲库测试').count(),1)
  await row('同名事项','乙库测试').click()
  assert.equal(await L('#title').inputValue(),'乙库测试')
  console.log('PASS filtered Shift/Ctrl, context retarget and cancel, cross-note delete, same title, nested child, complete, reload and jump')
  await newNote('剪贴板测试');await paste(true)
  await L('#editor').filter({hasText:'纯文本测试'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>[...window.reads,!!window.webRead]),[true,false])
  console.log('PASS trusted menu paste into Tiptap, HTML task list and plain text, no Web Clipboard access (native bridge double)')
  assert.equal(await L('#tree .note-line>svg:first-child,#tabs [data-act=open] svg').count(),0)
  await click('.ai-trigger');await click('[data-cp-tab=agent]')
  assert.equal(await L('#cp-access').getAttribute('data-value'),'auto')
  assert.equal(await L('.cp-welcome').count(),0)
  await click('#cp-access');assert.equal(await L('[data-cp-permission]').count(),4)
  await shot('permissions');await click('[data-cp-permission=trust]')
  for(const theme of ['light','dark']){
   await page.evaluate(t=>document.documentElement.dataset.theme=t,theme)
   await L('#tabs .tab:not(.selected)').first().hover()
   await shot(theme)
   assert.ok(await page.evaluate(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect()
    const a=rect('#workspace'),b=rect('#ink-copilot'),c=rect('#window-caption')
    return Math.abs(a.top-b.top)<1&&b.left-a.right>=8&&b.left-a.right<=10&&c.right===innerWidth&&c.bottom<b.top&&getComputedStyle(document.querySelector('#tabs .tab:hover')).borderBottomLeftRadius==='0px'
   }))
  }
  await click('[data-copilot=settings]')
  await click('[data-ag-section=tools]>summary')
  await click('[data-ag-module="笔记"]>summary')
  await L('[data-ag-module="笔记"]').evaluate(e=>e.scrollIntoView({block:'start'}))
  await shot('tools')
  await click('[data-ag-choice=permission][data-value=confirm]')
  await page.reload();await save();await click('.ai-trigger');await click('[data-cp-tab=agent]')
  assert.equal(await L('#cp-access').getAttribute('data-value'),'confirm')
  console.log('PASS explicit confirm preference survives reload and switching back to Agent')
  assert.deepEqual(errors,[])
  console.log('PASS light/dark tab seam, window controls, panel alignment and gap, icon-only note/AI chrome, new default and four options')
 }catch(err){console.error(err,errors,await L('#toast').textContent());await shot('failure');throw err}
 finally{await browser.close()}
})().catch(()=>{process.exitCode=1})
