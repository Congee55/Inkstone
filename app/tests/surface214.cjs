const assert=require('node:assert/strict'),{chromium}=require('playwright'),{resolve}=require('node:path'),{pathToFileURL}=require('node:url')
;(async()=>{
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
const ctx=await browser.newContext({offline:true,viewport:{width:1140,height:720}})
await ctx.addInitScript(()=>{window.inkWindowFrameAction=async()=>{};window.inkWindowFrameReady=async()=>dispatchEvent(new CustomEvent('ink-window-frame',{detail:{integrated:true,maximized:false}}))})
const p=await ctx.newPage();const L=s=>p.locator(s),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(5500)
try{
 await p.goto(pathToFileURL(resolve('dist/index.html')).href);await L('#save-state[data-phase=saved]').waitFor({state:'attached'})
 for(let i=0;i<12;i++){await L('#tabs-line>[data-act=new]').click();await L('#title').fill('窗口笔记 '+i);await L('#title').press('Enter')}
 await L('[data-tab-scroll="-1"]:not([hidden]):enabled').waitFor()
 const orig=await L('.tab.selected [data-id]').first().getAttribute('data-id')
 let x=await L('#tabs').evaluate(n=>n.scrollLeft);await L('[data-tab-scroll="-1"]').click();await p.waitForFunction(n=>document.querySelector('#tabs').scrollLeft<n,x)
 assert.equal(await L('.tab.selected [data-id]').first().getAttribute('data-id'),orig)
 const rail=L('#tabs'),oldX=await rail.evaluate(n=>n.scrollLeft)
 await rail.hover();await p.mouse.wheel(0,42);await p.waitForFunction(n=>document.querySelector('#tabs').scrollLeft>n,oldX)
 assert.equal(await L('.tab.selected [data-id]').first().getAttribute('data-id'),orig)
 await L('#tabs [data-act=open]').last().focus();await p.keyboard.press('Home');assert.equal(await L('#tabs [data-act=open]').first().evaluate(n=>n===document.activeElement),true)
 await p.keyboard.press('Enter');await p.waitForFunction(()=>document.querySelector('#tabs').scrollLeft<12)
 assert.equal(await p.evaluate(()=>window.scrollX),0)
 const br=el=>getComputedStyle(el).borderRadius;const close=L('#tabs .tab .icon-btn').first()
 const before=await close.evaluate(br);await close.hover();assert.equal(await close.evaluate(br),before)
 await L('.ai-trigger').click();await L('[data-cp-tab=agent]').click()
 const rgb=s=>s.match(/[\d.]+/g).map(Number)
 const luminance=s=>{
  const unit=s.startsWith('color(srgb')?1:255
  const v=rgb(s).slice(0,3).map(c=>{const x=c/unit;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4})
  return v[0]*.2126+v[1]*.7152+v[2]*.0722
 }
 for(const theme of ['light','dark']){
 await p.evaluate(t=>document.documentElement.dataset.theme=t,theme)
 const seen=new Set()
 for(const policy of ['readonly','confirm','auto','trust']){
 await L('#cp-access').click();await L('[data-cp-permission='+policy+']').click();await L('#cp-access').click()
 const cur=L('[data-cp-permission='+policy+'][aria-pressed=true]')
 const css=await cur.evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor,getComputedStyle(el,'::after').content]);seen.add(css[0])
 const lum=[luminance(css[0]),luminance(css[1])].sort((a,b)=>b-a)
 assert.ok((lum[0]+.05)/(lum[1]+.05)>=4.5,theme+':'+policy+' '+css.join(' '))
 assert.equal(css[2],'none');assert.equal(await cur.evaluate(el=>getComputedStyle(el).borderLeftWidth),'0px');if(policy==='trust'){const [r,g,b]=rgb(css[0]);assert.ok(r>g&&g>b,css)}
 if(process.env.INK_QA&&policy==='trust')await p.screenshot({path:resolve(process.env.INK_QA,'permission-'+theme+'.png')})
 await p.keyboard.press('Escape')
 }assert.equal(seen.size,4)
 }
 await L('#cp-effort').click();let rows=await L('[data-cp-effort]').all();for(const r of rows){assert.equal(await r.locator('small').count(),0)}
 await L('[data-cp-effort=high]').click();assert.equal(await L('#cp-effort').getAttribute('data-value'),'high')
 for(const w of [1301,1000,820,700,650,600,599,480,375]){
 await p.setViewportSize({width:w,height:650});await p.waitForFunction(w=>innerWidth===w,w)
 await p.waitForTimeout(100)
 const g=await p.evaluate(()=>{const q=s=>document.querySelector(s),a=q('#workspace'),b=q('#ink-copilot'),r=a.getBoundingClientRect(),s=b.getBoundingClientRect(),c=q('#window-caption').getBoundingClientRect()
 return {shown:getComputedStyle(a).visibility==='visible',top:s.top,editorTop:r.top,right:r.right,left:s.left,width:s.width,window:innerWidth,overflow:b.scrollWidth-b.clientWidth,close:c.bottom}})
 assert.ok(g.top>=g.close&&g.overflow<=1,JSON.stringify(g))
 if(w>=600)assert.ok(g.shown&&Math.abs(g.top-g.editorTop)<1&&g.left-g.right>=8&&g.left-g.right<=10,JSON.stringify(g))
 else assert.ok(!g.shown&&g.width>w-20&&await L('.cp-return span').isVisible(),JSON.stringify(g))
 if(process.env.INK_QA&&[650,375,1301].includes(w))await p.screenshot({path:resolve(process.env.INK_QA,'window-'+w+'.png')})
 }
 await L('.cp-return').click();assert.equal(await L('#workspace').evaluate(n=>getComputedStyle(n).visibility),'visible');assert.equal(await L('#ink-copilot').isHidden(),true)
 assert.deepEqual(errors,[])
 console.log('PASS 9 window widths / native caption, split or dedicated panel with return; four distinct semantic colors in both themes, selected checkmark, compact effort picker, same-shaped close hover, scroll arrows and keyboard.')
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
