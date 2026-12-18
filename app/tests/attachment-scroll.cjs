// Run after npm run build. Exercises both actual editor attachment surfaces and
// verifies the offline CSP. All samples are created in memory by the test.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {zipSync,strToU8}=require('fflate')
const {pathToFileURL}=require('node:url'),path=require('node:path')
const entry=pathToFileURL(path.resolve(process.env.INKSTONE_ENTRY||'dist/index.html')).href
const xmlZip=parts=>Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,strToU8(v)]))))
const html='<!doctype html><html><head><title>ignored</title><link rel="stylesheet" href="https://invalid.example/style"></head><body onload="window.bad=true"><h1>静态网页</h1><p>预览正文 &amp; 示例</p><a href="https://invalid.example">外链文本</a><img alt="示意图" src="https://invalid.example/img" onerror="window.bad=true"><iframe src="https://invalid.example/frame"></iframe><script>window.bad=true</script></body></html>'
const book=xmlZip({
 'xl/workbook.xml':'<workbook xmlns:r="urn:rel"><sheets><sheet name="封面" r:id="r3"/><sheet name="费用" r:id="r1"/><sheet name="秘密" r:id="r2" state="hidden"/></sheets></workbook>',
 'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="r1" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/><Relationship Id="r3" Target="worksheets/sheet3.xml"/></Relationships>',
 'xl/sharedStrings.xml':'<sst><si><t>车费</t></si></sst>',
 'xl/worksheets/sheet3.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>差旅费用</t></is></c></row></sheetData></worksheet>',
 'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="4"><c r="A4" t="s"><v>0</v></c><c r="C4"><f>21*2</f><v>42</v></c></row></sheetData></worksheet>',
 'xl/worksheets/sheet2.xml':'<worksheet><sheetData><row><c t="inlineStr"><is><t>隐藏值</t></is></c></row></sheetData></worksheet>'
})
const deck=xmlZip(Object.fromEntries(Array.from({length:12},(_,i)=>['ppt/slides/slide'+(i+1)+'.xml',
 '<p:sld xmlns:p="urn:slide" xmlns:a="urn:text"><a:p><a:r><a:t>幻灯片标题 '+(i+1)+'</a:t></a:r></a:p><a:p><a:r><a:t>这是一段正文</a:t></a:r></a:p></p:sld>'])))
const odxml=body=>xmlZip({'content.xml':'<o:document xmlns:o="urn:office" xmlns:t="urn:txt" xmlns:d="urn:draw" xmlns:table="urn:tbl"><o:body>'+body+'</o:body></o:document>'})
const wav=Buffer.alloc(844,128)
wav.write('RIFF');wav.writeUInt32LE(836,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34)
wav.write('data',36);wav.writeUInt32LE(800,40)

;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const pdfPage=await b.newPage()
  await pdfPage.setContent('<style>@page{size:520px 740px;margin:20px;}section+section{break-before:page}</style>'+
   Array.from({length:12},(_,i)=>'<section><h1>Page '+(i+1)+'</h1><div style="height:150px;background:#4575cd">Continuous scroll</div></section>').join(''))
  const pdf=await pdfPage.pdf({preferCSSPageSize:true,printBackground:true})
  await pdfPage.close()
  const p=await b.newPage({viewport:{width:1440,height:900},offline:true})
  const errors=[],remote=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(/^https?:/i.test(r.url()))remote.push(r.url())})
  p.setDefaultTimeout(8000)
  await p.goto(entry)
  await p.evaluate(()=>{window.policyErrors=[];document.addEventListener('securitypolicyviolation',e=>window.policyErrors.push(e.violatedDirective))})
  const editor=p.locator('#editor .ProseMirror');await editor.waitFor()
  await p.locator('#sidebar [data-act=new]').click()
  await p.locator('#title').fill('附件连续预览')
  await editor.click()
  async function insert(files){
   const choose=p.waitForEvent('filechooser')
   await p.locator('#toolbar [data-act=attachment]').click()
   await (await choose).setFiles(files.map(([name,buffer])=>({name,mimeType:'application/octet-stream',buffer:Buffer.from(buffer)})))
   await card(files[files.length-1][0]).waitFor()
  }
  const card=name=>editor.locator('.attachment-card').filter({has: p.locator('.att-info strong',{hasText:name})})
  const open=async name=>{
   const c=card(name);await c.getByRole('button',{name:'展开预览',exact:true}).click()
   const pane=c.locator('.att-preview')
   await pane.waitFor()
   await pane.getByText('正在读取预览…').waitFor({state:'hidden'})
   return pane
  }
  const big=async name=>{
   await card(name).getByRole('button',{name:'打开大预览',exact:true}).click()
   const pane=p.locator('#modal .att-full-preview');await pane.waitFor()
   // As in open(), wait for the on-demand asset read; opening the dialog is synchronous.
   await pane.getByText('正在读取预览…').waitFor({state:'hidden'})
   return pane
  }
  const closeBig=async()=>{await p.keyboard.press('Escape');await p.locator('#modal').waitFor({state:'hidden'})}
  await insert([['连续.pdf',pdf],['静态.html',html],['表格.xlsx',book],['课件.pptx',deck],['播放.wav',wav],
    ['列名.csv','姓名,地点,说明\r\n张三,"上海,浦东","第一行\n第二行"\r\n李四,杭州,"引号""测试"'],
    ['文本.tsv','名称\t单价\r\n牛奶\t7'],['代码.py','print("<img src=https://invalid.example/>")'],
    ['无效.xlsx',xmlZip({'xl/worksheets/sheet1.xml':'<!DOCTYPE x><worksheet><sheetData/></worksheet>'})]])
  async function pdfCheck(pane){
   await pane.locator('[data-page="1"] canvas').waitFor()
   assert.equal(await pane.locator('.att-pdf-page').count(),12)
   assert.equal(await pane.locator('button').count(),0)
   assert.ok(await pane.evaluate(e=>e.scrollHeight>e.clientHeight*4))
   await pane.evaluate(e=>{e.scrollTop=e.scrollHeight})
   const last=pane.locator('[data-page="12"] canvas')
   await last.waitFor()
   assert.ok(await last.evaluate(c=>c.getContext('2d').getImageData(c.width/2,c.height*.2,1,1).data[0]<180))
   assert.ok(await pane.locator('.att-pdf-canvas').count()<=6)
   assert.equal(await pane.locator('[data-page="1"] canvas').count(),0)
   await pane.evaluate(e=>{e.scrollTop=0})
   await pane.locator('[data-page="1"] canvas').waitFor()
   await pane.hover()
   await p.mouse.wheel(0,1200)
   await p.waitForFunction(e=>e.scrollTop>0,await pane.elementHandle())
   await pane.locator('[data-page="2"] canvas').waitFor()
   assert.ok(await pane.evaluate(e=>e.scrollTop>0))
  }
  await pdfCheck(await open('连续.pdf'))
  await pdfCheck(await big('连续.pdf'))
  await closeBig()
  await card('连续.pdf').getByRole('button',{name:'收起预览'}).click()
  assert.equal(await card('连续.pdf').locator('canvas').count(),0)
  console.log('PASS 12-page PDF: inline + modal wheel and jumps, rendered last page, recycled offscreen canvases, no pagination controls')
  for(const pane of [await open('静态.html')]){
   await pane.getByText('静态网页',{exact:true}).waitFor()
   assert.match(await pane.innerText(),/预览正文 & 示例/)
   assert.equal(await pane.locator('a,img,iframe,link,script,style,object').count(),0)
   await pane.getByRole('button',{name:'查看源码'}).click()
   assert.equal(await pane.locator('pre').textContent(),html)
   await pane.getByRole('button',{name:'查看正文'}).click()
   await pane.locator('h1').waitFor()
  }
  const fullHTML=await big('静态.html')
  assert.equal(await fullHTML.locator('h1').textContent(),'静态网页')
  await closeBig()
  assert.equal(await p.evaluate(()=>window.bad),undefined)
  const x=await open('表格.xlsx')
  assert.deepEqual(await x.locator('.att-section-title').allTextContents(),['封面','费用'])
  assert.deepEqual(await x.locator('tbody td').allTextContents(),['差旅费用','车费','','42'])
  assert.doesNotMatch(await x.innerText(),/隐藏值|21\*2/)
  const csv=await open('列名.csv')
  assert.deepEqual(await csv.locator('tbody tr').nth(1).locator('td').allTextContents(),['张三','上海,浦东','第一行\n第二行'])
  assert.equal(await csv.locator('tbody td').last().textContent(),'引号"测试')
  assert.equal(await (await open('文本.tsv')).locator('tbody td').last().textContent(),'7')
  assert.equal(await (await open('代码.py')).locator('pre').innerText(),'print("<img src=https://invalid.example/>")')
  assert.match(await (await open('无效.xlsx')).innerText(),/预览失败/)
  const slides=await open('课件.pptx')
  assert.equal(await slides.locator('.att-slide').count(),12)
  assert.equal(await slides.locator('.att-slide h3').last().textContent(),'幻灯片标题 12')
  assert.ok(await slides.evaluate(e=>e.scrollHeight>e.clientHeight*2))
  const bigSlides=await big('课件.pptx')
  assert.equal(await bigSlides.locator('.att-slide').count(),12)
  assert.ok(await bigSlides.evaluate(e=>e.scrollHeight>e.clientHeight))
  await closeBig()
  const audio=(await open('播放.wav')).locator('audio')
  await audio.evaluate(e=>new Promise((ok,no)=>{if(e.readyState>0)return ok();e.onloadedmetadata=ok;e.onerror=()=>no(Error('WAV metadata did not load'))}))
  assert.ok(await audio.evaluate(e=>e.paused&&e.controls&&!e.autoplay&&e.src.startsWith('blob:')&&e.duration>0))
  console.log('PASS inert HTML + source, ordered visible XLSX, CSV quotes and multiline values, TSV, Python, PPTX scroll, WAV controls, invalid XML denial')
  await insert([
   ['文字.odt',odxml('<o:text><t:h>文档标题</t:h><t:p>文档内容</t:p></o:text>')],
   ['演示.odp',odxml('<o:presentation><d:page><t:p>演示内容</t:p></d:page></o:presentation>')],
   ['数据.ods',odxml('<o:spreadsheet><table:table table:name="表一"><table:table-row><table:table-cell><t:p>工作表内容</t:p></table:table-cell></table:table-row></table:table></o:spreadsheet>')],
   ['中文.ini',Buffer.from([255,254,...Buffer.from('中文设置','utf16le')])],
   ['未知.bin',Buffer.from([0,1,2,3])],
   ['伪装.jpg','<svg onload="window.bad=true" />']
  ])
  assert.match(await (await open('文字.odt')).innerText(),/文档内容/)
  assert.match(await (await open('演示.odp')).innerText(),/演示内容/)
  assert.match(await (await open('数据.ods')).innerText(),/工作表内容/)
  assert.match(await (await open('中文.ini')).innerText(),/中文设置/)
  await card('中文.ini').getByRole('button',{name:'更多附件操作'}).click()
  assert.ok(await card('中文.ini').getByRole('button',{name:'编辑文本附件'}).isHidden())
  assert.match(await (await open('未知.bin')).innerText(),/可下载原件/)
  assert.match(await (await open('伪装.jpg')).innerText(),/扩展名不符/)
  assert.deepEqual(errors,[])
  assert.deepEqual(remote,[])
  assert.deepEqual(await p.evaluate(()=>window.policyErrors),[])
  console.log('PASS ODT, ODS, ODP, UTF-16 read-only, unsupported and mislabeled files; no network, CSP, or JS errors')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
