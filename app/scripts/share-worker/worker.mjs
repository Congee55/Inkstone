/* Optional single-owner snapshot publisher. This is not a sync server.
 * Never bind the original vault, an existing app database, or a public bucket.
 * Only a signed POST can write data. No CORS, external assets, cookies or JS.
 */
const encoder=new TextEncoder()
const b=s=>encoder.encode(s)
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
const random=()=>hex(crypto.getRandomValues(new Uint8Array(16)))
const fromHex=s=>Uint8Array.from(s.match(/../g)||[],x=>parseInt(x,16))
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const keyRE=/^[a-f0-9]{64}$/
const idRE=/^[a-f0-9]{32}$/
const aliasRE=/^(?![a-f0-9]{32}$)[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/
const max=1024*1024
const path='/api/inkstone/v1/share'
const oneDay=86400000
const query=(env,sql,...values)=>env.SHARES.prepare(sql).bind(...values)
const headers={
 'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
 'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive',
 'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff',
 'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY'
}
function result(body,status=200,type='text/plain; charset=utf-8'){
 return new Response(body,{status,headers:{...headers,'Content-Type':type}})
}
const json=data=>result(JSON.stringify(data),200,'application/json; charset=utf-8')
const unavailable=()=>result('分享不存在、已过期或已取消。',404)
const bounded=async(req,limit)=>{
 if(Number(req.headers.get('Content-Length')||0)>limit||!req.body)return null
 const reader=req.body.getReader(),chunks=[]
 let count=0
 for(;;){
  const {done,value}=await reader.read()
  if(done)break
  count+=value.length
  if(count>limit){await reader.cancel();return null}
  chunks.push(value)
 }
 const buf=new Uint8Array(count);let n=0
 for(const chunk of chunks){buf.set(chunk,n);n+=chunk.length}
 return buf
}
async function sign(secret,input){
 const k=await crypto.subtle.importKey('raw',b(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 return new Uint8Array(await crypto.subtle.sign('HMAC',k,b(input)))
}
function equal(x,y){
 if(x.length!==y.length)return false
 let diff=0
 for(let i=0;i<x.length;i++)diff|=x[i]^y[i]
 return diff===0
}
async function authenticate(req,env,body){
 const raw=req.headers.get('Authorization')||''
 const match=/^Inkstone-v1 ([0-9]{13}):([a-f0-9]{32}):([a-f0-9]{64})$/.exec(raw)
 if(!match||Math.abs(Date.now()-Number(match[1]))>120000)return false
 const digest=hex(await crypto.subtle.digest('SHA-256',body))
 const expected=await sign(env.PUBLISH_SECRET,['POST',new URL(req.url).origin+path,match[1],match[2],digest].join('\n'))
 if(!equal(expected,fromHex(match[3])))return false
 const r=await query(env,'INSERT OR IGNORE INTO ink_nonces (nonce,seen_ms) VALUES (?,?)',match[2],Date.now()).run()
 return r.meta.changes===1
}
async function fingerprint(secret,pass,salt=random()){
 const k=await crypto.subtle.importKey('raw',await sign(secret,'reader:'+pass),'PBKDF2',false,['deriveBits'])
 const digest=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:100000,salt:fromHex(salt)},k,256)
 return salt+':'+hex(digest)
}
const allowedTags=new Set('p br strong b em i u s del sub sup code pre blockquote hr h1 h2 h3 h4 h5 h6 mark table thead tbody tfoot tr th td ul li ol details summary span div'.split(' '))
// Do not store or render arbitrary publisher HTML. The data format has only
// text and named containers. Attributes, hyperlinks and scripts do not exist.
function renderTree(nodes,depth=0){
 if(!Array.isArray(nodes)||depth>48)throw Error('invalid content')
 return nodes.map(n=>{
  if(typeof n==='string')return esc(n)
  if(!Array.isArray(n)||n.length!==2||!allowedTags.has(n[0]))throw Error('invalid node')
  return n[0]==='br'||n[0]==='hr'?'<'+n[0]+'>':'<'+n[0]+'>'+renderTree(n[1],depth+1)+'</'+n[0]+'>'
 }).join('')
}
const metadata='scope,id,alias,version,title,until_ms,published_ms,views,(password IS NOT NULL) AS locked'
function info(r){
 if(!r)return null
 return {scope:r.scope,id:r.id,alias:r.alias||'',version:r.version,title:r.title,until:r.until_ms,published:r.published_ms,views:r.views,locked:!!r.locked}
}
async function manage(req,env){
 if(req.method!=='POST'||!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type')||''))return result('Invalid request',400)
 const body=await bounded(req,max)
 if(!body)return result('Too large',413)
 if(!await authenticate(req,env,body))return result('Unauthorized',401)
 let a
 try{a=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body))}catch{return result('Invalid request',400)}
 if(!a||typeof a.scope!=='string'||!keyRE.test(a.scope))return result('Invalid identity',400)
 if(a.action==='list'){
  const offset=a.offset||0
  if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)return result('Invalid page',400)
  const r=await query(env,'SELECT '+metadata+' FROM ink_shares ORDER BY published_ms DESC,scope LIMIT 31 OFFSET ?',offset).all()
  return json({items:r.results.slice(0,30).map(info),more:r.results.length>30})
 }
 const load=()=>query(env,'SELECT '+metadata+' FROM ink_shares WHERE scope=?',a.scope).first()
 const previous=await load()
 if(a.action==='status')return json({item:info(previous)})
 if(typeof a.version!=='string'||a.version!==(previous?.version||''))return result('Revision changed',409)
 if(a.action==='revoke'){
  if(!previous)return result('Missing',404)
  const r=await query(env,'DELETE FROM ink_shares WHERE scope=? AND version=? RETURNING id',a.scope,a.version).first()
  return r?json({revoked:true}):result('Revision changed',409)
 }
 if(previous?.until_ms&&previous.until_ms<=Date.now())return result('Expired',409)
 if(a.action!=='publish'||typeof a.title!=='string'||!a.title.trim()||a.title.length>160||
    typeof a.markdown!=='string'||!a.markdown.trim()||!Array.isArray(a.tree)||
    typeof a.alias!=='string'||a.alias&&!aliasRE.test(a.alias)||
    ![0,1,7,30].includes(a.days)||typeof a.password!=='string'||a.password&&(a.password.length<10||a.password.length>128)||
    typeof a.brand!=='boolean'||typeof a.showTime!=='boolean')return result('Invalid parameters',400)
 let content
 try{content=renderTree(a.tree)}catch{return result('Invalid content',400)}
 const now=Date.now(),until=a.days?now+a.days*oneDay:0,version=random()
 const time=a.showTime?'<time>'+new Date(now).toISOString().slice(0,16).replace('T',' ')+' UTC</time>':''
 const whole='<h1>'+esc(a.title)+'</h1>'+time+content+(a.brand?'<footer>砚记 Inkstone</footer>':'')
 if(b(whole).length+b(a.markdown).length>max)return result('Too large',413)
 const password=a.password?await fingerprint(env.PUBLISH_SECRET,a.password):null
 // For a protected item, omission preserves its password; downgrading it
 // requires revocation, followed by explicit creation of a new link.
 const aliasDigest=a.alias?hex(await crypto.subtle.digest('SHA-256',b('alias:'+a.alias))):null
 const cols=[a.alias||null,aliasDigest,version,a.title,a.markdown,whole,password,until,now]
 const fresh='NOT EXISTS(SELECT 1 FROM ink_retired_aliases WHERE digest=?)'
 const op=previous?
  query(env,'UPDATE OR IGNORE ink_shares SET alias=?,alias_digest=?,version=?,title=?,markdown=?,body=?,password=COALESCE(?,password),until_ms=?,published_ms=? WHERE scope=? AND version=? AND (until_ms=0 OR until_ms>?) AND '+fresh+' RETURNING '+metadata,...cols,a.scope,previous.version,Date.now(),aliasDigest):
  query(env,'INSERT OR IGNORE INTO ink_shares(alias,alias_digest,version,title,markdown,body,password,until_ms,published_ms,scope,id) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE '+fresh+' RETURNING '+metadata,...cols,a.scope,random(),aliasDigest)
 const latest=await op.first()
 if(latest?.version!==version)return result('Conflict',409)
 return json({item:info(latest)})
}
const style=':root{color-scheme:light dark;--bg:#f6f5fc;--paper:#fff;--ink:#282735;--accent:#6543bf;--edge:#e5e2ef;--dim:#706980}@media(prefers-color-scheme:dark){:root{--bg:#171720;--paper:#202026;--ink:#eeeaf8;--accent:#c3aaff;--edge:#42404f;--dim:#afaabe}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.8 system-ui,"Microsoft YaHei",sans-serif}article{width:min(870px,96%);min-height:260px;margin:32px auto;padding:clamp(24px,5vw,62px);background:var(--paper);border-radius:18px;border:1px solid var(--edge);overflow-wrap:anywhere}h1,h2,h3,h4,h5,h6{line-height:1.35}h1:first-child{margin-top:0}time,footer{color:var(--dim);font-size:13px}footer{margin-top:3em;padding-top:1em;border-top:1px solid var(--edge)}blockquote,pre,details{padding:12px 16px;margin:1em 0;background:var(--bg);border-radius:8px}blockquote{border-left:3px solid var(--accent)}summary{color:var(--accent);cursor:pointer}pre,p{white-space:pre-wrap}pre{max-width:100%;overflow:auto}table{border-collapse:collapse}th,td{border:1px solid var(--edge);padding:6px 12px}input,button{border:1px solid var(--edge);border-radius:8px;padding:10px;max-width:100%;font:inherit}button{cursor:pointer;background:#6746bf;color:white;margin:8px}u{text-underline-offset:4px}'
function page(title,html,status=200){
 return result('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>'+style+'</style></head><body><article>'+html+'</article></body></html>',status,'text/html; charset=utf-8')
}
async function read(req,env,url){
 const m=/^\/share\/([a-z0-9-]{3,40})(\.md)?$/.exec(url.pathname)
 if(!m||!['GET','POST'].includes(req.method)||(!idRE.test(m[1])&&!aliasRE.test(m[1])))return unavailable()
 const lookup=idRE.test(m[1])?'id':'alias'
 const r=await query(env,'SELECT id,version,password FROM ink_shares WHERE '+lookup+'=? AND (until_ms=0 OR until_ms>?)',m[1],Date.now()).first()
 if(!r)return unavailable()
 if(r.password){
  const form='<h1>访问受保护的笔记</h1><form method="post"><label>访问密码 <input type="password" name="password" maxlength="128" autocomplete="off" required></label><button>查看笔记</button></form>'
  if(req.method==='GET')return page('访问密码',form)
  if(req.headers.get('Origin')!==url.origin||!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers.get('Content-Type')||''))return result('Bad request',400)
  const payload=await bounded(req,2048)
  if(!payload)return result('Bad request',400)
  const pass=new URLSearchParams(new TextDecoder().decode(payload)).get('password')||''
  if(!pass||pass.length>128)return page('访问密码',form,403)
  // Store a keyed digest instead of a visitor IP. Perform the counter change
  // atomically before a costly password check.
  const subject=hex(await sign(env.PUBLISH_SECRET,'limit:'+r.id+':'+(req.headers.get('CF-Connecting-IP')||'unknown')))
  const now=Date.now()
  const attempt=await query(env,'INSERT INTO ink_limits VALUES (?,1,?) ON CONFLICT(subject) DO UPDATE SET attempts=CASE WHEN until_ms<=? THEN 1 ELSE attempts+1 END,until_ms=CASE WHEN until_ms<=? THEN ? ELSE until_ms END RETURNING attempts',subject,now+600000,now,now,now+600000).first()
  if(attempt.attempts>8)return result('尝试次数过多，请稍后再试。',429)
  if(!equal(b(r.password),b(await fingerprint(env.PUBLISH_SECRET,pass,r.password.split(':')[0]))))return page('访问密码',form+'<p>密码不正确。</p>',403)
  await query(env,'DELETE FROM ink_limits WHERE subject=?',subject).run()
 }
 // Re-evaluate the identity and revision as well as expiry. A concurrent
 // revoke/password change must never authorize the replacement content.
 const row=await query(env,'UPDATE ink_shares SET views=views+1 WHERE id=? AND version=? AND (until_ms=0 OR until_ms>?) RETURNING title,body,markdown',r.id,r.version,Date.now()).first()
 if(!row)return unavailable()
 return m[2]?result(row.markdown,200,'text/plain; charset=utf-8'):page(row.title,row.body)
}
export default {
 async fetch(req,env){
  try{
   const url=new URL(req.url)
   if(url.protocol!=='https:'||url.search||url.hash||!keyRE.test(env.PUBLISH_SECRET||'')||!env.SHARES)return unavailable()
   return await (url.pathname===path?manage(req,env):read(req,env,url))
  }catch{return result('服务暂时不可用。',503)}
 },
 async scheduled(event,env){
  const now=Date.now()
  for(const [table,where,value] of [['ink_nonces','seen_ms<?',now-300000],['ink_limits','until_ms<=?',now],['ink_shares','until_ms>0 AND until_ms<=?',now]]){
   await query(env,'DELETE FROM '+table+' WHERE '+where,value).run()
  }
 }
}
