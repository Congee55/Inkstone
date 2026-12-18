// Opt in; native search benchmarks live in vault_search_test.go.
// The browser process stays warm; each reload starts a fresh document.
const assert=require('node:assert/strict'),{chromium}=require('playwright')
const {resolve}=require('node:path'),{pathToFileURL}=require('node:url')
if(!process.env.INKSTONE_BROWSER_PERF){console.log('SKIP optional synthetic browser startup and edit timing');process.exit(0)}
const url=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
 try{
  for(const n of [100,1000,3000]){
   const context=await browser.newContext({offline:true})
   const page=await context.newPage()
   page.setDefaultTimeout(30000)
   const L=s=>page.locator(s)
   await page.goto(url)
   await L('.ProseMirror').waitFor()
   const notes=Array.from({length:n},(_,i)=>({title:'合成项目笔记 '+i,folder:'合成笔记',tags:['验收'],
    doc:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'仅用于测试启动与保存，无用户数据。'.repeat(24)}]}]}}))
   await L('#files').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({kind:'inkstone-vault',version:1,notes}))})
   await L('#modal form button[type=submit]').click()
   await page.waitForFunction(count=>document.querySelector('#shortcuts [data-act=all]')?.title.includes((count+5)+' 篇'),n)
   await page.waitForFunction(()=>document.querySelector('#save-state')?.textContent.includes('已保存'))
   const opens=[]
   let peakSample=0
   const cdp=await context.newCDPSession(page)
   await cdp.send('Performance.enable')
   for(let i=0;i<5;i++){
    const t=performance.now()
    await page.reload({waitUntil:'domcontentloaded'})
    await L('.ProseMirror').waitFor()
    opens.push(performance.now()-t)
    const values=(await cdp.send('Performance.getMetrics')).metrics
    peakSample=Math.max(peakSample,values.find(x=>x.name==='JSHeapUsedSize')?.value||0)
   }
   const edit=L('.ProseMirror').first();await edit.click();await edit.press('Control+End')
   const t=performance.now()
   await page.keyboard.insertText(' 新编辑延迟验收。')
   assert.match(await edit.innerText(),/新编辑延迟验收/)
   const visible=performance.now()-t
   await page.waitForFunction(()=>document.querySelector('#save-state')?.textContent.includes('已保存'))
   const saved=performance.now()-t
   await page.reload();assert.match(await L('.ProseMirror').innerText(),/新编辑延迟验收/)
   console.log(JSON.stringify({notes:n,entryMs:opens.map(x=>Math.round(x)),browserJSHeapMiB:Math.round(peakSample/1048576),editToReadbackMs:Math.round(visible),editToIDBStatusMs:Math.round(saved)}))
   await context.close()
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
