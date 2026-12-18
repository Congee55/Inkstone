// Keyboard/DOM selection against the shipped application, not a mocked PM command.
const {chromium}=require('playwright')
const {resolve}=require('node:path')
const {pathToFileURL}=require('node:url')
const assert=require('node:assert/strict')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true})
 try{
  const p=await browser.newPage({viewport:{width:1366,height:768},locale:'zh-CN',offline:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(5000)
  await p.goto(entry)
  const l=s=>p.locator(s),ed=l('.ProseMirror'),key=k=>p.keyboard.press(k)
  const paste=html=>p.evaluate(html=>{
   const t=new DataTransfer();t.setData('text/html',html)
   document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste',{clipboardData:t,cancelable:true,bubbles:true}))
  },html)
  const begin=async(label,html)=>{
   await l('#sidebar [data-act=new]').click();await l('#title').fill(label);await l('#title').press('Enter')
   await ed.waitFor();await p.waitForTimeout(45);await paste(html)
   // Let PM finish its asynchronous clipboard selection restoration before
   // placing a new caret. The range itself is checked below before insertion.
   await p.waitForFunction(()=>document.querySelector('#save-state').dataset.phase==='saved')
   await p.waitForTimeout(320)
  }
  const select=async(selector,a,b=a)=>{
   await l('.ProseMirror '+selector).first().evaluate((el,[a,b])=>{
    el.closest('.ProseMirror').focus()
    const node=document.createTreeWalker(el,NodeFilter.SHOW_TEXT).nextNode()
    getSelection().setBaseAndExtent(node,a,node,b)
   },[a,b]);await p.waitForTimeout(65)
  }
  const choose=()=>l('#modal [data-act=use-template][data-index="1"]').click()
  const show=()=>l('#sidebar [data-act=templates]').click()
  const insert=async()=>{await show();await choose()}
  const undo=async()=>{await key('Control+z');await p.waitForTimeout(50)}
  const original='<p>开头<strong>需要保留的选文</strong>结尾</p>'
  await begin('段落事务',original)
  const body=await ed.innerText()
  await select('strong',5,1)
  assert.equal(await p.evaluate(()=>String(getSelection())),'要保留的')
  await show();await key('Escape')
  assert.equal(await ed.innerText(),body)
  await select('strong',5,1);await insert()
  assert.deepEqual(await ed.locator(':scope>p strong').allTextContents(),['需要保留的','选文'])
  assert.match(await ed.innerText(),/开头需要保留的[\s\S]*今日计划[\s\S]*选文结尾/)
  const inserted=await ed.innerText()
  await p.keyboard.insertText('紧接的输入')
  assert.match(await ed.innerText(),/紧接的输入/)
  await undo();assert.equal(await ed.innerText(),inserted,'typing must undo separately')
  await undo();assert.equal(await ed.innerText(),body,'one more undo restores the entire insertion')
  assert.equal(await ed.locator('strong').textContent(),'需要保留的选文')
  await select('strong',2);await insert()
  assert.deepEqual(await ed.locator(':scope>p strong').allTextContents(),['需要','保留的选文'])
  await undo();assert.equal(await ed.innerText(),body)
  await select('strong',3);await show()
  await l('#tree .note-line').filter({hasText:'知识库整理清单'}).evaluate(el=>el.click())
  assert.ok(await l('#modal').isHidden());assert.match(await l('#toast').textContent(),/切换笔记/)
  assert.doesNotMatch(await ed.innerText(),/今日计划/)
  await l('#tree .note-line').filter({hasText:'段落事务'}).click()
  assert.equal(await ed.innerText(),body)
  await select('strong',1,3);await show()
  // Simulates an editor transaction arriving while the choice dialog is open.
  await paste('<p>期间收到的修改</p>')
  const changed=await ed.innerText()
  assert.notEqual(changed,body)
  await choose();assert.equal(await ed.innerText(),changed)
  assert.match(await l('#toast').textContent(),/状态已变化/)
  const count=await l('#tree .note-line').count()
  await show()
  assert.equal(await l('[data-act=create-template],[data-act=new-template]').count(),0)
  await key('Escape')
  assert.equal(await l('#tree .note-line').count(),count)
  assert.equal(await ed.innerText(),changed)
  console.log('PASS selected-end split, retained strong marks, caret, cancel, separate undo groups, switched note, intervening edit and no create route')
  await begin('表格保留','<table><tbody><tr><td><p>甲乙丙丁</p></td><td><p>另一格</p></td></tr></tbody></table>')
  await select('td p',2);await insert()
  assert.match(await ed.locator('td').first().innerText(),/甲乙[\s\S]*今日计划[\s\S]*丙丁/)
  assert.equal(await ed.locator('td').nth(1).textContent(),'另一格')
  await undo();assert.deepEqual(await ed.locator('td').allTextContents(),['甲乙丙丁','另一格'])
  for(const [name,fixture,target] of [
   ['代码块','<pre><code>unchanged()</code></pre>','.ink-code code'],
   ['列表首段首位','<ul><li><p>必须保留首段</p></li></ul>','li p'],
   ['折叠标题','<section data-fold><div data-fold-title>不可切分</div><p>折叠正文</p></section>','.fold-title']
  ]){
   await begin(name,fixture)
   // A paste can restore its last caret on focus. Use a real click and Home,
   // then check the browser range rather than assuming a synthetic caret stuck.
   const hit=ed.locator(target).first()
   await hit.click();await key('Home')
   await p.waitForFunction(selector=>{
    const el=document.querySelector('.ProseMirror '+selector),sel=getSelection()
    return sel.isCollapsed&&sel.anchorOffset===0&&el.contains(sel.anchorNode)
   },target)
   const before=await ed.innerText()
   await insert()
   assert.equal(await ed.innerText(),before,name)
   assert.match(await l('#toast').textContent(),/不支持模板|不支持此位置/,name)
  }
  assert.deepEqual(errors,[])
  console.log('PASS valid nested table insertion and undo, explicit rejection in code, mandatory first list paragraph and fold title')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
