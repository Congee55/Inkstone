// Chromium integration for the actual settings UI. Only the Windows bridge
// is replaced. Test native HTTPS and signature behavior in desktop_release_test.go.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
const current=require('../package.json').version
const next=current.split('.').map((n,i)=>Number(n)+(i===2?1:0)).join('.')
;(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const ctx=await b.newContext({offline:true,viewport:{width:1080,height:760}})
  const p=await ctx.newPage(),errors=[],network=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  p.setDefaultTimeout(8000)
  await p.addInitScript(version=>{
   window.edition='installed';window.calls=[]
   window.inkDesktopUpdateEdition=async()=>window.edition
   window.release={state:'idle',automatic:false,github:true}
   window.inkDesktopRelease=async(...args)=>{
    if(args.length!==1)throw Error('unsupported arguments')
    const action=args[0],s=window.release
    if(action!=='status')window.calls.push(action)
    if(action==='source')Object.assign(s,{source:'https://example.com/stable/inkstone-stable.json',fingerprint:'8'.repeat(64)})
    else if(action==='automatic-on')s.automatic=true
    else if(action==='automatic-off')s.automatic=false
    else if(action==='check')Object.assign(s,{state:'checking',error:'',path:''})
    else if(action==='download-auto')Object.assign(s,{state:'downloading',received:1024,bytes:4096,bytesRate:512,error:'',canInstall:false})
    else if(action==='cancel')Object.assign(s,{state:'idle',error:'已取消',canRetryDownload:true})
    else if(action==='forget')window.release={state:'idle',automatic:false,github:true}
    else if(action==='status'&&s.state==='checking')Object.assign(s,{state:'available',version,bytes:4096,checked:Date.now()/1000})
    else if(action==='status'&&s.state==='downloading'&&window.done)Object.assign(s,{state:'ready',canInstall:window.trusted,path:'C:\\临时安装包\\示例.zip',error:window.trusted?'':'Windows 未能验证安装程序签名'})
    return {...window.release}
   }
  },next)
  await p.goto(pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href)
  await p.locator('#editor .ProseMirror').waitFor()
  await p.locator('#sidebar [data-act=settings]').click()
  const area=s=>p.locator('#release-'+s),cat=c=>p.locator('#settings-nav [data-settings-cat='+c+']').click()
  const click=s=>area(s).click()
  await cat('about')
  await area('check').waitFor()
  assert.ok(await area('source').isHidden())
  assert.ok(await p.locator('#update-choose').isHidden())
  assert.ok(await area('check').isVisible())
  assert.ok(await area('description').isHidden()&&await area('github-page').isHidden())
  assert.deepEqual(await p.evaluate(()=>window.calls),[])
  await area('automatic').check()
  await click('check');await area('download').waitFor()
  assert.ok((await area('title').innerText()).includes(next))
  await click('download');await area('progress').waitFor()
  assert.equal(await area('progress').getAttribute('value'),'1024')
  assert.match(await area('stats').innerText(),/25%.*512 B\/s/)
  await click('cancel')
  assert.match(await area('error').innerText(),/取消/)
  assert.ok(await area('github-page').isHidden())
  await click('retry')
  await cat('files');await p.locator('[data-settings-page=export]').click()
  await p.evaluate(()=>window.done=true)
  await cat('about');await area('folder').waitFor()
  assert.ok(await area('install').isHidden())
  assert.match(await area('error').innerText(),/Windows/)
  await click('folder')
  await p.evaluate(()=>window.trusted=true)
  await click('check');await click('download');await area('install').waitFor()
  await p.waitForFunction(()=>window.calls.includes('install-approved'))
  await area('install').evaluate(b=>b.click())
  assert.ok(!await p.evaluate(()=>window.calls.includes('install')))
  await click('install')
  assert.deepEqual(await p.evaluate(()=>window.calls),['automatic-on','check','download-auto','cancel','download-auto','folder','check','download-auto','install-approved','install'])
  await p.setViewportSize({width:760,height:520})
  await p.evaluate(()=>document.documentElement.dataset.theme='dark')
  assert.ok(await area('source').isHidden())
  assert.ok(await area('check').isVisible())
  assert.ok(await p.locator('#settings-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await area('automatic').uncheck()
  assert.ok(await area('check').isVisible())
  await p.evaluate(()=>window.edition='unknown')
  await cat('files');await p.locator('[data-settings-page=export]').click();await cat('about')
  await p.getByText('未能确认安装类型，不会自动下载安装。').waitFor()
  assert.ok(await area('check').isHidden()&&await area('github-page').isHidden())
  assert.deepEqual(errors,[]);assert.deepEqual(network,[])
  console.log('PASS signed release settings: no source/offline, trusted events, auto checks, cancel, reopen during transfer, Authenticode gate, real UI + mock Windows bridge')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
