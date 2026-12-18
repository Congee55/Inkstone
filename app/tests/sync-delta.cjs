// Browser UI only: this test does not count as a cloud, DPAPI or WebView2 run.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const context=await browser.newContext({offline:true,viewport:{width:1010,height:690}})
  const p=await context.newPage(),errors=[],network=[]
  p.setDefaultTimeout(8000)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  await p.addInitScript(()=>{
   window.calls=[]
   const fixture=async request=>{
    window.calls.push(request)
    const {action,provider}=request
    if(action==='profile-load')return {ok:true}
    if(action==='delta-check')return {ok:true,branch:provider==='github'?'main':undefined,info:'测试通过'}
    if(action==='delta-prepare')return {ok:true,delta:{ticket:'prepared',noteCount:2,trashCount:1,assets:1,bytes:1455295,breakdown:{noteBytes:2000,assetBytes:1453295,pdfBytes:1453295,pdfs:1,base:true,changedNotes:1,addedAssets:0,candidateBytes:432}}}
    if(action==='delta-push')return {ok:request.deltaTicket==='prepared',commit:provider==='git'?'c'.repeat(40):'',info:'已提交真实操作的测试回执'}
    if(action==='delta-log')return {ok:true,commits:[{id:'c'.repeat(40),message:'测试版本'}]}
    if(action==='delta-pull')return {ok:true,delta:{ticket:'preview',folders:['新目录'],rows:[{mode:'add',id:'external-1',note:{
     id:'external-1',title:'增量同步样本',folder:'新目录',tags:[],schemaVersion:2,created:1,updated:2,revision:2,
     doc:{type:'doc',content:[{type:'paragraph',attrs:{blockId:'b-a'},content:[{type:'text',text:'只读预览，确认之后才会出现'}]}]}
    }}]}}
    if(action==='delta-ready'||action==='delta-ack')return {ok:request.deltaTicket==='preview'}
    if(action==='pull')return {ok:true,missing:true,info:'旧版只读'}
    return {ok:false,error:'未预期的请求：'+action}
   }
   window.inkSync=Object.assign(fixture,{profiles:true,delta:true,cancel(){},progress:()=>window.syncView||null})
  })
  const ui=s=>p.locator(s)
  const fill=(name,value)=>ui('#sync-connection [name='+name+']').fill(value)
  const last=()=>p.evaluate(()=>window.calls.at(-1))
  const ready=()=>p.waitForFunction(()=>document.querySelector('#sync-check')?.disabled===false)
  const click=async id=>{await ui('#'+id).click();await ready()}
  await p.goto(pathToFileURL(path.resolve(process.env.INKSTONE_TEST_HTML||path.join(__dirname,'../dist/index.html'))).href)
  await ui('#editor .ProseMirror').waitFor()
  await ui('#sidebar [data-act=settings]').click()
  await ui('[data-settings-cat=sync]').click()
  await ready()
  assert.equal(await ui('#sync-remember').isChecked(),false)
  await fill('endpoint','https://fixture.test/dav/')
  await fill('davPath','目录/工作 记录')
  await fill('username','tester')
  await fill('password','never-in-notes')
  await click('sync-check')
  assert.equal((await last()).action,'delta-check')
  assert.equal((await last()).endpoint,'https://fixture.test/dav/'+encodeURIComponent('目录')+'/'+encodeURIComponent('工作 记录')+'/inkstone.json')
  assert.match(await ui('#ink-sync-target').textContent(),/inkstone\.json\.v2\/manifest\.json/)
  assert.equal(await ui('#sync-legacy').isVisible(),false)
  await ui('#sync-connection .ink-sync-more summary').click()
  await click('sync-legacy')
  assert.equal((await last()).action,'pull')
  await click('sync-push-review')
  assert.equal((await last()).action,'delta-prepare')
  assert.match(await ui('#ink-sync-confirm').textContent(),/1 个删除标记/)
  assert.match(await ui('#sync-breakdown').innerText(),/PDF 1 份，1.39 MiB/)
  assert.match(await ui('#sync-breakdown').innerText(),/1 篇正文、0 份新增附件，共 432 B/)
  await p.evaluate(()=>{window.syncView={provider:'webdav',running:true,stage:'断点续读附件',files:12,done:2,bytes:1455295,verified:2000,retry:1,retries:2,up:0,down:640112,streams:[
    {file:'asset-'+'a'.repeat(64)+'.pdf',stage:'断点续读附件',resumed:393216,current:540112,length:1203706},
    {file:'asset-'+'b'.repeat(64)+'.pdf',stage:'检查已有对象',resumed:0,current:100000,length:1453295}
  ]}})
  await p.waitForFunction(()=>document.querySelectorAll('#sync-streams>div').length===2)
  assert.match(await ui('#sync-streams').innerText(),/PDF .*断点续读.*527.45 KiB.*下载校验.*不代表重复上传/s)
  assert.equal(await ui('#sync-streams').evaluate(el=>el.scrollWidth<=el.clientWidth),true)
  assert.match(await ui('#sync-verified').innerText(),/已校验 1.95 KiB/)
  await p.evaluate(()=>{window.syncView=null})
  await click('confirm-push')
  assert.equal((await last()).action,'delta-push')
  assert.equal((await last()).snapshot,undefined)
  await click('sync-pull')
  assert.match(await ui('#ink-sync-review').textContent(),/增量同步样本/)
  assert.equal(await ui('#tree').getByText('增量同步样本',{exact:true}).count(),0)
  await click('sync-apply')
  assert.equal((await last()).action,'delta-ack')
  assert.deepEqual(await p.evaluate(()=>window.calls.slice(-3).map(c=>c.action)),['delta-pull','delta-ready','delta-ack'])
  assert.equal(await ui('#tree').getByText('增量同步样本',{exact:true}).count(),1)
  await ui('[data-sync-tab=github]').click();await ready()
  await fill('endpoint','user/repo')
  await fill('token','test-token')
  await click('sync-push-review')
  assert.equal((await last()).branch,'main')
  assert.equal((await last()).token,'test-token')
  assert.match(await ui('#ink-sync-confirm').textContent(),/inkstone-v2\/manifest\.json/)
  await click('confirm-push')
  assert.equal((await last()).action,'delta-push')
  await ui('[data-sync-tab=gitee]').click();await ready()
  assert.equal(await ui('#sync-push-review').count(),0)
  assert.match(await ui('#sync-connection').textContent(),/只读取旧版快照/)
  assert.match(await ui('#ink-gitee-warning').textContent(),/只读令牌.*查询参数/)
  assert.equal(await ui('#sync-connection [name=token]').getAttribute('aria-describedby'),'ink-gitee-warning')
  await ui('[data-sync-tab=git]').click()
  await ui('#git-save').click()
  await ui('[data-git-commit]').waitFor()
  assert.deepEqual(await p.evaluate(()=>window.calls.slice(-3).map(c=>c.action)),['delta-prepare','delta-push','delta-log'])
  assert.equal(await p.evaluate(()=>window.calls.some(c=>'snapshot' in c||c.action==='push')),false)
  assert.deepEqual(errors,[]);assert.deepEqual(network,[])
  console.log('PASS v2 sync UI: split DAV, isolated target, explicit review → ready → merge → ack, GitHub branch, v1 import-only, Git per-file calls')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
