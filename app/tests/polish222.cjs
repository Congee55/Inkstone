const A=require('node:assert/strict'),{chromium}=require('playwright'),{zipSync,strToU8}=require('fflate'),
 fs=require('node:fs'),os=require('node:os'),{spawn,execFileSync}=require('node:child_process'),{createInterface}=require('node:readline'),{resolve}=require('node:path'),{pathToFileURL}=require('node:url')
function native(fixtureDir){
 if(process.env.INKSTONE_WEB222_NATIVE!=='1')return null
 const executable=resolve(fixtureDir,'go-fixture'+(process.platform==='win32'?'.exe':''))
 execFileSync('go',['test','-c','-o',executable,'.'],{stdio:'inherit',timeout:120000})
 const proc=spawn(executable,['-test.run','^TestWeb222BrowserBridge$','-test.v'],{env:{...process.env,INKSTONE_WEB222_BRIDGE:'1'},stdio:['pipe','pipe','inherit']})
 let id=0,stderr=[],pending=new Map(),closed=null
 createInterface({input:proc.stdout}).on('line',line=>{
  if(!line.startsWith('INKSTONE_WEB222 ')){stderr.push(line);return}
  const m=JSON.parse(line.slice(16)),wait=pending.get(m.id)
  if(wait){pending.delete(m.id);clearTimeout(wait.timer);wait.resolve(m)}
 })
 function end(err){closed=err;for(const wait of pending.values()){clearTimeout(wait.timer);wait.reject(err)}pending.clear()}
 proc.on('error',end);proc.on('exit',code=>end(Error('Go 套件已退出 '+code+' '+stderr.join(' ').slice(-900))))
 return {
  call:(kind,value)=>new Promise((resolve,reject)=>{
   if(closed)return reject(closed)
   const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(Error('测试用 Go RPC 无响应'))},15000)
   pending.set(n,{resolve,reject,timer});proc.stdin.write(JSON.stringify({id:n,kind,value})+'\n')
  }),
  close:()=>new Promise((resolve,reject)=>{
   if(closed)return reject(closed)
   proc.once('exit',code=>code===0?resolve():reject(Error(stderr.join(' '))));proc.stdin.end()
  })
 }
}
const ss='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageRel='http://schemas.openxmlformats.org/package/2006/relationships'
const ws=body=>`<worksheet xmlns="${ss}">${body}</worksheet>`
function book(mode='good'){
 const doc={ 
  'xl/workbook.xml':`<workbook xmlns="${ss}" xmlns:r="${rel}"><sheets><sheet name="城南" sheetId="1" r:id="rId1"/><sheet name="密藏表" sheetId="2" state="veryHidden" r:id="rId2"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${rel}/worksheet" Target="${mode==='external'?'https://never.example.com/w':'worksheets/sheet1.xml'}" ${mode==='external'?'TargetMode="External"':''}/><Relationship Id="rId2" Type="${rel}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
  'xl/sharedStrings.xml':`<sst xmlns="${ss}"><si><r><t>中文合成</t></r><rPh><t>HIDDEN-PHONETIC</t></rPh><r><t>表头</t></r></si></sst>`,
  'xl/worksheets/sheet1.xml':ws(`<cols><col min="4" max="4" hidden="1"/></cols><sheetData>
   <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><f>WEBSERVICE("https://never.example.com/EXTERNAL-FORMULA")</f><v>44</v></c><c r="C1"><f>UNCACHED-FORMULA</f></c><c r="D1" t="inlineStr"><is><t>SECRET-HIDDEN-COL</t></is></c></row>
   <row r="2" hidden="true"><c r="A2" t="inlineStr"><is><t>SECRET-HIDDEN-ROW</t></is></c></row>${
    mode==='wide'?'<row r="3"><c r="AW3"><v>123</v></c></row>':
    mode==='many'?Array.from({length:400},(_,i)=>`<row r="${i+3}"><c><v>1</v></c></row>`).join(''):''
   }</sheetData><hyperlinks><hyperlink ref="A1" location="DO-NOT-FOLLOW"/></hyperlinks>`),
  'xl/worksheets/sheet2.xml':ws('<sheetData><row><c t="inlineStr"><is><t>SECRET-HIDDEN-SHEET</t></is></c></row></sheetData>'),
  'xl/worksheets/sheet3.xml':ws('<sheetData><row><c><v>ORPHAN-SHEET</v></c></row></sheetData>'),
  'xl/worksheets/_rels/sheet1.xml.rels':'MUST-NEVER-READ-THIS-EXTERNAL-PART'
 }
 if(mode==='doctype')doc['xl/worksheets/sheet1.xml']='<!DOCTYPE x [<!ENTITY ext SYSTEM "https://never.example.com/entity">]>'+doc['xl/worksheets/sheet1.xml']
 if(mode==='macro')doc['xl/vbaProject.bin']='macro fixture'
 if(mode==='expansion')doc['xl/worksheets/sheet1.xml']=ws('<sheetData><row><c t="inlineStr"><is><t>'+'A'.repeat(2048*1024)+'</t></is></c></row></sheetData>')
 const zipped=zipSync(Object.fromEntries(Object.entries(doc).map(([k,v])=>[k,strToU8(v)])))
 const data=Buffer.from(zipped)
 if(mode==='underdeclared'||mode==='badcrc'){
  let cd=data.readUInt32LE(data.length-6)
  while(data.readUInt32LE(cd)===0x02014b50){
   const n=data.readUInt16LE(cd+28),name=data.subarray(cd+46,cd+46+n).toString(),local=data.readUInt32LE(cd+42)
   if(name==='xl/worksheets/sheet1.xml'){
    if(mode==='underdeclared'){data.writeUInt32LE(10,cd+24);data.writeUInt32LE(10,local+22)}
    else {data.writeUInt32LE(0,cd+16);data.writeUInt32LE(0,local+14)}
    break
   }
   cd+=46+n+data.readUInt16LE(cd+30)+data.readUInt16LE(cd+32)
  }
 }
 return data
}
;(async()=>{
 const fixtureDir=fs.mkdtempSync(resolve(os.tmpdir(),'inkstone222-attachments-'))
 let b,backend
 try{
  backend=native(fixtureDir)
  if(backend)A.match((await backend.call('poll','warm-up')).value.error,/已取消/)
  b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH})
  const ctx=await b.newContext({offline:true,viewport:{width:1100,height:700},deviceScaleFactor:1.5})
  if(backend)await ctx.exposeFunction('inkstoneBrowserFixture',(kind,value)=>backend.call(kind,value))
  await ctx.addInitScript(()=>{
   window.calls=[];window.reads=[];window.stops=[];window.slow=0
   window.inkAI=async q=>q.action==='models'?{ok:true,models:['fixture-222']}:(window.calls.push(q),{ok:true,text:'模拟回执'})
   window.inkAIWebStart=async address=>{
    window.reads.push(address);window.slow=0
    if(window.inkstoneBrowserFixture){
     const res=await window.inkstoneBrowserFixture('start',address)
     if(res.error)throw res.error
     return res.value
    }
    if(address.includes('/restricted'))throw '请输入公开网页的 HTTPS 地址，不要包含查询参数、片段、账号或访问凭据。'
    return address
   }
   window.inkAIWebPoll=async ticket=>{
    if(window.inkstoneBrowserFixture)return (await window.inkstoneBrowserFixture('poll',ticket)).value
    if(ticket.includes('/redirect'))return {state:'error',error:'网页发生跳转，未访问跳转目标。请填写最终 HTTPS 地址。'}
    if(ticket.includes('/login'))return {state:'error',error:'网页无法读取（HTTP 401）。仅支持无需登录的公开内容。'}
    if(ticket.includes('/hold')||window.slow++<3)return {state:'pending'}
    return {state:'ready',label:'www.example.com',kind:'text/html',text:'<script>window.__webExecuted=true</script><img src="https://other.example.com/track"><p>HTTPS 回环网页 222</p>'}
   }
   window.inkAIWebCancel=async t=>{window.stops.push(t);return window.inkstoneBrowserFixture?(await window.inkstoneBrowserFixture('cancel',t)).value:true}
  })
  const p=await ctx.newPage(),L=s=>p.locator(s),errors=[],net=[]
  p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));p.on('request',q=>{if(/^https?:/.test(q.url()))net.push(q.url())})
  await p.goto(pathToFileURL(resolve('dist/index.html')).href);await L('.ProseMirror').waitFor()
  await L('.context-actions [data-act=ai]').click()
  const split=L('.cp-divider')
  await split.focus();for(let i=0;i<13;i++)await split.press('ArrowRight')
  await L('[data-copilot=settings]').click();await L('#ai-models').click();await L('#ai-model-list').waitFor()
  await L('#ai-config [type=submit]').click();await L('#ai-config [data-act=ai]').click()
  const opener=L('[data-copilot=references]'),nav=L('[data-cp-ref-tab=attachments]'),layer=L('.cp-reference-portal'),side=L('#cp-ref-body')
  const open=async()=>{await opener.click();await nav.click()}
  await open()
  await L('#toast.show').waitFor({state:'detached'})
  const input=L('[data-cp-web-url]'),read=L('[data-copilot=preview-web]'),bubble=L('#cp-web-issue'),file=L('[data-cp-attach-input]')
  const geom=()=>side.evaluate(s=>{
   const inp=s.querySelector('[data-cp-web-url]'),btn=s.querySelector('[data-copilot=preview-web]')
   const x=s.getBoundingClientRect(), y=inp.getBoundingClientRect(), z=btn.getBoundingClientRect()
   return [x.width,x.height,x.right,s.scrollHeight,s.clientHeight,y.height,z.height,y.top,z.top]
  })
  const before=await geom()
  A.equal(before[0],284);A.ok(before[2]<=1080);A.equal(before[3],before[4]);A.equal(before[5],before[6]);A.equal(before[7],before[8])
  A.equal(await side.locator('.cp-attachment-file small').count(),0)
  await input.fill('https://www.example.com/?token=never')
  await read.click();await bubble.waitFor()
  A.match(await bubble.textContent(),/不要包含/)
  A.deepEqual(await geom(),before)
  const tone=await bubble.evaluate(n=>{const s=getComputedStyle(n);return [s.backgroundColor,s.borderColor,s.color,s.fontSize,s.position,s.boxShadow]})
  A.deepEqual(tone.slice(0,5),['rgb(255, 251, 235)','rgb(253, 230, 138)','rgb(180, 83, 9)','12px','absolute']);A.notEqual(tone[5],'none')
  A.deepEqual(await p.evaluate(()=>window.reads),[])
  if(process.env.INKSTONE_222_PREVIEW)await p.screenshot({path:resolve(process.env.INKSTONE_222_PREVIEW,'Inkstone-0.2.22-Link-Error.png')})
  await input.fill('https://unsafe.local/restricted')
  A.equal(await bubble.count(),0)
  await read.evaluate(el=>el.click());A.deepEqual(await p.evaluate(()=>window.reads),[])
  await input.press('Enter');await bubble.waitFor()
  A.match(await bubble.textContent(),/公开网页的 HTTPS/) // Native string rejection previously vanished.
  await p.waitForTimeout(2150);A.equal(await bubble.count(),1)
  await bubble.waitFor({state:'detached',timeout:750})
  await input.fill('www.example.com/article#显示锚点')
  await read.click();await L('[data-copilot=preview-web]:disabled').getByText('读取中…',{exact:true}).waitFor()
  A.equal(await L('[data-cp-remove-tool]').count(),0)
  await L('.cp-attachment-preview').getByText('HTTPS 回环网页 222',{exact:false}).waitFor()
  A.deepEqual(await p.evaluate(()=>window.reads.slice(-1)),['https://www.example.com/article'])
  A.equal(await L('.cp-attachment-preview').getByText('读取成功',{exact:true}).count(),1)
  A.equal(await p.evaluate(()=>window.__webExecuted),undefined)
  A.equal(await p.evaluate(()=>window.calls.length),0)
  if(process.env.INKSTONE_222_PREVIEW)await p.screenshot({path:resolve(process.env.INKSTONE_222_PREVIEW,'Inkstone-0.2.22-Link-Preview.png')})
  await L('[data-copilot=add-web-result]').click()
  A.equal(await L('[data-cp-remove-tool]').count(),1)
  A.equal(await p.evaluate(()=>window.calls.length),0)
  await input.fill('https://www.example.com/redirect');await read.click()
  await bubble.waitFor();A.match(await bubble.textContent(),/未访问跳转目标/)
  await input.fill('https://www.example.com/login');await read.click()
  await bubble.waitFor();A.match(await bubble.textContent(),/HTTP 401/)
  A.doesNotMatch(await p.locator('body').textContent(),/PRIVATE-FIXTURE/)
  await input.fill('https://www.example.com/hold');await read.click()
  await L('[data-copilot=cancel-attach]').click();await bubble.waitFor()
  A.match(await bubble.textContent(),/已停止读取/);A.equal(await input.inputValue(),'https://www.example.com/hold')
  await p.waitForFunction(()=>window.stops.length>=1)
  await input.fill('https://www.example.com/hold');await read.click()
  await p.keyboard.press('Escape');await layer.waitFor({state:'detached'})
  await p.waitForFunction(()=>window.stops.length>=2);await open()
  A.equal(await input.inputValue(),'')
  const select=async(name,mimeType,buffer)=>{
   const local=resolve(fixtureDir,name);fs.writeFileSync(local,buffer)
   const [chooser]=await Promise.all([p.waitForEvent('filechooser'),file.click()])
   await chooser.setFiles(local)
  }
  const sheet=(mode='good',name='样本.xlsx')=>select(name,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',book(mode))
  await sheet()
  await p.waitForFunction(()=>[...document.querySelectorAll('[data-cp-remove-tool]')].some(el=>el.title.includes('样本.xlsx'))||/Excel|文件没有/.test(document.querySelector('#ai-state').textContent)); A.match(await L('#ai-state').textContent(),/已添加/,await L('#ai-state').textContent())
  await select('规则.csv','text/csv',Buffer.from('名称,数值\n甲,2\n=1+2,待验证'))
  await L('[data-cp-remove-tool]').getByText('文件 · 规则.csv').waitFor()
  await select('摘要.tsv','text/tab-separated-values',Buffer.from('名称\t来源\n甲\t手工'))
  await L('[data-cp-remove-tool]').getByText('文件 · 摘要.tsv').waitFor()
  A.equal(await p.evaluate(()=>window.calls.length),0)
  await p.keyboard.press('Escape')
  await L('#ai-prompt').fill('请读这些合成资料')
  await L('#ai-send').click();await p.waitForFunction(()=>window.calls.length===1)
  const call=JSON.stringify(await p.evaluate(()=>window.calls[0]))
  for(const t of ['工作表：城南','中文合成表头','44','规则.csv','=1+2','摘要.tsv','HTTPS 回环网页 222'])A.ok(call.includes(t),t)
  A.doesNotMatch(call,/SECRET-HIDDEN|PHONETIC|LOCATION|EXTERNAL-FORMULA|UNCACHED-FORMULA|ORPHAN-SHEET|PRIVATE-FIXTURE|MUST-NEVER/)
  await L('[data-role=assistant]').waitFor();await open()
  for(const mode of ['external','wide','many','doctype','macro','expansion','underdeclared','badcrc']){
   await sheet(mode,mode+'.xlsx')
   await L('#ai-state').filter({hasText:/Excel.*(?:超出|超过|无法|格式|范围)/}).waitFor()
   A.equal(await L('[data-cp-remove-tool]').count(),0,mode)
  }
  await select('旧账本.xls','application/vnd.ms-excel',Buffer.from('legacy'))
  await L('#ai-state').filter({hasText:/不支持 .xls/}).waitFor()
  A.equal(await p.evaluate(()=>window.calls.length),1)
  await p.setViewportSize({width:340,height:395})
  const narrow=await geom()
  A.equal(narrow[5],narrow[6]);A.equal(narrow[3],narrow[4]);A.ok(narrow[2]<=320)
  await p.evaluate(()=>document.documentElement.dataset.theme='dark')
  await read.click();await bubble.waitFor()
  A.notEqual(await bubble.evaluate(n=>getComputedStyle(n).color),tone[2])
  A.deepEqual(errors,[]);A.deepEqual(net,[])
  console.log('PASS 0.2.22: '+(backend?'Chromium trusted-click → live Go jobs → isolated TLS → user adds → model payload':'Chromium trusted-click → bridge double → user adds → model payload')+', pending/success/2.5s error geometry, redirect/401/cancel, bounded local xlsx/csv/tsv and hostile inputs')
 }finally{
  await b?.close()
  try{if(backend)await backend.close()}finally{fs.rmSync(fixtureDir,{force:true,recursive:true})}
 }
})().catch(e=>{console.error(e);process.exitCode=1})
