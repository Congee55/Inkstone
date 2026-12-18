// A healthy shelf with no active note is not the same as a damaged inventory.
// All files, notes, IndexedDB databases and native bridge replies here are synthetic.
const {chromium}=require('playwright')
const {createHash}=require('node:crypto')
const {resolve}=require('node:path')
const {pathToFileURL}=require('node:url')
const assert=require('node:assert/strict')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
const hash=x=>x?createHash('sha256').update(JSON.stringify(x)).digest('hex'):''
const testVault=()=>({
 meta:{vaultId:'empty-test',serial:7,current:'',tabs:[],folders:['资料'],recent:[],closedFolders:[],sidebar:true,
  settings:{theme:'light',size:17,font:'sans',width:790,line:1.9}},
 note:{id:'trash-a',title:'待恢复的内容',folder:'资料',tags:[],star:false,trash:true,deleted:12340001,
  created:8000000,updated:12340001,versions:[],doc:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'原文必须保持完整'}]}]}}
})
async function fixture(browser,{desktop=false,issue='',action=''}) {
 const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1366,height:768},locale:'zh-CN'})
 const page=await ctx.newPage(),errors=[],writes=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(5500)
 let {meta,note}=testVault()
 const notes=new Map([[note.id,note]])
 if(issue==='missing')notes.clear()
 if(issue==='active')meta.current='missing-note'
 if(issue==='stale-tab')meta.tabs=['missing-note']
 if(issue==='flag')delete note.deleted
 if(issue==='broken')note.doc={type:'doc',content:[{type:'unknown',text:'异常正文'}]}
 const L=s=>page.locator(s)
 const ready=()=>L('#save-state[data-phase=saved]').waitFor({state:'attached'})
 const shell=()=>L('#empty-library').waitFor()
 const expose=(name,fn)=>ctx.exposeBinding(name,(_,arg)=>fn(arg))
 try{
  if(desktop){
   await expose('inkVaultIndex',()=>({cacheId:'empty-bridge',meta,ids:[...notes.keys()],baseline:{serial:meta.serial,metaHash:hash(meta)},readOnly:issue==='readonly'}))
   await expose('inkVaultReadRefs',id=>notes.get(id))
   await expose('inkVaultFingerprint',id=>hash(notes.get(id)))
   await expose('inkVaultObservedHashes',()=>Object.fromEntries([...notes].map(([id,n])=>[id,hash(n)])))
   await expose('inkVaultWrite',patch=>{
    assert.equal(patch.baseSerial,meta.serial)
    assert.equal(patch.baseHash,hash(meta))
    for(const n of patch.notes)assert.equal(patch.baseHashes[n.id],hash(notes.get(n.id)))
    writes.push(patch)
    meta=patch.meta
    for(const n of patch.notes)notes.set(n.id,n)
    return {serial:meta.serial,metaHash:hash(meta),hashes:Object.fromEntries(patch.notes.map(n=>[n.id,hash(n)]))}
   })
  }else{
   // A separate browser profile is created for every fixture. Use its own IDB
   // to stage a previous-session state before loading the normal application.
   await page.goto(entry);await ready()
   await page.evaluate(({meta,records})=>new Promise((ok,fail)=>{
    const request=indexedDB.open('inkstone.notes.2.web')
    request.onerror=()=>fail(request.error)
    request.onsuccess=()=>{
     const db=request.result,t=db.transaction(['state','notes'],'readwrite')
     const store=t.objectStore('notes')
     store.clear()
     for(const record of records)store.put(record)
     t.objectStore('state').put(meta,'vault')
     t.oncomplete=()=>{db.close();ok()}
     t.onabort=()=>fail(t.error)
    }
   }),{meta,records:[...notes.values()]})
  }
  await page.goto(entry+'?ready')
  if(issue){
   await L('#app.ink-rescue').waitFor()
   assert.equal(await L('#empty-library').count(),0)
   assert.equal(await L('.ProseMirror').count(),0)
   assert.equal(writes.length,0)
   assert.deepEqual(errors,[])
   return
  }
  await shell();await ready()
  assert.equal(writes.length,0,'No automatic note or metadata writes')
  assert.equal(await L('.ProseMirror').count(),0)
  assert.equal(await L('#sidebar [data-act=templates]').getAttribute('aria-disabled'),'true')
  await page.keyboard.press('Alt+t')
  assert.equal(await L('#modal').isVisible(),false)
  assert.match(await L('#toast').textContent(),/可编辑/)
  await L('#sidebar [data-act=trash]').click()
  assert.ok(await L('#clear-trash').isDisabled())
  await page.keyboard.press('Escape')
  await L('.context-actions [data-act=more]').click()
  await L('#popup [data-act=backup-menu]').click()
  const menu=L('#library-submenu')
  await menu.waitFor()
  assert.equal(await menu.locator('[data-act=export]').count(),0)
  for(const key of ['archive-settings','backup','import'])assert.ok(await menu.locator('[data-act='+key+']').isVisible())
  assert.equal(writes.length,0)
  if(action==='import'){
   const waitFile=page.waitForEvent('filechooser')
   await menu.locator('[data-act=import]').click()
   await (await waitFile).setFiles({name:'导入的笔记.txt',mimeType:'text/plain',buffer:Buffer.from('导入正文')})
   await L('#modal form button[type=submit]').click()
   await L('.ProseMirror').filter({hasText:'导入正文'}).waitFor()
   assert.equal(await L('#title').inputValue(),'导入的笔记')
  }else if(action==='restore'){
   await page.keyboard.press('Escape');await page.keyboard.press('Escape')
   await L('#sidebar [data-act=trash]').click();await L('#modal [data-act=restore]').click()
   await L('.ProseMirror').filter({hasText:'原文必须保持完整'}).waitFor()
   assert.equal(await L('#title').inputValue(),note.title)
  }else{
   await menu.locator('[data-act=archive-settings]').click()
   await L('#modal [data-archive=copy]').waitFor()
   await page.keyboard.press('Escape')
   await page.keyboard.press('Control+n')
   await L('.ProseMirror').waitFor()
   await L('#title').fill('新建的笔记')
  }
  await ready()
  const heading=await L('#title').inputValue()
  assert.ok(await L('#empty-library').isHidden())
  assert.equal(await L('#tree .note-line').count(),1)
  assert.equal(await L('#sidebar [data-act=templates]').getAttribute('aria-disabled'),'false')
  assert.deepEqual(await page.evaluate(()=>['--base','--line','--paper-width'].map(k=>document.documentElement.style.getPropertyValue(k))),['17px','1.9','790px'])
  await page.reload();await L('.ProseMirror').waitFor();await ready()
  assert.equal(await L('#title').inputValue(),heading)
  if(desktop&&action!=='restore'){
   assert.deepEqual(notes.get(note.id),note)
   assert.ok(writes.length>0)
   assert.equal(notes.size,2)
  }
  assert.deepEqual(errors,[])
 }catch(e){console.error({desktop,issue,action,errors,body:(await L('body').innerText()).slice(0,350)});throw e}
 finally{await ctx.close()}
}
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
 try{
  for(const desktop of [false,true]){
   for(const action of ['new','import','restore'])await fixture(browser,{desktop,action})
   for(const issue of ['missing','stale-tab','active','flag','broken',...(desktop?['readonly']:[])])await fixture(browser,{desktop,issue})
   console.log('PASS '+(desktop?'mock desktop bridge':'browser IndexedDB')+': verified empty shelf, no unsolicited writes, new/import/restore, classic typography, missing/invalid records remain in rescue')
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
