const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {pathToFileURL}=require('node:url')
const {build}=require('esbuild'),{chromium}=require('playwright')
;(async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'ink-aishop-'))
 let b
 try{
  const bundled=await build({stdin:{resolveDir:path.resolve(__dirname,'..'),contents:`
   import {openTools} from './src/ai-tools.js'
   import {closeModal} from './src/ui.js'
   const ctx={noteOptions:()=>[{id:'a',title:'财务示例'}],readNote:()=> '测试正文',openNote:id=>app.opened=id,showOutline:()=>app.outline=true,appearance:()=>({theme:'light',size:17,line:1.7,apiKey:'mustNeverAppear'})}
   window.app={data:[],reports:[]}
   const hooks={ctx,addContext:record=>app.data.push(record),report:v=>app.reports.push(v)}
   window.openTools=()=>openTools(hooks)
   window.showTool=(route,text)=>openTools(hooks,route,text)
   window.closeTools=closeModal`,loader:'js'},bundle:true,write:false,format:'iife'})
  const f=path.join(temp,'index.html')
  await fs.writeFile(f,'<dialog id="modal"></dialog><div hidden id="popup"></div><div id="toast"></div><script>'+bundled.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>')
  b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
  const p=await b.newPage(); const internet=[]
  p.on('request',v=>{if(v.url().startsWith('https:'))internet.push(v.url())})
  await p.addInitScript(()=>{
   window.accesses=[]
   window.inkAIWebStart=async addr=>{accesses.push(addr);return 'fixture'}
   window.inkAIWebPoll=async id=>({state:'ready',kind:'text/html',label:'public.example.com',text:`<main><script>window.executed=true</script><img src="https://somewhere.example.com/forbidden.png"><p>安全的公开示例</p><p>继续阅读</p></main>`})
  })
  await p.goto(pathToFileURL(f).href)
  await p.evaluate(()=>showTool('web','https://public.example.com/article'))
  assert.equal(await p.evaluate(()=>accesses.length),0)
  await p.getByRole('button',{name:'读取网页'}).click()
  await p.locator('#work-tool-text').getByText('安全的公开示例',{exact:false}).waitFor()
  assert.equal(await p.evaluate(()=>app.data.length),0)
  await p.getByRole('button',{name:'加入本轮上下文'}).click()
  assert.match(await p.evaluate(()=>app.data[0].text),/安全的公开示例/)
  assert.doesNotMatch(await p.evaluate(()=>app.data[0].text),/executed|forbidden/)
  assert.deepEqual(await p.evaluate(()=>accesses),['https://public.example.com/article'])
  assert.deepEqual(internet,[])
  assert.equal(await p.evaluate(()=>window.executed),undefined)
  await p.evaluate(()=>showTool('file'))
  await p.locator('#work-tool-local').setInputFiles({name:'例子.txt',mimeType:'text/plain',buffer:Buffer.from('不读取其他文件')})
  await p.getByRole('button',{name:'加入本轮上下文'}).click()
  assert.equal(await p.evaluate(()=>app.data[1].text),'不读取其他文件')
  await p.evaluate(()=>showTool('note','财务'))
  await p.getByRole('button',{name:'读正文'}).click()
  await p.getByRole('button',{name:'加入本轮上下文'}).click()
  assert.equal(await p.evaluate(()=>app.data[2].text),'测试正文')
  await p.evaluate(()=>showTool('settings'))
  await p.getByRole('button',{name:'读取当前排版设置'}).click()
  await p.getByRole('button',{name:'加入本轮上下文'}).click()
  assert.match(await p.evaluate(()=>app.data[3].text),/17/)
  assert.doesNotMatch(await p.evaluate(()=>app.data[3].text),/mustNeverAppear/)
  console.log('PASS user-approved web/file/note/settings tools, inert extraction, no automatic send or secret leakage')
  await p.evaluate(()=>{
   window.stops=[]
   window.inkAIWebStart=async()=>String(stops.length+1)
   window.inkAIWebPoll=async()=>({state:'pending'})
   window.inkAIWebCancel=async ticket=>{stops.push(ticket);return true}
  })
  for(const action of ['stop','switch','close']){
   await p.evaluate(()=>showTool('web','https://public.example.com/stream'))
   await p.getByRole('button',{name:'读取网页'}).click()
   await p.locator('#work-tool-stop').waitFor()
   if(action==='stop'){
    await p.locator('#work-tool-stop').click()
    await p.getByText('已停止读取网页。').waitFor({timeout:3000})
   }else if(action==='switch')await p.locator('[data-tool-tab=note]').click()
   else await p.evaluate(()=>closeTools())
   await p.waitForFunction(n=>stops.length===n,['stop','switch','close'].indexOf(action)+1,{timeout:3000})
  }
  assert.deepEqual(await p.evaluate(()=>stops),['1','2','3'])
  assert.equal(await p.evaluate(()=>app.data.length),4)
  console.log('PASS waiting web task: manual stop, switch tabs, close; no stale results')
 }finally{await b?.close();await fs.rm(temp,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1})
