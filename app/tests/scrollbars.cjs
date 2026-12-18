const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {pathToFileURL}=require('node:url')
const path=require('node:path')

;(async()=>{
 const b=await chromium.launch({headless:true,ignoreDefaultArgs:['--hide-scrollbars'],executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-features=OverlayScrollbar,FluentOverlayScrollbar']})
 try{
  const page=await b.newPage({viewport:{width:1180,height:760}})
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto(pathToFileURL(path.resolve('dist/index.html')).href)
  await page.locator('.ProseMirror').first().waitFor()
  await page.locator('.aside-base [data-act=settings]').click()
  await page.locator('#settings-content').waitFor()
  const css=selectors=>page.evaluate(list=>list.map(selector=>{
   const el=document.querySelector(selector),a=getComputedStyle(el)
   return [selector,a.scrollbarWidth,a.scrollbarColor,getComputedStyle(el,'::-webkit-scrollbar').width,getComputedStyle(el,'::-webkit-scrollbar-button').display]
  }),selectors)
  for(const [selector,width,color,paint,glyph] of await css(['.aside-scroll','#paper','#toolbar .tools-scroll','.ink-settings-shell nav','#settings-content'])){
   assert.equal(width,'auto',selector+' uses the custom engine path')
   assert.equal(color,'auto',selector+' no longer overrides pseudo-element colors')
   assert.equal(paint,'6px',selector+' width')
   assert.equal(glyph,'none',selector+' no arrows')
  }
  await page.locator('#modal header [data-act=close]').click()
  await page.locator('#modal[open]').waitFor({state:'hidden'})
  await page.evaluate(()=>{
   const host=document.createElement('div');host.id='qa-scrollbox';host.tabIndex=0
   Object.assign(host.style,{position:'fixed',left:'66px',top:'125px',overflow:'auto',width:'170px',height:'170px',zIndex:9999,background:'#fff'})
   const child=document.createElement('div')
   Object.assign(child.style,{height:'540px',width:'430px',background:'#f4edff'})
   host.append(child);document.body.append(host)
  })
  const tip=()=>page.locator('#qa-scrollbox').evaluate(el=>({x:el.offsetWidth-el.clientWidth,y:el.offsetHeight-el.clientHeight,thumb:getComputedStyle(el,'::-webkit-scrollbar-thumb').backgroundColor}))
  const pixels=async()=>page.screenshot({clip:{x:230,y:125,width:6,height:48},animations:'disabled'})
  await page.mouse.move(5,5)
  const idle=await tip(),blank=await pixels()
  assert.equal(idle.x,6);assert.equal(idle.y,6);assert.equal(idle.thumb,'rgba(0, 0, 0, 0)')
  await page.locator('#qa-scrollbox').hover()
  assert.equal(await page.locator('#qa-scrollbox').evaluate(el=>el.matches(':hover')),true)
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#qa-scrollbox'),'::-webkit-scrollbar-thumb').backgroundColor!=='rgba(0, 0, 0, 0)',undefined,{timeout:2500})
  assert.notDeepEqual(await pixels(),blank,'hover changes the painted 6px track region')
  await page.mouse.wheel(0,190)
  await page.waitForFunction(()=>document.querySelector('#qa-scrollbox').scrollTop>0)
  await page.mouse.move(5,5)
  assert.deepEqual(await pixels(),blank,'after scrolling and leaving, the region is transparent again')
  await page.evaluate(()=>document.querySelector('#qa-scrollbox').scrollTop=0)
  await page.locator('#qa-scrollbox').focus()
  assert.notDeepEqual(await pixels(),blank,'keyboard focus can discover the scrollbar')
  assert.deepEqual(errors,[])
  console.log('PASS: 6px measured in both axes, matching sidebar/editor/settings, no arrows, hover and keyboard visibility, wheel scroll')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
