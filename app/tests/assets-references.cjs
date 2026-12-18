// Release renderer, real file inputs, real IndexedDB and PDF.js. No remote URL,
// account, production library or OS credential. Windows bridge has Go tests.
const {strict:assert}=require('node:assert')
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url'),path=require('node:path')
const {createHash}=require('node:crypto')
const entry=pathToFileURL(path.resolve(process.env.INKSTONE_ENTRY||'dist/index.html')).href
const limit=10*1024*1024
const sha=b=>createHash('sha256').update(b).digest('hex')
// A 1-page PDF with a small vector rectangle. The large unreferenced stream
// keeps the *file* at exactly 10 MiB without adding cost to the display list.
function makePDF(i){
 const data='0.2 0.4 0.6 rg 30 30 90 90 re f\n'
 const sections=['%PDF-1.4\n','1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
  '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
  '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 180] /Contents 4 0 R /Resources << >> >>\nendobj\n',
  '4 0 obj\n<< /Length '+data.length+' >>\nstream\n'+data+'endstream\nendobj\n']
 const header=sections.join(''),begin=header+'5 0 obj\n<< /Length 00000000 >>\nstream\n'
 const after='\nendstream\nendobj\n'
 const table='xref\n0 6\n0000000000 65535 f \n'+sections.map((_,n)=>String(sections.slice(0,n+1).join('').length).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'
 const xref=limit-table.length-8-'\n%%EOF\n'.length
 const pad=xref-after.length-begin.length
 const result=Buffer.concat([Buffer.from(begin.replace('00000000',String(pad))),Buffer.alloc(pad,65+i),Buffer.from(after+table+xref+'\n%%EOF\n')])
 assert.equal(result.length,limit)
 return result
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const p=await b.newPage({offline:true,viewport:{width:1340,height:860}})
  p.setDefaultTimeout(15000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{
   const get=IDBObjectStore.prototype.get
   window.payloadReads=[]
   IDBObjectStore.prototype.get=function(key){
    if(this.transaction.db.name==='inkstone.assets.2')window.payloadReads.push(key)
    return get.call(this,key)
   }
   window.rows=async()=>{
    const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
    const notes=await req(indexedDB.open('inkstone.notes.2.web'))
    const entries=await req(notes.transaction('notes').objectStore('notes').getAll())
    notes.close();return entries
   }
  })
  const ready=()=>p.waitForFunction(()=>document.querySelector('#save-state')?.innerText.includes('已保存'))
  const newNote=async title=>{
   await p.locator('#sidebar [data-act=new]').click();await p.locator('#title').fill(title);await ready()
  }
  await p.goto(entry);await ready();await newNote('大文件测试')
  const ids=[]
  const card=p.locator('.attachment-card')
  for(let n=0;n<5;n++){
   const pending=p.waitForEvent('filechooser')
   await p.locator('#toolbar [data-act=attachment]').click()
   const pair=[0,1].map(j=>{
    const k=2*n+j,buffer=makePDF(k)
    ids.push(sha(buffer)+'.pdf')
    return {name:'附件'+k+'.pdf',mimeType:'application/pdf',buffer}
   })
   await (await pending).setFiles(pair)
   await card.nth(2*n+1).waitFor();await ready()
  }
  const c=card.filter({hasText:'附件6.pdf'}).first()
  await c.getByRole('button',{name:'更多附件操作'}).click()
  await c.getByRole('button',{name:'复制附件卡片'}).click()
  await card.nth(10).waitFor();await ready()
  const report=await p.evaluate(async()=>{
   const n=(await window.rows()).find(x=>x.title==='大文件测试')
   const a=n.doc.content.filter(x=>x.type==='attachment').map(n=>n.attrs)
   const db=await new Promise(ok=>{const o=indexedDB.open('inkstone.assets.2');o.onsuccess=()=>ok(o.result)})
   const keys=await new Promise(ok=>{const r=db.transaction('originals').objectStore('originals').getAllKeys();r.onsuccess=()=>ok(r.result)})
   db.close()
   return {a,keys,weight:JSON.stringify(n).length}
  })
  assert.equal(report.a.length,11)
  assert.ok(report.a.every(a=>!a.data&&a.size===limit&&ids.includes(a.assetId)))
  assert.equal(report.keys.length,10)
  assert.equal(new Set(report.a.map(a=>a.blockId)).size,11)
  assert.ok(report.weight<32*1024)
  await newNote('空白笔记')
  await p.reload();await ready()
  assert.equal(await p.locator('#title').inputValue(),'空白笔记')
  assert.deepEqual(await p.evaluate(()=>window.payloadReads),[])
  await p.locator('#tree .note-line').filter({hasText:'大文件测试'}).click()
  await card.nth(10).waitFor();await ready()
  assert.deepEqual(await p.evaluate(()=>window.payloadReads),[])
  await c.getByRole('button',{name:'展开预览',exact:true}).click()
  await c.locator('canvas.att-pdf-canvas').waitFor()
  const observed=await p.evaluate(()=>window.payloadReads)
  assert.equal(observed.length,1);assert.ok(observed[0].endsWith(':'+ids[6]))
  await c.getByRole('button',{name:'收起预览'}).click()
  await c.locator('canvas').waitFor({state:'detached'})
  assert.deepEqual(errors,[])
  console.log('PASS T06 actual offline Chromium: five 2×10 MiB PDF insertions, 10 unique originals, 11 cards, note JSON '+report.weight+' chars, blank restart + closed cards 0 payload gets; PDF #6 preview exactly one matching get and live canvas; released on collapse')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
