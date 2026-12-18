const A=require('node:assert/strict'),{chromium}=require('playwright'),{resolve}=require('node:path'),{pathToFileURL}=require('node:url')
const app=pathToFileURL(resolve(process.env.INKSTONE_TEST_HTML||'dist/index.html')).href
const fixtureImage='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII='
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH})
 try{
  const c=await browser.newContext({offline:true,viewport:{width:1070,height:730}})
  await c.addInitScript(()=>{
   window.inkWindowFrameAction=async()=>{};window.inkWindowFrameReady=async()=>dispatchEvent(new CustomEvent('ink-window-frame',{detail:{integrated:true,maximized:false}}))
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>window.copied216=s}})
  })
  const p=await c.newPage(),L=s=>p.locator(s),errors=[];p.setDefaultTimeout(8500);p.on('pageerror',e=>errors.push(e.message))
  await p.goto(app);await L('.ProseMirror').waitFor()
  const heading=(text)=>({type:'paragraph',content:[{type:'text',text}]})
  const plain='A_very_long_identifier'.repeat(48)+' 长代码结束'
  const code=[plain,...Array.from({length:55},(_,i)=>'第 '+i+' 行 Inkstone'), '真正的最后一行'].join('\n')
  const opts=(t,maxRows=0)=>({type:'codeBlock',attrs:{language:null,title:'',collapsed:false,wrap:false,maxRows},content:[{type:'text',text:t}]})
  const task=n=>({type:'taskList',content:Array.from({length:n},(_,i)=>({type:'taskItem',attrs:{checked:i===0},content:[heading('回归待办 '+i)]}))})
  const first={title:'带图示例第一篇',folder:'测试',doc:{type:'doc',content:[...Array.from({length:32},(_,i)=>heading('在图片之前 '+i)),
   {type:'image',attrs:{src:fixtureImage,alt:'滚动锚点',width:150}},...Array.from({length:12},(_,i)=>heading('在图片之后 '+i)),task(30)]}}
  // Exercise the app's import, not direct database manipulation.
  await L('#files').setInputFiles({name:'Inkstone-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
   kind:'inkstone-vault',version:1,notes:[first,{title:'代码测试第二篇',folder:'测试',doc:{type:'doc',content:[opts(code),opts('短代码',7)]}}]
  }))})
  await L('#modal form button[type=submit]').click()
  const image=L('.ink-image-frame'),paper=L('#paper')
  await image.waitFor();await L('#tree .note-line').filter({hasText:'代码测试第二篇'}).click()
  await L('#tree .note-line').filter({hasText:'带图示例第一篇'}).click()
  await image.scrollIntoViewIfNeeded()
  // Deliberately leave previous caret near top, scroll to the newly
  // mounted note image, then use the real second click.
  await p.waitForTimeout(240)
  const before=await paper.evaluate(n=>n.scrollTop)
  A.ok(before>400,before)
  await image.click()
  await p.waitForTimeout(230)
  const after=await paper.evaluate(n=>n.scrollTop)
  console.log('image before/after',before,after)
  if(process.env.INK216_IMAGE_ONLY){return}
  A.ok(Math.abs(before-after)<=7,JSON.stringify({before,after}))
  await L('.ink-image.ProseMirror-selectednode').waitFor()
  console.log('PASS reopened note image keeps scroll anchor and selects node')
  await L('#sidebar [data-act=tasks]').click()
  const tasks=L('.task-rows')
  await tasks.waitFor()
  const dims=()=>tasks.evaluate(el=>({h:el.clientHeight,max:el.scrollHeight-el.clientHeight,w:el.clientWidth,bar:getComputedStyle(el,'::-webkit-scrollbar').width}))
  const a=await dims();A.ok(a.max>250,a);A.equal(a.bar,'6px')
  await tasks.hover();await p.mouse.wheel(0,1100);await p.waitForFunction(()=>document.querySelector('.task-rows').scrollTop>0)
  await L('[data-filter="1"]').click()
  const b=await dims();A.equal(b.h,a.h);A.equal(b.w,a.w);A.ok(b.max<=1,b)
  await L('#modal header [data-act=close]').click()
  await L('#tree .note-line').filter({hasText:'代码测试第二篇'}).click()
  const pre=L('.ink-code pre').first(),short=L('.ink-code pre').last()
  await pre.waitFor()
  const height=async(prefix=pre)=>prefix.evaluate(el=>({h:el.clientHeight,y:el.scrollHeight-el.clientHeight,x:el.scrollWidth-el.clientWidth}))
  A.ok((await height()).h>1000)
  const chooseRows=async n=>{
   await pre.locator('code').click({button:'right',position:{x:28,y:16}})
   await L('#editor-menu [data-act=editor-code-height]').click()
   const slider=L('#code-height-rows')
   await slider.fill(String(n));await p.waitForFunction(v=>document.querySelector('#code-height-value').value===v,n?n+' 行':'不限高')
   await L('[data-act=editor-code-apply-height]').click()
  }
  await chooseRows(9)
  const capped=await height()
  A.ok(capped.h>190&&capped.h<245&&capped.y>500&&capped.x>500,JSON.stringify(capped))
  A.ok((await height(short)).y<2&& (await height(short)).h<100)
  await pre.hover();await p.mouse.wheel(0,1700);await p.waitForFunction(()=>document.querySelector('.ink-code pre').scrollTop>450)
  const end=await pre.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollHeight-el.clientHeight-el.scrollTop});A.ok(end<2,end)
  await L('.ink-code-copy').first().click();A.equal(await p.evaluate(()=>window.copied216),code)
  await pre.locator('code').click({button:'right',position:{x:23,y:16}})
  await L('#editor-menu [data-act=editor-code-wrap]').click()
  A.ok((await height()).x<=1)
  await L('#save-state[data-phase=saved]').waitFor({state:'attached'});await p.reload()
  await L('.ink-code[data-capped=true][data-wrap=true]').waitFor()
  A.ok((await height()).y>500)
  await L('.ink-code-toggle').first().click();A.ok(await pre.isHidden())
  await L('.ink-code-copy').first().click();A.equal(await p.evaluate(()=>window.copied216),code)
  await L('.ink-code-toggle').first().click()
  await chooseRows(0);A.ok((await height()).h>1000)
  // Centering is on title text, never a transformed icon or altered scroll slot.
  A.equal(await L('#tabs .tab.selected button:first-child span').evaluate(e=>getComputedStyle(e).textAlign),'center')
  await L('.context-actions .ai-trigger').click();const effort=L('#cp-effort')
  for(const theme of ['light','dark']){
   await p.evaluate(t=>document.documentElement.dataset.theme=t,theme)
   const colors=new Set()
   for(const v of ['','low','medium','high']){
    await effort.click();await L('[data-cp-effort="'+v+'"]').click()
    const tone=v||'default'
    A.equal(await effort.getAttribute('data-effort-tone'),tone)
    colors.add(await effort.evaluate(el=>getComputedStyle(el).color))
    A.equal(await effort.evaluate(el=>getComputedStyle(el).boxShadow),'none')
    A.match(await effort.getAttribute('aria-label'),/思考强度/)
   }
   A.equal(colors.size,4)
  }
  A.deepEqual(errors,[])
  console.log('PASS capped and uncapped per-block code, both scroll axes, wrap, collapse, exact copy, reload; stable task height/6px scroll, centered tabs and four effort colors in both themes')
  await c.close()
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
