// T01/T02: deterministic queue bounds plus real IndexedDB and rendered status.
// Only the Windows bridge is simulated. No credential or external service.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {resolve}=require('node:path'),{pathToFileURL}=require('node:url')
const {readFile}=require('node:fs/promises')
const {createHash}=require('node:crypto')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
const fingerprint=n=>n?createHash('sha256').update(JSON.stringify(n)).digest('hex'):''
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function bounds(){
 const {saveWriter,BACKOFF_MS,classifySaveError}=await import('../src/save-queue.js')
 assert.deepEqual(BACKOFF_MS,[1000,3000,10000])
 let calls=0,fail=true
 const observed=[]
 const q=saveWriter({delay:1,backoff:[4,8,10],notify:s=>observed.push(s),
  write:async()=>{calls++;if(fail)throw Error('连接暂时中断')}})
 const meta={vaultId:'a',serial:1},n={id:'b',title:'文稿'}
 await assert.rejects(q.put(meta,[n]))
 const end=Date.now()+3000
 while(calls<4&&Date.now()<end)await sleep(10)
 await sleep(45)
 assert.equal(calls,4,'must stop after exactly three transient retries')
 assert.deepEqual(observed.filter(s=>s.phase==='retry').map(s=>s.ms),[4,8,10])
 await assert.rejects(q.put({vaultId:'other',serial:2},[n]),/不同笔记库/)
 await assert.rejects(q.put({...meta,serial:2},[n]))
 assert.equal(calls,4,'ordinary edits cannot reset bounded backoff')
 fail=false
 await q.drain(true)
 assert.equal(calls,5);assert.equal(q.failed(),null);assert.equal(q.busy(),false)
 assert.equal(observed.at(-1).confirmed,2)
 assert.equal(classifySaveError(Error('ENOSPC')),'capacity')
 assert.equal(classifySaveError(Error('权限不足')),'permission')
 assert.equal(classifySaveError(Error('VAULT_CONFLICT')),'conflict')
 assert.equal(classifySaveError(Error('原件校验失败')),'invalid')
 // A follow-up edit submitted directly by an error handler runs before
 // the failed promise's finally(). The new caller must still be settled.
 let denied=true,committed
 const immediate=saveWriter({delay:1,write:async(meta,notes)=>{
  if(denied)throw Error('ENOSPC')
  committed={meta,notes}
 }})
 const next=immediate.put(meta,[n]).catch(()=>immediate.put({...meta,serial:2},[{id:'c',title:'补充'}]))
 await assert.rejects(Promise.race([next,sleep(500).then(()=>{throw Error('unsettled follow-up save')})]),/ENOSPC/)
 denied=false
 await immediate.drain(true)
 assert.equal(committed.meta.serial,2)
 assert.deepEqual(committed.notes.map(n=>n.id).sort(),['b','c'])
 console.log('PASS T01/T02 finite 1/3/10s policy (accelerated clock), vault isolation, immediate failure handler, manual retries')
}
async function desktop(browser){
 const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1360,height:820}})
 const notes=new Map(),calls=[],errors=[],exits=[]
 let meta=null,mode='',blocked=[],badID='',problem=null
 const expose=(name,fn)=>ctx.exposeBinding(name,(_,arg)=>fn(arg))
 let cacheId='d25'
 await expose('inkVaultIndex',()=>({cacheId,ids:[...notes.keys()],meta,baseline:{serial:meta?.serial||0,metaHash:fingerprint(meta)},...(problem||{})}))
 await expose('inkVaultReadRefs',id=>{if(id===badID)throw Error('JSON 损坏');return notes.get(id)})
 await expose('inkVaultFingerprint',id=>fingerprint(notes.get(id)))
 await expose('inkVaultObservedHashes',()=>Object.fromEntries([...notes].map(([k,v])=>[k,fingerprint(v)])))
 await expose('inkVaultWrite',async data=>{
  calls.push(data)
  if(mode==='hold')await new Promise(resolve=>blocked.push(resolve))
  if(mode==='once'){mode='';throw Error('transient interruption')}
  if(['ENOSPC','EACCES'].includes(mode))throw Error(mode)
  if((meta?.serial||0)!==data.baseSerial||(data.baseHash||'')!==fingerprint(meta))throw Error('VAULT_CONFLICT')
  for(const n of data.notes)if(fingerprint(notes.get(n.id))!==data.baseHashes[n.id])throw Error('VAULT_CONFLICT')
  for(const n of data.notes)notes.set(n.id,n)
  meta=data.meta
  if(mode==='lost'){mode='';throw Error('lost reply after native commit')}
  return {serial:meta.serial,metaHash:fingerprint(meta),hashes:Object.fromEntries(data.notes.map(n=>[n.id,fingerprint(n)]))}
 })
 await ctx.exposeBinding('inkDesktopExitReady',(_,id,ok)=>exits.push([id,ok]))
 let page
 async function open(){
  if(page)await page.close({runBeforeUnload:false})
  page=await ctx.newPage();page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(entry)
 }
 const l=s=>page.locator(s)
 const rescue=async()=>{
  try{await l('.ink-rescue').waitFor()}
  catch(e){console.error('rescue startup:',(await l('body').innerText()).slice(0,260),errors);throw e}
 }
 const wait=phase=>l('#save-state[data-phase="'+phase+'"]').waitFor({state:'attached'})
 const edit=s=>l('#title').fill(s)
 const noSaved=async()=>assert.doesNotMatch(await l('#save-state').textContent(),/已保存/)
 const note=id=>l('#tree button[data-act=open][data-id="'+id+'"]').first().click()
 const until=async fn=>{const end=Date.now()+6000;while(!fn()&&Date.now()<end)await sleep(10);assert.ok(fn(),'fixture timeout')}
 const dbState=()=>page.evaluate(async id=>new Promise((ok,fail)=>{
  const v=indexedDB.open('inkstone.notes.2.desktop.'+id)
  v.onerror=()=>fail(v.error)
  v.onsuccess=()=>{
   const db=v.result,t=db.transaction(['state','outbox'])
   const rows=t.objectStore('outbox').getAll(),head=t.objectStore('state').get('head')
   t.oncomplete=()=>{db.close();ok({rows:rows.result,head:head.result})}
   t.onabort=()=>fail(t.error)
  }
 }),cacheId)
 await open();await wait('saved')
 const a=meta.current,b=[...notes.keys()].find(id=>id!==a)
 assert.ok(a&&b)
 mode='once'
 await edit('甲 · 失败批次')
 await wait('retry')
 await noSaved()
 await note(b);await edit('乙 · 最新内容');await note(a);await edit('甲 · 重试时的新内容')
 await noSaved()
 await wait('saved')
 assert.equal(notes.get(a).title,'甲 · 重试时的新内容')
 assert.equal(notes.get(b).title,'乙 · 最新内容')
 assert.deepEqual((await dbState()).rows,[])
 await open();await wait('saved')
 assert.equal(await l('#title').inputValue(),'甲 · 重试时的新内容')
 await note(b);assert.equal(await l('#title').inputValue(),'乙 · 最新内容')
 await wait('saved')
 console.log('PASS T01 failed A, edited B and A during real 1s backoff, merged receipt and reopen')
 mode='hold'
 await edit('旧回调先到')
 await until(()=>blocked.length===1)
 await edit('新内容不得被旧回调清除')
 await page.waitForTimeout(100)
 const older=calls.at(-1).meta.serial
 blocked.shift()()
 await until(()=>blocked.length===1)
 await noSaved()
 const idb=await dbState()
 assert.equal(idb.head.serial,older)
 assert.equal(idb.rows.length,1);assert.ok(idb.rows[0].ticket>older)
 assert.equal(idb.rows[0].baseHash,fingerprint(notes.get(b)))
 mode='';blocked.shift()()
 await wait('saved');assert.equal(notes.get(b).title,'新内容不得被旧回调清除')
 console.log('PASS T01 stale callback preserves later marker and rebases touched-note SHA')
 mode='ENOSPC';await edit('磁盘满 · 内容尚未写入');await wait('failed')
 const limit=calls.length
 await noSaved()
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ink-desktop-exit',{detail:22})))
 await until(()=>exits.length>0)
 assert.deepEqual(exits.at(-1),[22,false])
 await l('#save-state').click()
 assert.match(await l('#save-description').innerText(),/空间不足/)
 const event=page.waitForEvent('download')
 await l('#save-emergency').click()
 const copy=JSON.parse(await readFile(await(await event).path(),'utf8'))
 assert.equal(copy.notes.find(n=>n.id===b).title,'磁盘满 · 内容尚未写入')
 assert.equal(copy.partial,true);assert.equal(copy.kind,'inkstone-vault')
 assert.ok(!('syncBases' in copy))
 assert.equal(calls.length,limit)
 mode='';await l('#save-retry').click();await wait('saved');await page.keyboard.press('Escape')
 assert.equal(notes.get(b).title,'磁盘满 · 内容尚未写入')
 mode='EACCES';await edit('权限拒绝 · 重启后恢复');await wait('failed')
 await note(a);await edit('甲 · 中断时也被修改');await wait('failed')
 await page.waitForTimeout(150)
 assert.equal((await dbState()).rows.length,2)
 mode='';await open();await wait('saved')
 assert.equal(notes.get(b).title,'权限拒绝 · 重启后恢复')
 assert.equal(notes.get(a).title,'甲 · 中断时也被修改')
 assert.equal((await dbState()).rows.length,0)
 console.log('PASS T02 ENOSPC exit protection, current emergency export, retry, EACCES A+B outbox after restart')
 mode='lost';const before=calls.length
 await edit('回执丢失但本机已完成');await wait('saved')
 assert.equal(calls.length,before+1)
 assert.equal(notes.get(a).title,'回执丢失但本机已完成')
 await page.evaluate(()=>{
  const old=IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put=function(...args){
   if(this.name==='outbox'){IDBObjectStore.prototype.put=old;throw new DOMException('Quota','QuotaExceededError')}
   return old.apply(this,args)
  }
 })
 await edit('缓存事务中断 · 未丢失');await wait('cache-failed');await noSaved()
 assert.notEqual(notes.get(a).title,'缓存事务中断 · 未丢失')
 await note(b);await edit('乙 · 缓存恢复后');await wait('saved')
 assert.equal(notes.get(a).title,'缓存事务中断 · 未丢失')
 assert.equal(notes.get(b).title,'乙 · 缓存恢复后')
 console.log('PASS T02 lost acknowledgement verified, aborted IndexedDB transaction merged with later changes')
 const oldMeta=meta
 notes.set(b,{...notes.get(b),title:'外部原件'})
 await edit('发生冲突的缓存稿');await wait('failed')
 await l('#save-state').click()
 assert.match(await l('#save-description').innerText(),/未覆盖/)
 assert.equal(await l('#save-retry').isVisible(),false)
 assert.equal(meta,oldMeta);assert.equal(notes.get(b).title,'外部原件')
 await open()
 await rescue()
 assert.match(await l('[data-source="0"]').innerText(),/外部原件/)
 assert.match(await l('[data-source="1"]').innerText(),/发生冲突的缓存稿/)
 assert.equal(await l('#editor').count(),0)
 assert.equal(notes.get(b).title,'外部原件')
 const prior=calls.length
 badID=a;await open();await rescue()
 assert.match(await l('.ink-issue-list').innerText(),new RegExp(a))
 assert.match(await l('[data-source="0"]').innerText(),/外部原件/)
 assert.equal(calls.length,prior)
 problem={meta:null,readOnly:true,source:'rescue',issues:[{code:'metadata',path:'.inkstone-state.json',message:'全局索引异常'}]}
 await open();await rescue()
 assert.match(await l('.ink-rescue').innerText(),/全局索引异常/)
 assert.equal(calls.length,prior)
 assert.equal(await l('[data-act=sync]').count(),0)
 assert.deepEqual(errors,[])
 console.log('PASS T02/T03/T04 concurrent modification preserved, bad note isolated, global read-only rescue and distinct cache source')
 // A ZIP restore can legitimately share an old vaultId. Only the explicit
 // native restore marker permits ignoring a newer, foreign v1 cache.
 const legacy={...meta,serial:meta.serial+10}
 await page.evaluate(({legacy,note})=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('inkstone.notes.1',1)
  req.onupgradeneeded=()=>{
   req.result.createObjectStore('state')
   req.result.createObjectStore('notes',{keyPath:'id'})
  }
  req.onsuccess=()=>{
   const db=req.result,t=db.transaction(['state','notes'],'readwrite')
   t.objectStore('state').put(legacy,'vault')
   t.objectStore('notes').put({...note,title:'独立旧缓存稿'})
   t.oncomplete=()=>{db.close();resolve()};t.onabort=()=>reject(t.error)
  }
  req.onerror=()=>reject(req.error)
 }),{legacy,note:notes.get(b)})
 badID='';problem=null;cacheId='new-profile'
 await open();await rescue()
 assert.match(await l('.ink-rescue').innerText(),/独立旧缓存稿/)
 assert.equal(calls.length,prior)
 cacheId='restored-profile'
 meta={...meta,localNamespace:'restored-'+'a'.repeat(24)}
 await open();await wait('saved')
 assert.equal(await l('#title').inputValue(),notes.get(meta.current).title)
 assert.equal(calls.length,prior)
 assert.deepEqual(errors,[])
 console.log('PASS T02/T20 newer v1 cache preserved separately; restore namespace does not inherit it')
 await ctx.close()
}
;(async()=>{
 await bounds()
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{await desktop(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
