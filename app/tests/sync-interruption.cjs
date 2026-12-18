// Offline UI faults only. Native state, transport and vault are covered by
// sync_release_test.go and tests/sync-native-e2e.mjs.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const ctx=await browser.newContext({offline:true,viewport:{width:960,height:670}})
  const page=await ctx.newPage(),errors=[],network=[]
  page.setDefaultTimeout(8000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  await page.addInitScript(()=>{
   window.calls=[]
   window.inkSync=Object.assign(async q=>{
    window.calls.push(q)
    if(q.action==='profile-load')return {ok:true}
    if(q.action==='profile-save')return {ok:true,profile:{provider:q.provider,endpoint:q.endpoint,username:q.username,remember:q.remember}}
    if(q.action==='delta-check'){
      if(q.provider==='github')return new Promise(resolve=>{window.lateBranch=()=>resolve({ok:true,branch:'main'})})
      return {ok:true}
    }
    if(q.action==='delta-prepare')return {ok:true,delta:{ticket:'one-shot',noteCount:2,trashCount:0,assets:0,bytes:500}}
    if(q.action==='delta-pull')return {ok:true,delta:{ticket:'preview',rows:[{id:'synced-note',mode:'add',note:{
     id:'synced-note',title:'已写入，待核实',folder:'演练',tags:[],schemaVersion:2,doc:{type:'doc',content:[{type:'paragraph',attrs:{blockId:'b-new'},content:[{type:'text',text:'仅用于离线测试'}]}]}
    }}]}}
    if(q.action==='delta-ready')return {ok:true}
    if(q.action==='delta-ack')return {ok:false,error:'基线回执丢失'}
    return {ok:false,error:'Unexpected fixture request: '+q.action}
   },{delta:true,profiles:true,cancel(){window.cancelled=true}})
  })
  const el=s=>page.locator(s)
  const fill=(field,value)=>el('#sync-connection [name='+field+']').fill(value)
  const wait=()=>page.waitForFunction(()=>document.querySelector('#sync-check')?.disabled===false)
  const click=async id=>{await el('#'+id).click();await wait()}
  const tab=async p=>{await el('[data-sync-tab='+p+']').click();await wait()}
  await page.goto(pathToFileURL(path.resolve(process.env.INKSTONE_TEST_HTML||path.join(__dirname,'../dist/index.html'))).href)
  await el('#editor .ProseMirror').waitFor()
  await el('#sidebar [data-act=settings]').click()
  await el('[data-settings-cat=sync]').click()
  await wait()
  await fill('endpoint','https://dav.fixture.test/dav/')
  await fill('username','demo')
  await fill('password','non-secret-fixture')
  await click('sync-check')
  await fill('username','edited')
  await fill('username','demo')
  await click('sync-check')
  assert.equal(await page.evaluate(()=>window.calls.at(-1).password),'','previous in-memory secret was revived after editing account twice')
  await fill('password','only-for-this-test')
  await click('sync-push-review')
  assert.equal(await el('#confirm-push').count(),1)
  await click('sync-save')
  assert.equal(await el('#confirm-push').count(),0,'saving profile must invalidate pending upload')
  await click('sync-pull')
  await click('sync-apply')
  assert.equal(await el('#tree').getByText('已写入，待核实',{exact:true}).count(),1)
  assert.equal(await el('#sync-apply').count(),0,'do not offer duplicate apply when only acknowledgment failed')
  assert.match(await el('#sync-status').innerText(),/已写入.*重新拉取/)
  await tab('gitee')
  assert.doesNotMatch(await el('#sync-connection').textContent(),/读写令牌|提交说明/)
  await tab('github')
  await fill('endpoint','owner/repo')
  await fill('token','only-for-this-test')
  await el('#sync-pull').click()
  await page.waitForFunction(()=>!!window.lateBranch)
  await el('#sync-cancel').click()
  await page.evaluate(()=>window.lateBranch())
  await wait()
  assert.equal(await page.evaluate(()=>window.cancelled),true)
  assert.equal(await page.evaluate(()=>window.calls.at(-1).action),'delta-check','a new network call followed a cancelled branch lookup')
  assert.equal(await el('#ink-sync-review').count(),0)
  assert.match(await el('#sync-status').innerText(),/停止|取消/)
  assert.deepEqual(errors,[]);assert.deepEqual(network,[])
  console.log('PASS sync interruption UI: discarded credentials & pending upload, unrepeated merge after lost ack, read-only Gitee, cancel during branch discovery')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
