// Linux Chromium + actual native storage and OS writer lease. No Windows or
// WebView2 claim. Run with Node 24, Go on PATH, CHROMIUM_PATH if needed.
import {chromium} from 'playwright'
import {execFileSync,spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import controls from './ai-controls.js'

const folder=mkdtempSync(join(tmpdir(),'inkstone-save-test-'))
const exe=join(folder,'native-test'+(process.platform==='win32'?'.exe':''))
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
let native,browser
try{
 execFileSync('go',['test','-tags','save_fixture','-c','-o',exe,'.'],{stdio:'inherit'})
 native=spawn(exe,['-test.run=^TestSaveRendererFixture$','-test.timeout=120s'],{
  env:{...process.env,INKSTONE_SAVE_FIXTURE:'synthetic'},stdio:['pipe','pipe','inherit']
 })
 const exited=once(native,'exit')
 const pending=new Map()
 let serial=0
 createInterface({input:native.stdout}).on('line',line=>{
  if(!line.startsWith('{')){if(line!=='PASS')console.log(line);return}
  const reply=JSON.parse(line),prom=pending.get(reply.key)
  if(!prom)return
  pending.delete(reply.key)
  reply.error?prom.reject(Error(reply.error)):prom.resolve(reply.value)
 })
 native.on('exit',code=>{for(const one of pending.values())one.reject(Error('Go fixture exit: '+code))})
 const call=(name,value)=>new Promise((resolve,reject)=>{
  const key=++serial
  pending.set(key,{resolve,reject})
  native.stdin.write(JSON.stringify({name,key,value})+'\n')
 })
 let writes=0,purges=0,intercept=''
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']})
 const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1270,height:840}})
 const handlers=['inkVaultIndex','inkVaultWrite','inkVaultReadRefs','inkVaultFingerprint','inkVaultObservedHashes','inkVaultAsset','inkVaultHealth','inkVaultInfo','inkVaultClearTrash']
 for(const name of handlers)await ctx.exposeBinding(name,async(_,value)=>{
  if(name==='inkVaultWrite')writes++
  if(name==='inkVaultClearTrash')purges++
  const result=await call(name,value)
  if(name==='inkVaultWrite'&&intercept==='drop'){
   intercept=''
   throw Error('模拟已提交后的传输中断')
  }
  return result
 })
 // Only the model transport is simulated; review, storage and writer
 // receipts below are the real packaged app and Go vault fixture.
 await ctx.addInitScript(()=>{
  window.trashTest={requests:[],results:[],stale:false,next:{name:'request_empty_trash',arguments:{}}}
  const state=window.trashTest
  window.inkAI=async req=>req.action==='models'?{ok:true,models:['fixture-217']}:{ok:true,text:'测试'}
  window.inkAgentStart=async req=>{
   state.requests.push(req)
   const id='test-'+state.requests.length
   state.call={id:id+'-tool',...state.next,readOnly:false,requiresConfirmation:true}
   state.done=false
   return {id}
  }
  window.inkAgentPoll=async()=>state.stale?{state:'error',error:'测试工具请求已经失效'}:
    state.done?{state:'done',version:'fixture',text:'测试工具已返回'}:{state:'running',call:state.call}
  window.inkAgentReply=async(id,callId,result)=>{state.results.push(result);state.done=true;return {ok:true}}
  window.inkAgentCancel=async()=>({ok:true})
 })
 let page
 const errors=[]
 async function reopen(cacheDown=false){
  if(page){await page.close({runBeforeUnload:false});await call('reopen')}
  page=await ctx.newPage()
  page.setDefaultTimeout(8500)
  page.on('pageerror',e=>errors.push(e.message))
  if(cacheDown)await page.addInitScript(()=>{
   const open=IDBFactory.prototype.open
   IDBFactory.prototype.open=function(name,...rest){
    if(name.startsWith('inkstone.notes.2.desktop.'))throw new DOMException('Cache unavailable','UnknownError')
    return open.call(this,name,...rest)
   }
  })
  await page.goto(entry)
 }
 const phase=name=>page.locator('#save-state[data-phase="'+name+'"]').waitFor({state:'attached'})
 const edit=text=>page.locator('#title').fill(text)
 const select=id=>page.locator('#tree button[data-act=open][data-id="'+id+'"]').first().click()
 const fromDisk=async id=>JSON.parse(await call('raw',id))
 await reopen()
 await phase('saved')
 const index=await call('inkVaultIndex'),a=index.meta.current,b=index.ids.find(id=>id!==a)
 assert.equal(index.baseline.serial,index.meta.serial)
 assert.match(index.baseline.metaHash,/^[a-f0-9]{64}$/)
 await call('hold')
 await edit('甲 · 被锁住')
 await phase('retry')
 await select(b);await edit('乙 · 已编辑');await select(a);await edit('甲 · 最新')
 assert.notEqual((await fromDisk(a)).title,'甲 · 最新')
 await call('release');await phase('saved')
 assert.equal((await fromDisk(a)).title,'甲 · 最新')
 assert.equal((await fromDisk(b)).title,'乙 · 已编辑')
 const count=writes
 intercept='drop'
 await edit('甲 · 回执验证');await phase('saved')
 assert.equal(writes,count+1)
 await reopen();await phase('saved')
 assert.equal(await page.locator('#title').inputValue(),'甲 · 回执验证')
 console.log('PASS T01/T02 real Go vault, actual file lock contention and merged changes, lost receipt, reopen')
 await call('hold')
 await edit('甲 · 断开前草稿');await phase('retry')
 await select(b);await edit('乙 · 缓存重启');await page.waitForTimeout(140)
 await page.close({runBeforeUnload:false})
 await call('release')
 await reopen();await phase('saved')
 assert.equal((await fromDisk(a)).title,'甲 · 断开前草稿')
 assert.equal((await fromDisk(b)).title,'乙 · 缓存重启')
 console.log('PASS T01 durable two-note restart with unacknowledged native outbox')
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yVjcAAAAASUVORK5CYII=','base64')
 const add=async(tool,file,selector)=>{
  const opened=page.waitForEvent('filechooser')
  await page.locator('#toolbar [data-act='+tool+']').click()
  await (await opened).setFiles(file)
  await page.locator(selector).waitFor()
  await phase('saved')
 }
 await page.locator('#editor .ProseMirror').click()
 await page.keyboard.press('Control+End')
 await add('image',{name:'资料.png',mimeType:'image/png',buffer:png},'.ink-image img')
 await add('attachment',{name:'记录.txt',mimeType:'text/plain',buffer:Buffer.from('应用实际读取的附件')},'.attachment-card')
 const raw=await fromDisk(b)
 const recorded=JSON.stringify(raw)
 assert.ok(!recorded.includes(png.toString('base64')))
 assert.ok(!recorded.includes(Buffer.from('应用实际读取的附件').toString('base64')))
 assert.ok(recorded.includes('.png')&&recorded.includes('.txt'))
 assert.equal((await call('inkVaultHealth')).assetCount,2)
 await reopen();await phase('saved')
 assert.equal(await page.locator('.ink-image img').evaluate(async img=>{await img.decode();return img.naturalWidth}),1)
 const card=page.locator('.attachment-card').filter({hasText:'记录.txt'})
 await card.getByRole('button',{name:'展开预览',exact:true}).click()
 await card.locator('.att-text').waitFor()
 assert.match(await card.innerText(),/应用实际读取的附件/)
 await phase('saved')
 console.log('PASS T06 actual toolbar filechooser, PNG+TXT hash-only notes, Go original files, reopen, image decode and TXT preview')
 // The native WAL and IndexedDB are separate transactions. Interrupt just
 // the renderer's acknowledgment after a real, user-confirmed native clear.
 const other=index.ids.find(id=>id!==a&&id!==b)
 const agentOther=index.ids.find(id=>id!==a&&id!==b&&id!==other)
 assert.ok(agentOther,'fixture must have independent victims for each test')
 const L=s=>page.locator(s),dock=controls(page)
 const removeForTrash=async id=>{
  await L('#tree button[data-act=open][data-id="'+id+'"]').first().click({button:'right'})
  await L('#popup [data-tree-action=trash]').click()
  await L('#modal [type=submit]').click();await phase('saved')
 }
 await removeForTrash(agentOther)
 await L('.context-actions [data-act=ai]').click()
 await dock.open('settings')
 await L('#ai-config [name=key]').fill('synthetic-native-217')
 await L('#ai-models').click();await L('#ai-model-list').waitFor()
 await L('#ai-config [type=submit]').click()
 await L('#modal [data-act=close]').click()
 await dock.mode('agent');await dock.scope('library');await dock.permission('trust')
 const agentRun=async(name='request_empty_trash',args={})=>{
  await page.evaluate(([name,args])=>{trashTest.stale=false;trashTest.next={name,arguments:args}},[name,args])
  await L('#ai-prompt').fill('临时测试：请发起清空回收站确认')
  await L('#ai-send').click();await L('[data-ag-review=disclosure] #ag-approve').click()
 }
 const receipt=()=>page.evaluate(()=>trashTest.results.at(-1))
 const tools=()=>page.evaluate(()=>trashTest.requests.at(-1).tools.map(t=>t.name))
 const agentDone=()=>L('#ag-task[data-state=done]').waitFor()
 await agentRun();await agentDone()
 assert.ok(!(await tools()).includes('request_empty_trash')&&!(await receipt()).ok)
 assert.equal(purges,0,'disabled tool sent deletion to storage')
 await dock.settings()
 await L('[data-ag-section=tools]>summary').click()
 await L('[data-ag-tool-search]').fill('request_empty_trash')
 await L('[data-ag-tool=request_empty_trash]').click()
 await L('[data-ag-batch-apply]').click()
 await L('#modal [data-act=close]').click()
 await agentRun('execute_command',{id:'request_empty_trash',args:{}});await agentDone()
 assert.ok((await tools()).includes('request_empty_trash')&&!(await receipt()).ok)
 await agentRun('request_empty_trash',{path:'ignored'});await agentDone()
 assert.ok(!(await receipt()).ok)
 await dock.permission('auto')
 await agentRun()
 const preview=L('[data-ag-review=change] #ag-approve')
 await preview.waitFor()
 assert.equal(purges,0,'safe-auto bypassed human review')
 await preview.evaluate(el=>el.click())
 assert.equal(await L('.trash-confirm[open]').count(),0,'programmatic review accepted')
 await preview.click()
 await L('.trash-confirm[open]').waitFor()
 assert.match(await L('.trash-confirm').innerText(),/1 篇笔记、0 个文件夹/)
 const where=await call('inkVaultInfo')
 assert.equal(await L('.trash-location code').textContent(),where.root)
 await L('#trash-phrase').fill('清空')
 await L('#confirm-trash').evaluate(el=>el.click())
 assert.equal(purges,0,'programmatic purge accepted')
 await L('#cancel-trash').click();await agentDone()
 assert.ok(!(await receipt()).ok)
 assert.ok((await call('inkVaultIndex')).ids.includes(agentOther))
 await dock.permission('trust');await agentRun();await preview.click()
 await L('#trash-phrase').fill('清空')
 await page.evaluate(()=>trashTest.stale=true)
 await L('#confirm-trash').click()
 await L('#ag-task[data-state=cancelled]').waitFor()
 assert.equal(purges,0,'expired provider call deleted data')
 await agentRun();await preview.click();await L('#trash-phrase').fill('清空')
 await L('#confirm-trash').click();await agentDone()
 const did=await receipt()
 assert.ok(did.ok&&did.verified&&did.approved)
 assert.equal(did.undoable,false)
 assert.equal(did.notes,1);assert.equal(purges,1)
 assert.equal(await L('#ag-undo').count(),0)
 assert.ok(!JSON.stringify(did).includes(where.root),'model receipt contains the notebook path')
 assert.ok(!(await call('inkVaultIndex')).ids.includes(agentOther))
 assert.equal((await fromDisk(b)).title,'乙 · 缓存重启')
 await dock.open('close')
 console.log('PASS agent: default disabled, alias and args denied, safe-auto/full-trust never bypass, both simulated clicks rejected, exact physical vault and count, provider expiry/fresh manual commit, no undo or path disclosure')

 await page.locator('#tree button[data-act=open][data-id="'+other+'"]').first().click({button:'right'})
 await page.locator('#popup [data-tree-action=trash]').click()
 await page.locator('#modal [type=submit]').click()
 await phase('saved')
 await page.locator('#sidebar [data-act=trash]').click()
 await page.locator('#clear-trash').click()
 await page.locator('#trash-phrase').fill('清空')
 await page.evaluate(()=>{
  const original=IDBObjectStore.prototype.delete
  IDBObjectStore.prototype.delete=function(...args){
   if(this.name==='notes'){
    IDBObjectStore.prototype.delete=original
    this.transaction.abort()
    return
   }
   return original.apply(this,args)
  }
 })
 await page.locator('#confirm-trash').click()
 await page.locator('#modal').getByText(/磁盘上的回收站已清空/).waitFor()
 const cleared=await call('inkVaultIndex')
 assert.ok(!cleared.ids.includes(other),'native trash was not actually committed')
 await reopen()
 await page.locator('.ink-rescue,.startup-error,#save-state[data-phase=saved]').first().waitFor({state:'attached'})
 assert.equal(await page.locator('.ink-rescue').count(),0,'verified native clear incorrectly triggered missing-note rescue')
 await phase('saved')
 assert.equal((await call('inkVaultIndex')).meta.serial,cleared.meta.serial,'restart must not replay a destructive action')
 assert.equal(await page.locator('#tree [data-id="'+other+'"]').count(),0)
 assert.equal((await fromDisk(b)).title,'乙 · 缓存重启')
 await reopen();await phase('saved')
 assert.equal(await page.locator('#tree [data-id="'+other+'"]').count(),0)
 console.log('PASS actual Go trash journal committed, IndexedDB abort, exact receipt recovery, second restart and no resurrection')
 const writesBeforeCacheFailure=writes
 await reopen(true)
 await page.locator('.ink-rescue, .startup-error, #save-state[data-phase=saved]').first().waitFor({state:'attached'})
 assert.equal(await page.locator('.ink-rescue').count(),1,'native originals should remain readable if the cache is unavailable')
 assert.match(await page.locator('[data-source="0"]').innerText(),/乙 · 缓存重启/)
 assert.equal(await page.locator('#editor').count(),0)
 assert.equal(writes,writesBeforeCacheFailure)
 await reopen();await phase('saved')
 assert.equal(await page.locator('#title').inputValue(),'乙 · 缓存重启')
 console.log('PASS real Go originals remain available in read-only rescue during renderer cache failure; recovery writes nothing')
 await call('external',b)
 await edit('应急缓存稿');await phase('failed')
 await reopen()
 await page.locator('.ink-rescue').waitFor()
 assert.match(await page.locator('[data-source="0"]').innerText(),/第二个编辑器/)
 assert.match(await page.locator('[data-source="1"]').innerText(),/应急缓存稿/)
 assert.equal((await fromDisk(b)).title,'第二个编辑器')
 const last=writes
 await call('corrupt',a);await reopen()
 await page.locator('.ink-rescue').waitFor()
 assert.match(await page.locator('.ink-issue-list').innerText(),new RegExp(a))
 assert.equal(await call('raw',a),'{bad')
 await call('breakJournal');await reopen()
 await page.locator('.ink-rescue').waitFor()
 assert.match(await page.locator('.ink-issue-list').innerText(),/日志|pending/)
 assert.equal(await call('raw',a),'{bad')
 assert.equal(writes,last);assert.deepEqual(errors,[])
 console.log('PASS T02/T03/T04 actual external file change, bad JSON, invalid journal, distinct disk and cache, no overwrite')
 native.stdin.end('{"name":"stop"}\n')
 const [status]=await exited
 assert.equal(status,0)
}finally{
 await browser?.close()
 if(native?.exitCode==null)native?.kill()
 rmSync(folder,{recursive:true,force:true})
}
