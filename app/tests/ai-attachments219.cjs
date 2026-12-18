const {build}=require('esbuild')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const bundle=await build({stdin:{contents:"export {readAIFile} from './src/ai-attachments219.js';export {zipSync} from 'fflate'",resolveDir:process.cwd()},globalName:'fixture',bundle:true,format:'iife',write:false})
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']})
 try{
  const page=await browser.newPage({offline:true}),requests=[],errors=[]
  page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())})
  page.on('pageerror',e=>errors.push(e.message))
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  const checks=await page.evaluate(async()=>{
   const {readAIFile,zipSync}=fixture
   const f=(body,name,type='')=>new File([body],name,{type})
   const bad=async(file,signal)=>{try{await readAIFile(file,signal);return ''}catch(e){return e.message}}
   const base=await readAIFile(f('你好，文档','正文.md'))
   const html=await readAIFile(f('<link rel="stylesheet" href="https://no.test"><script>throw Error(123)</script><h1>静态</h1><div>正文 <a href="https://no.test/anchor">链接字</a><img src="https://no.test/img"><iframe src="https://no.test/frame">不展示</iframe></div>','文档.html'))
   const xml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>合成 Word 正文</w:t></w:r></w:p></w:body></w:document>'
   const encode=s=>new TextEncoder().encode(s)
   const docx=await readAIFile(f(zipSync({'word/document.xml':encode(xml),'word/_rels/document.xml.rels':encode('<file u="https://no.test/docx"/>')}),'合成.docx'))
   function pdf(text){
    const stream='BT /F1 12 Tf 50 700 Td ('+text+') Tj ET'
    const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream']
    let data='%PDF-1.4\n';const positions=[]
    for(const [i,object] of objects.entries()){positions.push(data.length);data+=(i+1)+' 0 obj\n'+object+'\nendobj\n'}
    const xref=data.length
    data+='xref\n0 6\n0000000000 65535 f \n'+positions.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+xref+'\n%%EOF'
    return f(data,'构造.pdf','application/pdf')
   }
   const pd=await readAIFile(pdf('Fixture PDF extract'))
   const c=document.createElement('canvas')
   c.width=18;c.height=9
   const ctx=c.getContext('2d');ctx.fillStyle='#c352ff';ctx.fillRect(0,0,18,9)
   const blob=type=>new Promise(resolve=>c.toBlob(resolve,type))
   const pictures=[]
   for(const [ext,mime] of [['png','image/png'],['jpeg','image/jpeg'],['webp','image/webp']]){
    const raw=await blob(mime)
    const out=await readAIFile(f(raw,'合成.'+ext,mime))
    pictures.push([out.kind,out.dataURL.slice(0,23)])
   }
   const forged=await bad(f('not-png','假.png','image/png'))
   const mime=await bad(f(await blob('image/png'),'假.png','image/jpeg'))
   const oversizePNG=new Uint8Array(await (await blob('image/png')).arrayBuffer())
   new DataView(oversizePNG.buffer).setUint32(16,50000)
   const size=await bad(f(oversizePNG,'过宽.png','image/png'))
   const utf=await bad(f(new Uint8Array([0xc0,0x80]),'坏.txt'))
   const cap=await bad(f('值'.repeat(12501),'长.txt'))
   const old=await bad(f('not-doc','旧.doc'))
   const scan=await bad(pdf(''))
   const stopped=new AbortController();stopped.abort()
   const cancel=await bad(f('取消','小.txt'),stopped.signal)
   return {base,html,docx,pd,pictures,forged,mime,size,utf,cap,old,scan,cancel}
  })
  assert.equal(checks.base.text,'你好，文档')
  assert.equal(checks.html.text,'静态\n正文 链接字')
  assert.equal(checks.docx.text,'合成 Word 正文')
  assert.equal(checks.pd.text,'Fixture PDF extract')
  assert.deepEqual(checks.pictures,Array(3).fill(['image','data:image/jpeg;base64,']))
  for(const k of ['forged','mime','size','utf','cap','old','scan','cancel'])assert.ok(checks[k],k)
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[])
  console.log('PASS offline attachments: UTF-8 HTML DOCX PDF PNG JPEG WebP, format/dimension/size/cancel rejection and no outbound resource requests')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
