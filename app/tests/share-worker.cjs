// Real Worker handler, HMAC, WebCrypto & SQL, with local node:sqlite adapting
// D1's prepared-statement shape. No Cloudflare account or network is used.
const assert=require('node:assert/strict')
const {DatabaseSync}=require('node:sqlite')
const {readFileSync}=require('node:fs')
const {randomBytes,createHash,createHmac}=require('node:crypto')
const path=require('node:path')

;(async()=>{
 const worker=(await import('../scripts/share-worker/worker.mjs')).default
 const db=new DatabaseSync(':memory:')
 db.exec(readFileSync(path.resolve(__dirname,'../scripts/share-worker/schema.sql'),'utf8'))
 const SHARES={prepare(sql){const stmt=db.prepare(sql);return {bind(...values){return {
   run:async()=>({meta:stmt.run(...values)}),first:async()=>stmt.get(...values),all:async()=>({results:stmt.all(...values)})
 }}}}}
 const rand=n=>randomBytes(n).toString('hex')
 const env={SHARES,PUBLISH_SECRET:rand(32)},origin='https://share.example.org'
 const endpoint=origin+'/api/inkstone/v1/share'
 const scope=rand(32),alias='notes-72',where='/share/'+alias,raw=where+'.md'
 function signed(a,t=Date.now(),nonce=rand(16)){
  const body=JSON.stringify({scope,...a})+'\n'
  const hash=createHash('sha256').update(body).digest('hex')
  const auth=createHmac('sha256',env.PUBLISH_SECRET).update(['POST',endpoint,t,nonce,hash].join('\n')).digest('hex')
  return {body,headers:{'Content-Type':'application/json',Authorization:'Inkstone-v1 '+t+':'+nonce+':'+auth},method:'POST'}
 }
 const send=(opts)=>worker.fetch(new Request(endpoint,opts),env)
 const manage=(a)=>send(signed(a))
 const read=(p,opt)=>worker.fetch(new Request(origin+p,opt),env)
 const login=(p,password,same=true)=>read(p,{method:'POST',headers:{Origin:same?origin:'https://elsewhere.example.org'},body:new URLSearchParams({password})})
 const req={action:'publish',scope,version:'',alias,brand:true,showTime:true,days:1,title:'<script>test</script>',markdown:'# 测试\n\n原文 <svg onload="no">',password:'',tree:[['p',['<img src=x onerror=1>']],['details',[['summary',['示例']],['strong',['折叠正文']]]]]}
 const status={action:'status'},old=signed(status,Date.now()-300000)
 assert.equal((await send(old)).status,401)
 const unsigned=signed(req);delete unsigned.headers.Authorization
 assert.equal((await send(unsigned)).status,401)
 const tamper=signed(req);tamper.body+=' '
 assert.equal((await send(tamper)).status,401)
 const once=signed(status)
 assert.deepEqual(await (await send(once)).json(),{item:null})
 assert.equal((await send(once)).status,401)
 assert.equal((await manage({...req,tree:[['script',['unsafe']]]})).status,400)
 assert.equal((await manage({...req,alias:rand(16)})).status,400)
 assert.equal((await manage({...req,password:'short'})).status,400)
 assert.equal((await manage({...req,markdown:'x'.repeat(1048576)})).status,413)
 const publish=await manage(req)
 assert.equal(publish.status,200)
 const {item}=await publish.json()
 assert.ok(item.id&&item.version&&item.until>item.published)
 assert.equal(item.locked,false)
 assert.equal((await manage(req)).status,409)
 assert.equal((await manage({...req,scope:rand(32)})).status,409)
 assert.equal((await read(where+'?password=never')).status,404)
 const web=await read(where)
 assert.equal(web.status,200)
 assert.match(web.headers.get('Content-Security-Policy'),/script-src 'none'/)
 assert.match(web.headers.get('Cache-Control'),/no-store/)
 assert.equal(web.headers.get('Referrer-Policy'),'no-referrer')
 assert.equal(web.headers.get('X-Content-Type-Options'),'nosniff')
 const html=await web.text()
 assert.doesNotMatch(html,/<(?:script|img|svg)\b/i)
 assert.match(html,/&lt;img src=x onerror=1&gt;/)
 assert.match(html,/&lt;script&gt;test/)
 assert.match(html,/<details><summary>示例<\/summary><strong>折叠正文<\/strong>/)
 const md=await read(raw)
 assert.match(md.headers.get('Content-Type'),/^text\/plain/)
 assert.equal(await md.text(),req.markdown)
 assert.equal((await (await manage(status)).json()).item.views,2)
 const list=await (await manage({action:'list'})).json()
 assert.equal(list.items.length,1)
 assert.doesNotMatch(JSON.stringify(list),/原文|折叠正文/)
 const pass=rand(12)
 const locked=(await (await manage({...req,version:item.version,password:pass})).json()).item
 assert.equal(locked.id,item.id)
 assert.equal(locked.locked,true)
 assert.notEqual(locked.version,item.version)
 assert.ok(!db.prepare('SELECT password FROM ink_shares').get().password.includes(pass))
 for(const url of [where,raw,'/share/'+item.id,'/share/'+item.id+'.md']){
  const form=await (await read(url)).text()
  assert.match(form,/form method="post"/)
  assert.doesNotMatch(form,/折叠正文|原文|&lt;script/)
  assert.equal((await login(url,pass,false)).status,400)
  assert.equal((await login(url,'incorrect')).status,403)
  const allowed=await login(url,pass)
  assert.equal(allowed.status,200)
  assert.match(await allowed.text(),url.endsWith('.md')?/原文/:/折叠正文/)
 }
 const retained=(await (await manage({...req,version:locked.version,brand:false,showTime:false})).json()).item
 assert.equal(retained.locked,true)
 assert.doesNotMatch(await (await login(where,pass)).text(),/<footer>|<time>/)
 for(let i=0;i<8;i++)assert.equal((await login(raw,'incorrect')).status,403)
 assert.equal((await login(where,'another')).status,429)
 assert.equal((await manage({action:'revoke',version:item.version})).status,409)
 const revoke=await manage({action:'revoke',version:retained.version})
 assert.deepEqual(await revoke.json(),{revoked:true})
 for(const url of [where,raw,'/share/'+item.id,'/share/'+item.id+'.md'])assert.equal((await read(url)).status,404)
 assert.equal((await manage({...req,scope:rand(32)})).status,409)
 const intermediate=(await (await manage({...req,alias:'another-72'})).json()).item
 const second=(await (await manage({...req,version:intermediate.version,alias:'new-72'})).json()).item
 assert.equal((await manage({...req,version:second.version,alias:'another-72'})).status,409)
 assert.notEqual(second.id,item.id)
 db.prepare('UPDATE ink_shares SET until_ms=? WHERE scope=?').run(Date.now()-1,scope)
 for(const url of ['/share/new-72','/share/new-72.md','/share/'+second.id,'/share/'+second.id+'.md'])assert.equal((await read(url)).status,404)
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ink_shares').get().n,1)
 assert.equal((await manage({...req,alias:'new-72',version:second.version})).status,409)
 await worker.scheduled({},env)
 assert.equal((await manage({...req,alias:'new-72'})).status,409)
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ink_shares').get().n,0)
 db.close()
 console.log('PASS share Worker: signed/replay-safe requests, escaped HTML + inert Markdown, passwords/limits, optimistic updates, revoke, expiry before hourly cleanup (local SQLite adapter)')
})().catch(e=>{console.error(e);process.exitCode=1})
