// Optional repeatable profile, actual offline app + real DOM/ProseMirror selections.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const {resolve}=require('node:path')
;(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
 try{
  const p=await b.newPage({offline:true,viewport:{width:1380,height:850}})
  const entry=process.env.INKSTONE_ENTRY||'dist/index.html',errors=[]
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(25000)
  await p.goto(pathToFileURL(resolve(entry)).href)
  const body=p.locator('#editor .ProseMirror')
  const n=Number(process.env.INKSTONE_PARAGRAPHS||2000)
  const markdown=Array.from({length:n},(_,i)=>i%31===0?'### 分节 '+i:
   '行 '+i+' **乙测试** *English* ~~删掉~~ [link](https://example.invalid) ! 还没做完').join('\n\n')
  await p.locator('#files').setInputFiles({name:'长文选区.md',mimeType:'text/markdown',buffer:Buffer.from(markdown)})
  await p.locator('#modal form button[type=submit]').click()
  await p.waitForFunction(n=>document.querySelector('#editor .ProseMirror').childElementCount===n,n)
  await p.waitForFunction(()=>document.querySelector('#save-state')?.textContent.includes('已保存'))
  await body.focus()
  const metrics=await p.context().newCDPSession(p)
  await metrics.send('Performance.enable')
  const read=async()=>Object.fromEntries((await metrics.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]))
  const sampled=[]
  for(let i=0;i<9;i++){
   const before=await read()
   const delay=await p.evaluate(async ({i,n})=>{
    const root=document.querySelector('#editor .ProseMirror')
    const first=root.children[1+i].firstChild,last=root.children[n-1-i].firstChild
    const now=performance.now()
    getSelection().setBaseAndExtent(first,0,last,last.length||0)
    await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))
    return performance.now()-now
   },{i,n})
   const after=await read()
   sampled.push({twoFrames:+delay.toFixed(1),script:+((after.ScriptDuration-before.ScriptDuration)*1000).toFixed(1),
     layout:+((after.LayoutDuration-before.LayoutDuration)*1000).toFixed(1)})
  }
  await p.keyboard.press('Control+Home')
  const first=body.locator('p').first()
  const start=await first.evaluate(el=>{
    const r=new Range();r.setStart(el.firstChild,0);r.setEnd(el.firstChild,2)
    const b=r.getBoundingClientRect();return [b.left,b.y+b.height/2]
  })
  await p.mouse.move(...start);await p.mouse.down();await p.mouse.move(start[0]+185,start[1]+120,{steps:15});await p.mouse.up()
  assert.ok((await p.evaluate(()=>getSelection().toString())).length>15)
  await p.locator('#editor-mini').waitFor()
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({entry,blocks:n,samples:sampled,realMouseDrag:true}))
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
