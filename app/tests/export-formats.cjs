/* npm ci; optionally set CHROMIUM_PATH, EXPORT_TEST_DIR */
const assert=require('node:assert/strict')
const {mkdtemp,writeFile,mkdir,readFile,rm}=require('node:fs/promises')
const {tmpdir}=require('node:os')
const {resolve,join}=require('node:path')
const {pathToFileURL}=require('node:url')
const {createHash}=require('node:crypto')
const {build}=require('esbuild')
const {chromium}=require('playwright')
const JSZip=require('jszip')

async function run(){
  const temp=await mkdtemp(join(tmpdir(),'inkstone-export-'))
  let browser
  try{
    const bundle=await build({stdin:{contents:"import {exportFormatted} from './src/export-formats.js'; window.exportFormatted=exportFormatted",resolveDir:resolve(__dirname,'..')},bundle:true,format:'iife',target:'chrome108',minify:true,write:false})
    const js=bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')
    const hash=createHash('sha256').update(js).digest('base64')
    const file=join(temp,'test.html')
    await writeFile(file,`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'"></head><body><script>${js}</script></body></html>`)
    const executablePath=process.env.CHROMIUM_PATH
    browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage']})
    const context=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1440,height:900}})
    const page=await context.newPage()
    const messages=[]
    const errors=[]
    page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')messages.push(m.text())})
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(pathToFileURL(file).href)
    const output=process.env.EXPORT_TEST_DIR||temp
    await mkdir(output,{recursive:true})
    for(const type of ['html','docx','pdf']){
      const pending=page.waitForEvent('download',{timeout:120000})
      await page.evaluate(async (type)=>{
        const c=document.createElement('canvas')
        c.width=140;c.height=90
        const x=c.getContext('2d')
        x.fillStyle='#007788';x.fillRect(0,0,70,90)
        x.fillStyle='#ec951e';x.fillRect(70,0,70,90)
        const image=c.toDataURL('image/png')
        const long=Array.from({length:39},(_,i)=>`<p>第 ${String(i+1).padStart(2,'0')} 段：这里只填使用测试文本。砚记每一页保持中文清晰可读；同一篇笔记可保留图片、表格、字体颜色和背景样式。重复加入数据，以确保分页不是假通过。</p>`).join('')
        const html=`<h6>六级小标题</h6><p><strong>砚记正文</strong>，<span style="font-size:26px;color:#a00000;background-color:#ffe891">字色字号底色</span>，<a href="https://example.com/">外部链接</a>。</p>
<blockquote><p>这是一段引用。</p></blockquote>
<section data-fold data-collapsed="true"><div data-fold-title>折叠段</div><p>隐藏正文也应进入 PDF 和 Word。</p></section>
<pre data-code-title="代码标题"><code>第一行\n第二行</code></pre>
<table><tbody><tr><th><p>表头甲</p></th><th><p>表头乙</p></th></tr><tr><td><p>一个值</p></td><td><p>另一个值</p></td></tr></tbody></table>
<figure><img src="${image}" width="160" data-image-crop="0.5,0,0.5,1" alt="裁剪图片"></figure>
<ol start="2"><li><p>列表条目</p></li></ol><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><div><p>已做事项</p></div></li></ul>
<script>window.shouldNeverExecute=true<\/script><a href="javascript:alert(1)" onclick="alert(1)">净化测试</a>${long}`
        await window.exportFormatted(type,{title:'导出中文验收',tags:['导出','本地']},html)
      },type).catch(async(e)=>{pending.catch(()=>{});throw new Error(String(e)+'; browser: '+messages.join('\n'))})
      const dl=await pending
      assert.equal(dl.suggestedFilename(),'导出中文验收.'+type)
      const path=join(output,'sample.'+type)
      await dl.saveAs(path)
      const bytes=await readFile(path)
      if(type==='docx'){
        assert.equal(bytes.subarray(0,2).toString(),'PK')
        const zip=await JSZip.loadAsync(bytes,{checkCRC32:true})
        const documentXml=await zip.file('word/document.xml').async('string')
        const rels=await zip.file('word/_rels/document.xml.rels').async('string')
        for(const text of ['砚记正文','隐藏正文','代码标题','Heading6','<w:tbl>','w:color w:val="A00000"','w:fill="FFE891"'])assert.ok(documentXml.includes(text),text)
        assert.match(rels,/example\.com/)
        assert.ok(Object.keys(zip.files).some(n=>n.startsWith('word/media/')&&n.endsWith('.png')))
      }
      if(type==='pdf'){
        assert.equal(bytes.subarray(0,5).toString(),'%PDF-')
        const count=Number(/\/Type \/Pages \/Count (\d+)/.exec(bytes.toString('latin1'))?.[1])
        assert.ok(count>=2,'Long note must span pages')
        console.log(type,bytes.length,'bytes,',count,'pages')
      }else console.log(type,bytes.length,'bytes')
      if(type==='html'){
        const html=bytes.toString()
        assert.match(html,/<h6>六级小标题<\/h6>/)
        assert.match(html,/<summary>折叠段<\/summary>/)
        assert.match(html,/代码标题/)
        assert.match(html,/data:image\/png;base64/)
        assert.doesNotMatch(html,/window\.shouldNeverExecute|javascript:alert|onclick=/)
        assert.doesNotMatch(html,/img[^>]*data-image-crop=/)
      }
    }
    assert.deepEqual(errors,[])
    console.log('PASS: offline Chrome generates all three files from Chinese content; checks title, markup, security, crop, multipage PDF.')
    return messages
  }finally{if(browser)await browser.close();await rm(temp,{recursive:true,force:true})}
}
run().then(messages=>{if(messages.length)console.log('Browser messages:',messages)}).catch(e=>{console.error(e);process.exitCode=1})
