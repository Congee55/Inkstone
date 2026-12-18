// T05/T07/T08: verify actual downloads and conditional import, not just button labels.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {pathToFileURL}=require('node:url')
const {createHash}=require('node:crypto')
const {chromium}=require('playwright')
const {zipSync,unzipSync,strToU8,strFromU8}=require('fflate')
const esbuild=require('esbuild')
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'inkstone-archive-test-'))
const root=path.resolve(__dirname,'..')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yVjcAAAAASUVORK5CYII=','base64')
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true})
 try{
  const p=await browser.newPage({viewport:{width:1330,height:860},offline:true,acceptDownloads:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(15000)
  const l=sel=>p.locator(sel),btn=key=>l('[data-archive="'+key+'"]')
  const zipPayload=async(key,file)=>{
   const d=p.waitForEvent('download')
   await btn(key).click()
   const download=await d,output=path.join(tmp,file)
   await download.saveAs(output)
   return new Uint8Array(fs.readFileSync(output))
  }
  const saved=()=>p.waitForFunction(()=>document.querySelector('#save-state')?.textContent.includes('已保存'))
  const feedback=async pattern=>{
   await p.waitForFunction(({pattern})=>{
    const node=document.querySelector('[data-feedback]')
    return node&&(node.classList.contains('warn')||new RegExp(pattern).test(node.textContent))
   },{pattern:pattern.source||pattern})
   assert.match(await l('[data-feedback]').textContent(),new RegExp(pattern.source||pattern))
  }
  const open=async()=>{
   await l('.context-actions [data-act=more]').click()
   await l('#popup [data-act=backup-menu]').click()
   await l('[data-act=archive-settings]').click()
   await btn('export').waitFor()
  }
  await p.goto(pathToFileURL(path.join(root,'dist/index.html')).href)
  await l('#editor .ProseMirror').waitFor()
  await saved()
  await l('#sidebar [data-act=new]').click()
  const heading='会议 / 资料：[A] #7'
  await l('#title').fill(heading)
  await l('#editor .ProseMirror').click()
  await p.keyboard.insertText('需要保留的正文')
  const files=p.waitForEvent('filechooser')
  await l('#toolbar [data-act=attachment]').click()
  const bytes=Buffer.from('附件以哈希为准')
  await (await files).setFiles(['第一份.txt','副本.txt'].map(name=>({name,mimeType:'text/plain',buffer:bytes})))
  await l('.attachment-card').nth(1).waitFor()
  const picture=p.waitForEvent('filechooser')
  await l('#toolbar [data-act=image]').click()
  await (await picture).setFiles({name:'图片.png',mimeType:'image/png',buffer:png})
  await l('#editor img').first().waitFor()
  await saved();await open()
  await l('[name=limit]').fill('9');await l('[name=limit]').blur()
  await l('[data-policy-state=history][data-state=saved]').filter({hasText:'历史策略已保存'}).waitFor()
  const full=await zipPayload('export','archive.zip')
  const all=unzipSync(full),manifest=JSON.parse(strFromU8(all['manifest.json']))
  assert.equal(manifest.version,2)
  const names=Object.keys(all)
  assert.equal(names.filter(f=>f.startsWith('attachments/')).length,2)
  for(const entry of manifest.entries){
    assert.equal(all[entry.path].length,entry.bytes)
    assert.equal(hash(all[entry.path]),entry.sha256)
  }
  for(const key of names.filter(k=>k.startsWith('notes/')))assert.doesNotMatch(strFromU8(all[key]),/data:image|inkstoneDiskFile/)
  if(process.env.INKSTONE_ARCHIVE_INTEROP==='1'){
   const child=require('node:child_process').spawnSync('go',['test','-tags','inkstone_archive_qa','-run','^TestDesktopZIPInterchange$','-count=1','-v','.'],{
    cwd:root,env:{...process.env,INKSTONE_TEST_ARCHIVE_DIR:tmp},encoding:'utf8',timeout:180000
   })
   assert.equal(child.status,0,String(child.error||child.stdout+child.stderr))
   const filename=fs.readdirSync(path.join(tmp,'out')).find(f=>/^Inkstone-.*\.zip$/i.test(f))
   assert.ok(filename)
   const round=unzipSync(new Uint8Array(fs.readFileSync(path.join(tmp,'out',filename))))
   assert.deepEqual(Object.keys(round).sort(),[...names].sort())
   for(const key of names.filter(k=>k.startsWith('notes/')))assert.deepEqual(JSON.parse(strFromU8(round[key])),JSON.parse(strFromU8(all[key])))
   for(const key of names.filter(k=>k.startsWith('attachments/')))assert.deepEqual(round[key],all[key])
   await l('[data-archive-file=zip]').setInputFiles(path.join(tmp,'out',filename))
   await btn('accept').waitFor();await btn('cancel').click()
   console.log('PASS browser -> native restore -> native ZIP -> browser validation, six notes and two attachments identical')
  }
  const mdZip=await zipPayload('markdown','markdown.zip')
  const md=unzipSync(mdZip),mdKeys=Object.keys(md)
  const current=mdKeys.find(k=>k.startsWith('会议'))
  assert.ok(current&&!current.includes('/'))
  const body=strFromU8(md[current])
  assert.ok(body.startsWith('---\ntitle: '+JSON.stringify(heading)))
  assert.match(body,/需要保留的正文/)
  for(const key of ['assets/'+hash(bytes)+'.txt','assets/'+hash(png)+'.png']){
    assert.ok(md[key],key)
    assert.ok(body.includes('('+key+')'),body)
  }
  const diff={...all}
  const idKey=names.find(k=>k.startsWith('notes/'))
  diff[idKey]=strToU8('corrupted')
  const input=l('[data-archive-file=zip]')
  await input.setInputFiles({name:'corrupt.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync(diff))})
  await feedback(/不符/);assert.equal(await btn('accept').count(),0)
  await input.setInputFiles(path.join(tmp,'archive.zip'))
  await btn('accept').click();await feedback(/已导入并保存/)
  await l('[data-archive-file=markdown]').setInputFiles(path.join(tmp,'markdown.zip'))
  await btn('accept').click();await feedback(/已导入并保存/)
  await l('[data-archive-file=markdown]').setInputFiles({name:'traversal.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync({'abc.md':strToU8('![拒绝](../../escape.png)')}))})
  await btn('accept').click();await feedback('超出所选目录')
  await p.keyboard.press('Escape')
  await p.reload();await l('#editor .ProseMirror').waitFor();await saved();await open()
  assert.equal(await l('[name=limit]').inputValue(),'9')
  const restored=unzipSync(await zipPayload('export','copies.zip'))
  const after=Object.entries(restored).filter(([path])=>path.startsWith('notes/')).map(([,data])=>JSON.parse(strFromU8(data)))
  const copies=after.filter(n=>n.title===heading)
  assert.equal(copies.length,3,'original, ZIP copy and Markdown copy')
  assert.equal(new Set(copies.map(n=>n.id)).size,3)
  for(const n of copies){
   const doc=JSON.stringify(n.doc)
   assert.ok(doc.includes(hash(bytes))&&doc.includes(hash(png)),doc.slice(0,200))
  }
  const linked=after.filter(n=>n.title==='砚记使用手册')
  const targets=after.filter(n=>n.title==='知识库整理清单')
  const mapped=linked.flatMap(n=>[...JSON.stringify(n.doc).matchAll(/"targetId":"([^"]+)"/g)].map(m=>m[1]))
  assert.ok(new Set(mapped).size>=2&&mapped.every(id=>targets.some(n=>n.id===id)),'copy links rebound')
  assert.deepEqual(errors,[])
  console.log('PASS browser ZIP round trip: deduplicated originals, SHA validation, rejected corrupt ZIP, ZIP and Markdown copies, link remapping, YAML, directory boundary, persistence')
  // Isolated storage: three reference snapshots and a long text snapshot.
  const fixture=path.join(tmp,'fixture.html')
  esbuild.buildSync({stdin:{contents:`import {setAssetVault,putAsset,readAsset} from './src/asset-store.js'
   import {configureHistory,versionBefore,warnHistoryLimit} from './src/backup-history.js'
   import {exportArchive,readArchive} from './src/backup-archive.js'
   import {makeNote} from './src/seed.js'
   import {backup,importFiles} from './src/files.js'
   window.qa={backup,importFiles,setAssetVault,putAsset,readAsset,configureHistory,versionBefore,warnHistoryLimit,exportArchive,readArchive,makeNote}`,resolveDir:root},format:'iife',outfile:path.join(tmp,'fixture.js'),bundle:true})
  fs.writeFileSync(fixture,'<script src="./fixture.js"></script>')
  await p.goto(pathToFileURL(fixture).href)
  const legacyDownload=p.waitForEvent('download')
  const legacyId=await p.evaluate(async()=>{
   const {backup,makeNote,setAssetVault,putAsset}=qa
   setAssetVault('test-legacy-export')
   const ref=await putAsset(new TextEncoder().encode('用于兼容测试'),'text/plain')
   const doc={type:'doc',content:[{type:'attachment',attrs:{...ref,name:'旧附件.txt',open:false}}]}
   const n=makeNote('保留正文与附件','资料',doc)
   n.apiKey='SYNTHETIC_PRIVATE_NOTE';n.syncToken='SYNTHETIC_PRIVATE_TOKEN'
   n.versions=[{title:'最初版本',doc:n.doc,at:12345,secret:'SYNTHETIC_PRIVATE_VERSION'}]
   const settings={theme:'dark',font:'sans',size:16,width:790,line:1.8,aiKey:'SYNTHETIC_PRIVATE_API',endpoint:'SYNTHETIC_PRIVATE_ENDPOINT',
    syncPassword:'SYNTHETIC_PRIVATE_PASSWORD',webdav:{password:'SYNTHETIC_PRIVATE_DAV'},s3:{secretAccessKey:'SYNTHETIC_PRIVATE_S3'}}
   const meta={folders:['资料'],settings,syncBases:{privateUrl:'SYNTHETIC_PRIVATE_SYNC'},aiChats:['SYNTHETIC_PRIVATE_CHAT']}
   await backup(meta,[n])
   return n.id
  })
  const legacyPath=path.join(tmp,'legacy.json')
  await (await legacyDownload).saveAs(legacyPath)
  const legacySource=fs.readFileSync(legacyPath,'utf8')
  assert.doesNotMatch(legacySource,/SYNTHETIC_PRIVATE|assetId|inkstoneDiskFile/)
  const legacy=JSON.parse(legacySource)
  assert.equal(legacy.settings.theme,'dark');assert.equal(legacy.settings.size,16)
  assert.equal(legacy.notes[0].versions[0].title,'最初版本')
  assert.equal(Buffer.from(legacy.notes[0].doc.content[0].attrs.data,'base64').toString(),'用于兼容测试')
  const entry=await p.evaluate(async raw=>(await qa.importFiles([new File([raw],'legacy.json')],'默认')).entries[0],legacySource)
  assert.notEqual(entry.id,legacyId);assert.equal(entry.title,'保留正文与附件')
  assert.equal(entry.versions.length,1);assert.equal(entry.versions[0].doc.content[0].attrs.name,'旧附件.txt')
  console.log('PASS legacy JSON backup and copy import: inline attachment, history, appearance, fresh note ID, synthetic AI/sync secrets excluded')
  const stats=await p.evaluate(async()=>{
   const {setAssetVault,putAsset,readAsset,configureHistory,versionBefore,warnHistoryLimit,exportArchive,readArchive,makeNote}=qa
   setAssetVault('backup-fixture')
   let warnings=0
   configureHistory({},()=>warnings++)
   const sizes=[512*1024,1024*1024,10*1024*1024],notes=[]
   for(const size of sizes){
    const ref=await putAsset(new Uint8Array(size).fill(42),'application/pdf')
    const doc={type:'doc',content:[{type:'attachment',attrs:{...ref,name:'旧附件.pdf',open:false}}]}
    const note=makeNote('历史'+size,'示例',doc)
    if(!versionBefore(note))throw Error('大附件版本快照没有创建')
    note.doc={type:'doc',content:[{type:'paragraph'}]}
    notes.push(note)
   }
   const doc={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'长'.repeat(1100000)}]}]}
   const text=makeNote('长正文','示例',doc)
   if(!versionBefore(text))throw Error('长正文快照没有创建')
   text.doc={type:'doc',content:[{type:'paragraph'}]};notes.push(text)
   const meta={vaultId:'backup-fixture',serial:1,current:notes[0].id,folders:['示例'],settings:{theme:'dark',apiKey:'forbidden'},syncBases:{secret:'forbidden'}}
   const backup=await exportArchive(meta,notes,true)
   const pack=await readArchive(backup)
   const copy=await pack.asCopies()
   const sizesAfter=[]
   for(const n of copy.entries.slice(0,3)){
    const b=await readAsset(n.versions[0].doc.content[0].attrs)
    if(b.some(x=>x!==42))throw Error('历史原件改变')
    sizesAfter.push(b.length)
   }
   configureHistory({budget:1})
   const large=makeNote('超出预算','示例',doc)
   warnHistoryLimit(large);versionBefore(large)
   return {sizesAfter,restoredLength:copy.entries[3].versions[0].doc.content[0].content[0].text.length,warnings,alert:!!large.historyWarning,count:pack.assetCount,bytes:backup.length}
  })
  assert.deepEqual(stats.sizesAfter,[524288,1048576,10485760])
  assert.equal(stats.restoredLength,1100000);assert.equal(stats.warnings,1);assert.equal(stats.alert,true);assert.equal(stats.count,3)
  console.log('PASS reference history + long body + over-budget warning',JSON.stringify(stats))
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}))
