// Integration against the bundled editor. The narrow JS bridge is a fixture;
// Go tests cover its state and validation. This does not claim to run Explorer.
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const assert=require('node:assert/strict')
const url=pathToFileURL(process.env.INK_DESKTOP_ENTRY||path.resolve(__dirname,'../dist/index.html')).href
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const ctx=await browser.newContext({offline:true,viewport:{width:1320,height:870}})
  const open=async p=>{
   await p.goto(url)
   await p.waitForFunction(()=>document.querySelector('#save-state')?.textContent.includes('已保存'))
   await p.locator('#sidebar [data-act=settings]').click()
   await p.locator('[data-settings-cat=general]').click()
  }
  const web=await ctx.newPage()
  await open(web)
  assert.equal(await web.locator('[data-desktop]').count(),0,'browser must not offer Windows controls')
  await web.close()
  const p=await ctx.newPage()
  p.setDefaultTimeout(6500)
  const errors=[],calls=[],L=s=>p.locator(s),field=id=>L('[data-desktop="'+id+'"]')
  let state={autoStart:false,silent:'off',close:'exit',trayAvailable:true,moved:false}
  let fail=false,readError=false
  p.on('pageerror',err=>errors.push(err.message))
  await p.exposeFunction('readDesktopFixture',()=>{
   if(readError)throw Error('读取失败')
   return state
  })
  await p.exposeFunction('writeDesktopFixture',(key,value)=>{
   calls.push([key,value])
   if(fail)throw Error('权限不足')
   if(key==='autoStart'){
    state.autoStart=value==='on'
    state.moved=false
   }else state[key]=value
   return state
  })
  // A successful mock write must survive reopening. Returning an empty
  // disk after success correctly triggers loss protection in the v2 store.
  const diskNotes=new Map()
  let diskMeta=null
  await p.exposeFunction('inkVaultIndex',()=>({meta:diskMeta,ids:[...diskNotes.keys()],cacheId:'desktop-ui'}))
  await p.exposeFunction('inkVaultRead',id=>diskNotes.get(id))
  await p.exposeFunction('writeVaultFixture',data=>{
   for(const n of data.notes)diskNotes.set(n.id,n)
   diskMeta=data.meta
  })
  await p.addInitScript(()=>{
   window.exitReplies=[]
   window.snapshots=[]
   window.inkDesktopState=()=>window.readDesktopFixture()
   window.inkDesktopSet=(...args)=>window.writeDesktopFixture(...args)
   window.inkDesktopExitReady=async(id,saved)=>window.exitReplies.push({id,saved})
   window.inkVaultWrite=async data=>{
    window.snapshots.push(data.meta.settings)
    if(window.blockWrite)await new Promise(resolve=>{window.release=resolve})
    if(window.failWrite)throw Error('模拟本机保存失败')
    await window.writeVaultFixture(data)
   }
  })
  const ready=()=>L('#ink-desktop-settings:not([aria-busy]) [data-desktop=close]:enabled').waitFor()
  const reopen=async()=>{
   await L('[data-settings-cat=appearance]').click()
   await L('[data-settings-cat=general]').click()
  }
  await open(p)
  await ready()
  assert.deepEqual(calls,[])
  assert.equal(await field('autoStart').isChecked(),false)
  assert.equal(await field('silent').inputValue(),'off')
  assert.equal(await field('close').inputValue(),'exit')
  assert.equal(await L('#ink-desktop-settings .ink-close-key svg').count(),1)
  assert.equal(await field('close').locator('[value=exit]').innerText(),'直接退出程序')
  assert.equal(await field('close').locator('[value=tray]').innerText(),'最小化到系统托盘')
  await field('autoStart').click();await ready()
  await field('silent').selectOption('login');await ready()
  await field('close').selectOption('tray');await ready()
  assert.deepEqual(calls,[['autoStart','on'],['silent','login'],['close','tray']])
  if(process.env.INK_DESKTOP_SHOT)await L('#modal').screenshot({path:process.env.INK_DESKTOP_SHOT})
  await open(p);await ready()
  assert.ok(await field('autoStart').isChecked())
  assert.equal(await field('silent').inputValue(),'login')
  assert.equal(await field('close').inputValue(),'tray')
  await field('close').selectOption('ask');await ready()
  await field('silent').selectOption('always');await ready()
  assert.equal(state.close,'ask')
  assert.equal(state.silent,'always')
  fail=true
  await field('autoStart').click();await ready()
  assert.ok(await field('autoStart').isChecked(),'failed write must restore previous state')
  assert.match(await L('#desktop-status').textContent(),/权限不足/)
  fail=false
  state.moved=true
  await reopen();await ready()
  await L('[data-desktop-repair]').click();await ready()
  assert.equal(state.moved,false)
  assert.ok(await L('[data-desktop-repair]').isHidden())
  readError=true
  await reopen()
  await L('[data-desktop-retry]').waitFor()
  assert.ok(await field('autoStart').isDisabled())
  readError=false
  state.trayAvailable=false
  await L('[data-desktop-retry]').click();await ready()
  // Inspect the option itself rather than Playwright's parent select state.
  assert.ok(await L('[data-desktop=close] option[value=tray]').evaluate(el=>el.disabled&&el.matches(':disabled')))
  assert.ok(await L('[data-desktop=silent] option[value=always]').evaluate(el=>el.disabled&&el.matches(':disabled')))
  assert.ok(await L('[data-desktop=close] option[value=exit]').evaluate(el=>!el.disabled))
  // Explorer became available while the settings page remained open.
  state.trayAvailable=true
  await p.evaluate(()=>window.dispatchEvent(new Event('ink-desktop-tray-state')))
  await p.waitForFunction(()=>!document.querySelector('[data-desktop=close] option[value=tray]').disabled)
  await p.setViewportSize({width:760,height:520})
  assert.ok(await L('#settings-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await L('#modal [data-act=close]').click()
  await p.evaluate(()=>window.blockWrite=true)
  await L('#title').fill('核实退出前最后一次编辑')
  const exit=id=>p.evaluate(id=>window.dispatchEvent(new CustomEvent('ink-desktop-exit',{detail:id})),id)
  await exit(31)
  await p.waitForFunction(()=>typeof window.release==='function')
  assert.deepEqual(await p.evaluate(()=>window.exitReplies),[])
  await p.evaluate(()=>{window.blockWrite=false;window.release()})
  await p.waitForFunction(()=>window.exitReplies.length===1)
  assert.deepEqual(await p.evaluate(()=>window.exitReplies),[{id:31,saved:true}])
  await p.evaluate(()=>{
   window.archiveBusy=true
   window.inkVaultArchive=async({action})=>{
    if(action!=='status')throw Error('unexpected command')
    window.archiveStatusReads=(window.archiveStatusReads||0)+1
    return {busy:window.archiveBusy}
   }
  })
  await exit(33)
  await p.waitForFunction(()=>window.archiveStatusReads>=2)
  assert.deepEqual(await p.evaluate(()=>window.exitReplies),[{id:31,saved:true}],'exit must not claim success while writing a ZIP')
  await p.evaluate(()=>window.archiveBusy=false)
  await p.waitForFunction(()=>window.exitReplies.length===2)
  assert.deepEqual(await p.evaluate(()=>window.exitReplies.at(-1)),{id:33,saved:true})
  await p.evaluate(()=>window.failWrite=true)
  await L('#title').fill('保存异常时不应直接退出')
  await exit(32)
  await p.waitForFunction(()=>window.exitReplies.length===3)
  assert.deepEqual(await p.evaluate(()=>window.exitReplies.at(-1)),{id:32,saved:false})
  assert.ok(await p.evaluate(()=>window.snapshots.every(s=>!['autoStart','close','silent'].some(k=>k in s))))
  assert.deepEqual(errors,[])
  console.log('PASS Desktop preference UI, browser fallback, readback, errors, relocation, narrow layout, close-save barrier (mock native bridge)')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
