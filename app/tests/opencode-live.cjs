// Opt-in: INKSTONE_REAL_OPENCODE points to the verified supported executable.
// Actual OpenCode, real authenticated MCP and renderer operations, no real model
// account or Internet. Only the completion chunks are from a fixture provider.
const {createServer}=require('node:http')
const {spawn}=require('node:child_process')
const {randomBytes}=require('node:crypto')
const {pathToFileURL}=require('node:url')
const path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require('playwright')
const engine=process.env.INKSTONE_REAL_OPENCODE
if(!engine){console.log('SKIP optional real OpenCode E2E; set INKSTONE_REAL_OPENCODE');process.exit(0)}
const actions=[
 ['get_setting',{id:'theme'}],
 ['switch_theme',{theme:'dark'}],
 ['batch_update_settings',{settings:{size:16,line:1.8}}],
 ['create_note',{title:'本周工作计划',table:[['待办','状态'],['写验收','未完成']]}],
]
// Parse actual tool results as delivered by the pinned engine. The fixture
// does not know or inject the imported note's ID or its block IDs.
function mcpResult(result){
 if(!result)return null
 if(typeof result==='string'){try{return mcpResult(JSON.parse(result))}catch{return null}}
 if(Array.isArray(result))return result.map(mcpResult).find(Boolean)||null
 if(result.ok!==undefined)return result
 return mcpResult(result.text||result.content||result.result)
}
function summaryStep(prev){
 const payload=prev.map(m=>mcpResult(m.content))
 if(!prev.length)return ['search_notes',{query:'验收会议记录',recentDays:7,limit:8}]
 const source=payload[0]?.items?.find(n=>n.title==='验收会议记录')
 if(!source)throw Error('search did not return the real synthetic source')
 if(prev.length===1)return ['read_note_blocks',{id:source.id}]
 if(!payload[1]?.items?.some(b=>b.blockId&&b.runs.some(r=>r.text.includes('核对稿件'))))
  throw Error('read did not return the synthetic source block and permanent ID')
 if(prev.length===2)return ['create_note',{title:'会议待办验收汇总',tags:['验收'],text:'未完成：核对稿件。',sourceIds:[source.id]}]
 if(payload[2]?.ok!==true||payload[2]?.verified!==true)throw Error('source summary was not verified')
 if(prev.length===3)return ['get_outgoing_links',{id:payload[2].id}]
 if(!payload[3]?.items?.some(x=>x.id===source.id&&x.outgoing))throw Error('stable source link not visible in registry')
 return null
}
// Use the original run boundaries, block ID and revision returned through
// MCP, not a value obtained out of band from the app's persistence layer.
function editStep(prev){
 const data=prev.map(m=>mcpResult(m.content))
 if(!prev.length)return ['get_note_metadata',{}]
 const source=data[0]
 if(source?.title!=='验收会议记录'||!source.id)throw Error('missing current synthetic source')
 if(prev.length===1)return ['read_note_blocks',{id:source.id}]
 const block=data[1]?.items?.find(v=>v.runs.some(r=>r.text==='核对稿件'))
 if(!block?.blockId||!data[1].revision)throw Error('missing marked text and revision')
 const run=block.runs.find(r=>r.text==='核对稿件')
 const replacement='复核待发布的稿件'
 if(prev.length===2)return ['replace_block_text',{id:source.id,blockId:block.blockId,
  expectedRevision:data[1].revision,start:run.start,end:run.end,expectedText:run.text,replacement}]
 if(!data[2]?.verified||!data[2].changed||data[2].revision<=data[1].revision)throw Error('missing write receipt')
 if(prev.length===3)return ['read_note_blocks',{id:source.id}]
 const updated=data[3]?.items?.find(v=>v.blockId===block.blockId)
 if(data[3]?.revision!==data[2].revision||!updated?.runs.some(r=>r.text===replacement))
  throw Error('modified block failed read-back')
 return null
}
const fixture='inkstone-local-fixture'
;(async()=>{
 let child,b,provider,rpc
 let scenario="settings"
 const questions=[],observed=[],tail=[]
 try{
  provider=createServer(async(req,res)=>{
   if(req.url==='/v1/models'){
    res.setHeader('Content-Type','application/json')
    return res.end(JSON.stringify({object:'list',data:[{id:fixture,object:'model'}]}))
   }
   if(req.url!=='/v1/chat/completions'){res.writeHead(404);return res.end('unsupported fixture path')}
   const chunks=[]
   for await(const c of req)chunks.push(c)
   const body=JSON.parse(Buffer.concat(chunks))
   questions.push(body)
   const prev=body.messages.filter(m=>m.role==='tool')
   const step=prev.length
   let next
   try{next=scenario==='summary'?summaryStep(prev):scenario==='edit'?editStep(prev):actions[step]}
   catch(e){res.writeHead(422);return res.end(e.message)}
   if(prev.length)observed.push(prev.at(-1).content)
   const tools=(body.tools||[]).map(x=>x.function?.name)
   // Denied built-in tools may be defined in the engine but must not be
   // exposed to the provider in this run.
   if(tools.some(n=>/^(bash|shell|read|edit|write|glob|grep|webfetch|websearch|task|skill|apply_patch)$/.test(n))){
    res.writeHead(422);return res.end('fixture detected unexpected built-in tool: '+tools.join(','))
   }
   const fname=next&&tools.find(n=>n===next[0]||n?.endsWith('_'+next[0]))
   if(next&&!fname){res.writeHead(422);return res.end('fixture missing allowed MCP tool: '+next[0]+' '+tools.join(','))}
   const id='chatcmpl-local-'+step,created=Math.floor(Date.now()/1000)
   const payload={id,created,model:fixture}
   const done=next?'tool_calls':'stop'
   const call=next?[{index:0,id:'call_yanji_'+step,type:'function',function:{name:fname,arguments:JSON.stringify(next[1])}}]:null
   const final=scenario==='edit'?'已从原块读回改写后的内容。':scenario==='summary'?'本轮测试已生成带来源的会议待办汇总。':'本轮测试指令已完成：切换主题、调整排版并创建可编辑表格。'
   if(!body.stream){
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({...payload,object:'chat.completion',choices:[{index:0,message:{role:'assistant',content:next?null:final,...(call?{tool_calls:call}:{})},finish_reason:done}],usage:{prompt_tokens:30,completion_tokens:15,total_tokens:45}}));return
   }
   res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'})
   const write=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({...payload,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]})+'\n\n')
   write({role:'assistant',...(call?{tool_calls:call}:{content:final})})
   write({},done)
   res.end('data: [DONE]\n\n')
  })
  await new Promise(r=>provider.listen(0,'127.0.0.1',r))
  const providerURL='http://127.0.0.1:'+provider.address().port+'/v1'
  const token=randomBytes(36).toString('hex')
  child=spawn('go',['test','-tags','agent_fixture','-run','^TestAgentBrowserHarness$','-v','-count=1','-timeout','3m','.'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,INKSTONE_AGENT_TEST_HARNESS:'1',INKSTONE_AGENT_TEST_SECRET:token}})
  const native=await new Promise((resolve,reject)=>{
   let output=''
   const timer=setTimeout(()=>reject(Error('Go fixture launch timeout')),25000)
   const add=chunk=>{const s=chunk.toString();tail.push(s);output+=s;const match=output.match(/YanjiFixtureAddress (http:\/\/127\.0\.0\.1:\d+)/);if(match){clearTimeout(timer);resolve(match[1])}}
   child.stdout.on('data',add);child.stderr.on('data',add)
   child.once('error',reject);child.once('exit',code=>{clearTimeout(timer);reject(Error('Go fixture exit '+code+' '+output))})
  })
  rpc=async(route,data)=>{
   const r=await fetch(native+route,{method:'POST',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)})
   if(!r.ok)throw Error('test harness: '+r.status)
   return r.json()
  }
  b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']})
  const p=await b.newPage({viewport:{width:1440,height:920},offline:true})
  await p.exposeFunction('inkAgentStart',request=>rpc('/start',{Request:{...request,endpoint:providerURL,key:'fixture-token',model:fixture,path:engine}}))
  await p.exposeFunction('inkAgentPoll',id=>rpc('/poll',{ID:id}))
  await p.exposeFunction('inkAgentReply',(id,call,result)=>rpc('/reply',{ID:id,Call:call,Result:result}))
  await p.exposeFunction('inkAgentCancel',id=>rpc('/cancel',{ID:id}))
  await p.exposeFunction('inkAI',async q=>q.action==='models'?{ok:true,models:[fixture]}:{ok:true,text:'ok'})
  await p.goto(pathToFileURL(path.resolve(process.argv[2]||path.resolve(__dirname,'../dist/index.html'))).href)
  // The exact UI selectors are kept in sync with the released workbench.
  await runRenderer(p,providerURL,()=>questions.length)
  assert.ok(questions.length>=5,'expected repeated actual model requests via OpenCode')
  assert.ok(observed.length>=4,'expected tool results to reach the actual provider client')
  console.log('PASS real OpenCode + native MCP + live renderer: four verified steps, persistence and task undo (fixture model)')
  scenario='summary'
  const beforeSummary=questions.length
  await runSummary(p,()=>questions.length)
  assert.ok(questions.length>=beforeSummary+5,'expected four actual requests and a final response')
  console.log('PASS actual OpenCode + authenticated MCP: scoped search, real block ID, summary with stable source, verify, and undo (fixture model)')
  scenario='edit'
  const beforeEdit=questions.length
  await runEdit(p,()=>questions.length)
  assert.ok(questions.length>=beforeEdit+5,'expected metadata, block read, local write, read-back and final response')
  console.log('PASS actual OpenCode + authenticated MCP: revision-checked partial edit, marks and neighboring text retained, persisted read-back and exact undo (fixture model)')
 }catch(e){
  console.error(e)
  console.error('Provider request count:',questions.length,'Go harness:',tail.join('').slice(-1000))
  process.exitCode=1
 }finally{
  await b?.close()
  if(rpc){
   try{await rpc('/stop',{})}catch{if(child?.pid)child.kill()}
  }else if(child?.pid)child.kill()
  provider?.closeAllConnections()
  provider?.close()
 }
})()

async function runRenderer(p,providerURL,requests){
 const L=s=>p.locator(s)
 p.setDefaultTimeout(8000)
 await L('#editor .ProseMirror').waitFor()
 const before=await L('html').getAttribute('data-theme')
 await L('.context-actions [data-act=ai]').click()
 await L('[data-copilot=settings]').click()
 await L('#ai-config [name=endpoint]').fill(providerURL)
 await L('#ai-config [name=model]').fill(fixture)
 await L('#ai-config [type=submit]').click()
 await L('#ai-config [data-act=ai]').click()
 const dock=require('./ai-controls.js').default(p)
 await dock.mode('agent')
 await dock.scope('current')
 await dock.permission('confirm')
 await L('#ai-prompt').fill('把主题改成深色，正文用16号、行距1.8，再创建本周工作计划和待办事项表格。')
 await L('#ai-send').click()
 const pending=L('[data-ag-review=disclosure] #ag-approve')
 await pending.waitFor()
 assert.equal(requests(),0,'authorization must precede any provider call')
 await pending.click()
 const approvals=await finishAgent(p)
 assert.equal(approvals,3)
 assert.equal(await L('html').getAttribute('data-theme'),'dark')
 assert.equal(await L('html').evaluate(el=>el.style.getPropertyValue('--base')),'16px')
 assert.equal(await L('html').evaluate(el=>el.style.getPropertyValue('--line')),'1.8')
 assert.equal(await L('#title').inputValue(),'本周工作计划')
 assert.match(await L('#editor .ProseMirror table').innerText(),/写验收/)
 const metadata=await p.evaluate(()=>new Promise((ok,fail)=>{
  const o=indexedDB.open('inkstone.notes.2.web')
  o.onerror=()=>fail(o.error)
  o.onsuccess=()=>{
   const db=o.result,r=db.transaction(['state','notes']).objectStore('state').get('vault')
   r.onsuccess=()=>{db.close();ok(r.result.settings)}
   r.onerror=()=>fail(r.error)
  }
 }))
 assert.deepEqual([metadata.theme,metadata.size,metadata.line],['dark',16,1.8])
 p.on('dialog',d=>d.accept())
 await L('#ag-undo').click();await L('.ink-secondary-confirm [data-open-update]').click()
 await p.waitForFunction(v=>document.documentElement.dataset.theme===v,before)
 await p.waitForFunction(()=>document.querySelector('#title').value!=='本周工作计划')
}



async function finishAgent(p){
 const L=s=>p.locator(s)
 let approvals=0,status=''
 const end=Date.now()+120000
 while(Date.now()<end){
  const approve=L('[data-ag-review=change] #ag-approve')
  if(await approve.isVisible()){
   await approve.click()
   approvals++
   await p.waitForTimeout(200)
  }
  status=await L('#ag-task').getAttribute('data-state').catch(()=>null)
  if(['done','error','cancelled'].includes(status))break
  await new Promise(r=>setTimeout(r,150))
 }
 if(status!=='done')throw Error('Agent task did not complete: '+status+' '+await L('#ag-task').innerText().catch(()=>''))
 return approvals
}

async function runSummary(p,requests){
 const L=s=>p.locator(s)
 const source={
  title:'验收会议记录',folder:'收件箱',tags:['验收'],
  updated:Date.now(),created:Date.now(),
  doc:{type:'doc',content:[{type:'heading',attrs:{level:2},content:[{type:'text',text:'会议记录'}]},
   {type:'paragraph',content:[{type:'text',text:'未完成：'},
    {type:'text',text:'核对稿件',marks:[{type:'bold'}]},{type:'text',text:'。已完成：发送通知。'}]}]}
 }
 await L('#files').setInputFiles({name:'synthetic.json',mimeType:'application/json',
  buffer:Buffer.from(JSON.stringify({kind:'inkstone-vault',version:1,notes:[source]}))})
 await L('#modal form button[type=submit]').click()
 await p.waitForFunction(()=>document.querySelector('#title').value.includes('验收会议记录')||
   [...document.querySelectorAll('#tree .note-line')].some(x=>x.title==='验收会议记录'||x.textContent.includes('验收会议记录')))
 if(!await L('#ink-copilot').isVisible())await L('.context-actions [data-act=ai]').click()
 await L('[data-copilot=new]').click()
 const dock=require('./ai-controls.js').default(p)
 await dock.mode('agent')
 await dock.scope('library')
 await dock.permission('confirm')
 const before=requests()
 await L('#ai-prompt').fill('查找最近七天的验收会议记录，提取未完成事项，创建一篇会议待办验收汇总并关联来源。')
 await L('#ai-send').click()
 const permit=L('[data-ag-review=disclosure] #ag-approve')
 await permit.waitFor()
 assert.equal(requests(),before)
 await permit.click()
 assert.equal(await finishAgent(p),1)
 assert.equal(await L('#title').inputValue(),'会议待办验收汇总')
 assert.match(await L('.ProseMirror').innerText(),/核对稿件/)
 assert.match(await L('.ProseMirror').innerText(),/验收会议记录/)
 await L('#ag-undo').click();await L('.ink-secondary-confirm [data-open-update]').click()
 await p.waitForFunction(()=>document.querySelector('#title').value!=='会议待办验收汇总')
 await L('#ag-task').filter({hasText:'已撤销本次修改'}).waitFor()
}

async function runEdit(p,requests){
 const L=s=>p.locator(s)
 if(await L('#title').inputValue()!=='验收会议记录')
  await L('#tree .note-line').filter({hasText:'验收会议记录'}).first().click()
 await L('.ProseMirror strong').filter({hasText:'核对稿件'}).waitFor()
 await L('[data-copilot=new]').click()
 const dock=require('./ai-controls.js').default(p)
 await dock.mode('agent')
 await dock.scope('current')
 await dock.permission('confirm')
 const stored=()=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('inkstone.notes.2.web')
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['state','notes'])
   tx.onabort=()=>reject(tx.error);tx.oncomplete=()=>db.close()
   const meta=tx.objectStore('state').get('vault')
   meta.onsuccess=()=>{
    const note=tx.objectStore('notes').get(meta.result.current)
    note.onsuccess=()=>resolve(note.result)
   }
  }
 }))
 const original=await stored()
 assert.equal(original.title,'验收会议记录')
 const before=requests()
 await L('#ai-prompt').fill('润色当前笔记里加粗的待办，保留原有格式和前后内容，再读回来核对。')
 await L('#ai-send').click()
 const permit=L('[data-ag-review=disclosure] #ag-approve')
 await permit.waitFor()
 assert.equal(requests(),before)
 await permit.click()
 assert.equal(await finishAgent(p),1)
 assert.equal(await L('.ProseMirror strong').innerText(),'复核待发布的稿件')
 const edited=await stored()
 const expected=structuredClone(original.doc)
 const marked=expected.content.find(n=>n.type==='paragraph').content.find(n=>n.text==='核对稿件')
 assert(marked.marks.some(m=>m.type==='bold'))
 marked.text='复核待发布的稿件'
 assert.deepEqual(edited.doc,expected)
 assert(edited.revision>original.revision)
 await L('#ag-undo').click();await L('.ink-secondary-confirm [data-open-update]').click()
 await L('#ag-task').filter({hasText:'已撤销本次修改'}).waitFor()
 assert.equal(await L('.ProseMirror strong').innerText(),'核对稿件')
 assert.deepEqual((await stored()).doc,original.doc)
}
