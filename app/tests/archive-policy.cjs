// Actual offline app, disposable vault and Windows bridge doubles. No real
// picker, machine settings, notebook, credentials or scheduled ZIP is touched.
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const {chromium}=require('playwright')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const p=await browser.newPage({offline:true,viewport:{width:1280,height:850}})
  p.setDefaultTimeout(12000)
  const errors=[],network=[],notes=new Map(),writes=[],calls=[]
  let meta=null,writeError=false,policyError=false,replyLost=false,readError=false,active=0,maxActive=0
  const directory='D:\\临时测试\\仅备份'
  let picked='',policy={hours:24,keep:7,history:true,enabled:false,dir:'',last:Date.now()}
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  await p.exposeFunction('inkVaultWrite',data=>{
   if(writeError)throw Error('ENOSPC')
   writes.push(data);meta=data.meta
   for(const n of data.notes)notes.set(n.id,n)
  })
  await p.exposeFunction('inkVaultIndex',()=>({meta,ids:[...notes.keys()],cacheId:'archive-policy-fixture'}))
  await p.exposeFunction('inkVaultRead',id=>notes.get(id))
  await p.exposeFunction('inkVaultArchive',async req=>{
   if(req.action==='policy'){
    if(readError)throw Error('无法读取测试策略')
    return {...policy}
   }
   if(req.action==='choose')return picked
   if(req.action==='switch')return 'D:\\已验证的另一个测试库'
   if(req.action!=='configure')throw Error('unexpected request: '+req.action)
   calls.push(req)
   try{
    maxActive=Math.max(maxActive,++active)
    await new Promise(resolve=>setTimeout(resolve,80))
    if(policyError)throw Error('未能写入备份策略')
    if(req.confirmPicked)assert.equal(req.confirmPicked,picked)
    policy={...policy,dir:req.confirmPicked||policy.dir,enabled:req.enabled,hours:req.hours,keep:req.keep,history:req.history}
    if(replyLost){replyLost=false;throw Error('lost reply after commit')}
    return {...policy}
   }finally{active--}
  })
  const L=s=>p.locator(s),edit=L('#editor .ProseMirror')
  const field=name=>L('.ink-archives [name="'+name+'"]')
  const status=(group,state)=>L('[data-policy-state="'+group+'"][data-state="'+state+'"]')
  const saved=()=>L('#save-state[data-phase=saved]').waitFor({state:'attached'})
  const open=()=>L('#sidebar [data-act=settings]').click()
  const close=()=>L('#modal [data-act=close]').click()
  const category=name=>L('#settings-nav [data-settings-cat="'+name+'"]').click()
  const archive=async()=>{await category('files');await L('[data-settings-page=export]').click()}
  const set=async(key,v)=>{await field(key).fill(String(v));await field(key).blur()}
  const shot=async name=>{if(process.env.INK_PREF_SHOTS)await L('#modal').screenshot({path:path.join(process.env.INK_PREF_SHOTS,name+'.png')})}
  await p.goto(pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href)
  await edit.waitFor();await saved()
  const legacy={kind:'inkstone-vault',version:1,folders:['测试'],settings:{theme:'light',font:'serif',size:17,line:1.9,width:790},
   notes:[{id:'legacy-note',folder:'测试',title:'旧版字体',doc:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'兼容文字'}]}]}}]}
  await L('#files').setInputFiles({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))})
  await L('input[name=appearance]').check();await L('#modal form button[type=submit]').click()
  await L('#editor .ProseMirror').filter({hasText:'兼容文字'}).waitFor()
  assert.match(await edit.evaluate(e=>getComputedStyle(e).fontFamily),/SimSun/)
  await L('#sidebar [data-act=new]').first().click()
  await L('#toolbar [data-act=codeBlock]').click()
  const code=L('#editor .ink-code pre code').first()
  await code.waitFor();await p.keyboard.insertText('const id = 17;')
  await saved();const before=await edit.innerText()
  await open();await category('editor')
  const pref=k=>L('select[data-setting="'+k+'"]')
  await pref('codeFont').selectOption('custom')
  const custom=L('[data-local-font=codeFont]')
  await custom.fill('Courier New')
  const face=el=>el.evaluate(e=>getComputedStyle(e).fontFamily)
  assert.match(await face(code),/Courier New/)
  assert.equal(await face(code),await face(L('.ink-settings-preview code')))
  assert.doesNotMatch(await face(edit),/Courier New/)
  await custom.fill('url(unsafe)')
  assert.equal(await custom.getAttribute('aria-invalid'),'true')
  assert.match(await face(code),/Courier New/)
  await pref('codeFont').selectOption('Fira Code')
  await saved();assert.equal(meta.settings.codeFont,'Fira Code')
  await close();await p.reload();await code.waitFor()
  assert.equal(await edit.innerText(),before)
  assert.match(await face(code),/Fira Code/)
  await open();await category('editor')
  assert.equal(await pref('codeFont').inputValue(),'Fira Code')
  await L('[data-setting-action=typography-reset]').click()
  assert.equal(await pref('codeFont').inputValue(),'')
  assert.doesNotMatch(await face(code),/Fira Code/)
  await saved()
  console.log('PASS custom code font safety, live code block + shared preview, reload, isolated reset and unmodified note text')
  await archive()
  assert.equal(await L('#prefs-panel [data-act^=export]').count(),0)
  assert.equal(await L('[data-archive=history],[data-archive=configure]').count(),0)
  assert.equal(await L('[data-archive=switch]').innerText(),'切换至已有库')
  await L('[data-archive=switch]').click()
  await L('[data-feedback]').filter({hasText:'完全退出'}).waitFor()
  await L('[data-act=backup-menu]').filter({hasText:'JSON'}).click()
  assert.equal(await L('#modal [data-act=export]').count(),0)
  assert.ok(await L('#modal [data-act=backup]').isVisible())
  await close()
  await L('.context-actions [data-act=more]').click();await L('#popup [data-act=export-formats]').click()
  for(const key of ['export-docx','export-pdf','export-html','export'])await L('#library-submenu [data-act="'+key+'"]').waitFor()
  await p.keyboard.press('Escape');await p.keyboard.press('Escape')
  await open();await archive()
  const count=writes.length
  await set('minutes',0)
  await status('history','error').waitFor()
  assert.equal(await field('minutes').inputValue(),'2')
  assert.equal(writes.length,count)
  await field('minutes').fill('5')
  assert.equal(writes.length,count,'typing is not a commit')
  await field('minutes').press('Enter')
  await set('days',134)
  await category('appearance');await archive()
  await L('[data-policy=history]:enabled').waitFor()
  assert.deepEqual(meta.settings.historyPolicy,{minutes:5,limit:6,days:134,budget:16})
  assert.equal(await field('days').inputValue(),'134')
  assert.equal(await field('minutes').inputValue(),'5')
  writeError=true
  await set('limit',13)
  await status('history','error').waitFor()
  assert.equal(await field('limit').inputValue(),'6')
  writeError=false
  await close();await L('#save-state').click()
  await L('#save-retry').click();await saved();await p.keyboard.press('Escape')
  assert.equal(meta.settings.historyPolicy.limit,6,'a rejected policy must not reappear during ordinary save retry')
  await open();await archive()
  assert.equal(await field('limit').inputValue(),'6')
  console.log('PASS all single-note exports in More, library-only backup menu, blur/Enter, close and re-open, invalid number and ENOSPC retry rollback')
  await field('enabled').click()
  await status('backup','error').filter({hasText:'先选择'}).waitFor()
  assert.equal(await field('enabled').isChecked(),false)
  assert.equal(calls.length,0)
  await L('[data-archive=choose]').click()
  assert.equal(calls.length,0)
  picked=directory
  await L('[data-archive=choose]').click()
  await L('[data-archive-dir]').filter({hasText:directory}).waitFor()
  assert.equal(policy.dir,directory)
  assert.equal(calls.at(-1).confirmPicked,directory)
  await field('enabled').check()
  await set('hours',13);await set('keep',12)
  await field('automaticHistory').uncheck()
  await category('appearance');await archive()
  await L('[data-policy=backup]:enabled').waitFor()
  assert.equal(maxActive,1)
  assert.equal(policy.enabled,true);assert.equal(policy.hours,13);assert.equal(policy.keep,12);assert.equal(policy.history,false)
  assert.ok(calls.slice(1).every(req=>!req.confirmPicked))
  await shot('archive-top')
  await field('keep').scrollIntoViewIfNeeded()
  await L('#settings-content').evaluate(el=>el.scrollTop=el.scrollHeight)
  await shot('archive-policies')
  policyError=true
  await set('keep',1)
  await status('backup','error').filter({hasText:'未能写入'}).waitFor()
  assert.equal(policy.keep,12)
  assert.equal(await field('keep').inputValue(),'12')
  policyError=false
  replyLost=true
  await set('keep',14)
  await status('backup','saved').waitFor()
  assert.equal(policy.keep,14);assert.equal(await field('keep').inputValue(),'14')
  const configurationCount=calls.length
  await set('hours',721)
  assert.equal(await field('hours').inputValue(),'13')
  assert.equal(calls.length,configurationCount)
  await field('enabled').uncheck()
  await status('backup','saved').waitFor();assert.equal(policy.enabled,false)
  for(const width of [760,530,430,360]){
   await p.setViewportSize({width,height:540})
   assert.ok(await L('#settings-content').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'archive overflow at '+width)
  }
  readError=true
  await archive()
  await status('backup','error').filter({hasText:'无法读取测试策略'}).waitFor()
  assert.ok(await field('hours').isDisabled());assert.ok(await field('enabled').isDisabled())
  assert.ok(await field('minutes').isEnabled())
  assert.equal(calls.length,configurationCount+1)
  assert.deepEqual(errors,[]);assert.deepEqual(network,[])
  console.log('PASS simulated Windows policy bridge: directory picker cancel/commit, serial edits, failure rollback, initial read error isolation and 4 widths')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
