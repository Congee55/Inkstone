const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')

;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const ctx=await browser.newContext({offline:true,viewport:{width:1160,height:750}})
  const page=await ctx.newPage(),L=s=>page.locator(s),notes=new Map(),errors=[],opened=[]
  page.setDefaultTimeout(6500)
  page.on('pageerror',e=>errors.push(e.message))
  let meta
  await page.exposeFunction('inkVaultWrite',input=>{meta=input.meta;for(const note of input.notes)notes.set(note.id,note)})
  await page.exposeFunction('inkVaultIndex',()=>({meta:meta||null,ids:[...notes.keys()],cacheId:'app-file-locations'}))
  await page.exposeFunction('inkVaultRead',id=>notes.get(id))
  await page.exposeFunction('inkAppOpenFileLocation',kind=>{opened.push(kind)})
  const manual=String.raw`D:\手动备份\砚记 2026-12-16.zip`,download=String.raw`E:\我的下载`,engine=String.raw`C:\Users\QA User\AppData\Local\InkstoneNote\OpenCode\opencode.exe`
  let wrote=0
  await page.exposeFunction('inkVaultArchive',({action})=>{
   if(action==='policy')return {hours:24,keep:7,enabled:true,history:true,last:Date.now(),dir:String.raw`D:\自动备份`}
   if(action==='export'){wrote++;return {result:{path:manual,notes:5,assets:0}}}
   throw Error('unexpected archive route: '+action)
  })
  await page.addInitScript(({download,engine})=>{
   const start='C:\\QA Vault'
   window.inkVaultInfo=async()=>({root:start,notesPath:start+'\\notes',attachmentsPath:start+'\\attachments'})
   window.inkAppFileLocations=async()=>[
    {kind:'downloads',path:download,canOpen:true},
    {kind:'opencode',path:engine,canOpen:false,state:'absent'},
    {kind:'application',path:'C:\\QA Home\\<img onerror=alert(1)>',canOpen:false},
    {kind:'backup',path:'D:\\自动备份',canOpen:true,state:'enabled'},
    {kind:'backupLast',path:'D:\\自动备份\\Inkstone-Auto-20261216-120000-1000.zip',canOpen:true}
   ]
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.copied=text},configurable:true})
  },{download,engine})
  await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href)
  await L('#editor .ProseMirror').waitFor()
  const open=()=>L('#sidebar [data-act=settings]').click()
  const choose=cat=>L('#settings-nav [data-settings-cat="'+cat+'"]').click()
  await open();await choose('files')
  const area=L('#app-file-paths')
  await area.getByText(engine,{exact:true}).waitFor().catch(async e=>{console.log(await area.innerText(),JSON.stringify(errors));throw e})
  assert.equal(await area.getByText(manual,{exact:true}).count(),0)
  assert.equal(await area.locator('img').count(),0)
  assert.equal(await area.locator('[data-app-open=opencode]').count(),0)
  await area.locator('[data-app-open=downloads]').click()
  assert.deepEqual(opened,['downloads'])
  await area.locator('[title="复制Windows 默认下载路径"]').click()
  assert.equal(await page.evaluate(()=>window.copied),download)
  await area.getByText('前往备份与交换').click()
  await L('[data-archive=export]').click()
  await L('[data-feedback]').getByText(/已校验/).waitFor()
  assert.equal(wrote,1)
  await choose('files')
  await area.getByText(manual,{exact:true}).waitFor()
  assert.ok(!(JSON.stringify(meta).includes('手动备份')))
  await page.reload();await L('#editor .ProseMirror').waitFor()
  await open();await choose('files')
  await area.getByText(manual,{exact:true}).waitFor()
  await page.setViewportSize({width:780,height:565})
  assert.equal(await L('#settings-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
  await area.getByText('前往智能体设置').click()
  assert.equal(await L('[data-ai-section=agent]').getAttribute('aria-selected'),'true')
  assert.ok(await L('.ag-engine').isVisible())
  assert.deepEqual(errors,[])
  console.log('PASS native mock: exact downloads/engine/backup locations, safe rendering, open-by-kind, verified manual ZIP receipt persisted locally only')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
