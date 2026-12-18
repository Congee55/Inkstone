// Test the exact offline UI on temporary Chromium profiles with no network.
const assert=require('node:assert/strict'),{chromium}=require('playwright')
const {resolve}=require('node:path'),{pathToFileURL}=require('node:url')
const entry=pathToFileURL(resolve(process.argv[2]||'dist/index.html')).href
const errors=[]
async function open(browser,frame=false){
 const p=await browser.newPage({viewport:{width:1200,height:900},locale:'zh-CN',offline:true})
 p.setDefaultTimeout(5200)
 p.on('pageerror',e=>errors.push(String(e)))
 // Simulate only the native frame handshake, not the Windows window manager.
 if(frame)await p.addInitScript(()=>{
  window.inkWindowFrameAction=async()=>{}
  window.inkWindowFrameReady=async()=>dispatchEvent(new CustomEvent('ink-window-frame',{detail:{integrated:true}}))
 })
 await p.goto(entry)
 await ready(p)
 return p
}
const ready=async p=>{
 await p.locator('.ProseMirror').waitFor()
 await p.waitForFunction(()=>document.querySelector('#save-state')?.dataset.phase==='saved')
}
const reload=async p=>{await ready(p);await p.reload();await ready(p)}
async function multi(p){
 const l=s=>p.locator(s),row=id=>l('#tree .note-line[data-id="'+id+'"]')
 const visible=(picked=false)=>l('#tree .note-line'+(picked?'[aria-pressed=true]':'')).evaluateAll(ns=>ns.map(n=>n.dataset.id))
 const folder=t=>l('#tree [data-act=toggle-folder][title="'+t+'"]')
 const dir=id=>row(id).evaluate(n=>n.closest('.group').querySelector('[data-act=toggle-folder]').title)
 const shift=id=>row(id).click({modifiers:['Shift']})
 const range=async(a,b)=>{await row(a).click();await shift(b)}
 const submit=()=>l('#modal button[type=submit]').click()
 const cancel=()=>l('#modal footer [data-act=close]').click()
 const act=async(key,id)=>{
  if(id)await row(id).click({button:'right'})
  else await l('[data-batch-menu]').click()
  assert.equal(await l('#popup [role=menu]').getAttribute('aria-label'),'批量操作')
  await l('#popup [data-tree-action='+key+']').click()
 }
 const ids=await visible(),[a,b,c,d,e]=ids
 assert.ok(e)
 await range(c,a)
 assert.deepEqual(await visible(true),[a,b,c])
 assert.equal(await l('#tabs .selected [data-act=open]').getAttribute('data-id'),c)
 await shift(d)
 assert.deepEqual(await visible(true),[c,d])
 await row(a).click({modifiers:['Control']})
 assert.deepEqual(await visible(true),[a,c,d])
 await row(b).click({modifiers:['Shift','Control']})
 assert.deepEqual(await visible(true),[a,b,c,d])
 await row(b).press('Escape');assert.deepEqual(await visible(true),[])
 await row(b).press('Shift+ArrowDown')
 assert.deepEqual(await visible(true),[b,c])
 await row(c).press('Control+a')
 assert.deepEqual(await visible(true),ids)
 await l('[data-batch-clear]').click()
 assert.equal(await l('#tree [aria-pressed]').count(),0)
 await folder('阅读与摘录').click()
 await range(a,e)
 assert.deepEqual(await visible(true),[a,b,e])
 await folder('阅读与摘录').click()
 assert.deepEqual(await visible(true),[])
 await range(c,e)
 await row(a).click({button:'right'})
 assert.equal(await l('#popup [role=menu]').getAttribute('aria-label'),'笔记操作')
 assert.deepEqual(await visible(true),[])
 await p.keyboard.press('Escape')
 console.log('PASS Shift range both directions, Ctrl toggles, Ctrl+Shift union, keyboard, Esc, collapsed rows excluded, plain context isolation')
 // A clipboard denial must not flatten multiple paths into one line.
 await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}))
 await range(a,c)
 await act('copy-path')
 assert.equal((await l('textarea.tree-copy').inputValue()).split('\n').length,3)
 await l('#modal header [data-act=close]').click();await p.keyboard.press('Escape')
 assert.deepEqual(await visible(true),[])
 await range(a,c)
 await act('star',b)
 for(const id of [a,b,c])assert.equal(await row(id).locator('svg').count(),1)
 assert.equal(await row(d).locator('svg').count(),0)
 await range(c,b);await act('unstar')
 for(const id of [b,c])assert.equal(await row(id).locator('svg').count(),0)
 await range(a,b);await act('tags')
 const input=l('#modal [name=tags]')
 await input.fill('标'.repeat(31));await submit();assert.match(await l('.tree-error').innerText(),/30/)
 await input.fill(Array.from({length:21},(_,i)=>'t'+i).join(' '));await submit()
 assert.match(await l('.tree-error').innerText(),/20/)
 await input.fill('批次,批次， #复核');await submit()
 await reload(p)
 for(const id of [a,b]){
  await row(id).click()
  const tags=await l('#tags [data-tag]').evaluateAll(ns=>ns.map(n=>n.dataset.tag))
  assert.ok(tags.length>=3)
  assert.deepEqual(tags.slice(-2),['批次','复核'])
 }
 await row(c).click()
 assert.equal(await l('#tags [data-tag="批次"]').count(),0)
 console.log('PASS batch star / unstar, add tags with dedup and limits, existing tags retained after reload')
 await range(b,c);await act('move',c)
 await l('#library-submenu .tree-destination[title="工作记录"]').click()
 assert.equal(await dir(b),'工作记录');assert.equal(await dir(c),'工作记录')
 assert.deepEqual(await visible(),[a,d,b,c,e])
 await range(b,c);await row(c).dragTo(folder('开始使用'))
 assert.deepEqual(await visible(),[b,c,a,d,e])
 await reload(p);assert.deepEqual(await visible(),[b,c,a,d,e])
 await range(c,b);await act('trash')
 assert.equal(await l('#modal .preview-list p').count(),2)
 await cancel();assert.equal(await row(b).count(),1)
 // Emulate a stale selection while the confirmation is open. No note may
 // be deleted if the underlying list was rebuilt before confirming.
 await act('trash')
 await l('#title').evaluate(n=>{n.value='后台改名';n.dispatchEvent(new Event('input',{bubbles:true}))})
 await submit()
 assert.match(await l('#modal .tree-error').innerText(),/重新选择/)
 await cancel();assert.deepEqual(await visible(),[b,c,a,d,e])
 await range(b,c);await row(c).press('Delete')
 assert.equal(await l('#modal .preview-list p').count(),2)
 await submit();await reload(p)
 assert.deepEqual(await visible(),[a,d,e])
 await l('#sidebar [data-act=trash]').click()
 const items=l('#modal [data-act=restore]')
 assert.equal(await items.count(),2)
 await items.filter({hasText:'后台改名'}).click()
 assert.equal(await row(c).count(),1)
 assert.equal(await row(b).count(),0)
 console.log('PASS ordered menu move + drag/reload, confirm/cancel + stale guard + Delete, reversible recycle')
 await p.close()
}
async function tabs(p){
 const l=s=>p.locator(s),layout=mode=>l('html').getAttribute('data-tab-layout').then(v=>assert.equal(v,mode))
 const setMode=async(mode,label)=>{
  await l('#sidebar [data-act=settings]').click()
  await l('[data-settings-cat=appearance]').click()
  await l('[data-setting=tabLayout]').click()
  await l('#ink-choices').getByRole('option',{name:label,exact:true}).click()
  await layout(mode)
  await l('#modal [data-act=close]').first().click()
 }
 const inspect=async()=>{
  await p.waitForFunction(()=>{
   const r=document.querySelector('#tabs .selected').getBoundingClientRect(),area=document.querySelector('#tabs').getBoundingClientRect()
   return r.left>=area.left-1&&r.right<=area.right+1&&r.top>=area.top-1&&r.bottom<=area.bottom+1
  })
  return l('#tabs').evaluate(list=>{
   const rect=n=>n.getBoundingClientRect(),tabs=[...list.children],active=list.querySelector('.selected')
   const pane=document.querySelector('#workspace')
   return {rows:new Set(tabs.map(n=>rect(n).y)).size,widths:tabs.map(n=>rect(n).width),xs:tabs.map(n=>rect(n).x),
    overflowX:list.scrollWidth-list.clientWidth,overflowY:list.scrollHeight-list.clientHeight,
    count:tabs.length,scrollLeft:list.scrollLeft,scrollTop:list.scrollTop,
    same:getComputedStyle(active).backgroundColor===getComputedStyle(pane).backgroundColor,
    flush:Math.abs(rect(pane).top-rect(active).bottom)<=1&&active.classList.contains('seated'),
    bounds:Math.abs(rect(list).bottom-rect(pane).top)<=1&&rect(pane).height>innerHeight/2&&document.documentElement.scrollWidth<=innerWidth}
  })
 }
 const controls=async()=>{
  assert.ok(await l('#window-caption').isVisible())
  assert.ok(await l('#caption-drag').evaluate(d=>d.offsetWidth>=24))
  assert.ok(await l('#window-caption').evaluate(w=>{
   const plus=document.querySelector('#tabs-line>[data-act=new]')
   const r=w.getBoundingClientRect()
   return r.left>plus.getBoundingClientRect().right&&r.right<=innerWidth&&innerWidth-r.right<28
  }))
 }
 const first=await l('#tabs [data-act=open]').first().getAttribute('data-id')
 for(let i=0;i<14;i++){
  await l('#sidebar [data-act=new]').click()
  await l('#title').fill((i%3===0?'项目会议纪要 · 详细版':'草稿')+i)
 }
 await layout('scroll');await controls()
 let state=await inspect()
 assert.equal(state.count,15);assert.equal(state.rows,1);assert.ok(state.flush&&state.same&&state.bounds)
 assert.ok(state.overflowX>0&&state.scrollLeft>0)
 assert.equal(await l('#tabs [data-act=open]').first().getAttribute('data-id'),first)
 await l('#tabs').hover();await p.mouse.wheel(0,-260)
 await p.waitForFunction(x=>document.querySelector('#tabs').scrollLeft<x,state.scrollLeft)
 await reload(p)
 assert.equal((await inspect()).count,15)
 console.log('PASS 15 open tabs retained, active tab/paper seam, independent horizontal wheel + reveal after reload')
 await setMode('columns','多排 · 对齐成列')
 state=await inspect()
 assert.ok(state.rows>1&&state.bounds&&state.same&&state.flush&&state.overflowX<=1)
 assert.ok(Math.max(...state.widths)-Math.min(...state.widths)<1)
 assert.ok(new Set(state.xs).size<state.count)
 await reload(p);await layout('columns')
 await controls();await p.keyboard.press('F9');await controls();await p.keyboard.press('F9')
 await setMode('titles','多排 · 按标题宽度')
 state=await inspect()
 assert.ok(state.rows>1&&state.bounds&&state.flush&&state.overflowX<=1)
 assert.ok(Math.max(...state.widths)-Math.min(...state.widths)>40)
 await reload(p);await layout('titles');await controls()
 await p.setViewportSize({width:405,height:560})
 await p.waitForFunction(()=>document.querySelector('#app').classList.contains('side-compact'))
 state=await inspect()
 await controls()
 assert.ok(state.overflowY>0&&state.scrollTop>0&&state.bounds&&state.flush&&state.overflowX<=1)
 const current=l('#tabs .selected [data-act=open]')
 await current.press('Home');await p.keyboard.press('Enter')
 assert.equal(await current.getAttribute('data-id'),first)
 assert.equal((await inspect()).scrollTop,0)
 assert.ok(await current.evaluate(n=>n===document.activeElement))
 await current.press('End');await p.keyboard.press('Enter')
 assert.equal(await l('#title').inputValue(),'草稿13')
 assert.ok((await inspect()).flush)
 await l('#tabs .selected [data-act=close-tab]').click()
 assert.equal((await inspect()).count,14)
 console.log('PASS column grid + variable-width wrap via visual settings, persistence, compact vertical overflow, keyboard reveal + close')
 await p.close()
}
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
 try{await multi(await open(browser));await tabs(await open(browser,true));assert.deepEqual(errors,[])}
 finally{await browser.close()}
})().catch(e=>{console.error(e,errors);process.exitCode=1})
