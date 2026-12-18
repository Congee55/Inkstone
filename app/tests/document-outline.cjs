// Offline renderer: heading-only outlines, local section folds and full export.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {readFile}=require('node:fs/promises')
const {pathToFileURL}=require('node:url'),{resolve}=require('node:path')
const entry=pathToFileURL(resolve(process.env.INKSTONE_ENTRY||'dist/index.html')).href
const fixture=[
 '开头的说明，不在标题区段内。',
 '# 总项目', '项目开头',
 '## 第一子节', '**必须保留的折叠正文**，含混合格式。',
 '###### 深层条款', '深处关键词 QXA0872。',
 '## 第二子节', '材料与行动',
 '<details data-collapsed="true"><summary>自定义折叠块标题，不纳入大纲</summary><h3>折叠块内真实的三级标题</h3><p>折叠块内部正文。</p></details>',
 '# 另一项目', '另一个项目继续可读。'
].join('\n\n')

;(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
 try{
  const p=await b.newPage({offline:true,acceptDownloads:true,viewport:{width:1260,height:780}})
  const L=s=>p.locator(s),body=L('#editor .ProseMirror'),errors=[],requests=[]
  const click=(n,within='')=>L(within+' [data-act="'+n+'"]:visible').first().click()
  const outline=()=>click('outline','.context-actions')
  const nav=L('#popup .ink-outline'),items=nav.locator('button[data-outline=jump]')
  const fold=(node)=>body.locator(node).getByRole('button',{name:'折叠标题区段',exact:false})
  const ready=()=>p.waitForFunction(()=>document.querySelector('#save-state')?.textContent.includes('已保存'))
  const close=()=>click('close','#modal header')
  const screenshot=async filename=>{
   if(process.env.INKSTONE_SHOTS)await p.screenshot({path:resolve(process.env.INKSTONE_SHOTS,filename)})
  }
  const button=n=>nav.getByRole('button',{name:n,exact:true})
  const original=L('.ProseMirror .fold-block')
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/i.test(r.url()))requests.push(r.url())})
  p.setDefaultTimeout(7500)
  await p.goto(entry)
  await body.waitFor()
  await L('#files').setInputFiles({name:'大纲功能检查.md',mimeType:'text/markdown',buffer:Buffer.from(fixture)})
  await L('#modal form button[type=submit]').click()
  await ready()
  assert.equal(await L('#title').inputValue(),'大纲功能检查')
  await outline()
  assert.deepEqual(await nav.locator('.ink-outline-name').allTextContents(),[
    '总项目','第一子节','深层条款','第二子节','折叠块内真实的三级标题','另一项目'
  ])
  assert.deepEqual(await items.evaluateAll(es=>es.map(e=>{
    let levels=0
    for(let n=e.parentElement;n;n=n.parentElement)if(n.localName==='ol')levels++
    return levels
  })),[1,2,3,2,3,1])
  assert.doesNotMatch(await nav.innerText(),/自定义折叠块标题|开头的说明/)
  await screenshot('outline-light.png')
  // Keyboard menus restore focus instead of leaving the user in the page body.
  await items.first().focus();await p.keyboard.press('ArrowDown')
  assert.match(await p.evaluate(()=>document.activeElement.textContent),/第一子节/)
  await p.keyboard.press('Escape');assert.ok(await nav.isHidden())
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),'outline')

  await fold('h2').first().click()
  assert.ok(await body.getByText('必须保留的折叠正文',{exact:true}).isHidden())
  assert.ok(await body.getByText('深处关键词 QXA0872。',{exact:true}).isHidden())
  assert.ok(await body.getByRole('heading',{name:'第二子节',exact:true}).isVisible())
  assert.ok(await body.getByRole('heading',{name:'另一项目',exact:true}).isVisible())
  assert.equal(await original.getAttribute('data-collapsed'),'true')
  await fold('h1').first().click()
  assert.ok(await body.getByText('项目开头',{exact:true}).isHidden())
  await outline();assert.equal(await items.count(),6) // hidden headings remain navigable
  await items.filter({hasText:'折叠块内真实的三级标题'}).click()
  assert.ok(await body.getByRole('heading',{name:'折叠块内真实的三级标题',exact:true}).isVisible())
  assert.ok(await body.getByText('必须保留的折叠正文',{exact:true}).isHidden()) // independent nested folds
  assert.equal(await original.getAttribute('data-collapsed'),'false')
  await p.keyboard.press('Control+k');await L('#query').fill('QXA0872')
  assert.ok(await L('#results button').filter({hasText:'大纲功能检查'}).isVisible())
  await p.keyboard.press('Escape')
  await p.emulateMedia({media:'print'})
  assert.ok(await body.getByText('深处关键词 QXA0872。',{exact:true}).isVisible())
  assert.ok(await body.locator('.ink-heading-toggle').first().isHidden())
  await p.emulateMedia({media:'screen'})
  assert.ok(await body.getByText('深处关键词 QXA0872。',{exact:true}).isHidden())
  await click('more');await click('export-formats','#popup')
  const downloaded=p.waitForEvent('download')
  await click('export','#library-submenu')
  const text=await readFile(await (await downloaded).path(),'utf8')
  assert.match(text,/\*\*必须保留的折叠正文\*\*/)
  assert.match(text,/深处关键词 QXA0872/)
  assert.match(text,/自定义折叠块标题，不纳入大纲/)
  console.log('PASS heading hierarchy H1–H6 only, nested folds, collapsed-container jump, keyboard, search, print and Markdown')

  // Section state is local to the note and independent of reading mode.
  await L('#sidebar .note-line').filter({hasText:'砚记使用手册'}).click()
  await L('#sidebar .note-line').filter({hasText:'大纲功能检查'}).click()
  assert.ok(await body.getByText('深处关键词 QXA0872。',{exact:true}).isHidden())
  await click('read','.context-actions')
  await body.locator('h2').first().getByRole('button',{name:'展开标题区段',exact:false}).click()
  assert.ok(await body.getByText('深处关键词 QXA0872。',{exact:true}).isVisible())
  await click('read','.context-actions')
  await fold('h1').first().click()
  await body.getByRole('heading',{name:'总项目',exact:true}).click()
  await p.keyboard.press('End');await p.keyboard.press('Delete')
  assert.match(await body.locator('h1').first().innerText(),/^总项目$/)
  assert.ok(await body.getByText('项目开头',{exact:true}).isVisible(),'Delete must reveal hidden text before acting at the section boundary')
  await outline();await button('大纲与标题折叠设置').click()
  await screenshot('outline-settings.png')
  await L('[data-setting=outlineDepth]').selectOption('2')
  await L('[data-setting=headingFoldDepth]').selectOption('1')
  await L('[data-setting=headingFolding]').uncheck()
  assert.ok(await L('[data-setting=headingFoldDepth]').isDisabled())
  await close()
  assert.equal(await body.locator('.ink-heading-toggle').count(),0)
  await outline();assert.deepEqual(await nav.locator('.ink-outline-name').allTextContents(),['总项目','第一子节','第二子节','另一项目'])
  await button('大纲与标题折叠设置').click()
  await L('[data-setting=headingFolding]').check();await close()
  assert.equal(await body.locator('h2 .ink-heading-toggle').count(),0)
  assert.equal(await body.locator('h1 .ink-heading-toggle').count(),2)
  await fold('h1').first().click();await outline();await button('展开全部标题区段').click()
  assert.ok(await body.getByText('项目开头',{exact:true}).isVisible())
  await p.keyboard.press('Escape')
  await fold('h1').first().click()
  await ready();await p.reload();await body.waitFor()
  assert.ok(await body.getByText('项目开头',{exact:true}).isVisible(),'section fold is session-local')
  assert.equal(await body.locator('h2 .ink-heading-toggle').count(),0,'fold level preference persisted')
  await p.setViewportSize({width:760,height:530})
  const theme=L('[data-act=theme]').first()
  await theme.click()
  if(await L('html').getAttribute('data-theme')!=='dark')await theme.click()
  await outline()
  const box=await nav.boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=760&&box.y+box.height<=530)
  assert.equal(await items.count(),4)
  await screenshot('outline-dark-narrow.png')
  await p.keyboard.press('Escape')
  const customize=L('#toolbar [data-act=toolbar-order]')
  await customize.click()
  const paths=host=>host.locator('svg').first().evaluate(e=>e.innerHTML)
  assert.equal(await paths(L('#toolbar [data-tool=insert]')),await paths(L('.tool-overflow-key')))
  assert.equal(await paths(L('#toolbar [data-tool=insert]')),await paths(L('[data-drop-tools=more]')))
  await close()
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[])
  console.log('PASS local session state, reading/edit, deletion guard, persistent settings/H-level, narrow dark UI and identical overflow SVG')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
