const A=require('node:assert/strict'),{chromium}=require('playwright'),{resolve}=require('node:path'),{pathToFileURL}=require('node:url')
const entry=pathToFileURL(resolve('dist/index.html')).href
const medium='生活管理和长期项目', deep='多级项目目录'.repeat(9)+'/长目录层级'.repeat(6)+'/最终分类'
const veryLong='极长模型名称'.repeat(22)+'-owner/reasoning-abcdefghijk'
;(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
  try{
    const c=await browser.newContext({offline:true,viewport:{width:1400,height:830},deviceScaleFactor:1.5})
    await c.addInitScript(long=>{
     window.inkAI=async q=>q.action==='models'?{ok:true,models:['sample-current',long,...Array.from({length:34},(_,i)=>'test-fixture-'+String(i).padStart(2,'0'))]}:{ok:true,text:'测试'}
    },veryLong)
    const p=await c.newPage(),L=s=>p.locator(s),errors=[]
    p.setDefaultTimeout(7500)
    p.on('pageerror',e=>errors.push(e.message))
    await p.goto(entry);await L('.ProseMirror').waitFor()
    const make=(title,folder)=>({title,folder,doc:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'本机可控演示样例'}]}]}})
    await L('#files').setInputFiles({name:'layout-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
     kind:'inkstone-vault',version:1,notes:[make('目录标题测试',medium),make('深路径测试',deep)]
    }))})
    await L('#modal form button[type=submit]').click()
    const crumb=L('#crumb'),path=L('.crumb-path'),folderButton=L('.crumb-move'),tooltip=L('.crumb-full')
    const openNote=async title=>L('#tree .note-line').filter({hasText:title}).click()
    await openNote('目录标题测试')
    A.match(await folderButton.getAttribute('aria-label'),new RegExp(medium))
    A.equal(await path.textContent(),medium)
    A.ok(await path.evaluate(n=>n.scrollWidth<=n.clientWidth+1),'typical label should consume the empty toolbar space')
    await openNote('深路径测试')
    await p.waitForFunction(()=>document.querySelector('#crumb').hasAttribute('data-clipped'))
    await folderButton.hover();A.equal(await tooltip.textContent(),deep);A.ok(await tooltip.isVisible())
    await p.mouse.move(2,2);await folderButton.focus()
    // Real keyboard entry to the focused trigger. CSS only reveals on focus-visible.
    await p.keyboard.press('Tab');await p.keyboard.press('Shift+Tab')
    A.ok(await tooltip.isVisible())
    const fitCrumb=()=>crumb.evaluate(n=>n.getBoundingClientRect().right<=document.querySelector('.context-actions').getBoundingClientRect().left+1)
    A.ok(await fitCrumb())
    await folderButton.press('Enter');await L('#modal .move-current-folder').waitFor();A.equal(await L('#modal .move-current-folder').textContent(),deep)
    await p.keyboard.press('Escape')
    await L('.context-actions .ai-trigger').click()
    await L('[data-copilot=settings]').click()
    await L('#ai-config [name=key]').fill('synthetic-ui-217')
    await L('#ai-models').click()
    await L('#ai-model-list').waitFor()
    await L('#ai-config [type=submit]').click()
    await L('#modal [data-act=close]').click().catch(()=>{})
    const effort=L('#cp-effort'),model=L('#cp-model'),controls=L('.cp-controls'),send=L('#ai-send'),card=L('.cp-picker[data-picker=models]')
    const geom=async()=>controls.evaluate(el=>{
     const q=s=>document.querySelector(s).getBoundingClientRect(),r=el.getBoundingClientRect(),a=q('#cp-effort'),b=q('#cp-model'),c=q('#ai-send')
     return {min:Math.min(a.top,b.top,c.top),max:Math.max(a.top,b.top,c.top),bottom:r.bottom,far:c.right<=r.right+1,size:el.scrollWidth<=el.clientWidth+1}
    })
    for(const [width,height] of [[1380,760],[780,580],[432,530],[300,470],[255,345]]){
     await p.setViewportSize({width,height})
     await p.waitForFunction(()=>!!document.querySelector('#cp-effort').getClientRects().length)
     A.equal((await effort.innerText()).trim(),'');A.equal((await model.innerText()).trim(),'')
     A.match(await model.getAttribute('title'),/当前模型|选择模型/)
     const g=await geom();A.ok(g.max-g.min<=2&&g.bottom<=height+1&&g.far&&g.size,JSON.stringify({width,height,g}))
     await model.focus();await model.press('ArrowDown')
     await card.waitFor()
     const cardBounds=await card.evaluate(n=>{
      const b=n.getBoundingClientRect(),input=document.querySelector('.cp-compose').getBoundingClientRect(),panel=document.querySelector('#ink-copilot').getBoundingClientRect(),s=n.querySelector('.cp-list')
      return {up:input.top-b.bottom,left:b.left-panel.left,right:panel.right-b.right,top:b.top-panel.top,x:s.scrollWidth-s.clientWidth,y:s.scrollHeight-s.clientHeight}
     })
     A.ok(cardBounds.up>=4&&cardBounds.up<=10&&cardBounds.left>=0&&cardBounds.right>=0&&cardBounds.top>=0&&cardBounds.x<=1&&cardBounds.y>0,JSON.stringify(cardBounds))
     const search=card.locator('input')
     await search.fill(veryLong.slice(0,26));await search.press('ArrowDown')
     await p.keyboard.press('Enter');A.equal(await model.getAttribute('data-value'),veryLong);A.match(await model.getAttribute('aria-label'),/极长模型/)
     A.ok(await model.evaluate(n=>n===document.activeElement))
     await model.press('ArrowDown')
     A.ok(await card.locator('[data-cp-model][aria-pressed=true]').isVisible())
     await p.keyboard.press('Escape')
     A.ok(await model.evaluate(n=>n===document.activeElement))
    }
    for(const theme of ['light','dark']){
     await p.evaluate(t=>document.documentElement.dataset.theme=t,theme)
     const colors=new Set()
     for(const key of ['','low','medium','high']){
      await effort.focus();await effort.press('ArrowUp')
      await L('[data-cp-effort="'+key+'"]').click()
      A.notEqual(await effort.getAttribute('aria-label'),'')
      colors.add(await effort.evaluate(n=>getComputedStyle(n).color))
     }
     A.equal(colors.size,4)
    }
    A.deepEqual(errors,[])
    console.log('PASS 5 viewport widths / 150% device scaling; icon-only effort and model, keyboard picker/scroll and card anchor, exact long model, breadcrumb reclaims space and reveals full deep path')
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
