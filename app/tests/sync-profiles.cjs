// Offline renderer tests. The native store has its own Go/Windows tests.
// Simulate only its response shape and keep the public profile outside the
// renderer so a page reload exercises the actual initialization code.
const { chromium }=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const context=await browser.newContext({offline:true,viewport:{width:900,height:640}})
  const page=await context.newPage(),profiles=new Map(),calls=[],errors=[],network=[]
  page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  const size=240
  const notes=Array.from({length:size},(_,i)=>({
   id:'10000000-0000-4000-8000-'+String(i+2000).padStart(12,'0'),title:'同步样本 '+i,folder:'同步测试',
   doc:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'测试内容 '+i}]}]}
  }))
  const snapshot=JSON.stringify({kind:'inkstone-vault',version:1,notes,folders:['同步测试']})
  let pulls=0
  await page.exposeFunction('fixtureBridge',async q=>{
   calls.push(q)
   if(q.action==='profile-load')return {ok:true,profile:profiles.get(q.provider)}
   if(q.action==='profile-forget'){profiles.delete(q.provider);return {ok:true}}
   if(q.action==='profile-save'){
    const allowed=['provider','endpoint','username','accessKey','region','branch','remember','split','directory']
    const profile=Object.fromEntries(allowed.filter(k=>q[k]!==undefined).map(k=>[k,q[k]]))
    profiles.set(q.provider,profile)
    return {ok:true,profile}
   }
   if(q.action==='check')return {ok:true,info:'可读取目标文件',elapsedMs:82,branch:q.provider==='github'?'main':undefined}
   if(q.action==='pull'){
    pulls++
    if(q.username==='another-account')return {ok:true,snapshot:JSON.stringify({kind:'inkstone-vault',version:1,notes:[{...notes[0],title:'另一个账户的笔记'}]}),revision:'"other"'}
    const cached=q.cacheTicket==='fixture-read-ticket'
    return {ok:true,snapshot:cached?undefined:snapshot,revision:'"fixture"',elapsedMs:95,readBytes:cached?0:snapshot.length,cached,cacheTicket:pulls===3?'wrong-ticket':'fixture-read-ticket'}
   }
   return {ok:false,error:'unexpected '+q.action}
  })
  await page.addInitScript(()=>{
   window.inkSync=Object.assign(arg=>window.fixtureBridge(arg),{profiles:true})
   const orig=crypto.subtle.digest.bind(crypto.subtle)
   window.digests={count:0,inflight:0,peak:0}
   crypto.subtle.digest=async (...args)=>{
    const d=window.digests
    d.count++;d.peak=Math.max(d.peak,++d.inflight)
    try{return await orig(...args)}finally{d.inflight--}
   }
  })
  const ui=selector=>page.locator(selector)
  const field=name=>ui('#sync-connection [name='+name+']')
  const fill=(key,value)=>field(key).fill(value)
  const ready=()=>page.waitForFunction(()=>document.querySelector('#sync-check')?.disabled===false)
  const tab=async id=>{await ui('[data-sync-tab='+id+']').click();await ready()}
  const click=async id=>{
   if(id==='clear')await ui('#sync-connection .ink-sync-more summary').click()
   await ui('#sync-'+id).click();await ready()
  }
  const open=async()=>{
   await ui('#editor .ProseMirror').waitFor()
   await ui('#sidebar [data-act=settings]').click()
   await ui('[data-settings-cat=sync]').click()
   await ready()
  }
  const restart=async()=>{await page.reload();await open()}
  await page.goto(pathToFileURL(path.resolve(process.env.INKSTONE_TEST_HTML||path.join(__dirname,'../dist/index.html'))).href)
  await open()
  assert.deepEqual(calls,[{action:'profile-load',provider:'webdav'}])
  assert.equal(await ui('#sync-remember').isChecked(),false)
  assert.doesNotMatch(await ui('.ink-sync-notes').textContent(),/InfiniCLOUD|Apps Password/)
  await fill('endpoint','https://fixture.test/dav/')
  await fill('username','test-name')
  await fill('password','fixture-password')
  await click('save')
  assert.equal(calls.at(-1).password,undefined)
  assert.equal(calls.at(-1).remember,false)
  await restart()
  assert.equal(await field('endpoint').inputValue(),'https://fixture.test/dav/')
  assert.equal(await field('username').inputValue(),'test-name')
  assert.equal(await field('password').inputValue(),'')
  await fill('password','fixture-password')
  await ui('#sync-remember').check()
  await click('save')
  assert.equal(calls.at(-1).password,'fixture-password')
  assert.equal(calls.at(-1).remember,true)
  assert.equal(calls.at(-1).snapshot,undefined)
  assert.equal(await field('password').inputValue(),'')
  assert.equal(await page.evaluate(()=>document.querySelector('#modal').innerHTML.includes('fixture-password')),false)
  await restart()
  assert.equal(await ui('#sync-remember').isChecked(),true)
  assert.match(await field('password').getAttribute('placeholder'),/加密/)
  await click('check')
  assert.equal(calls.at(-1).useStored,true)
  assert.ok(!calls.at(-1).password)
  assert.match(await ui('#sync-status').innerText(),/82 ms/)
  await fill('endpoint','https://another.test/dav/')
  await click('check')
  assert.ok(!calls.at(-1).useStored&&!calls.at(-1).password,'replayed on another server')
  await click('clear')
  assert.equal(await field('endpoint').inputValue(),'https://fixture.test/dav/')
  await fill('password','manual-replacement')
  await click('check')
  assert.ok(!calls.at(-1).useStored&&calls.at(-1).password==='manual-replacement')
  await click('clear')
  await tab('s3')
  await fill('endpoint','https://s3.fixture.test')
  await fill('bucket','test-bucket')
  await fill('objectKey','资料/笔记 +.json')
  await fill('region','test-1')
  await fill('accessKey','test-id')
  await fill('secretKey','fixture-s3-secret')
  await fill('sessionToken','fixture-s3-token')
  await ui('#sync-remember').check()
  await click('save')
  assert.equal(calls.at(-1).secretKey,'fixture-s3-secret')
  assert.equal(calls.at(-1).sessionToken,'fixture-s3-token')
  assert.equal(calls.at(-1).split,true)
  await tab('github')
  await fill('endpoint','owner/repo')
  await fill('token','fixture-gh-token')
  await ui('#sync-remember').check()
  await click('save')
  await restart()
  await tab('github')
  await click('check')
  assert.ok(calls.at(-1).useStored&&!calls.at(-1).token)
  assert.equal(await field('branch').inputValue(),'main')
  await click('check')
  assert.ok(calls.at(-1).useStored&&calls.at(-1).branch==='main')
  await click('save')
  assert.ok(calls.at(-1).useStored&&calls.at(-1).branch==='')
  await tab('s3')
  assert.equal(await field('endpoint').inputValue(),'https://s3.fixture.test')
  assert.equal(await field('bucket').inputValue(),'test-bucket')
  assert.equal(await field('objectKey').inputValue(),'资料/笔记 +.json')
  assert.equal(await field('secretKey').inputValue(),'')
  assert.equal(await field('sessionToken').inputValue(),'')
  await click('check')
  assert.ok(calls.at(-1).useStored&&!calls.at(-1).secretKey&&!calls.at(-1).sessionToken)
  await fill('objectKey','other.json')
  await click('check')
  assert.ok(!calls.at(-1).useStored&&!calls.at(-1).secretKey)
  await tab('webdav')
  const resetCounter=()=>page.evaluate(()=>{window.digests={count:0,inflight:0,peak:0}})
  await resetCounter()
  await click('pull')
  assert.match(await ui('#ink-sync-review').innerText(),/240 项待合并/)
  await click('apply')
  await resetCounter()
  await click('pull')
  assert.match(await ui('#ink-sync-review').innerText(),/0 项待合并/)
  assert.match(await ui('#sync-status').innerText(),/无需重新下载/)
  const stats=await page.evaluate(()=>window.digests)
  assert.equal(stats.count,size)
  assert.ok(stats.peak>1&&stats.peak<=12)
  await click('pull')
  assert.match(await ui('#sync-status').innerText(),/缓存已失效/)
  assert.equal(await ui('#sync-apply').count(),0)
  await fill('username','another-account')
  await click('pull')
  assert.ok(!calls.at(-1).cacheTicket&&!calls.at(-1).useStored)
  assert.match(await ui('#ink-sync-review').innerText(),/保留冲突副本/)
  await click('clear')
  await ui('#sync-remember').uncheck()
  await click('save')
  assert.ok(!calls.at(-1).remember&&!calls.at(-1).useStored&&!calls.at(-1).password)
  await restart()
  assert.equal(await ui('#sync-remember').isChecked(),false)
  await click('forget')
  assert.ok(profiles.has('webdav'),'must confirm before deleting saved settings')
  await click('forget')
  assert.ok(!profiles.has('webdav')&&profiles.has('s3')&&profiles.has('github'))
  await restart()
  assert.equal(await field('endpoint').inputValue(),'')
  assert.deepEqual(errors,[]);assert.deepEqual(network,[])
  console.log('PASS sync: opt-in restart, settings-only, per-provider scoping, manual override, clear/forget, '+size+' notes re-compared with '+stats.count+' hashes (peak '+stats.peak+')')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
