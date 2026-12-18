// Real offline app; the second page supplies only a synthetic Windows bridge.
// No public origin, private credentials, OS clipboard or actual notes involved.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const fs=require('node:fs/promises')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const entry=pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
 const traffic=[],errors=[]
 try{
  async function prepare(native){
   const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1190,height:760}})
   await ctx.route(/^https?:/i,route=>{traffic.push(route.request().url());return route.abort()})
   const p=await ctx.newPage()
   p.setDefaultTimeout(5500)
   p.on('pageerror',e=>errors.push(e.message))
   await p.addInitScript(native=>{
    Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async s=>{window.copyText=s},
      write:async items=>{
       window.copyHTML=await (await items[0].getType('text/html')).text()
       window.copyText=await (await items[0].getType('text/plain')).text()
      }
    }})
    window.requests=[]
    if(!native)return
    let item=null,next
    window.inkShareStart=async q=>{
      window.requests.push(q)
      const v=q.payload
      if(v.action==='status')next={item}
      else if(v.action==='list')next={items:item?[item]:[]}
      else if(v.action==='publish'){
        item={id:'1'.repeat(32),scope:v.scope,title:v.title,version:'2'.repeat(32),alias:v.alias,locked:!!v.password,until:Date.now()+86400000,views:0,published:Date.now()}
        next={item}
      }else if(v.action==='revoke'){
        item=null;next={revoked:true}
      }
      return 'test-local'
    }
    window.inkSharePoll=async()=>({result:next})
    window.inkShareCancel=async()=>true
    window.inkShareOpen=async ({ticket,url})=>{window.openedURL=url;window.openedTicket=ticket;return true}
   },native)
   const el=s=>p.locator(s)
   await p.goto(entry)
   const body=el('#editor .ProseMirror')
   await body.waitFor()
   await el('.side-primary [data-act=new]').click()
   await el('#title').fill('分享校验')
   await body.click()
   await body.evaluate(el=>{
    const dt=new DataTransfer()
    dt.setData('text/html','<p>示例正文 <strong>重要</strong> <a href="https://example.invalid/private">外部链接</a></p><p>尾段</p>')
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
   })
   await body.locator('a[href]').first().waitFor()
   await body.evaluate(el=>{
    const dt=new DataTransfer()
    dt.items.add(new File(['private-attachment-data'],'不分享文件名.txt',{type:'text/plain'}))
    const r=el.getBoundingClientRect()
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:r.x+8,clientY:r.y+8}))
   })
   await body.locator('.attachment-card').filter({hasText:'不分享文件名.txt'}).first().waitFor()
   const open=async()=>{
    await el('.context-actions [data-act=more]').click()
    await el('#popup [data-act=share-note]').click()
    await el('#share-html').waitFor()
   }
   await open()
   return {p,el,body,open}
  }
  {
   const {p,el,body}=await prepare(false)
   assert.equal(await el('#share-tab-local').getAttribute('aria-selected'),'true')
   if(process.env.INK_SHARE_SHOTS)await el('#modal').screenshot({path:path.join(process.env.INK_SHARE_SHOTS,'share-local.png')})
   await el('#share-view-md').click()
   await el('#share-text').waitFor()
   const markdown=await el('#share-text').inputValue()
   assert.match(markdown,/^# 分享校验/)
   assert.match(markdown,/示例正文/)
   assert.match(markdown,/附件已省略/)
   assert.doesNotMatch(markdown,/不分享文件名|private-attachment-data|example\.invalid|data-inkstone|<script/)
   await el('#share-copy-md').click()
   assert.equal(await p.evaluate(()=>window.copyText),markdown)
   async function save(button){
     const event=p.waitForEvent('download')
     await el(button).click()
     return fs.readFile(await (await event).path(),'utf8')
   }
   assert.equal(await save('#share-file-md'),markdown)
   const html=await save('#share-html')
   assert.match(html,/示例正文/)
   assert.match(html,/附件已省略/)
   assert.match(html,/default-src 'none'/)
   assert.doesNotMatch(html,/不分享文件名|private-attachment-data|example\.invalid|data-inkstone|<script/)
   await el('#share-tab-online').click()
   assert.equal(await el('#share-online .share-hint').first().innerText(),'公开链接需要单独部署砚记分享服务。')
   assert.match(await el('#share-online').innerText(),/离线浏览器版/)
   assert.equal(await el('#share-connect').count(),0)
   await el('#share-tab-internal').click()
   await el('#share-copy-ref').click()
   await p.waitForFunction(()=>!!window.copyHTML)
   assert.equal(await p.evaluate(()=>window.copyText),'[[分享校验]]')
   assert.match(await p.evaluate(()=>window.copyHTML),/data-inkstone-clip=/)
   assert.equal(await p.evaluate(()=>window.requests.length),0)
   await el('#modal [data-act=close]').click()
   await el('.side-primary [data-act=new]').click()
   await body.click()
   await body.evaluate(el=>{
     const dt=new DataTransfer()
     dt.setData('text/plain',window.copyText);dt.setData('text/html',window.copyHTML)
     el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
   })
   await body.locator('[data-wiki]').first().click()
   await p.waitForFunction(()=>document.querySelector('#title').value==='分享校验')
   await p.context().close()
  }
  {
   const {p,el,open}=await prepare(true)
   const count=()=>p.evaluate(()=>window.requests.length)
   await el('#share-tab-online').click()
   assert.equal(await el('#share-online .share-hint').first().innerText(),'公开链接需要单独部署砚记分享服务。')
   assert.equal(await count(),0)
   const secret=require('node:crypto').randomBytes(32).toString('hex')
   await el('#share-server').fill('https://share.example.org/bad')
   await el('#share-secret').fill(secret)
   await el('#share-connect').click()
   assert.equal(await count(),0)
   assert.match(await el('#share-message').innerText(),/HTTPS/)
   await el('#share-server').fill('https://share.example.org')
   assert.equal(await el('#share-secret').inputValue(),'')
   await el('#share-secret').fill(secret)
   await el('#share-connect').click()
   await el('#share-alias').waitFor()
   const initial=await p.evaluate(()=>window.requests[0].payload)
   assert.deepEqual(Object.keys(initial).sort(),['action','scope'])
   assert.match(initial.scope,/^[a-f0-9]{64}$/)
   assert.equal(initial.action,'status')
   await el('#share-alias').fill('my-test')
   await el('#share-lock').click()
   await el('#share-password').fill('short')
   await el('#share-review').click()
   assert.match(await el('#share-message').innerText(),/至少 10/)
   await el('#share-password').fill('fake-reader-123')
   await el('#share-review').click()
   assert.equal(await count(),1)
   const preview=await el('#share-confirm textarea').inputValue()
   assert.match(preview,/示例正文/)
   assert.doesNotMatch(preview,/不分享文件名|private-attachment-data|example\.invalid/)
   if(process.env.INK_SHARE_SHOTS)await el('#modal').screenshot({path:path.join(process.env.INK_SHARE_SHOTS,'share-preview.png')})
   await el('#share-cancel').click()
   assert.equal(await count(),1)
   await el('#share-review').click()
   await el('#share-submit').click()
   await el('#share-public').waitFor()
   assert.equal(await count(),2)
   const sent=await p.evaluate(()=>({payload:window.requests[1].payload,confirmed:window.requests[1].confirmed}))
   assert.equal(sent.confirmed,true)
   assert.equal(sent.payload.markdown,preview)
   assert.equal(sent.payload.action,'publish')
   assert.equal(sent.payload.password,'fake-reader-123')
   assert.equal(sent.payload.days,7)
   assert.doesNotMatch(JSON.stringify(sent),/不分享文件名|private-attachment-data|example\.invalid|data-inkstone/)
   assert.equal(await el('#share-lock').isDisabled(),true)
   await el('#share-open-page').click()
   assert.equal(await el('.ink-secondary-confirm code').innerText(),'https://share.example.org/share/my-test')
   await el('.ink-secondary-confirm [data-open-update]').evaluate(node=>node.click())
   assert.equal(await p.evaluate(()=>window.openedTicket),undefined)
   await p.keyboard.press('Escape')
   assert.equal(await p.evaluate(()=>window.openedTicket),undefined)
   await el('#share-open-page').click()
   await el('.ink-secondary-confirm [data-open-update]').click()
   assert.equal(await p.evaluate(()=>window.openedTicket),'test-local')
   await el('#share-copy-raw').click()
   assert.equal(await p.evaluate(()=>window.copyText),'https://share.example.org/share/my-test.md')
   await el('#share-all').click()
   await el('#share-revoke-0').click()
   assert.equal(await count(),3)
   await el('#share-submit').click()
   await p.waitForFunction(()=>document.querySelector('#share-message').textContent.includes('已取消分享'))
   assert.equal(await count(),4)
   const revoked=await p.evaluate(()=>window.requests[3].payload)
   assert.equal(revoked.action,'revoke')
   assert.deepEqual(Object.keys(revoked).sort(),['action','scope','version'])
   assert.equal(revoked.scope,initial.scope)
   await el('#share-tab-local').click()
   assert.equal(await el('#share-secret').inputValue(),'')
   await el('#modal [data-act=close]').click()
   await open()
   await el('#share-tab-online').click()
   assert.equal(await el('#share-online .share-hint').first().innerText(),'公开链接需要单独部署砚记分享服务。')
   assert.equal(await el('#share-secret').inputValue(),'')
   assert.equal(await p.evaluate(s=>JSON.stringify(localStorage).includes(s),secret),false)
   await p.context().close()
  }
  assert.deepEqual(errors,[])
  assert.deepEqual(traffic,[])
  console.log('PASS share UI: true offline HTML/Markdown export & internal reference, no requests, plus simulated desktop bridge for preview, confirm, raw URL and revoke')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
