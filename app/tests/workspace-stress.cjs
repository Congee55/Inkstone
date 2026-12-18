// Exercise only the actual offline renderer, no injected styles.
const {chromium}=require('playwright')
const {resolve}=require('node:path')
const {pathToFileURL}=require('node:url')
const assert=require('node:assert/strict')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
;(async()=>{
const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH})
try{
const p=await b.newPage({viewport:{width:1440,height:900},offline:true,locale:'zh-CN'})
const errors=[],issues=[],L=s=>p.locator(s),act=a=>L('[data-act='+a+']:visible').first().click()
p.on('pageerror',e=>errors.push(String(e)))
p.setDefaultTimeout(6000)
await p.goto(entry);await L('.ProseMirror').waitFor()
await act('new')
await L('#title').fill('窄窗缩放大图与表格兼容性'.repeat(8))
await L('#title').press('Enter');await p.waitForTimeout(280)
const image=await p.evaluate(()=>{const c=document.createElement('canvas'); c.width=4096;c.height=2160;const ctx=c.getContext('2d');ctx.fillStyle='#8EC7D8';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#0C3344';ctx.font='100px Arial';ctx.fillText('Large image / 4096 x 2160',80,350);return c.toDataURL().split(',')[1]})
await L('#picture').setInputFiles({name:'synthetic-4096.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
await L('.ProseMirror img').waitFor()
await p.waitForFunction(()=>document.querySelector('.ProseMirror img').naturalWidth===4096)
await p.keyboard.press('Control+End');await p.keyboard.press('Enter')
await L('#toolbar [data-act="table"]').click()
await L('#table-cols').fill('12');await L('#table-rows').fill('16')
await L('.table-create').click()
await L('.ProseMirror table').waitFor()
assert.equal(await L('.ProseMirror table tr').count(),16)
assert.equal(await L('.ProseMirror table tr:first-child > :is(td,th)').count(),12)
const inspect=async label=>{
 await p.waitForTimeout(85)
 const result=await p.evaluate(()=>{
 const $=s=>document.querySelector(s)
 const issues=[]
 for(const s of ['html','#app','main','#workspace','#paper','#toolbar .tools-scroll','#status-bar','.context-actions']){
 const el=$(s),r=el.getBoundingClientRect()
 if(el.scrollWidth>el.clientWidth+1||r.right>innerWidth+1||r.left< -1)issues.push([s,el.clientWidth,el.scrollWidth,r.x,r.right])
 }
 const p=$('#paper').getBoundingClientRect(),a=$('.ProseMirror img').getBoundingClientRect()
 if(a.left<p.left||a.right>p.right)issues.push(['image',a.width,p.width])
 return issues
 })
 if(result.length)issues.push({label,result})
}
for(const z of [100,180,70]){
 await p.evaluate(z=>{let x=parseInt(document.querySelector('#display').innerText);for(let i=0;i<12&&x!==z;i++){document.querySelector(x<z?'[data-act=zoom-in]':'[data-act=zoom-out]').click();x=parseInt(document.querySelector('#display').innerText)}},z)
 assert.equal(await L('#display').innerText(),z+'%')
 for(const w of [1920,1440,1366,1100,960,900,860,740,691,660,590,400,350]){
 await p.setViewportSize({width:w,height:740});await inspect(['normal',z,w])
 }
 await p.setViewportSize({width:1366,height:740})
 await L('.ai-trigger').click()
 for(const w of [1366,1250,1024,1000,999,900,860,740,720,701]){
 await p.setViewportSize({width:w,height:740});await inspect(['ai',z,w])
 }
 await L('.ai-trigger').click()
 await p.setViewportSize({width:1366,height:740})
}
assert.deepEqual(errors,[])
assert.deepEqual(issues,[])
console.log('PASS 69 layout checks: 4096x2160 image, 16x12 table, long title, 350–1920 widths, AI open / closed, 70% / 100% / 180% reading zoom')
}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
