const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {build}=require('esbuild')
const {zipSync,strToU8}=require('fflate')
const fs=require('fs')
;(async()=>{
 const project=require('node:path').resolve(__dirname,'..')
 const bundle=await build({stdin:{contents:`
  import {Editor} from '@tiptap/core'
  import StarterKit from '@tiptap/starter-kit'
  import {Attachment,attachFiles} from './src/attachment.js'
  let ed=new Editor({element:document.querySelector('#e'),extensions:[StarterKit,Attachment], content:'<p>测试</p>'})
  document.querySelector('#up').onchange=e=>attachFiles(ed,[...e.target.files])
  window.doc=()=>ed.getJSON()
 `,resolveDir:project},write:false,bundle:true,format:'iife',logLevel:'error'})
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium',args:['--no-sandbox']})
 try{
  const p=await browser.newPage({acceptDownloads:true})
  const pdfPage=await browser.newPage()
  await pdfPage.setContent('<h1>Basic PDF page</h1>')
  const pdf=await pdfPage.pdf();await pdfPage.close()
  await p.setContent('<style>'+fs.readFileSync(project+'/src/attachment.css','utf8')+'</style><div id="e"></div><input id="up" type="file" multiple><dialog id="modal"></dialog><div id="popup" hidden></div><div id="toast"></div>')
  await p.addScriptTag({content:bundle.outputFiles[0].text})
  const docx=zipSync({'word/document.xml':strToU8('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>DOCX 中文</w:t></w:r></w:p></w:body></w:document>')})
  const files=[['附件.docx',docx],['附件.pdf',pdf],['附件.txt',Buffer.from('UTF-8 中文')]]
  await p.locator('#up').setInputFiles(files.map(([name,buffer])=>({name,buffer:Buffer.from(buffer),mimeType:'application/octet-stream'})))
  const cards=p.locator('.attachment-card');await cards.nth(2).waitFor()
  for(const name of ['附件.docx','附件.pdf','附件.txt']){
   const card=cards.filter({hasText:name})
   await card.getByRole('button',{name:'展开预览'}).click()
  }
  await p.getByText('DOCX 中文',{exact:true}).waitFor()
  await p.getByText('UTF-8 中文',{exact:true}).waitFor()
  await p.locator('.att-pdf-canvas').waitFor()
  await p.waitForFunction(()=>Array.from(document.querySelector('.att-pdf-canvas').getContext('2d').getImageData(0,0,250,150).data).some((x,i)=>i%4!==3&&x<210))
  const card=cards.filter({hasText:'附件.txt'})
  await card.getByRole('button',{name:'更多附件操作'}).click()
  await card.getByRole('button',{name:'编辑文本附件'}).click()
  await p.locator('textarea').fill('已编辑')
  await p.getByRole('button',{name:'保存',exact:true}).click()
  await p.getByText('已编辑',{exact:true}).waitFor()
  const wait=p.waitForEvent('download')
  await card.getByRole('button',{name:'下载附件'}).click()
  const dl=await wait
  assert.equal(fs.readFileSync(await dl.path(),'utf8'),'已编辑')
  const doc=await p.evaluate(()=>window.doc())
  assert.equal(doc.content.filter(n=>n.type==='attachment').length,3)
  console.log('PASS attachment DOCX and PDF canvas, preview, text edit and actual download from browser')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
