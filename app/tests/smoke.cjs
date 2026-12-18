const { chromium }=require('playwright'),{pathToFileURL}=require('node:url'),path=require('node:path')
;(async()=>{
 const exe=process.env.CHROMIUM_PATH, params={headless:true}
 if(exe)params.executablePath=exe
 const b=await chromium.launch(params)
 try{
 const p=await b.newPage({viewport:{width:1440,height:900},locale:'zh-CN'})
 p.on('pageerror',e=>console.error(e));p.on('console',e=>{if(['warning','error'].includes(e.type()))console.error(e.text())})
 await p.goto(pathToFileURL(path.resolve('dist/index.html')).href)
 await p.waitForSelector('.ProseMirror',{timeout:6000}).catch(()=>{})
 console.log((await p.locator('body').innerText()).slice(0,1200))
 console.log(await p.locator('.fold-rail').boundingBox({timeout:2000}).catch(()=>null))
 await p.screenshot({path:process.env.SHOT||'dist/preview.png'})
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

