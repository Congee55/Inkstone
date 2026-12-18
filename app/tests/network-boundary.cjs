// Exercise the actual offline bundle, not WebView2 itself. The native Go
// routing, signed update and TLS tests run separately. No external requests.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const fs=require('node:fs/promises')
;(async()=>{
  const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
  try{
    const ctx=await b.newContext({offline:true,acceptDownloads:true,viewport:{width:1230,height:780}})
    const traffic=[],popups=[],errors=[]
    await ctx.route(/^https?:/i,r=>{traffic.push(r.request().url());return r.abort()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(5500)
    p.on('popup',w=>{popups.push(w.url());w.close()})
    p.on('pageerror',e=>errors.push(e.message))
    await p.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.clip=text}}})
      window.violations=[]
      document.addEventListener('securitypolicyviolation',e=>window.violations.push(e.effectiveDirective))
    })
    const entry=pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href
    await p.goto(entry)
    const l=s=>p.locator(s),body=l('#editor .ProseMirror')
    await body.waitFor()
    const original=await l('#title').inputValue()
    assert.equal(await l('meta[http-equiv="x-dns-prefetch-control"]').getAttribute('content'),'off')
    // CSP must independently block renderer fetch, regardless of link events.
    assert.equal(await p.evaluate(()=>fetch('https://blocked.invalid/').then(()=>false,()=>true)),true)
    await p.waitForFunction(()=>window.violations.includes('connect-src'))
    await l('.side-primary [data-act=new]').click()
    await body.click()
    await body.evaluate((el,original)=>{
      const dt=new DataTransfer()
      dt.setData('text/html','<p><a href="https://blocked.invalid/info">外部网址</a> 和 [['+original+']]</p>')
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
    },original)
    const link=body.locator('a[href]').first()
    await link.click({button:'middle'})
    assert.equal(p.url(),entry)
    await link.click()
    await l('#modal [data-act=copy-url]').click()
    assert.equal(await p.evaluate(()=>window.clip),'https://blocked.invalid/info')
    await body.locator('[data-wiki]').first().click()
    await p.waitForFunction(title=>document.querySelector('#title').value===title,original)
    assert.equal(await p.evaluate(()=>{
      const dt=new DataTransfer()
      dt.setData('text/uri-list','https://blocked.invalid/drop')
      return document.body.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}))
    }),false)
    // The guard must not intercept legitimate attachment drops or downloads.
    await body.evaluate(el=>{
      const dt=new DataTransfer()
      dt.items.add(new File(['offline'],'本机资料.txt',{type:'text/plain'}))
      const rect=el.getBoundingClientRect()
      el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:rect.x+8,clientY:rect.y+10}))
    })
    await body.locator('.attachment-card').filter({hasText:'本机资料.txt'}).first().waitFor()
    await l('.context-actions [data-act=more]').click()
    await l('#popup [data-act=export-formats]').click()
    const pending=p.waitForEvent('download')
    await l('#library-submenu [data-act=export-html]').click()
    assert.match(await fs.readFile(await (await pending).path(),'utf8'),/本机资料\.txt/)
    assert.deepEqual(errors,[])
    assert.deepEqual(popups,[])
    assert.deepEqual(traffic,[])
    console.log('PASS offline renderer CSP, URL copy/middle click/drop, wiki navigation, attachment drop, Blob export, no HTTP or popup')
  }finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
