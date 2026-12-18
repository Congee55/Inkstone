// Test downloads from the actual bundled app, not a reproduction of the UI.
// Inspect pixels of its PDF with the bundled PDF.js dependency; render the
// exact print document through Chromium's paged print engine.
const assert=require('node:assert/strict')
const {mkdtemp,readFile,writeFile,rm}=require('node:fs/promises')
const {tmpdir}=require('node:os')
const {resolve,join}=require('node:path')
const {pathToFileURL}=require('node:url')
const {build}=require('esbuild')
const {unzipSync,strFromU8}=require('fflate')
const {chromium}=require('playwright')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
const appTitle='导出隔离验证'
const ink=['OUTER-FOLDED-CONTENT','INNER-FOLDED-CONTENT','FOLD-END-CONTENT']
const colors=[[25,192,105],[237,64,175],[30,110,221]]
const colorText=(text,color)=>({type:'text',text,marks:[{type:'textStyle',attrs:{backgroundColor:'rgb('+color.join(', ')+')'}}]})
const text=value=>({type:'text',text:value})
const para=(...content)=>({type:'paragraph',content})
const fold=(title,...content)=>({type:'foldBlock',attrs:{collapsed:true},content:[{type:'foldTitle',content:[text(title)]},...content]})
const inside=(i)=>para(colorText(ink[i],colors[i]),text(' 这一行必须完整呈现在导出文档中。'))
const body={type:'doc',content:[fold('外层折叠',inside(0),
 fold('内层折叠',inside(1),{type:'codeBlock',attrs:{title:'折叠内的代码标题',collapsed:true},content:[text('print("HIDDEN-CODE")')]},
  ...Array.from({length:53},(_,i)=>para(text('第 '+(i+1)+' 段：用合理的换行和分页保留长折叠内的完整正文。')))),inside(2)),para(text('折叠后普通正文'))]}

;(async()=>{
 const dir=await mkdtemp(join(tmpdir(),'inkstone-export-proof-'))
 let browser
 try{
  const bundle=await build({stdin:{contents:`
   import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
   import {WorkerMessageHandler} from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
   globalThis.pdfjsWorker={WorkerMessageHandler};
   globalThis.inspectPdf=async ({bytes,colors})=>{
    const pdf=await getDocument({ data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true,disableFontFace:true }).promise
    const found=colors.map(()=>null),texts=[];
    for(let i=1;i<=pdf.numPages;i++){
      const p=await pdf.getPage(i);texts.push((await p.getTextContent()).items.map(x=>x.str).join(' '));
      const canvas=document.createElement('canvas'),v=p.getViewport({scale:1.0});
      canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);
      const context=canvas.getContext('2d',{willReadFrequently:true});
      await p.render({canvasContext:context,viewport:v}).promise;
      const bitmap=context.getImageData(0,0,canvas.width,canvas.height).data;
      const hits=colors.map(()=>[]);
      for(let k=0;k<bitmap.length;k+=4){
        for(let c=0;c<colors.length;c++)
          if(colors[c].every((v,d)=>Math.abs(v-bitmap[k+d])<=16))hits[c].push((k/4)%canvas.width);
      }
      hits.forEach((xs,c)=>{if(xs.length>200)found[c]={page:i,minX:Math.min(...xs),maxX:Math.max(...xs),count:xs.length};});
      p.cleanup();canvas.width=canvas.height=0;
    }
    const pages=pdf.numPages;await pdf.destroy();return {pages,found,text:texts.join('\\n')};
   }`,resolveDir:resolve(__dirname,'..')},bundle:true,write:false,format:'iife',target:'chrome108',minify:true})
  const inspector=join(dir,'pdf.html')
  await writeFile(inspector,'<!doctype html><meta charset="utf-8"><script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>')
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']})
  const context=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1000,height:720},locale:'zh-CN'})
  const page=await context.newPage(),inspect=await context.newPage()
  await inspect.goto(pathToFileURL(inspector).href)
  const checkPDF=(bytes,palette)=>inspect.evaluate(data=>inspectPdf(data),{bytes:Array.from(bytes),colors:palette})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(12000)
  const saved=()=>page.locator('#save-state[data-phase=saved]').waitFor({state:'attached'})
  await page.addInitScript(()=>{
   // Catch the print-dialog request so the test can obtain the resulting
   // print preview via Chromium CDP, without opening any real printer.
   window.print=()=>{window.__calledPrint=true}
  })
  await page.goto(entry);await saved()
  await page.evaluate(({body,title})=>new Promise((ok,fail)=>{
   const r=indexedDB.open('inkstone.notes.2.web')
   r.onerror=()=>fail(r.error)
   r.onsuccess=()=>{
    const db=r.result,t=db.transaction(['notes','state'],'readwrite'),notes=t.objectStore('notes'),meta=t.objectStore('state').get('vault')
    meta.onsuccess=()=>{const read=notes.get(meta.result.current);read.onsuccess=()=>notes.put({...read.result,title,doc:body,versions:[]})}
    t.oncomplete=()=>{db.close();ok()};t.onabort=()=>fail(t.error)
   }
  }),{body,title:appTitle})
  await page.reload();await saved()
  const folds=page.locator('#editor .fold-block[data-collapsed=true]')
  assert.equal(await folds.count(),2)
  const menu=async action=>{
   await page.locator('.context-actions [data-act=more]').click()
   await page.locator('#popup [data-act=export-formats]').hover()
   await page.locator('#library-submenu [data-act='+action+']').click()
  }
  await page.evaluate(()=>{
   const metrics=()=>{
    const paper=document.querySelector('#paper'),app=document.querySelector('#app'),toolbar=document.querySelector('#toolbar')
    return [paper.clientWidth,paper.clientHeight,paper.scrollHeight,paper.scrollTop,app.scrollWidth,app.scrollHeight,toolbar.getBoundingClientRect().top]
   }
   window.__before=metrics();window.__changed=[];window.__leakedSheet=false
   new MutationObserver(records=>{
    if(records.some(r=>Array.from(r.addedNodes).some(n=>n.matches?.('.inkstone-export-sheet')||n.querySelector?.('.inkstone-export-sheet'))))
     window.__leakedSheet=true
    const current=metrics()
    if(current.some((n,i)=>n!==window.__before[i]))window.__changed.push(current)
   }).observe(document.body,{childList:true,subtree:true})
  })
  const out={}
  for(const [format,action] of [['html','export-html'],['docx','export-docx'],['md','export'],['pdf','export-pdf']]){
   const [downloaded]=await Promise.all([page.waitForEvent('download',{timeout:60000}),menu(action)])
   assert.equal(downloaded.suggestedFilename(),appTitle+'.'+format)
   out[format]=await readFile(await downloaded.path())
   assert.equal(await folds.count(),2)
   assert.equal(await page.locator('#modal').evaluate(e=>e.open),false,'file exports must dismiss their menu immediately')
  }
  for(const key of [...ink,'HIDDEN-CODE']){
   assert.ok(out.html.toString().includes(key),'HTML omitted '+key)
   assert.ok(out.md.toString().includes(key)||key==='HIDDEN-CODE'&&out.md.toString().includes('HIDDEN\\-CODE'),'Markdown omitted '+key)
  }
  assert.equal((out.html.toString().match(/<details class="export-fold">/g)||[]).length,2)
  assert.equal((out.md.toString().match(/<details data-collapsed="true">/g)||[]).length,2)
  const word=strFromU8(unzipSync(out.docx)['word/document.xml'])
  for(const part of [...ink,'HIDDEN-CODE','折叠内的代码标题'])assert.ok(word.includes(part),'DOCX omitted '+part)
  const pdf=await checkPDF(out.pdf,colors)
  assert.ok(pdf.pages>=2,'long nested fold should span pages')
  assert.ok(pdf.found.every(Boolean),'actual PDF render lost content: '+JSON.stringify(pdf.found))
  assert.ok(pdf.found[1].minX>pdf.found[0].minX,'nested fold should remain visually indented')
  assert.ok(pdf.found[2].page>pdf.found[0].page,'footer of fold should appear on a further page')
  const metrics=await page.evaluate(()=>({leak:window.__leakedSheet,changes:window.__changed}))
  assert.equal(metrics.leak,false,'PDF must not mount a render tree inside the application document')
  assert.deepEqual(metrics.changes,[],'exports changed live workbench geometry or scroll')
  assert.equal(await page.locator('iframe[data-ink-export-frame=pdf]').count(),0)
  console.log('PASS actual HTML, DOCX, Markdown, '+pdf.pages+'-page PDF; nested/closed fold content survives, three PDF pixel markers verified, live UI untouched')
  await menu('print')
  await page.waitForFunction(()=>window.__calledPrint)
  const printSheet=page.locator('#inkstone-print-sheet')
  const printMarkup=await printSheet.innerHTML()
  assert.equal(await printSheet.isVisible(),false,'printing must never show a duplicate note on screen')
  assert.doesNotMatch(printMarkup,/id="app"|class="ProseMirror"|<details|<summary/)
  assert.match(printMarkup,/折叠内的代码标题/)
  const printPDF=await page.pdf({preferCSSPageSize:true,printBackground:true})
  const printed=await checkPDF(printPDF,colors)
  for(const part of [...ink,'HIDDEN-CODE'])assert.ok(printed.text.includes(part),'chromium print omitted '+part)
  assert.ok(printed.pages>=2)
  await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')))
  assert.equal(await printSheet.count(),0,'afterprint should release the snapshot')
  assert.doesNotMatch(printed.text,/本地笔记库|反向链接|打印 \/ 另存为 PDF/,'print must omit the live workbench chrome')
  assert.equal(await folds.count(),2)
  assert.deepEqual(errors,[])
  console.log('PASS real Chromium paged print layout, '+printed.pages+' pages, searchable text and print snapshot cleanup; native Windows print dialog not exercised')
 }finally{
  await browser?.close()
  await rm(dir,{recursive:true,force:true})
 }
})().catch(e=>{console.error(e);process.exitCode=1})
