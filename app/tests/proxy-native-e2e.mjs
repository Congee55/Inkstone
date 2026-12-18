// Real Chromium UI, Linux Go settings service, loopback HTTP proxy.
// Only the WebView IPC adapter and Windows DPAPI codec are test substitutes.
import {chromium} from 'playwright'
import {execFileSync,spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const tmp=mkdtempSync(join(tmpdir(),'inkstone-proxy-ui-'))
const exe=join(tmp,'proxy-test'+(process.platform==='win32'?'.exe':''))
let host,browser
try{
 execFileSync('go',['test','-tags','proxy_fixture','-c','-o',exe,'.'],{stdio:'inherit'})
 host=spawn(exe,['-test.run=^TestProxyRendererFixture$','-test.timeout=150s'],{
   env:{...process.env,INKSTONE_PROXY_FIXTURE:'synthetic'},stdio:['pipe','pipe','inherit']
 })
 const exited=once(host,'exit'),pending=new Map()
 host.on('exit',code=>{for(const item of pending.values())item.reject(Error('native fixture exited: '+code));pending.clear()})
 let nonce=0
 createInterface({input:host.stdout}).on('line',s=>{
  if(!s.startsWith('{')){if(s!=='PASS')console.log(s);return}
  const x=JSON.parse(s),t=pending.get(x.nonce)
  if(t){pending.delete(x.nonce);t.resolve(x.data)}
 })
 const invoke=(operation,settings)=>new Promise((resolve,reject)=>{
  const n=++nonce;pending.set(n,{resolve,reject});host.stdin.write(JSON.stringify({nonce:n,operation,settings})+'\n')
 })
 const fixture=await invoke('fixture')
 assert.ok(fixture.port>0)
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 const ctx=await browser.newContext({offline:true,viewport:{width:1180,height:780}})
 const results=[],errors=[],requests=[]
 await ctx.exposeBinding('inkNetwork',async(_,q)=>{
  const reply=await invoke('settings',q)
  results.push({action:q.action,reply});return reply
 })
 const p=await ctx.newPage()
 p.setDefaultTimeout(9000)
 p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/^http/.test(r.url()))requests.push(r.url())})
 const L=s=>p.locator(s)
 await p.goto(pathToFileURL(resolve('dist/index.html')).href)
 await L('#editor .ProseMirror').waitFor()
 const open=async()=>{
  await L('#sidebar [data-act=settings]').click()
  const category=L('[data-settings-cat=network]')
  await category.click()
  await L('#ink-network').waitFor()
 }
 const mode=async k=>L('#net-mode').selectOption(k)
 const save=async()=>{const n=results.length;await L('#net-save').click();for(let i=0;i<100;i++){const call=results.slice(n).find(x=>x.action==='save');if(call){assert.equal(call.reply.error,undefined);return call.reply}await new Promise(r=>setTimeout(r,50))}assert.fail('settings save not confirmed')}
 const diagnostic=async svc=>{
  await L('#net-service').selectOption(svc)
  const start=results.length
  await L('#net-probe').click()
  for(let i=0;i<320;i++){
   const call=results.slice(start).find(x=>x.reply?.results?.length)
   if(call)return call.reply.results
   const e=results.slice(start).find(x=>x.reply?.error)
   if(e)assert.fail(e.reply.error)
   await new Promise(r=>setTimeout(r,50))
  }
  assert.fail('probe deadline expired')
 }
 await open()
 const initial=await invoke('settings',{action:'state'})
 assert.equal(initial.config.mode,'direct')
 assert.equal((await invoke('fixture')).connect,0)
 await mode('http')
 await L('#net-host').fill('127.0.0.1')
 await L('#net-port').fill(String(fixture.port))
 await L('#net-username').fill('alice')
 await L('#net-password').fill('fixture-exact-pass')
 // Test unsaved form inputs through the actual Go bridge. A deliberately
 // rejecting loopback proxy must leave the live settings and revision alone.
 await L('#net-test-proxy').click()
 await L('#net-test-report [data-kind=error]').filter({hasText:'HTTP 407'}).waitFor()
 assert.equal((await invoke('fixture')).connect,1)
 assert.equal((await invoke('fixture')).auth,1)
 assert.deepEqual(await invoke('settings',{action:'state'}),initial)
 assert.doesNotMatch(await L('#net-test-report').innerText(),/fixture-exact-pass|YWxpY2U6/)
 assert.equal(results.filter(x=>x.action==='save').length,0)
 assert.ok(await L('#net-save').isEnabled())
 const written=await save()
 assert.equal(written.config.mode,'http')
 assert.equal(written.hasPassword,true)
 assert.doesNotMatch(JSON.stringify(written),/fixture-exact-pass/)
 assert.equal(await L('#net-password').inputValue(),'')
 // A retained password may not be sent for an edited account.
 await L('#net-username').fill('different-user')
 await L('#net-test-proxy').click()
 await L('#net-test-report[data-kind=error]').filter({hasText:'请重新输入密码'}).waitFor()
 assert.equal((await invoke('fixture')).connect,1)
 await L('#net-reload').click()
 assert.equal(await L('#net-username').inputValue(),'alice')
 const beforePort=await invoke('fixture')
 const port=await diagnostic('port')
 assert.equal(port[0].ok,true)
 assert.equal((await invoke('fixture')).connect,beforePort.connect)
 const negotiation=await diagnostic('handshake')
 assert.equal(negotiation[0].ok,false,'HTTP proxy rejects authentication: never report success')
 assert.equal(negotiation[0].status,407)
 await L('#net-report .net-result[data-kind=error]').filter({hasText:'HTTP 407'}).waitFor()
 assert.equal((await invoke('fixture')).connect,beforePort.connect+1)
 assert.equal((await invoke('fixture')).auth,beforePort.auth+1)
 assert.doesNotMatch(await L('#net-report').innerText(),/fixture-exact-pass|YWxpY2U6/)
 const state=await invoke('restart')
 assert.equal(state.config.port,fixture.port)
 assert.equal(state.hasPassword,true)
 assert.doesNotMatch(JSON.stringify(state),/fixture-exact-pass/)
 await p.reload();await L('#editor .ProseMirror').waitFor();await open()
 assert.equal(await L('#net-password').inputValue(),'')
 assert.equal(await L('#net-mode').inputValue(),'http')
 assert.deepEqual(errors,[]);assert.deepEqual(requests,[])
 console.log('PASS unsaved draft → actual HTTP 407 without mutation → real settings UI → Go profile writes/restart → real proxy TCP and HTTP CONNECT → real 407 shown as failure; no leaked credential or direct browser traffic')
 host.stdin.end('{"operation":"stop","nonce":0}\n')
 const [code]=await exited
 assert.equal(code,0)
}finally{
 await browser?.close()
 if(host?.exitCode==null)host?.kill()
 rmSync(tmp,{force:true,recursive:true})
}
