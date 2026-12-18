// Actual Chromium renderer + Go vault/sync + local Git and a loopback DAV
// service. Not a Windows WebView2, DPAPI or production-provider test.
import {chromium} from 'playwright'
import {execFileSync,spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const tmp=mkdtempSync(join(tmpdir(),'inkstone-sync-test-'))
const exe=join(tmp,'sync-test'+(process.platform==='win32'?'.exe':''))
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
let native,browser
try{
 execFileSync('go',['test','-tags','sync_fixture','-c','-o',exe,'.'],{stdio:'inherit'})
 native=spawn(exe,['-test.run=^TestSyncRendererFixture$','-test.timeout=150s'],{
   env:{...process.env,INKSTONE_SYNC_FIXTURE:'synthetic'},stdio:['pipe','pipe','inherit']
 })
 const exited=once(native,'exit'),pending=new Map(),errors=[],network=[]
 let serial=0
 createInterface({input:native.stdout}).on('line',line=>{
  if(!line.startsWith('{')){if(line!=='PASS')console.log(line);return}
  const r=JSON.parse(line),p=pending.get(r.key)
  if(!p)return
  pending.delete(r.key);r.error?p.reject(Error(r.error)):p.resolve(r.value)
 })
 native.on('exit',code=>{for(const one of pending.values())one.reject(Error('sync fixture: '+code))})
 const call=(device,name,value)=>new Promise((resolve,reject)=>{
  const key=++serial
  pending.set(key,{resolve,reject})
  native.stdin.write(JSON.stringify({device,name,key,value})+'\n')
 })
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 async function device(id){
  const ctx=await browser.newContext({offline:true,viewport:{width:1220,height:840}})
  const handlers=['inkVaultIndex','inkVaultWrite','inkVaultReadRefs','inkVaultFingerprint','inkVaultObservedHashes','inkVaultAsset','inkVaultHealth']
  for(const name of handlers)await ctx.exposeBinding(name==='inkVaultWrite'?'fixtureVaultWrite':name,(_,v)=>call(id,name,v))
  for(const name of ['inkSync','syncReserve','syncRelease','syncScheduleStatus','syncScheduleOff','syncProgress']){
   await ctx.exposeBinding(name==='inkSync'?'syncFixture':name,(_,v)=>call(id,name,v))
  }
  await ctx.addInitScript(()=>{
   window.inkVaultWrite=async v=>{
    if(window.holdFixtureSave)await new Promise(resolve=>{window.unblockFixtureSave=resolve})
    return window.fixtureVaultWrite(v)
   }
   let lease=''
   const run=q=>window.syncFixture({...q,lease})
   window.inkSync=Object.assign(run,{
    delta:true,profiles:true,progress:logs=>window.syncProgress(logs),
    exclusive:async fn=>{
     lease=await window.syncReserve()
     try{return await fn()}finally{const held=lease;lease='';await window.syncRelease(held)}
    },
    schedule:{status:()=>window.syncScheduleStatus(),disable:()=>window.syncScheduleOff()},
   })
  })
  const p=await ctx.newPage()
  p.setDefaultTimeout(8500)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  const ui=s=>p.locator(s)
  const saved=()=>ui('#save-state[data-phase=saved]').waitFor({state:'attached'})
  const ready=()=>p.waitForFunction(()=>document.querySelector('#sync-check,#git-save')?.disabled===false)
  const report=async()=>{await ready();const status=ui('#sync-status');const txt=await status.innerText();assert.notEqual(await status.getAttribute('data-kind'),'error',txt);return txt}
  const click=async name=>{await ui('#'+name).click();return report()}
  const field=k=>ui('#sync-connection [name='+k+']')
  const connect=async()=>{
   await ui('#sidebar [data-act=settings]').click()
   await ui('[data-settings-cat=sync]').click()
   await ui('dialog.ink-settings #settings-content #sync-settings-panel').waitFor()
   assert.equal(await ui('#modal-title').textContent(),'设置')
   await ready()
   await ui('[data-sync-tab=webdav]').click()
   await ready()
   if(!await field('endpoint').inputValue()){
    await field('endpoint').fill('https://fixture.test/bucket/砚记 工作.json')
    await field('username').fill('demo')
    await field('password').fill('do-not-send-fixture')
   }
  }
  const close=async()=>{await ui('#modal header [data-act=close]').click();await saved()}
  const publish=async()=>{await click('sync-push-review');return click('confirm-push')}
  const edit=async s=>{await ui('#title').fill(s);await saved()}
  const select=async name=>{await ui('#tree').getByText(name,{exact:true}).first().click();await saved()}
  const reopen=async()=>{await call(id,'reopen');await p.reload();await saved()}
  const add=async(tool,file,selector)=>{
   const event=p.waitForEvent('filechooser')
   await ui('#toolbar [data-act='+tool+']').click()
   await (await event).setFiles(file)
   await ui(selector).waitFor()
   await saved()
  }
  await p.goto(entry)
  await saved()
  return {p,ui,saved,report,click,edit,select,add,connect,close,publish,reopen}
 }
 const a=await device('a'),b=await device('b')
 const name='联调甲·编辑器原文'
 await a.edit(name)
 await a.ui('#editor .ProseMirror').click()
 await a.p.keyboard.press('Control+End')
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yVjcAAAAASUVORK5CYII=','base64')
 await a.add('image',{name:'资料.png',mimeType:'image/png',buffer:png},'.ink-image img')
 await a.add('attachment',{name:'记录.txt',mimeType:'text/plain',buffer:Buffer.from('真实附件内容')},'.attachment-card')
 // Create a real editor code block and set its height through the real
 // context menu; the persisted JSON is sent over loopback, not fabricated.
 await a.ui('#editor .ProseMirror').click()
 await a.p.keyboard.press('Control+End')
 await a.p.keyboard.press('End')
 await a.p.keyboard.press('Enter')
 await a.ui('#toolbar [data-act=codeBlock]').click()
 const code=a.ui('.ink-code code').last()
 await code.waitFor()
 await a.p.keyboard.insertText('SYNC217-已保存的代码')
 await code.click({button:'right',position:{x:10,y:6}})
 await a.ui('#editor-menu [data-act=editor-code-height]').click()
 await a.ui('#code-height-rows').fill('19')
 await a.ui('[data-act=editor-code-apply-height]').click()
 await a.ui('.ink-code[data-capped=true]').waitFor()
 await a.saved()
 const indexA=await call('a','inkVaultIndex'),id=indexA.meta.current
 const docsA=await Promise.all(indexA.ids.map(key=>call('a','inkVaultReadRefs',key)))
 const table=docsA.find(n=>JSON.stringify(n.doc).includes('"type":"tableCell"'))
 assert.ok(table,'starter table missing')
 const source=docsA.find(n=>n.id===id)
 const tableRow=table.doc.content.find(n=>n.type==='table').content[0]
 assert.ok(tableRow.content.some(c=>c.type==='tableHeader'&&c.attrs.align===null))
 assert.match(JSON.stringify(source.doc),/textStyle/)
 assert.match(JSON.stringify(source.doc),/wikiTarget/)
 assert.match(JSON.stringify(source.doc),/foldBlock/)
 assert.ok(source.doc.content.some(n=>n.type==='codeBlock'&&n.attrs.maxRows===19),'saved code height missing')
 await a.connect()
 await a.click('sync-push-review')
 assert.match(await a.ui('#sync-breakdown').innerText(),/正文 .*附件 .*首次确认/s)
 await call('a','syncInject')
 await a.ui('#confirm-push').click()
 // The first attachment GET will be truncated and a second HTTP response
 // held. There is no timer-based guessing about whether progress is visible.
 await a.p.waitForFunction(()=>document.querySelector('#sync-retry')?.textContent.includes('累计 1 次'))
 assert.match(await a.ui('#sync-upload').innerText(),/上传 [1-9].*均速/)
 assert.match(await a.ui('#sync-download').innerText(),/下载 [1-9].*均速/)
 assert.ok(await a.ui('#sync-progress').isVisible())
 assert.match(await a.ui('#sync-files').innerText(),/\d+ \/ \d+ 个文件/)
 await a.ui('#sync-diagnostics').click()
 await a.ui('#sync-log').getByText(/unexpected_eof/).waitFor()
 const log=await a.ui('#sync-log').innerText()
 assert.match(log,/上传后回读/)
 assert.match(log,/GET 200/)
 assert.match(log,/预期 .*实际 /)
 assert.doesNotMatch(log,/do-not-send-fixture|fixture.test|Authorization|联调甲|真实附件内容/)
 const active=await call('a','syncProgress',true)
 assert.equal(active.running,true)
 assert.ok(active.done<active.files&&active.bytes>0)
 const fault=active.history.find(x=>x.code==='unexpected_eof')
 assert.ok(fault.expected>fault.actual&&fault.actual>0)
 await call('a','syncReleaseRead')
 assert.match(await a.report(),/2 份新附件/)
 const completed=await call('a','syncProgress',true)
 assert.equal(completed.running,false)
 assert.equal(completed.done,completed.files)
 assert.equal(completed.verified,completed.bytes)
 assert.equal(completed.history.filter(x=>x.method==='PUT'&&x.stage==='上传附件原件').length,2)
 console.log('PASS native telemetry: interrupted first attachment read '+fault.actual+'/'+fault.expected+' B → retry visible in Chromium → '+completed.done+' files / '+completed.bytes+' verified B; no duplicate asset PUT or secret in logs')
 await a.click('sync-push-review')
 assert.match(await a.ui('#sync-breakdown').innerText(),/0 篇正文、0 份新增附件，共 0 B/)
 assert.match(await a.click('confirm-push'),/没有内容变动/)
 const [objects,size]=await call('a','objects')
 assert.ok(objects>=5&&size>png.length)
 await a.close()
 await b.connect()
 await b.click('sync-pull')
 assert.match(await b.ui('#ink-sync-review').textContent(),/联调甲·编辑器原文/)
 assert.equal(await b.ui('#tree').getByText(name,{exact:true}).count(),0)
 assert.match(await b.click('sync-apply'),/回读验证/)
 await b.close()
 await b.reopen()
 assert.deepEqual((await call('b','inkVaultReadRefs',table.id)).doc,table.doc,'table align and headers must round trip exactly')
 assert.deepEqual((await call('b','inkVaultReadRefs',id)).doc,source.doc,'rich note, marks, PNG and attachment references must round trip exactly')
 console.log('PASS starter table including null alignment, full rich note including wikiTarget, nested folds and attachment references remained identical')
 await b.select(name)
 assert.ok(await b.ui('.ink-code[data-capped=true]').isVisible(),'height not restored from remote code block')
 assert.equal(await b.ui('.ink-image img').evaluate(async img=>{await img.decode();return img.naturalWidth}),1)
 const card=b.ui('.attachment-card').filter({hasText:'记录.txt'})
 await card.getByRole('button',{name:'展开预览',exact:true}).click()
 await card.locator('.att-text').waitFor()
 assert.match(await card.innerText(),/真实附件内容/)
 await b.saved()
 assert.equal((await call('b','inkVaultHealth')).assetCount,2)
 console.log('PASS native renderer → Go A → loopback HTTPS WebDAV → Go B → reload and decode PNG/TXT; successful initial writes='+objects+' bytes='+size)
 await b.edit('乙方修改')
 await b.connect()
 assert.match(await b.publish(),/0 份新附件/)
 await b.close()
 await a.connect()
 await a.click('sync-pull')
 assert.match(await a.ui('#ink-sync-review').textContent(),/乙方修改/)
 await a.click('sync-apply')
 await a.close()
 await a.reopen()
 assert.equal(await a.ui('#title').inputValue(),'乙方修改')
 const v=await call('a','inkVaultReadRefs',id)
 assert.ok(v.versions?.some(x=>x.title===name),'previous note missing from history')
 console.log('PASS reverse delta → preview → apply → verified acknowledgment → reopen, history intact')
 await a.connect()
 await a.ui('[data-sync-tab=git]').click()
 assert.match(await a.click('git-save'),/已创建 Git 版本/)
 const ref=await a.ui('[data-git-commit]').first().getAttribute('data-git-commit')
 assert.match(ref,/^[a-f0-9]{40}$/)
 assert.match(await a.click('git-save'),/没有重复提交/)
 await a.ui('.ink-schedule-state[data-phase=关闭]').waitFor()
 await a.ui('#sync-schedule-channel').selectOption('git',{force:true})
 await a.ui('#sync-schedule-interval').fill('5')
 await a.ui('#sync-schedule-prepare').click()
 await a.ui('#sync-schedule-confirm').waitFor()
 assert.equal((await call('a','syncScheduleStatus')).enabled,false,'requires explicit confirmation')
 await a.click('sync-schedule-confirm')
 assert.equal((await call('a','syncScheduleStatus')).minutes,5)
 await a.close()
 await a.p.evaluate(()=>{window.holdFixtureSave=true})
 await a.ui('#title').fill('未落盘的草稿不应进入自动同步')
 await a.p.waitForFunction(()=>typeof window.unblockFixtureSave==='function')
 const held=await call('a','inkSync',{action:'schedule-run'})
 assert.ok(held.ok,JSON.stringify(held))
 const heldLog=await call('a','inkSync',{action:'delta-log',provider:'git',vaultId:(await call('a','inkVaultIndex')).meta.vaultId})
 assert.equal(heldLog.commits[0].id||heldLog.commits[0].hash,ref)
 await a.p.evaluate(()=>{window.holdFixtureSave=false;window.unblockFixtureSave()});await a.saved()
 console.log('PASS native scheduled Git did not publish an unsaved renderer edit while its vault-save callback was held')
 await a.edit('本地未回退的编辑')
 await a.connect()
 await a.ui('[data-sync-tab=git]').click()
 await a.click('sync-schedule-now')
 assert.ok((await call('a','syncScheduleStatus')).lastOK>0)
 await a.click('git-log')
 assert.notEqual(await a.ui('[data-git-commit]').first().getAttribute('data-git-commit'),ref)
 await a.click('sync-schedule-off')
 assert.equal((await call('a','syncScheduleStatus')).enabled,false)
 console.log('PASS integrated Settings, default OFF, confirm interval and target before native scheduled Git, verified commit after setting reopened, disable')
 await a.ui('[data-git-commit="'+ref+'"]').click()
 await a.report()
 assert.match(await a.ui('#ink-sync-review').textContent(),/乙方修改（Git 恢复）/)
 await a.click('sync-apply')
 await a.close()
 await a.reopen()
 assert.equal((await call('a','inkVaultReadRefs',id)).title,'本地未回退的编辑')
 await a.select('乙方修改（Git 恢复）')
 assert.equal(await a.ui('#title').inputValue(),'乙方修改（Git 恢复）')
 console.log('PASS actual UI → Git commit → no duplicate on retry → new revision → historical restore as a copy, original unchanged')
 // Configure the real Go scheduler for a pinned, encrypted DAV profile
 // while the manual tab is Gitee. Verify the upload on device B, not just
 // the status label on A. The profile store uses the test-only AES codec.
 await a.connect()
 assert.equal(await call('a','seedDavProfile'),true)
 await a.ui('[data-sync-tab=gitee]').click()
 await a.report()
 assert.equal(await a.ui('#sync-push-review').count(),0)
 await a.ui('#sync-schedule-channel').selectOption('webdav',{force:true})
 await a.ui('#sync-schedule-interval').fill('11')
 await a.click('sync-schedule-prepare')
 await a.ui('#sync-schedule-confirm').waitFor()
 const targetPreview=await a.ui('.ink-schedule-confirm').innerText()
 assert.match(targetPreview,/WebDAV/)
 assert.doesNotMatch(targetPreview,/do-not-send-fixture/)
 assert.equal((await call('a','syncScheduleStatus')).enabled,false)
 await a.click('sync-schedule-confirm')
 const davPolicy=await call('a','syncScheduleStatus')
 assert.equal(davPolicy.provider,'webdav')
 assert.equal(davPolicy.minutes,11)
 assert.equal(await a.ui('[data-sync-tab=gitee]').getAttribute('aria-selected'),'true')
 assert.equal(await a.ui('[data-sync-tab=webdav]').getAttribute('data-auto-sync'),'on')
 assert.match(await a.ui('#sync-schedule-now').innerText(),/WebDAV/)
 await a.click('sync-schedule-now')
 assert.ok((await call('a','syncScheduleStatus')).lastOK>0)
 await a.click('sync-schedule-off')
 assert.equal((await call('a','syncScheduleStatus')).enabled,false)
 await b.connect()
 await b.click('sync-pull')
 assert.match(await b.ui('#ink-sync-review').textContent(),/乙方修改（Git 恢复）/)
 console.log('PASS Gitee manual tab → explicit stored DAV schedule → confirmed encrypted profile → real loopback HTTPS → new note visible in B preview')
 assert.deepEqual(errors,[]);assert.deepEqual(network,[])
 native.stdin.end('{"name":"stop"}\n')
 const [status]=await exited
 assert.equal(status,0)
}finally{
 await browser?.close()
 if(native?.exitCode==null)native?.kill()
 rmSync(tmp,{recursive:true,force:true})
}
