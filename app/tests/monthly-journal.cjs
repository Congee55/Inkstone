// Actual offline app UI, local calendar, test-only Chromium storage.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const {resolve}=require('node:path')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href

;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']})
 try{
  const page=await browser.newPage({locale:'zh-CN',timezoneId:'Asia/Shanghai',offline:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const saved=()=>page.locator('#save-state[data-phase=saved]').waitFor({state:'attached'})
  const fix=day=>page.clock.setFixedTime(new Date(day+'T00:15:00+08:00'))
  await fix('2028-02-28')
  await page.goto(entry);await saved()
  const legacy={id:'legacy-one-day',title:'2028-02-28',folder:'日记',tags:['日记'],trash:false,versions:[],
   schemaVersion:2,revision:1,created:1,updated:1,doc:{type:'doc',content:[{
    type:'paragraph',attrs:{blockId:'b-legacy-day'},content:[{type:'text',text:'保留原先的单日笔记和编号'}]
   }]}}
  const disk=copy=>page.evaluate(copy=>new Promise((ok,fail)=>{
   const open=indexedDB.open('inkstone.notes.2.web')
   open.onerror=()=>fail(open.error)
   open.onsuccess=()=>{
    const db=open.result,t=db.transaction(['notes','state'],copy?'readwrite':'readonly'),store=t.objectStore('notes')
    if(copy)store.put(copy)
    const rows=store.getAll(),meta=t.objectStore('state').get('vault')
    t.oncomplete=()=>{db.close();ok({rows:rows.result,meta:meta.result})}
    t.onabort=()=>fail(t.error)
   }
  }),copy)
  await disk(legacy)
  await page.reload();await saved()
  const today=page.locator('#shortcuts [data-act=daily]')
  const heading=()=>page.locator('#editor .ProseMirror > h2').allTextContents()
  const active=async()=>{const state=await disk();return state.rows.find(n=>n.id===state.meta.current)}
  const jump=async()=>{
   await today.click()
   await page.waitForFunction(()=>{
    const a=window.getSelection()?.anchorNode
    const p=(a?.nodeType===1?a:a?.parentElement)?.closest('p')
    return !!p&&p.closest('.ProseMirror')===document.activeElement
   })
   await saved()
  }
  const body=async text=>{await page.keyboard.insertText(text);await saved()}
  await jump()
  assert.deepEqual(await heading(),['2028-02-28'])
  const feb=await active()
  assert.equal(feb.title,'2028-02')
  assert.notEqual(feb.id,legacy.id)
  await body('二月倒数第二天')
  await jump()
  assert.deepEqual(await heading(),['2028-02-28'])
  assert.equal((await active()).id,feb.id)
  await fix('2028-02-29')
  await jump();await body('闰月末日')
  assert.deepEqual(await heading(),['2028-02-29','2028-02-28'])
  const two=await active()
  assert.equal(two.id,feb.id)
  assert.match(JSON.stringify(two.doc),/闰月末日.*二月倒数第二天/)
  assert.equal(two.doc.content.find(n=>n.content?.[0]?.text==='2028-02-28').attrs.blockId,
   feb.doc.content[0].attrs.blockId)
  await page.locator('#title').fill('二月记录 · 已重命名')
  await saved()
  await page.reload();await saved()
  await jump()
  assert.equal((await active()).id,feb.id)
  assert.deepEqual(await heading(),['2028-02-29','2028-02-28'])
  assert.equal(await page.locator('#title').inputValue(),'二月记录 · 已重命名')
  await fix('2028-02-28')
  await jump()
  const caret=await page.evaluate(()=>{
   const a=window.getSelection().anchorNode
   return (a.nodeType===1?a:a.parentElement).textContent
  })
  assert.equal(caret,'二月倒数第二天','reopening a previously entered day must jump to its own editable section')
  await fix('2028-03-01')
  await jump();await body('三月第一天')
  assert.deepEqual(await heading(),['2028-03-01'])
  const march=await active()
  assert.notEqual(march.id,feb.id);assert.equal(march.title,'2028-03')
  await jump();await saved()
  const state=await disk()
  assert.equal(state.rows.filter(n=>n.folder==='日记'&&!n.trash).length,3,'two months plus the original one-day note')
  assert.deepEqual(state.rows.find(n=>n.id===legacy.id),legacy)
  // Existing 0.2.x daily notes are still navigable, not hidden/migrated.
  await page.locator('#tree .note-line[data-id=legacy-one-day]').click()
  assert.match(await page.locator('#editor').innerText(),/保留原先的单日笔记和编号/)
  await page.reload();await saved()
  await page.locator('#shortcuts [data-act=stars]').click()
  await page.locator('.context-actions [data-act=read]').click()
  await jump()
  assert.equal(await page.locator('#editor .ProseMirror').getAttribute('contenteditable'),'true')
  assert.equal(await page.locator('#shortcuts [data-act=all]').getAttribute('aria-pressed'),'true')
  assert.equal((await active()).id,march.id)
  assert.deepEqual(errors,[])
  console.log('PASS monthly journal: actual Today action, local midnight + leap day/month boundary, newest first, caret/jump, rename/reopen, existing IDs and untouched legacy one-day note')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
