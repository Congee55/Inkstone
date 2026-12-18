// Real bundled UI + isolated Chromium storage. Synthetic interruptions only;
// no user library, account, network connection or system files are accessed.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {resolve}=require('node:path')
const {pathToFileURL}=require('node:url')
const {readFile}=require('node:fs/promises')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href

async function exercise(browser,which){
 const context=await browser.newContext({offline:true,acceptDownloads:true})
 try{
  const page=await context.newPage()
  page.setDefaultTimeout(6000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const ready=()=>page.locator('#save-state[data-phase=saved]').waitFor({state:'attached'})
  const inject=action=>page.evaluate(action=>new Promise((ok,fail)=>{
   const req=indexedDB.open('inkstone.notes.2.web')
   req.onerror=()=>fail(req.error)
   req.onsuccess=()=>{
    const db=req.result,t=db.transaction(['state','notes'],action==='read'?'readonly':'readwrite')
    const notes=t.objectStore('notes'),state=t.objectStore('state')
    const meta=state.get('vault'),rows=notes.getAll()
    let id
    rows.onsuccess=()=>{
     if(action==='read')return
     id=meta.result.current
     const n=rows.result.find(n=>n.id===id)
     if(action==='missing-index'){state.delete('vault');return}
     if(action==='different-draft'){
      const draft={meta:{...meta.result,saveId:'independent-other-window'},notes:[{...n,title:'同序号的另一份草稿'}]}
      localStorage.setItem('inkstone.pending.2.inkstone.notes.2.web',JSON.stringify(draft))
      return
     }
     if(action==='bad-history')n.versions=[{title:'原始快照',at:5,doc:{type:'doc',content:[null]}}]
     if(action==='unsupported-node')n.doc.content.push({type:'futureDiagram',attrs:{caption:'仍需保留的原文'}})
     if(action==='bad-mark')n.doc.content.push({type:'paragraph',content:[{type:'text',text:'原文',marks:[null]}]})
     notes.put(n)
    }
    t.oncomplete=()=>{db.close();ok({id,notes:rows.result})};t.onabort=()=>fail(t.error)
   }
  }),action)
  await page.goto(entry);await ready()
  const before=await inject(which)
  await page.reload()
  await page.locator('.ink-rescue, .startup-error, #save-state[data-phase=saved]').first().waitFor({state:'attached'})
  assert.equal(await page.locator('.ink-rescue').count(),1,
   'expected read-only rescue, got: '+(await page.locator('body').innerText()).slice(0,120))
  assert.equal(await page.locator('#editor').count(),0)
  if(which==='different-draft'){
   assert.match(await page.locator('.ink-rescue').innerText(),/同序号的另一份草稿/)
   assert.ok(await page.evaluate(()=>localStorage.getItem('inkstone.pending.2.inkstone.notes.2.web')))
  }
  assert.match(await page.locator('.ink-rescue').innerText(),/一周阅读计划/)
  assert.deepEqual((await inject('read')).notes,before.notes,'startup rewrote the damaged cache')
  const source=page.locator('[data-source]').first()
  await source.locator('[data-preview] summary').first().click()
  const event=page.waitForEvent('download')
  await source.locator('[data-export]').click()
  const copy=JSON.parse(await readFile(await(await event).path(),'utf8'))
  assert.ok(copy.partial)
  assert.equal(copy.notes.length,before.notes.length,'rescue should preserve original readable records')
  const original=before.notes.find(n=>n.id===before.id)
  const exported=copy.notes.find(n=>n.id===before.id)
  assert.deepEqual(exported.doc,original.doc)
  assert.deepEqual(exported.versions,original.versions)
  assert.deepEqual(errors,[])
  console.log('PASS cache rescue: '+which+'; healthy notes and original content exportable, no writes')
 }finally{await context.close()}
}
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']})
 const failures=[]
 try{
  for(const name of ['unsupported-node','bad-mark','bad-history','missing-index','different-draft']){
   try{await exercise(browser,name)}catch(e){failures.push(name+': '+e.message)}
  }
  assert.deepEqual(failures,[])
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
