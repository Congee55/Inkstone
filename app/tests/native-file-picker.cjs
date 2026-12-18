// Run against the release page, using either a real Chromium filechooser or a
// controlled facsimile of the Windows selection + disk-vault bridge. No network.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {pathToFileURL}=require('url')
const path=require('path')
const entry=pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href
const logPass=s=>console.log('PASS '+s)
const png=async p=>Buffer.from(await p.evaluate(()=>{
 const c=document.createElement('canvas'); c.width=560;c.height=228
 const ctx=c.getContext('2d');ctx.fillStyle='#7398cb';ctx.fillRect(0,0,560,228)
 return c.toDataURL('image/png').split(',')[1]
}),'base64')
const assertVisible=async loc=>{
 await loc.waitFor()
 await loc.page().waitForFunction(node=>{
  const r=node.getBoundingClientRect(),clip=node.closest('#paper').getBoundingClientRect()
  return r.width>0&&r.height>0&&r.top>=clip.top-2&&r.bottom<=clip.bottom+2
 },await loc.elementHandle(),{timeout:3000})
}
const save=async p=>p.waitForFunction(()=>document.querySelector('#save-state')?.textContent.includes('已保存'))
const tool=(p,kind)=>p.locator('#toolbar [data-act="'+kind+'"]')
const page=async (browser,errors)=>{
 const p=await browser.newPage({offline:true,viewport:{width:1210,height:680}})
 p.setDefaultTimeout(7000)
 p.on('pageerror',e=>errors.push(e.message))
 return p
}
const bottom=async p=>{
 await p.locator('#editor .ProseMirror').waitFor()
 const y=await p.locator('#paper').evaluate(el=>el.scrollTop=el.scrollHeight)
 assert.ok(y>1000,'fixture must be longer than viewport')
}
async function browserRoute(b,errors){
 for(const kind of ['image','attachment']){
  const p=await page(b,errors)
  await p.goto(entry);await bottom(p)
  const isImage=kind==='image'
  const wait=p.waitForEvent('filechooser')
  await tool(p,kind).click()
  await (await wait).setFiles(isImage?
    {name:'实际图片.png',mimeType:'image/png',buffer:await png(p)}:
    {name:'实际附件.txt',mimeType:'text/plain',buffer:Buffer.from('测试内容')})
  const loc=p.locator(isImage?'.ink-image img':'.attachment-card')
  await assertVisible(loc)
  assert.ok(await loc.evaluate(node=>node.closest('#paper').scrollTop>700),'did not insert near visible end of long note')
  await save(p);await p.close()
 }
 logPass('long note with no caret: real toolbar image and attachment selections are in viewport near the scrolled end')
}
async function nativeRoute(b,errors){
 const p=await page(b,errors),disk=new Map(),chunks=[],calls=[],releases=[]
 let meta=null,seq=0,ticket='',state='',queue=[],files=[],blocked=false,waiting=false
 const choose=(kind,batch,mode='ready')=>queue.push({kind,batch,mode})
 await p.exposeFunction('inkVaultIndex',()=>({meta,ids:[...disk.keys()]}))
 await p.exposeFunction('inkVaultRead',id=>disk.get(id))
 await p.exposeFunction('inkVaultWrite',data=>{meta=data.meta;for(const n of data.notes)disk.set(n.id,n)})
 await p.exposeFunction('inkAssetPick',kind=>{
  const next=queue.shift()
  assert.ok(next,'unexpected Windows picker')
  assert.equal(kind,next.kind)
  calls.push(kind);files=next.batch;state=next.mode;ticket='ticket-'+(++seq)
  waiting=true
  return ticket
 })
 await p.exposeFunction('inkAssetInfo',t=>{
  assert.equal(t,ticket)
  if(blocked||waiting){waiting=false;return {state:'pending'}}
  if(state==='error')return {state,error:'Windows 文件选择器遇到错误（测试）'}
  return {state,files:files.map(([name,buf])=>({name,size:buf.length}))}
 })
 await p.exposeFunction('inkAssetChunk',(t,index,offset)=>{
  assert.equal(t,ticket)
  const buf=files[index][1]
  assert.ok(offset>=0&&offset<buf.length)
  const chunk=buf.subarray(offset,offset+192*1024);chunks.push(chunk.length)
  return chunk.toString('base64')
 })
 await p.exposeFunction('inkAssetRelease',t=>{assert.equal(t,ticket);releases.push(t)})
 await p.goto(entry)
 await bottom(p)
 const pixels=await png(p)
 choose('image',[['长文配图.png',pixels]])
 await tool(p,'image').click()
 const image=p.locator('.ink-image img')
 await assertVisible(image)
 assert.equal(await image.evaluate(e=>e.naturalWidth),560)
 await save(p)
 assert.equal(disk.get(meta.current).doc.content.at(-2).type,'image')
 // Clicking a heading is an explicit caret and must beat any scroll heuristic.
 const h=p.locator('#editor h2').first()
 await h.click()
 const large=Buffer.concat([Buffer.from('多段有效内容'),Buffer.alloc(520000,65)])
 choose('attachment',[['多段资料.txt',large],['空文件.txt',Buffer.alloc(0)]])
 await tool(p,'attachment').click()
 const first=p.locator('.attachment-card').filter({hasText:'多段资料.txt'})
 await assertVisible(first)
 assert.equal(await h.evaluate(e=>e.nextElementSibling?.querySelector('.att-info strong')?.textContent),'多段资料.txt')
 assert.equal(await p.locator('.attachment-card').count(),2)
 await save(p)
 const doc=disk.get(meta.current).doc.content
 const attached=doc.filter(n=>n.type==='attachment')
 assert.equal(attached.length,2);assert.equal(attached[0].attrs.data,large.toString('base64'))
 assert.equal(attached[1].attrs.data,'')
 assert.deepEqual(chunks,[pixels.length,192*1024,192*1024,large.length-384*1024])
 await p.reload();await first.waitFor()
 await first.getByRole('button',{name:'展开预览',exact:true}).click()
 await first.locator('.att-text').waitFor()
 assert.match(await first.locator('.att-text').innerText(),/^多段有效内容/)
 assert.equal(await image.getAttribute('src'),'data:image/png;base64,'+pixels.toString('base64'))
 logPass('native mock: exact toolbar clicks, explicit caret, multi-file and multi-chunk transfer, empty file, vault write, reload, preview')
 choose('image',[],'cancelled')
 await tool(p,'image').click()
 await p.waitForTimeout(250)
 assert.equal(await p.locator('.ink-image').count(),1)
 assert.equal(await p.locator('#modal').isVisible(),false)
 choose('attachment',[],'error')
 await tool(p,'attachment').click()
 await p.locator('#asset-retry').waitFor()
 assert.match(await p.locator('#modal').innerText(),/文件选择器遇到错误/)
 const chooser=p.waitForEvent('filechooser')
 await p.locator('#asset-retry').click()
 await (await chooser).setFiles({name:'备用选择.txt',mimeType:'text/plain',buffer:Buffer.from('备用')})
 await p.getByText('备用选择.txt',{exact:true}).waitFor()
 assert.equal(await p.locator('.attachment-card').count(),3)
 logPass('native mock: cancel does nothing, failure shows actionable error, backup picker successfully inserts a file')
 // An old async result may arrive after switching notes; never leak it to the
 // new note, or follow an outdated cursor when the original document changed.
 blocked=true
 choose('attachment',[['不得插入.txt',Buffer.from('过期')]])
 await tool(p,'attachment').click()
 await p.locator('#sidebar [data-act=new]').click()
 await p.locator('#title').fill('不同笔记')
 blocked=false
 await p.locator('#toast').filter({hasText:'已切换笔记'}).waitFor()
 assert.equal(await p.locator('.attachment-card').count(),0)
 blocked=true
 choose('image',[['过期图片.png',pixels]])
 await tool(p,'image').click()
 await p.locator('#editor .ProseMirror').click();await p.keyboard.insertText('期间输入的内容')
 blocked=false
 await p.locator('#toast').filter({hasText:'正文在读取文件时已改变'}).waitFor()
 assert.equal(await p.locator('.ink-image').count(),0)
 assert.deepEqual(calls,['image','attachment','image','attachment','attachment','image'])
 assert.deepEqual(releases,Array.from({length:6},(_,i)=>'ticket-'+(i+1)))
 await save(p);await p.close()
 logPass('native mock: every ticket released; delayed file cannot modify another note or stale document')
}
async function missingReply(b,errors){
 const p=await page(b,errors)
 await p.addInitScript(()=>{
  const real=window.setTimeout
  window.setTimeout=(f,ms,...args)=>real(f,[15000,300000,2000].includes(ms)?60:ms,...args)
  const hung=()=>new Promise(()=>{})
  window.inkAssetPick=async()=>window.stall==='pick'?hung():'test'
  window.inkAssetInfo=async()=>window.stall==='info'?hung():{state:'ready',files:[{name:'恢复.txt',size:2}]}
  window.inkAssetChunk=async()=>window.stall==='chunk'?hung():'T0s='
  window.inkAssetRelease=hung
 })
 await p.goto(entry);await p.locator('#editor .ProseMirror').waitFor()
 for(const stage of ['pick','info','chunk']){
  await p.evaluate(s=>window.stall=s,stage)
  await tool(p,'attachment').click()
  await p.locator('#asset-retry').waitFor()
  assert.match(await p.locator('#modal').innerText(),/长时间没有响应/)
  await p.locator('#modal header [data-act=close]').click()
  assert.equal(await p.locator('.attachment-card').count(),0)
 }
 await p.evaluate(()=>window.stall='release')
 await tool(p,'attachment').click()
 await p.getByText('恢复.txt',{exact:true}).waitFor()
 await save(p);await p.close()
 logPass('dropped native picker, status, chunk or release replies cannot lock the toolbar or lose a completed selection')
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 const errors=[]
 try{await browserRoute(b,errors);await nativeRoute(b,errors);await missingReply(b,errors);assert.deepEqual(errors,[])}
 finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
