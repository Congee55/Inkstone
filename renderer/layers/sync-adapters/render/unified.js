// SPDX-License-Identifier: GPL-3.0-only
// Identity records are canonical vault metadata, not credentials or sync-engine cache.
(()=>{
'use strict';
const idOK=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[48][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const pathOK=p=>typeof p==='string'&&p.length>0&&p.length<=100&&p.split('/').every(v=>v&&v===v.trim()&&v!=='.'&&v!=='..'&&!/[\\\x00-\x1f\x7f]/.test(v));
const bad=()=>{throw Error('文件夹身份或目标发生冲突，原有资料已保留。')};
function clean(data){
 if(data===undefined)return [];
 if(!Array.isArray(data)||data.length>50000)bad();
 const paths=new Set(),keys=new Set();
 return data.map(r=>{
  if(!r||!pathOK(r.path)||paths.has(r.path)||Object.keys(r).some(k=>!['path','id','origin'].includes(k))||('id' in r)===('origin' in r)||('id' in r?!idOK(r.id):!pathOK(r.origin)))bad();
  const key=r.id?'i:'+r.id:'o:'+r.origin;if(keys.has(key))bad();paths.add(r.path);keys.add(key);
  return r.id?{path:r.path,id:r.id}:{path:r.path,origin:r.origin}
 })
}
function scoped(rows,paths){const valid=new Set(paths),ret=clean(rows);if(ret.some(r=>!valid.has(r.path)))bad();return ret}
function entries(m){return clean(m.folderIdentities)}
function assign(m,rows){m.folderIdentities=clean(rows)}
function entry(m,p){if(!pathOK(p))bad();return entries(m).find(r=>r.path===p)||{path:p,origin:p}}
function create(m,p){if(!pathOK(p))bad();const all=entries(m);if(all.some(r=>r.path===p))bad();const v={path:p,id:crypto.randomUUID()};assign(m,[...all,v]);return v.id}
function bind(m,p,id){if(!pathOK(p)||!idOK(id))bad();const all=entries(m),old=all.find(r=>r.path===p);if(old?.id&&old.id!==id||all.some(r=>r.id===id&&r.path!==p))bad();assign(m,[...all.filter(r=>r.path!==p),{path:p,id}])}
function move(m,paths,rewrite){
 const from=new Set(paths),all=entries(m),curr=new Map(all.map(r=>[r.path,r])),ret=all.filter(r=>!from.has(r.path));
 for(const p of from){const target=rewrite(p);if(m.folders.includes(target)&&!from.has(target))bad();ret.push({...curr.get(p)||{origin:p},path:target})}
 assign(m,ret)
}
function take(m,paths){
 const chosen=new Set(paths),all=entries(m),rows=paths.map(p=>all.find(r=>r.path===p)||{path:p,origin:p});clean(rows);
 assign(m,all.filter(r=>!chosen.has(r.path)));return rows
}
function restore(m,paths,rows){
 const live=entries(m),c=clean(rows===undefined?paths.map(path=>({path,origin:path})):rows);
 if(c.length!==paths.length||c.some(r=>!paths.includes(r.path)))bad();
 for(const r of c)if(m.folders.includes(r.path)){
  const old=entry(m,r.path);if((r.id||null)!==(old.id||null)||(r.origin||null)!==(old.origin||null))throw Error('同名文件夹属于另一次创建。请先为在用的文件夹改名，再恢复；两份内容均保留。')
 }
 assign(m,[...live.filter(r=>!paths.includes(r.path)),...c])
}
function remapTrash(groups,rewrite){const updates=(groups||[]).filter(g=>g.folderIdentities).map(g=>[g,clean(clean(g.folderIdentities).map(r=>({...r,path:rewrite(r.path)})))]);for(const [g,rows] of updates)g.folderIdentities=rows}
globalThis.InkstoneFolderIDs=Object.freeze({clean,scoped,entry,create,bind,move,take,restore,remapTrash,idOK,pathOK});
})();
// SPDX-License-Identifier: GPL-3.0-only
// Shared by both renderers. All network traffic goes through the native bridge.
(()=>{
'use strict'
const SIZE=2*1024*1024, utf=new TextEncoder()
const hex=a=>Array.from(new Uint8Array(a),n=>n.toString(16).padStart(2,'0')).join('')
const digest=a=>crypto.subtle.digest('SHA-256',typeof a==='string'?utf.encode(a):a).then(hex)
const encode=b=>{let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(s)}
const decode=x=>Uint8Array.from(atob(x),c=>c.charCodeAt(0))
const uuid=async s=>{
 const h=await digest(s)
 return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
}
const keyOf=(v,id)=>uuid('inkstone/item/'+v+'/'+id)
const json=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
const fail=m=>{throw Error(m)}
const project=n=>{
 const {id,title,folder,tags,star,doc,created,updated}=n
 if(!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)||typeof title!=='string'||typeof folder!=='string'||
 !Array.isArray(tags)||tags.some(t=>typeof t!=='string')||!Number.isSafeInteger(created)||!Number.isSafeInteger(updated)||doc?.type!=='doc')fail('笔记格式异常，已保留本机内容。')
 return {id,title,folder,tags:[...tags],star:!!star,doc:structuredClone(doc),created,updated,schemaVersion:2}
}
const fingerprint=n=>digest(json({...project(n),updated:0}))
function mapDoc(n,fn){
 const walk=x=>{
  const out=fn(x)
  if(out!==x)return out
  if(x.content)x.content=x.content.map(walk)
  return x
 }
 n.doc=walk(n.doc)
 return n
}
function assets(n){
 const m=new Map()
 mapDoc(n,x=>{if(x.type==='image'||x.type==='attachment'){
  if(!x.attrs?.assetId)fail('附件尚未写入本机原件库。')
  m.set(x.attrs.assetId,{attrs:x.attrs,image:x.type==='image'})
 }return x})
 return m
}
const marker=(rev,i)=>'〔原件下载中 · '+rev.slice(0,12)+' · '+(i+1)+'〕'
function inflate(n,row){
 if(!row?.pending?.length)return n
 const pending=new Map(row.pending.map(p=>[p.label,p.node]))
 return mapDoc(n,x=>{
  const label=x.type==='paragraph'&&x.content?.length===1&&x.content[0].text
  if(!pending.has(label))return x
  const original=pending.get(label);pending.delete(label)
  return structuredClone(original)
 })
}
function database(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('inkstone-unified-1',1)
  request.onupgradeneeded=()=>request.result.createObjectStore('queue')
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>resolve(request.result)
 })
}
async function store(key,value){
 const db=await database()
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('queue',value===undefined?'readonly':'readwrite',{durability:'strict'})
  const s=tx.objectStore('queue'),q=value===undefined?s.get(key):value===null?s.delete(key):s.put(value,key)
  tx.oncomplete=()=>resolve(q.result)
  tx.onabort=()=>reject(tx.error||Error('无法保存同步进度。'))
 })}finally{db.close()}
}
const bakName=/^ink-[0-9]{8}-[0-9]{6}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const backupCatalogKey=(local,vault,d)=>digest(json(['inkstone/backup-receipts/v1',local,vault,d.Provider,d.Endpoint,d.Prefix||'',d.Region||'']))
function retainedBackups(rows,now){
 const DAY=86400000,day=t=>Math.floor(t/DAY),week=t=>Math.floor((day(t)+3)/7),month=t=>{const d=new Date(t);return d.getUTCFullYear()*12+d.getUTCMonth()}
 const limit=[[day,7],[week,4],[month,12]],used=limit.map(()=>new Set()),kept=[],ids=new Set()
 const sorted=[...rows].filter(r=>r&&bakName.test(r.id)&&Number.isSafeInteger(r.time)&&r.time>0).sort((a,b)=>b.time-a.time||b.id.localeCompare(a.id))
 for(const r of sorted){
  if(ids.has(r.id))continue;ids.add(r.id)
  let keep=!kept.length||r.time>now
  for(let i=0;i<limit.length;i++){const [period,cap]=limit[i],slot=period(r.time),age=period(now)-slot;if(age>=0&&age<cap&&!used[i].has(slot)){keep=true;used[i].add(slot)}}
  if(keep)kept.push(r)
 }
 return kept
}
function nextBackupDelay(unit,now){
 if(unit!=='month')return Number(unit)*3600000
 const d=new Date(now),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1)
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));return Math.max(1,+d-now)
}
async function recordGeneration(local,vault,d,id){
 if(!bakName.test(id))fail('未收到有效的独立备份编号。')
 const index=await backupCatalogKey(local,vault,d),db=await database()
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('queue','readwrite',{durability:'strict'}),tab=tx.objectStore('queue'),r=tab.get(index)
  let result
  r.onsuccess=()=>{const rows=Array.isArray(r.result)?r.result:[];const found=rows.some(x=>x.id===id);if(!found)rows.unshift({id,time:Date.now()});rows.splice(8192);tab.put(rows,index);result=retainedBackups(rows,Date.now()).length}
  tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error('恢复点记录未保存；原备份仍保留。'))
 })}finally{db.close()}
}
const cfgTypes=new Set(['webdav','s3','hub','sftp','github','gitea','forgejo','onedrive','googledrive','dropbox','folder','saf'])
function cleanProfile(d,portable){
 const bad=()=>fail('连接位置无效。请勿在地址中包含账号、口令、查询签名或片段。')
 if(!d||!cfgTypes.has(d.provider)||typeof d.endpoint!=='string'||d.endpoint.length>1536||typeof d.vault!=='string')return bad()
 if(d.vault&&!/^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/.test(d.vault))return bad()
 const out={provider:d.provider,endpoint:'',vault:d.vault.toLowerCase(),prefix:'',region:''}
 if(['folder','saf'].includes(d.provider))return out // Always reselect this device's OS-granted folder.
 if(['onedrive','googledrive','dropbox'].includes(d.provider)){
  if(d.endpoint&&!/^[a-z][a-z0-9-]{2,47}$/.test(d.endpoint))return bad()
  if(!portable){out.endpoint=d.endpoint;if(d.provider==='googledrive'&&d.prefix){if(!/^[A-Za-z0-9_-]{8,100}$/.test(d.prefix))return bad();out.prefix=d.prefix}}
  return out
 }
 if(!d.endpoint)return out
 let u;try{u=new URL(d.endpoint)}catch{return bad()}
 if(u.protocol!==(d.provider==='sftp'?'sftp:':'https:')||!u.hostname||u.username||u.password||u.search||u.hash||/[\\\s?#]/.test(d.endpoint))return bad()
 out.endpoint=portable?u.protocol+'//'+u.host:u.href
 if(!portable&&d.provider==='s3'){
  if(d.region&&!/^[A-Za-z0-9-]{1,48}$/.test(d.region)||d.prefix&&!/^[a-z0-9][a-z0-9/-]{0,199}$/.test(d.prefix))return bad()
  out.region=d.region||'';out.prefix=d.prefix||''
 }
 return out
}
async function readProfiles(local){if(!local)fail('未找到当前本地库。');const rows=await store(await digest(json(['inkstone/profiles/v1',local])));return Array.isArray(rows)?rows:[]}
async function mutateProfiles(local,fn){
 if(!local)fail('未找到当前本地库。')
 const idx=await digest(json(['inkstone/profiles/v1',local])),db=await database();try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('queue','readwrite',{durability:'strict'}),tab=tx.objectStore('queue'),r=tab.get(idx);let error
  r.onsuccess=()=>{try{const next=fn(Array.isArray(r.result)?r.result:[]);tab.put(next,idx)}catch(e){error=e;tx.abort()}}
  tx.oncomplete=()=>resolve();tx.onabort=()=>reject(error||tx.error||Error('连接位置未保存。'))
 })}finally{db.close()}
}

// Only buffers fetched AND hash-checked from a confirmed remote object are managed
// here. Canonical assets, the editor's IndexedDB and upload sources are never opened.
const MB=1024*1024
async function staging(s,op,sha,bytes){
 if(!s?.scope||!/^[0-9a-f]{64}$/.test(s.scope))fail('未找到当前库的下载缓存。')
 if(!['put','remove','trim','size','limit'].includes(op)||['put','remove'].includes(op)&&!/^[0-9a-f]{64}$/.test(sha))fail('下载缓存标识异常。')
 if(op==='put'&&(!(bytes instanceof Uint8Array)||bytes.length>SIZE||await digest(bytes)!==sha))fail('暂存原件块校验失败。')
 const db=await database(),tag=s.scope+':chunk-index/v1',limit=(s.linkPolicy?.cacheMiB||128)*MB
 try{return await new Promise((ok,no)=>{
   const tx=db.transaction('queue',op==='size'?'readonly':'readwrite',{durability:'strict'}),tab=tx.objectStore('queue'),idx=tab.get(tag);let result
   const edit=rows=>{const entries=Object.entries(rows).filter(([k,v])=>/^[0-9a-f]{64}$/.test(k)&&Array.isArray(v)&&Number.isSafeInteger(v[0])&&v[0]>=0&&v[0]<=SIZE&&Number.isSafeInteger(v[1]))
     const index=Object.fromEntries(entries);let total=entries.reduce((n,[,v])=>n+v[0],0)
     const drop=k=>{if(!Object.hasOwn(index,k))return;total-=index[k][0];delete index[k];tab.delete(s.scope+':'+k)}
     if(op==='put'){if(index[sha])total-=index[sha][0];index[sha]=[bytes.length,Date.now()];total+=bytes.length;tab.put(bytes,s.scope+':'+sha)}
     if(op==='remove'){drop(sha);tab.delete(s.scope+':'+sha)}
     if(op==='trim'||op==='put'||op==='limit'){
       const keep=new Set(s.activePartKeys||[]);if(sha)keep.add(sha);
       for(const [k] of Object.entries(index).sort((a,b)=>a[1][1]-b[1][1])){
         if(op!=='trim'&&total<=limit)break
         if(!keep.has(k))drop(k)
       }
     }
     result=total;if(op!=='size')tab.put(index,tag)
   }
   idx.onsuccess=()=>{if(idx.result){edit(idx.result);return}
     // Upgrade only this scope's reserved transient part slots, never enumerate another store.
     const old={},prefix=s.scope+':',rq=tab.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'))
     rq.onsuccess=()=>{const c=rq.result;if(!c){edit(old);return}const k=String(c.key).slice(prefix.length),v=c.value
       if(/^[a-f0-9]{64}$/.test(k)&&v instanceof Uint8Array&&v.byteLength<=SIZE)old[k]=[v.byteLength,0];c.continue()}
   }
   tx.oncomplete=()=>ok(result);tx.onabort=()=>no(tx.error||Error('下载缓存尚未保存。'))
 })}finally{db.close()}
}


// Ephemeral thumbnails are independent of original data. Never decode SVG, PDFs,
// huge bitmaps or externally linked images; regenerate from bounded local PNG/JPEG.
function rasterDims(x){
 if(!(x instanceof Uint8Array)||x.length<24)return null
 if([137,80,78,71,13,10,26,10].every((b,i)=>x[i]===b)&&String.fromCharCode(...x.slice(12,16))==='IHDR'){
   const d=new DataView(x.buffer,x.byteOffset,x.byteLength);return [d.getUint32(16),d.getUint32(20),'image/png']
 }
 if(x[0]!==255||x[1]!==216)return null
 let i=2;while(i+9<=Math.min(x.length,131072)){
   if(x[i++]!==255)return null;while(x[i]===255)i++;const m=x[i++];if(m===0xda||m===0xd9)return null
   const len=(x[i]<<8)|x[i+1];if(len<2||i+len>x.length)return null
   if([0xc0,0xc1,0xc2].includes(m)&&len>=8)return [(x[i+5]<<8)|x[i+6],(x[i+3]<<8)|x[i+4],'image/jpeg']
   i+=len
 }return null
}
const thumbsAllowed=s=>!s.linkPolicy||['wifi','wired','unmetered','offline'].includes(s.linkPolicy.link)||s.linkPolicy.mobileText&&s.linkPolicy.mobileThumbs
async function makeSmallPreview(bytes){
 if(bytes.byteLength>8*MB||typeof createImageBitmap!=='function')return null
 const dims=rasterDims(bytes);if(!dims||dims[0]<1||dims[1]<1||dims[0]*dims[1]>12000000||Math.max(dims[0],dims[1])>8192)return null
 const scale=Math.min(1,224/dims[0],152/dims[1]),w=Math.max(1,Math.round(dims[0]*scale)),h=Math.max(1,Math.round(dims[1]*scale))
 const bmp=await createImageBitmap(new Blob([bytes],{type:dims[2]}),{resizeWidth:w,resizeHeight:h,resizeQuality:'high'})
 try{const cv=document.createElement('canvas');cv.width=w;cv.height=h;const g=cv.getContext('2d',{alpha:false});g.fillStyle='#fff';g.fillRect(0,0,w,h);g.drawImage(bmp,0,0,w,h)
 const blob=await new Promise(ok=>cv.toBlob(ok,'image/jpeg',0.63));if(!blob||blob.size>32768)return null
 const v=new Uint8Array(await blob.arrayBuffer()),d=rasterDims(v);if(!d||d[2]!=='image/jpeg'||d[0]>224||d[1]>152)return null;return v
 }finally{bmp.close()}
}
async function maybeSendPreview(s,f,ref,bytes){
 if(f.Preview||!ref.image||!bytes||!thumbsAllowed(s)||s.previewTried?.has(f.ID)||!s.budget)return
 s.previewTried||=new Set();s.previewTried.add(f.ID)
 try{const v=await makeSmallPreview(bytes);if(!v)return
 const part={sha256:await digest(v),size:v.length},opts={Ref:part,...(apiMobile(s)?{MobileThumbnail:true}:{})}
 if((await s.sendPreview('has',opts)).Missing){s.budget--;await s.sendPreview('put',{...opts,Data:encode(v)})}
 f.Preview=part
 }catch{/* A convenience image must never prevent syncing the verified original. */}
}
const apiMobile=s=>!!s.linkPolicy
async function loadPreview(s,f){
 const t=f.Preview;if(!t||!thumbsAllowed(s)||!s.previewBudget||s.previewURLs?.has(f.ID)||s.previewFailed?.has(f.ID)||!Number.isSafeInteger(t.size)||t.size<4||t.size>32768||!/^[0-9a-f]{64}$/.test(t.sha256))return
 s.previewBudget--;s.previewURLs||=new Map();s.previewFailed||=new Set()
 try{const k=s.scope+':'+t.sha256;let v=await store(k)
 if(!(v instanceof Uint8Array)||v.length!==t.size||await digest(v)!==t.sha256){
   v=decode((await s.sendPreview('get',{Ref:t,...(apiMobile(s)?{MobileThumbnail:true}:{})})).Data)
   if(v.length!==t.size||await digest(v)!==t.sha256)return
   const d=rasterDims(v);if(!d||d[2]!=='image/jpeg'||d[0]<1||d[1]<1||d[0]>224||d[1]>152)return
   await staging(s,'put',t.sha256,v)
 }
 const d=rasterDims(v);if(!d||d[2]!=='image/jpeg'||d[0]>224||d[1]>152)return
 if(s.previewURLs.size>=16){const [k,u]=s.previewURLs.entries().next().value;URL.revokeObjectURL(u);s.previewURLs.delete(k)}
 s.previewURLs.set(f.ID,URL.createObjectURL(new Blob([v],{type:'image/jpeg'})))
 }catch(e){if(e.kind!=='temporary'&&e.kind!=='network-policy')s.previewFailed.add(f.ID)}
}
function freePreviews(s){for(const u of s?.previewURLs?.values()||[])URL.revokeObjectURL(u);s?.previewURLs?.clear()}


// Transfer decisions only defer immutable objects: they never alter references, heads, or originals.
const mobileMedia=(s,dir,id,size)=>{
 const p=s.linkPolicy;if(!p)return true;
 const link=p.link,cell=!['wifi','wired','unmetered','offline'].includes(link)
 if(cell&&(!p.mobileText||(size>=1048576&&!p.mobileOriginals)))return false
 if(dir==='upload')return true
 if(p.mode==='wifi'&&!['wifi','wired'].includes(link))return false
 const explicit=s.pins?.has(id)||s.requests?.has(id)
 if(p.mode==='manual')return !!explicit
 if(p.mode==='smart'&&cell&&size>=1048576&&!explicit)return false
 return true
}
const mediaName=(f,attrs)=>String(attrs?.name||attrs?.filename||attrs?.fileName||attrs?.alt||(String(f.ID).split('.').slice(1).join('.')||'附件').toUpperCase()+' 原件').slice(0,100)


function connect(api){
 let session,view,busy=false,timer,errors=0,status='未连接',warnings=[],again=false
 let badge,cloudSheet,oldButton,holdPending=false,rememberedHold=false,holdLocal='',holdError=false
 const providerNames={webdav:'WebDAV',s3:'S3 / R2',hub:'砚记同步服务',folder:'同步文件夹',saf:'Android 文档目录',sftp:'SFTP',github:'GitHub 私有库',gitea:'Gitea',forgejo:'Forgejo',peer:'局域网直连',onedrive:'OneDrive',googledrive:'Google Drive',dropbox:'Dropbox'}
 const statusFor=()=>{
  const s=session;if(holdError)return '暂停状态待确认';if(!s)return rememberedHold?'同步已暂停':'已保存到本机'
  if(holdPending)return '正在切换同步状态'
  if(s.userHold||s.paused&&(s.firstConfirmed||errors))return /重新登录|拒绝认证|凭据|已撤销/.test(status)?'需要重新登录':'同步已暂停'
  if(s.paused&&!s.firstConfirmed)return '等待首次核对'
  if(s.holdForLink||navigator.onLine===false&&s.cfg.Provider!=='folder')return '已离线保存'
  if(warnings.length)return warnings.length+' 项需要确认'
  if(busy||s.working)return '正在同步'
  if(s.heldUploads?.size)return '正文已核对 · '+s.heldUploads.size+' 个原件待上传'
  if(s.heldDownloads?.size)return '正文已同步 · '+s.heldDownloads.size+' 个原件待下载'
  return s.lastOK?'已同步':'已保存到本机'
 }
 function dismissCloud(){cloudSheet?.remove();cloudSheet=null;badge?.setAttribute('aria-expanded','false')}
 async function holdSync(want){
  if(holdPending)return;const s=session,local=api.vault();if(!local||s&&s.cfg.Local!==local)return
  holdPending=true
  try{
   if(want&&s){s.userHold=true;s.paused=true;clearTimeout(timer);s.restoreJob=!!s.background||s.restoreJob;for(let i=0;busy&&i<360;i++)await new Promise(ok=>setTimeout(ok,250));if(busy)fail('已停止新任务，本轮请求尚未结束，请稍后重试暂停。');await disable(s)}
   if(api.tree||api.pick){
    const r=await api.send({Local:local,Op:want?'persistent-pause':'persistent-unpause',Confirm:true})
    if(!r||r.Error||(want?r.Paused!==true:r.Resumed!==true))fail('设备尚未确认切换，请重新核对。')
   }
   if(api.vault()!==local||s&&session!==s)return
   rememberedHold=want;holdLocal=want?local:'';holdError=false
   if(s){
    await store(s.scope+':user-hold',want||null);s.userHold=want;s.paused=want
    if(!want){if(s.restoreJob){s.restoreJob=false;await toggle()}schedule(30)}
   }else if(!want){checkedLocal='';lastRetry=0;maybeReconnect()}
   report(want?'已暂停同步；本机仍可以编辑。':'已继续，正在重新核对远端。')
  }catch(e){if(want&&api.vault()===local){holdError=true;holdLocal=local;rememberedHold=true}throw e}finally{holdPending=false;paint();cloudPaint()}
 }
 function cloudPaint(){
  if(!session||session.cfg.Local!==api.vault())document.getElementById('ink-sync-readonly-hint')?.remove()
  let actual='';try{actual=api.vault()||''}catch{};if(holdLocal&&actual!==holdLocal){rememberedHold=false;holdError=false;holdLocal=''};const s=session,bar=document.querySelector('#status-bar')
  if(!bar||!s&&!rememberedHold){dismissCloud();badge?.remove();badge=null;if(oldButton){oldButton.style.display=oldButton.dataset.beforeInkDisplay||'';delete oldButton.dataset.beforeInkDisplay;oldButton=null}return}
  if(!badge?.isConnected){
   oldButton=bar.querySelector('#status-sync');if(oldButton){oldButton.dataset.beforeInkDisplay=oldButton.style.display||'';oldButton.style.display='none'}
   badge=document.createElement('button');badge.type='button';badge.className='ink-unified-cloud';badge.setAttribute('aria-haspopup','dialog');badge.style.cssText='color:var(--accent,var(--brand-ink,currentColor));display:inline-flex;align-items:center;gap:4px;white-space:nowrap;border:0;background:transparent;min-height:28px;padding:2px 5px'
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','15');svg.setAttribute('height','15');svg.setAttribute('aria-hidden','true');const line=document.createElementNS(svg.namespaceURI,'path');line.setAttribute('d','M6 18a5 5 0 0 1-.6-9.96A7 7 0 0 1 19 8.7a4.7 4.7 0 0 1-.4 9.3H6Z');line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','1.7');line.setAttribute('stroke-linejoin','round');svg.append(line);badge.append(svg,document.createElement('span'))
   if(oldButton)oldButton.before(badge);else bar.append(badge)
   badge.onclick=e=>{if(!e.isTrusted)return;if(cloudSheet){dismissCloud();return}openCloud()};badge.setAttribute('aria-expanded','false')
  }
  const label=statusFor();badge.lastChild.textContent=label;badge.setAttribute('aria-label','同步状态：'+label);badge.title=label
  if(cloudSheet?.isConnected)cloudUpdate()
 }
 function openCloud(){
  dismissCloud();cloudSheet=el('section');cloudSheet.setAttribute('role','dialog');cloudSheet.setAttribute('aria-label','当前同步状态');cloudSheet.className='ink-unified-cloud-detail';cloudSheet.style.cssText='position:fixed;z-index:1250;width:min(310px,calc(100vw - 24px));box-sizing:border-box;display:grid;gap:9px;padding:14px;border-radius:14px;border:1px solid var(--accent-border,rgba(120,120,120,.28));background:var(--panel,var(--paper,Canvas));color:var(--ink,CanvasText);box-shadow:0 6px 26px rgba(0,0,0,.13)'
  cloudSheet.style.maxHeight='calc(100dvh - 24px)';cloudSheet.style.overflowY='auto'
  const title=el('strong'),sub=el('small'),statusline=el('small'),textQueue=el('label','正文核对'),filesQueue=el('label','附件传输'),buttons=el('div')
  const progress=parent=>{const p=el('progress');p.max=1;p.style.cssText='width:100%;height:6px;accent-color:var(--accent,var(--brand-ink,currentColor))';parent.style.cssText='display:grid;gap:3px;font-size:12px';parent.append(p);return p}
  const tb=progress(textQueue),fb=progress(filesQueue),run=el('button','立即同步'),pause=el('button'),close=el('button','关闭')
  buttons.style.cssText='display:flex;gap:6px;flex-wrap:wrap';for(const x of [run,pause,close]){x.type='button';x.className='neutral';buttons.append(x)}close.onclick=dismissCloud
  run.onclick=e=>{const s=session;if(e.isTrusted&&s&&!s.userHold&&!s.paused&&!holdPending){errors=0;schedule(0)}}
  pause.onclick=e=>{if(e.isTrusted)void holdSync(holdError||!(session?.userHold||rememberedHold)).catch(x=>report(x.message))}
  cloudSheet.append(title,sub,statusline,textQueue,filesQueue,buttons);cloudSheet.parts={title,sub,statusline,tb,fb,run,pause};document.body.append(cloudSheet);badge.setAttribute('aria-expanded','true');cloudUpdate();placeCloud()
 }
 function placeCloud(){if(!cloudSheet||!badge)return;const box=badge.getBoundingClientRect(),w=cloudSheet.offsetWidth,h=cloudSheet.offsetHeight,v=window.visualViewport,x=v?.offsetLeft||0,y=v?.offsetTop||0,W=v?.width||innerWidth,H=v?.height||innerHeight;const clamp=(n,lo,hi)=>Math.min(Math.max(n,lo),Math.max(lo,hi));cloudSheet.style.left=clamp(box.right-w,x+12,x+W-12-w)+'px';cloudSheet.style.top=clamp(box.top-h-6>=y+12?box.top-h-6:box.bottom+6,y+12,y+H-12-h)+'px'}
 window.addEventListener('resize',placeCloud);window.visualViewport?.addEventListener('resize',placeCloud)
 function cloudUpdate(){
  const p=cloudSheet?.parts;if(!p)return;const s=session;p.title.textContent=statusFor();p.sub.textContent=(providerNames[s?.cfg.Provider]||'此笔记库')+(s?.lanOnly?' · 局域网优先':'')+(s?.lastOK?' · 最近成功 '+new Date(s.lastOK).toLocaleTimeString():'');p.statusline.textContent=status
  p.tb.max=Math.max(1,s?.textTotal||1);p.tb.value=Math.min(p.tb.max,s?.textDone||0)
  p.fb.max=Math.max(1,s?.partTotal||1);p.fb.value=Math.min(p.fb.max,s?.partDone||0)
  p.run.disabled=!s||busy||s.paused||holdPending||holdError;p.pause.disabled=holdPending||!!(s?.paused&&!s.userHold&&!rememberedHold);p.pause.textContent=holdError?'重试暂停':s?.userHold||rememberedHold?'继续同步':'暂停同步'
 }
 document.addEventListener('pointerdown',e=>{if(cloudSheet&&!cloudSheet.contains(e.target)&&!badge?.contains(e.target))dismissCloud()},{capture:true})
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&cloudSheet){dismissCloud();badge?.focus({preventScroll:true})}})


 let strip=null
 const thumbStrip=()=>{const s=session,host=document.querySelector('#status-bar');if(!s||!host||!api.current){strip?.remove();strip=null;return}
   const id=api.current(),r=Object.values(s.rows||{}).find(x=>x.id===id),rows=(r?.pending||[]).map(p=>({a:p.node?.attrs?.assetId,label:p.node?.attrs?.name||'图片预览'})).filter(x=>s.previewURLs?.has(x.a))
   if(!rows.length){strip?.remove();strip=null;return}
   if(!strip||!strip.isConnected){strip=el('aside');strip.className='ink-sync-thumbnails';strip.setAttribute('aria-label','原件待下载 · 图片预览');strip.style.cssText='padding:4px 10px;display:flex;align-items:center;gap:7px;overflow-x:auto;max-width:100%;min-width:0;box-sizing:border-box';host.before(strip)}
   const key=rows.slice(0,8).map(x=>s.previewURLs.get(x.a)).join('|');if(strip.dataset.urls===key)return;strip.dataset.urls=key;strip.replaceChildren()
   strip.append(el('small','附件预览'));for(const x of rows.slice(0,8)){const im=el('img');im.alt=x.label;im.src=s.previewURLs.get(x.a);im.style.cssText='height:38px;max-width:70px;object-fit:contain;border-radius:5px';strip.append(im)}
 }
 const report=m=>{status=m;if(view)view.message.textContent=m;thumbStrip();cloudPaint()}
 const schedule=(ms=600)=>{clearTimeout(timer);if(session&&!session.paused)timer=setTimeout(round,ms)}
 const hidden=s=>document.hidden&&!(s.background&&api.pick)
 const known=s=>Object.fromEntries(Object.entries(s.rows).filter(([,r])=>r.rev).map(([k,r])=>[k,r.rev]))
 async function queue(s){
  if(!api.tree||s!==session||!s.background||s.paused||!api.ready())return
  const turn=++s.queueVersion
  try{
   const Saves=[]
   for(const current of api.notes()){
    if(current.trash||Saves.length>=64)continue
    const n=structuredClone(current),Item=await keyOf(s.cfg.Vault,n.id),row=s.rows[Item]
    if(!row?.rev||row.deleted||row.pending?.length||row.files?.length||warnings.some(w=>w.k===Item))continue
    const doc=project(n)
    if(assets(doc).size||row.hash===await fingerprint(doc))continue
    check(s,n)
    Saves.push({Item,Base:row.rev,Body:{Note:doc}})
    if(json(Saves).length>1800000){Saves.pop();break}
   }
   if(turn===s.queueVersion&&s.background&&api.ready())await call(s,'background-queue',{JobID:s.jobID,Version:turn,Known:known(s),Saves})
  }catch(e){if(s===session&&s.background&&api.ready())report('后台队列未更新，回到前台后重新核对。')}
 }
 async function disable(s){
  if(!s?.jobID)return
  if(s.stopping)return s.stopping
  s.queueVersion++
  const JobID=s.jobID
  try{
   s.stopping=(async()=>{
    if(s.opening)await s.opening.catch(()=>{})
    if(api.tree){
     const r=await api.send({...s.cfg,JobID,Op:'background-stop'})
     if(!r?.Stopped||r.Error)fail('后台任务尚未确认停止，请重试。')
    }
    s.background=false;s.jobID=''
   })()
   await s.stopping
  }finally{s.stopping=null}
 }
 async function toggle(){
  const s=session
  if(!s||s.pendingAdmin||s.disconnecting)return
  s.pendingAdmin=true;clearTimeout(timer)
  try{
   if(s.jobID){await disable(s);return}
   for(let i=0;busy&&i<60;i++)await new Promise(resolve=>setTimeout(resolve,100))
   if(busy||s.paused)fail('请先完成首次对账。')
   check(s)
   if(s.disconnecting)return
   s.lanOnly=!!(view&&!view.localLink.hidden&&view.localCheck.checked)
   s.jobID=crypto.randomUUID();s.queueVersion=0
   if(api.tree){
    s.opening=call(s,'background-start',{Confirm:true,LocalLink:!!s.lanOnly,JobID:s.jobID,Known:known(s)})
    try{await s.opening}catch(e){await disable(s);throw e}finally{s.opening=null}
   }
   if(s!==session||s.stopping||!s.jobID)return
   s.background=true
   await queue(s)
  }finally{s.pendingAdmin=false;paint();if(s===session)schedule(450)}
 }
 async function resumed(){
  const s=session
  if(s?.background&&api.tree&&!s.stopping){
   try{
    const r=await call(s,'background-status',{JobID:s.jobID})
    if(!r.Enabled||r.Paused){
     s.paused=true;await disable(s);report('后台同步已暂停，请检查授权和连接后再继续。');paint();return
    }
   }catch{if(s===session){s.paused=true;report('无法核实后台状态，已暂停。');paint()}return}
  }
  edited()
 }
 async function logout(s){
  if(s.cfg.ResumeHandle){const r=await api.send({Local:s.cfg.Local,ResumeHandle:s.cfg.ResumeHandle,Op:'resume-close'});if(!r?.Stopped)fail('自动重连会话尚未断开。');return}
  if(!['googledrive','onedrive','dropbox'].includes(s.cfg.Provider))return
  const result=await api.send({...s.cfg,Op:'logout'})
  if(!result||result.Error)fail('未能结束原库的网盘授权，请重试。')
 }
 async function leave(s){
  if(s!==session||s.leaving||s.disconnecting)return
  s.paused=true;s.leaving=true;freePreviews(s)
  try{
   await disable(s)
   if(s.grant){
    const r=await api.send({Provider:'webdav',Local:s.cfg.Local,Vault:s.cfg.Vault,Op:'pair-stop',Pair:s.grant})
    if(!r?.Pair)fail('原库的局域网授权未确认撤销。')
    delete s.grant
   }
   await logout(s)
   if(s===session){stop();maybeReconnect()}
  }catch(e){report(e.message||'原库未完全断开。');paint()}
  finally{s.leaving=false}
 }
 function cancelSeries(s,message){
  if(!s?.series)return
  clearTimeout(s.series.timer)
  s.series=null;s.seriesStatus=message||'定期备份已停止，已有备份保留。'
  paint()
 }
 function scheduleSeries(s,delay){
  const plan=s.series
  if(!plan||s!==session)return
  clearTimeout(plan.timer)
  // setTimeout overflows at ~24.8 days. Re-evaluate long monthly waits without running early.
  if(delay>1800000000){const due=Date.now()+delay;plan.timer=setTimeout(()=>scheduleSeries(s,Math.max(0,due-Date.now())),1800000000);return}
  plan.timer=setTimeout(async()=>{
   if(s!==session||plan!==s.series)return
   if(s.cfg.Local!==api.vault()){await leave(s);return}
   if(s.paused||s.disconnecting||busy||s.pendingAdmin||hidden(s)||!api.ready()){
    scheduleSeries(s,4000);return
   }
   busy=true;plan.running=true;clearTimeout(timer)
   s.seriesStatus='正在逐项校验独立备份…';paint()
   try{
    const r=await call(s,'backup',{Item:'generation',Target:plan.dest,Confirm:true})
    if(!r.Generation)fail('未收到备份目录。')
    if(plan!==s.series)return
    let restored;try{restored=await recordGeneration(s.cfg.Local,s.cfg.Vault,plan.dest,r.Generation)}catch{cancelSeries(s,'备份已完成，但本机未能登记恢复点。请保存编号 '+r.Generation+'；本轮不会重复创建。');return}
    plan.completed++;plan.errors=0
    const dir=plan.dest.Provider==='s3'?plan.dest.Prefix+'/'+r.Generation:r.Generation
    s.seriesStatus='已核验 '+plan.completed+' / '+plan.limit+' 份 · '+dir
    if(plan.rotate){s.seriesStatus='已核验 '+plan.completed+' 份 · 轮换恢复点 '+restored+' 个。较早备份仍在归档目录。';scheduleSeries(s,nextBackupDelay(plan.unit,Date.now()))}
    else if(plan.completed>=plan.limit)cancelSeries(s,s.seriesStatus+' · 已达上限，全部保留。')
    else scheduleSeries(s,plan.interval)
   }catch(e){
    if(plan!==s.series)return
    s.seriesStatus='备份未完成，上一份仍保留。'+(e.message||'')
    if(++plan.errors>=3||/授权|已暂停|密钥/.test(s.seriesStatus))cancelSeries(s,s.seriesStatus+' 定期备份已停止。')
    else scheduleSeries(s,Math.min(plan.interval,300000))
   }finally{
    plan.running=false;busy=false
    if(session===s){paint();schedule(200)}
   }
  },delay)
 }
 function stop(){
  hideCompare();freePreviews(session);strip?.remove();strip=null;
  if(session?.series){clearTimeout(session.series.timer);session.series=null}
  clearTimeout(timer);session=null;warnings=[];errors=0;report('已停止，凭据已从本次会话移除。');paint()
 }
 const call=async(s,op,data={})=>{
  if(s!==session||s.cfg.Local!==api.vault()){
   if(s===session)await leave(s)
   fail('已切换同步会话。')
  }
  if(s.userHold&&['hint-stage','scan','read','get','has','put','put-batch','commit','watch'].includes(op))fail('同步已手动暂停。')
  const reply=await api.send({...s.cfg,Op:op,...data})
  if(s!==session||s.cfg.Local!==api.vault()){if(s===session)await leave(s);fail('会话已关闭。')}
  if(s.userHold&&['hint-stage','scan','read','get','has','put','put-batch','commit','watch'].includes(op))fail('同步已手动暂停。');if(!reply||reply.Error){const e=Error(reply?.Error||'未收到有效结果。');e.previewSafe=reply?.PreviewSafe===true;e.kind=reply?.ErrorKind||'';throw e}
  return reply
 }
 async function preview(s,heads){
  const local=new Map(api.notes().map(n=>[n.id,n]))
  const details=[]
  for(const [k,versions] of Object.entries(heads)){
   for(const head of versions){
    if(head.deleted){details.push({title:'回收记录 · '+k.slice(0,8)});continue}
    if(head.kind==='folder'){
     const path=await folderName(s,k,head)
     details.push({k,head,path,title:'文件夹 · '+path+(api.folders().includes(path)?' · 本机已有':' · 本机没有')})
     continue
    }
    const {n,files}=await read(s,k,head)
    const existing=local.get(n.id)
    const diff=!existing?'本机没有':existing.trash?'本机在回收站':await fingerprint(existing)===await fingerprint(n)?'正文相同':'内容不同'
    let text=''
    mapDoc(n,x=>{if(text.length<100&&x.type==='text')text+=x.text;return x})
    details.push({k,head,title:n.folder+' / '+n.title+' · '+diff+' · '+files.length+' 份原件 · '+text.slice(0,100)})
   }
  }
  s.preview=details
 }
 async function restoreOne(s,d){
  if(busy||!s?.paused||session!==s)return
  busy=true
  try{
   if(d.path){
    check(s)
    if(api.folders().includes(d.path))fail('本机已有该文件夹，未改动。')
    await api.changeFolder(d.path,true);d.restored=true;report('已恢复独立文件夹，备份保持不变。');return
   }
   const copyId=await globalThis.InkDup30.recoveredId(s.cfg.Vault,d.k,d.head.rev);check(s);if(api.notes().some(n=>n.id===copyId)){d.restored=true;report('这一版本已恢复过，保留现有笔记或回收站记录。');return}
   const {n,files}=await read(s,d.k,d.head)
   const refs=assets(n)
   for(const f of files){
    const ref=refs.get(f.ID)
    const bytes=new Uint8Array(f.Size)
    let pos=0
    for(const part of f.Parts){
     const chunk=decode((await call(s,'get',{Ref:part})).Data)
     if(chunk.length!==part.size||await digest(chunk)!==part.sha256)fail('校验失败，未恢复笔记。')
     bytes.set(chunk,pos);pos+=chunk.length
    }
    if(pos!==f.Size||await digest(bytes)!==f.ID.slice(0,64))fail('恢复原件校验失败。')
    check(s)
    if((await api.put(bytes,ref.attrs.mime,{image:ref.image})).assetId!==f.ID)fail('恢复原件类型不一致。')
   }
   check(s);if(api.notes().some(n=>n.id===copyId))fail('恢复副本已存在，未覆盖。');n.id=copyId;n.title+='（恢复副本）'
   await trackIncomingPaths(s,()=>api.apply({...n,trash:false,versions:[],revision:0},'add'))
   d.restored=true;report('已恢复为独立副本。原笔记和备份保持不变。')
  }catch(e){report(e.message)}
  finally{busy=false;paint()}
 }
 async function replicate(s,op,target){
  if(busy||!s||session!==s||s.pendingAdmin||s.disconnecting||s.leaving)fail('请在本轮同步结束后再试。')
  const moving=op==='rotate'||op==='replicate'
  if(moving&&s.grant)fail('请先撤销旧库的直连授权，再迁移。')
  busy=true
  const was=s.paused;s.paused=true
  try{
   // A paused renderer alone cannot fence jobs already queued in Android.
   if(moving)await disable(s)
   report('正在复制并逐项校验已提交的历史与原件…')
   const r=await call(s,op,{Target:target,Confirm:true})
   if(moving)cancelSeries(s,'迁移已完成，原库定期备份已停止，已有备份保留。')
   report((op==='backup'?'已创建只读备份。':'已校验新库。请停止使用原库，在可信设备重新加入新库。')+'共有 '+Object.keys(r.Heads||{}).length+' 项。')
   s.paused=op==='backup'?was:true
  }catch(e){s.paused=was;throw e}
  finally{busy=false;paint();if(!s.paused)schedule(15000)}
 }

 async function start(cfg,op,transferredRows){
  if(busy||session)fail('请先停止当前会话。')
  if(!api.ready())fail('请等待本地保存完成。')
  busy=true
  const s=session={cfg:{...cfg,Local:api.vault()},rows:{},checks:new Set(),done:new Set(),first:true}
  try{
   report('正在核对库和存储能力…')
   let remote,degraded=false
   try{remote=await call(s,op)}catch(e){
    if(!e.previewSafe||op!=='join'||s.cfg.ReadOnly||session!==s||s.cfg.Local!==api.vault())throw e
    s.cfg.ReadOnly=cfg.ReadOnly=true;degraded=true
    remote=await call(s,'join')
   }
   s.capability=remote.Capability||null;s.downgraded=degraded||s.cfg.Provider==="saf";
   s.scope=await digest(json([s.cfg.Local,cfg.Provider,cfg.Endpoint,cfg.Provider==="hub"?"":cfg.Prefix,cfg.Vault,remote.Device,...(cfg.BackupID?[cfg.BackupID]:[])]))
   s.rows=await store(s.scope)||{}
   s.userHold=await store(s.scope+':user-hold')===true;if(s.userHold){s.paused=true;rememberedHold=true;holdLocal=s.cfg.Local};s.requests=new Set();s.pins=new Set();s.sendPreview=(op,data)=>call(s,op,data)
   if(api.mobilePolicy){s.linkPolicy=await api.mobilePolicy(s.cfg.Local);s.pins=new Set(await store(s.scope+':offline-pins-v1')||[])}
   if(transferredRows&&op==='join'&&!cfg.ReadOnly){
    // Only transfer proven common versions of this same vault after verified
    // migration. This preserves unsent editor changes; no transport/part ticket is reused.
    const seeded={...s.rows}
    for(const [item,row] of Object.entries(transferredRows)){const heads=remote.Heads?.[item]||[];if(!seeded[item]&&row?.rev&&heads.some(h=>h.rev===row.rev))seeded[item]=structuredClone(row)}
    if(session!==s||api.vault()!==s.cfg.Local)fail('笔记库已切换，迁移连接已取消。')
    await store(s.scope,seeded);s.rows=seeded
   }
   if(s!==session)return
   s.device=remote.Device
   if(cfg.ReadOnly)await preview(s,remote.Heads||{})
   const joined=Object.keys(remote.Heads||{}).length
   report('远端 '+joined+' 项，本机 '+api.notes().filter(n=>!n.trash).length+' 篇。确认后开始前台自动同步。')
   if(cfg.ReadOnly)report((degraded?'服务无法保证并发写入，已自动降级为':'')+'只读预览。请逐条核对，恢复只会添加独立副本。')
   s.paused=true
  }catch(e){if(session===s)session=null;throw e}
  finally{busy=false;paint()}
 }
 async function remember(s,k,row){
  const next={...s.rows,[k]:row}
  await store(s.scope,next);s.rows=next
 }
 function check(s,n){
  if(s.userHold)fail('同步已手动暂停。');if(session!==s||!api.ready()||s.cfg.Local!==api.vault()||hidden(s))fail('编辑器正在保存，稍后自动重试。')
  if(n){
   const current=api.notes().find(x=>x.id===n.id)
   if(!current||current.revision!==n.revision||current.trash!==n.trash||json(project(current))!==json(project(n)))fail('编辑期间内容已变化，已保护本机草稿。')
  }
 }
 async function read(s,k,head,refs){
  const {Body,Peer32:peer}=await call(s,'read',{Item:k,Rev:head.rev,...(refs?{Parents:refs}:{})})
  const n=project(Body.Note)
  if(k!==await keyOf(s.cfg.Vault,n.id))fail('笔记标识不匹配。')
  api.validate(n.doc)
  return {n,files:Body.Files||[],peer}
 }
 async function receive(s,k,head,local,copy=false){
  if(head.deleted){
   if(local&&!local.trash){check(s,local);await api.apply({...local,trash:true,deleted:Date.now(),updated:Date.now()},'trash')}
   await remember(s,k,{id:local?.id,rev:head.rev,deleted:true});return
  }
  const {n,files}=await read(s,k,head)
  if(copy){
   const source=k
   n.title+='（冲突副本）'
   for(let i=0;i<16;i++){
    n.id=await uuid('copy/'+source+'/'+head.rev+(i?'/'+i:''))
    const item=await keyOf(s.cfg.Vault,n.id)
    const existing=api.notes().find(x=>x.id===n.id)
    const previous=s.rows[item],versions=s.currentHeads?.[item]||[]
    const hash=await fingerprint(n)
    if(existing&&(existing.trash||await fingerprint(inflate(project(existing),previous))!==hash))continue
    if(versions.length){
     if(versions.length!==1||versions[0].deleted)continue
     const remote=await read(s,item,versions[0])
     if(await fingerprint(remote.n)!==hash||json(remote.files)!==json(files))continue
     if(!existing)await receive(s,item,versions[0])
     return
    }
    if(previous?.rev)continue
    check(s,existing)
    // Confirm a durable independent revision before resolving any original heads.
    const {Rev}=await call(s,'commit',{Item:item,Parents:[],Body:{Note:n,Files:files}})
    if(!existing)await receive(s,item,{rev:Rev})
    else await remember(s,item,{...previous,id:n.id,rev:Rev,hash,files})
    return
   }
   fail('冲突副本编号已被占用，保留全部原始版本。')
  }
  const hash=await fingerprint(n),pending=[]
  mapDoc(n,x=>{
   if(!['attachment','image'].includes(x.type))return x
   const label=marker(head.rev,pending.length)
   pending.push({label,node:x})
   return {type:'paragraph',content:[{type:'text',text:label}]}
  })
  check(s,local)
  if(!local&&api.notes().some(x=>x.id===n.id))fail('已出现同编号笔记，保留双方。')
  await trackIncomingPaths(s,()=>api.apply({...n,trash:false,versions:[],revision:local?.revision||0},local?'replace':'add'))
  await remember(s,k,{id:n.id,folder:n.folder,rev:head.rev,hash,pending,files})
 }
 async function download(s,k,local,row){
  const original=inflate(project(local),row),refs=assets(original)
  const complete=new Set()
  for(const f of row.files||[]){
   const ref=refs.get(f.ID)
   if(!ref)continue
   await loadPreview(s,f)
   if(s.done.has(f.ID)){complete.add(f.ID);continue}
   try{await api.read(ref.attrs);s.done.add(f.ID);complete.add(f.ID);continue}catch{}
   if(!mobileMedia(s,'download',f.ID,f.Size)){s.heldMedia.add(f.ID);s.heldDownloads.add(f.ID);continue}
   let partNo=0,offset=0
   const chunks=[]
   for(const part of f.Parts){
    const key=s.scope+':'+part.sha256
    let chunk=await store(key)
    if(!chunk||chunk.length!==part.size||await digest(chunk)!==part.sha256){
     if(!s.budget)return false
     s.budget--
     chunk=decode((await call(s,'get',{Ref:part,...(api.mobilePolicy?{MobileOriginalSize:f.Size}:{})})).Data)
     if(chunk.length!==part.size||await digest(chunk)!==part.sha256)fail('原件分块校验失败。')
     s.activePartKeys=f.Parts.map(p=>p.sha256)
     try{await staging(s,'put',part.sha256,chunk)}finally{s.activePartKeys=null}
    }
    partNo++;offset+=chunk.length;chunks.push(chunk);s.partTotal=f.Parts.length;s.partDone=partNo
    report('正在下载原件 '+partNo+' / '+f.Parts.length)
   }
   const bytes=new Uint8Array(offset)
   let pos=0;for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.length}
   if(offset!==f.Size||await digest(bytes)!==f.ID.slice(0,64))fail('原件校验失败，保留历史版本。')
   check(s,local)
   const saved=await api.put(bytes,ref.attrs.mime,{image:ref.image})
   if(saved.assetId!==f.ID)fail('原件类型不一致。')
   s.done.add(f.ID);complete.add(f.ID);s.requests.delete(f.ID)
   for(const part of f.Parts)await staging(s,'remove',part.sha256)
  }
  check(s,local)
  const pending=row.pending||[],keep=pending.filter(p=>!complete.has(p.node?.attrs?.assetId))
  if(keep.length===pending.length)return true
  const mapped=new Map(pending.filter(p=>complete.has(p.node?.attrs?.assetId)).map(p=>[p.label,p.node]))
  const partial=mapDoc(project(local),x=>{const label=x.type==='paragraph'&&x.content?.length===1&&x.content[0].text;if(!mapped.has(label))return x;const node=mapped.get(label);mapped.delete(label);return structuredClone(node)})
  if(mapped.size)fail('原件占位已改变，未覆盖笔记。')
  await trackIncomingPaths(s,()=>api.apply({...local,doc:partial.doc},'replace'))
  await remember(s,k,{...row,pending:keep})
  return true
 }
 async function prepare(s,n,row){
  const files=[]
  for(const [id,ref] of assets(n)){
   const prior=row?.files?.find(f=>f.ID===id)
   if(prior){files.push(prior);continue}
   if(!mobileMedia(s,'upload',id,Number(ref.attrs.size))){s.heldMedia.add(id);s.heldUploads.add(id);return null}
   // Cache only verified descriptors (not the bytes of every attachment).
   // In particular, don't re-read a different 50 MiB blob when the current
   // scheduling slice already exhausted its upload budget.
   s.fileMeta ||= new Map()
   let f=s.fileMeta.get(id),bytes=s.upload?.file?.ID===id?s.upload.bytes:null
   if(f&&f.Parts.every(p=>s.checks.has(p.sha256))){await maybeSendPreview(s,f,ref,bytes);files.push(f);continue}
   if(!s.budget)return null
   const loadBytes=async()=>{
    if(bytes)return bytes
    bytes=await api.read(ref.attrs)
    if(await digest(bytes)!==id.slice(0,64))fail('本机原件校验失败。')
    return bytes
   }
   if(!f){
    await loadBytes()
    f={ID:id,Size:bytes.length,Parts:[]}
    for(let i=0;i<bytes.length;i+=SIZE){
     const part=bytes.subarray(i,i+SIZE)
     f.Parts.push({sha256:await digest(part),size:part.length})
    }
    if(f.Parts.length<=8192){
     while(s.fileMeta.size&&(s.fileMeta.size>=128||s.fileMetaWeight+f.Parts.length>8192)){
      const old=s.fileMeta.keys().next().value;s.fileMetaWeight-=s.fileMeta.get(old).Parts.length;s.fileMeta.delete(old)
     }
     s.fileMeta.set(id,f);s.fileMetaWeight=(s.fileMetaWeight||0)+f.Parts.length
    }
    s.upload={file:f,bytes}
   }
   if(['github','gitea','forgejo'].includes(s.cfg.Provider)&&s.budget>1){
    const selected=[],chosen=new Set();let index=0
    for(const part of f.Parts){
     const offset=index++*SIZE;if(s.checks.has(part.sha256)||chosen.has(part.sha256))continue
     // The native batch checks every exact SHA again, including after a lost acknowledgement.
     if(!(await call(s,'has',{Ref:part,...(api.mobilePolicy?{MobileOriginalSize:f.Size}:{})})).Missing){s.checks.add(part.sha256);continue}
     chosen.add(part.sha256);selected.push([part,offset]);if(selected.length===Math.min(s.budget,3))break
    }
    if(selected.length){
     await loadBytes();s.upload={file:f,bytes};const Batch=selected.map(([part,offset])=>({Ref:part,Data:encode(bytes.subarray(offset,offset+part.size))}))
     const ext=api.mobilePolicy?{MobileOriginalSize:f.Size}:{}
     if(Batch.length===1)await call(s,'put',{...Batch[0],...ext});else await call(s,'put-batch',{Batch,...ext})
     for(const [part] of selected)s.checks.add(part.sha256);s.budget-=selected.length
     report('已校验 '+selected.length+' 个原件分块')
    }
   }
   let i=0
   for(const part of f.Parts){
    const offset=i++*SIZE
    if(s.checks.has(part.sha256))continue
    if(!s.budget)return null
    const {Missing}=await call(s,'has',{Ref:part,...(api.mobilePolicy?{MobileOriginalSize:f.Size}:{})})
    if(Missing){
     s.budget--;await loadBytes();s.upload={file:f,bytes}
     await call(s,'put',{Ref:part,Data:encode(bytes.subarray(offset,offset+part.size)),...(api.mobilePolicy?{MobileOriginalSize:f.Size}:{})})
    }
    s.checks.add(part.sha256)
    report('正在上传原件 '+i+' / '+f.Parts.length)
   }
   await maybeSendPreview(s,f,ref,bytes);files.push(f)
  }
  return files
 }
 const folderKey=(v,name)=>uuid('inkstone/folder/'+v+'/'+name)
 async function trackIncomingPaths(s,action){
  const before=new Set(api.folders?.()||[]);const result=await action()
  if(session===s&&s.cfg.Local===api.vault()){s.incomingPaths??=new Set();for(const p of api.folders?.()||[])if(!before.has(p))s.incomingPaths.add(p)}
  return result
 }
 async function logicalFolder(v,name){const e=api.folderRegistry?globalThis.InkstoneFolderIDs.entry(api.folderRegistry(),name):{origin:name};return e.id||folderKey(v,e.origin)}
 const validFolder=p=>typeof p==='string'&&p.length>0&&p.length<=100&&p!=='未分类'&&p.split('/').every(part=>part&&part.trim()===part&&part!=='.'&&part!=='..'&&!/[\\\x00-\x1f\x7f]/.test(part))
 async function folderName(s,k,head){
  const {Body}=await call(s,'read',{Item:k,Rev:head.rev})
  if(!validFolder(Body.Folder)||(Body.FolderID?Body.FolderID!==k||!globalThis.InkstoneFolderIDs.idOK(k):k!==await folderKey(s.cfg.Vault,Body.Folder)))fail('文件夹标识不匹配，已暂停。')
  return Body.Folder
 }
 async function syncFolder(s,k,local,heads){
  const row=s.rows[k],head=heads[0]
  if(!head&&row?.rev)fail('远端缺少已确认的文件夹，已暂停。')
  if(!api.folders||!api.changeFolder)fail('此版本不支持文件夹同步，已暂停。')
  if(heads.some(h=>h.kind!=='folder')||row&&row.kind!=='folder')fail('文件夹类型已改变，已暂停。')
  const live=heads.find(h=>!h.deleted)
  // The path is a versioned field, not an identity. Never reuse the old name when a distinct folder has since occupied it.
  const current=local&&api.folders().includes(local)&&await logicalFolder(s.cfg.Vault,local)===k?local:undefined
  const incoming=live?(row?.rev===live.rev&&row.name?row.name:await folderName(s,k,live)):undefined
  let name=current||incoming||row?.name
  if(!name)return
  if(!validFolder(name)||!globalThis.InkstoneFolderIDs.idOK(k))fail('文件夹身份无效，已保留。')
  if(!current&&!row&&!live)return
  const present=!!current
  const token=json([k,current,incoming,row?.name,row?.rev,heads.map(h=>h.rev)])
  const action=s.choice?.token===token?s.choice.action:''
  const ask=(text,options)=>warn(k,'文件夹「'+name+'」 · '+text,options.map(([text,action])=>({token,text,action})))
  const record=(rev,deleted=false)=>remember(s,k,{kind:'folder',name,rev,deleted})
  if(!current&&incoming&&api.folders().includes(incoming)&&await logicalFolder(s.cfg.Vault,incoming)!==k){
   const entry=globalThis.InkstoneFolderIDs.entry(api.folderRegistry(),incoming)
   if(entry.id||entry.origin!==incoming||Object.entries(s.rows).some(([other,r])=>other!==k&&r.kind==='folder'&&!r.deleted&&r.name===incoming)){ask('本机存在独立创建的同名目录；请先更名，未合并。',[]);return}
   if(!s.incomingPaths?.has(incoming)&&action!=='folderAdopt'){ask('本机已有这个旧目录，请核对后关联到同一远端文件夹。',[['关联现有目录','folderAdopt']]);return}
  }

  const contains=f=>f===name||f?.startsWith(name+'/')
  const occupied=()=>api.folders().some(f=>f!==name&&contains(f))||api.notes().some(n=>!n.trash&&contains(n.folder))
  const publish=async gone=>{
   check(s)
   if((!!current)!==Boolean(api.folders().includes(name)&&await logicalFolder(s.cfg.Vault,name)===k))fail('编辑期间文件夹发生变化，已保留。')
   if(gone&&(occupied()||Object.values(s.rows).some(r=>!r.deleted&&(r.kind==='folder'?r.name!==name&&contains(r.name):contains(r.folder))))){
    warn(k,'文件夹「'+name+'」仍有内容，请先逐条核对笔记和子文件夹。');return
   }
   const {Rev}=await call(s,'commit',{Item:k,Kind:'folder',Delete:gone,Body:gone?undefined:{Folder:name,...(k!==await folderKey(s.cfg.Vault,name)?{FolderID:k}:{})},Parents:heads.map(h=>h.rev),Confirm:!!action})
   await record(Rev,gone)
  }
  const apply=async(add)=>{
   check(s)
   if(!add&&occupied())fail('文件夹非空，已保留本机内容。')
   if(add&&api.folders().includes(name)){
    if(await logicalFolder(s.cfg.Vault,name)!==k){
     // Accept only an implicit path added by notes already received from this same sync library.
     const pathEntry=globalThis.InkstoneFolderIDs.entry(api.folderRegistry(),name)
     if(pathEntry.id||pathEntry.origin!==name||Object.entries(s.rows).some(([id,r])=>id!==k&&r.kind==='folder'&&!r.deleted&&r.name===name)||!s.incomingPaths?.has(name)&&action!=='folderAdopt')fail('存在另一个同名文件夹，请先更名；未合并。')
     await api.bindFolder(name,k)
    }
   }else if(api.folders().includes(name)!==add)await trackIncomingPaths(s,()=>api.changeFolder(name,add,add?k:null))
  }
  if(!head){if(present&&(!s.incomingPaths?.has(name)||globalThis.InkstoneFolderIDs.entry(api.folderRegistry(),name).id))await publish(false);return}
  if(heads.length>1){
   if(!live&&!present){await record(head.rev,true);return}
   if(action==='folderKeep'){await publish(false);await apply(true);return}
   ask('出现并发版本，尚未删除任何内容',[['保留文件夹','folderKeep']]);return
  }
  if(head.deleted){
   if(!present){if(row?.rev!==head.rev||!row.deleted)await record(head.rev,true);return}
   if(action==='folderKeep'){await publish(false);return}
   if(action==='folderAccept'){await apply(false);await record(head.rev,true);return}
   const options=[['保留并恢复到远端','folderKeep']]
   if(!occupied())options.unshift(['移除本机空文件夹','folderAccept'])
   ask(occupied()?'远端已移除，本机非空，已保护':'远端已移除，等待核对',options);return
  }
  if(current&&incoming&&current!==incoming){
   if(row?.rev===head.rev||action==='keepLocalPath'){await publish(false);return}
   if(row?.name===current||action==='useRemotePath'){
    if(api.folders().includes(incoming)&&await logicalFolder(s.cfg.Vault,incoming)!==k&&Object.values(s.rows).some(r=>r.kind==='folder'&&!r.deleted&&r.name===incoming)){ask('目标路径已有另一文件夹，请先更名',[]);return}
    await trackIncomingPaths(s,()=>api.moveSyncedFolder(current,incoming,k));name=incoming;await record(head.rev);return
   }
   ask('两端分别改名，两个版本均已保留',[['保留本机名称','keepLocalPath'],['采用远端名称','useRemotePath']]);return
  }
  if(present){if(row?.rev!==head.rev)await record(head.rev);return}
  if(!row||action==='folderCancel'){await apply(true);await record(head.rev);return}
  if(action==='folderDelete'){await publish(true);return}
  ask('等待确认移除文件夹',[['确认移除空文件夹','folderDelete'],['取消移除文件夹','folderCancel']])
 }
 let comparison=null
 function hideCompare(){if(comparison){comparison.dialog.remove();comparison=null}}
 // SPDX-License-Identifier: GPL-3.0-only
// SPDX-License-Identifier: GPL-3.0-only
// Conservative multi-way 3-way merge. All versions are complete projected notes, never text flattened.
const InkMerge32=(()=>{
 const eq=(a,b)=>normal(a)===normal(b),normal=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const ambiguous=Symbol('ambiguous'), choose=(b,vs)=>{const changed=vs.filter(v=>!eq(b,v));return changed.every(x=>eq(changed[0],x))?(changed.length?changed[0]:b):ambiguous};
 const blockId=b=>b?.attrs?.blockId;
 function doc(base,vs){let whole=choose(base,vs);if(whole!==ambiguous)return whole;
  if(![base,...vs].every(d=>d?.type==='doc'&&Array.isArray(d.content)))return ambiguous;
  const hdr=d=>Object.fromEntries(Object.entries(d).filter(([k])=>k!=='content'));const header=choose(hdr(base),vs.map(hdr));if(header===ambiguous)return ambiguous;
  // IDs for older unstamped but unchanged blocks use their complete canonical body. Duplicates are ambiguous.
  // Refuse replacing unmapped legacy blocks on two branches: cannot confuse a rewritten paragraph with independent insertions.
  const keys=d=>d.content.map(b=>blockId(b)?'id:'+blockId(b):'legacy:'+normal(b));
  const bkeys=keys(base),vkeys=vs.map(keys);if(bkeys.length>10000||vkeys.some(k=>k.length>10000))return ambiguous;
  if([bkeys,...vkeys].some(q=>new Set(q).size!==q.length))return ambiguous;
  const vmembership=vkeys.map(a=>new Set(a));if(bkeys.some(k=>k.startsWith('legacy:')&&vmembership.some(a=>!a.has(k))))return ambiguous;
  const bm=new Map(bkeys.map((k,i)=>[k,base.content[i]])),vm=vkeys.map((a,j)=>new Map(a.map((k,i)=>[k,vs[j].content[i]])));
  const result=new Map();for(const k of new Set([ ...bm.keys(), ...vm.flatMap(m=>[...m.keys()]) ])){let v=choose(bm.get(k),vm.map(m=>m.get(k)));if(v===ambiguous)return ambiguous;if(v!==undefined)result.set(k,v)}
  // Take an explicit reorder only when every reordered branch agrees. Additions keep their actual anchors.
  const bk=bkeys.filter(k=>result.has(k)),bset=new Set(bk);
  const changedOrder=vkeys.map(a=>a.filter(k=>bset.has(k))).filter(a=>{const present=new Set(a);return !eq(a,bk.filter(k=>present.has(k)))});
  if(changedOrder.some(a=>a.length!==bk.length||!eq(a,changedOrder[0])))return ambiguous;
  const order=changedOrder[0]||bk, next=new Map(order.map((k,i)=>[k,order[i+1]])),edges=new Map([...result.keys()].map(k=>[k,new Set()])),deg=new Map([...result.keys()].map(k=>[k,0]));
  function edge(a,b){if(a&&b&&!edges.get(a).has(b)){edges.get(a).add(b);deg.set(b,deg.get(b)+1)}}
  for(const k of order)edge(k,next.get(k));for(const a of vkeys){let prev;for (const k of a.filter(k=>result.has(k))){if(!bset.has(k)||!bset.has(prev))edge(prev,k);prev=k}}
  // Stable lexical tie-break for concurrent insertions with identical anchors.
  let ready=[...result.keys()].filter(k=>!deg.get(k)).sort().reverse(),out=[];while(ready.length){const k=ready.pop();out.push(result.get(k));for(const v of edges.get(k)){deg.set(v,deg.get(v)-1);if(!deg.get(v)){ready.push(v);ready.sort().reverse()}}}
  return out.length===result.size?{...header,content:out}:ambiguous
 }
 function merge(b,vs){if(!b||!vs.length||vs.some(n=>n.id!==b.id))return null;const out={};for(const k of new Set([...Object.keys(b),...vs.flatMap(Object.keys)])){
  const value=k==='doc'?doc(b.doc,vs.map(n=>n.doc)):k==='updated'?Math.max(...vs.map(n=>n.updated)):choose(b[k],vs.map(n=>n[k]));if(value===ambiguous)return null;if(value!==undefined)out[k]=value
 }return structuredClone(out)}
 function candidates(states,device,localHash){const unique=new Map();for(const v of states){if(v.hash===localHash||v.own||device&&v.sources.includes(device))continue;
  const old=unique.get(v.hash);if(!old||v.n.updated>old.n.updated||v.n.updated===old.n.updated&&v.h.rev<old.h.rev)unique.set(v.hash,v)}
  return [...unique.values()].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:a.h.rev>b.h.rev?1:0))}
 function content(n){return JSON.stringify({title:n.title,folder:n.folder,tags:n.tags,star:n.star,doc:n.doc},(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?(k==='attrs'&&!Object.keys(v).some(x=>x!=='blockId')?undefined:Object.fromEntries(Object.keys(v).sort().filter(x=>!(k==='attrs'&&x==='blockId')).map(x=>[x,v[x]]))):v)}
 return {merge,candidates,content}
})();
// SPDX-License-Identifier: GPL-3.0-only
// Background convergence and locally durable, revision-scoped resolutions. No secrets leave the native bridge.
function makeConflict32(A){
 const {api,json,project,inflate,hash,key,uuid,assets,marker,mapDoc,call,read,receive,remember,check,prepare,track,store,compare,refresh,session}=A;
 const versions=(heads)=>heads.map(h=>h.rev).sort(),freeze=x=>structuredClone(x);
 const notices=new Map();let activeSession=null,oldBox=null,frame=0;
 function redraw(){frame=0;const s=session(),id=api.current?.(),entry=s&&notices.get(id),host=document.querySelector('#editor'),identity=entry&&entry.s===s&&entry.token;
  if(!host||!identity||s.userHold||s.cfg.Local!==api.vault()){oldBox?.remove();oldBox=null;return}
  if(oldBox?.isConnected&&oldBox._token===identity)return;oldBox?.remove();const box=document.createElement('aside'),text=document.createElement('span'),btn=document.createElement('button');
  box.className='ink32-fork-notice';box.setAttribute('role','status');text.textContent='此笔记有重叠修改，已保留独立副本。';btn.type='button';btn.textContent='查看版本';btn.onclick=e=>{if(e.isTrusted)void compare(s,{k:entry.k,compare:{id,token:entry.token}}).catch(()=>{refresh()})};box.append(text,btn);host.before(box);oldBox=box;box._token=identity
 }
 const repaint=()=>{if(!frame)frame=requestAnimationFrame(redraw)};document.addEventListener('click',repaint,true);document.addEventListener('keyup',repaint,true);
 function drop(n){if(n&&notices.delete(n.id))repaint()}
 const stale=()=>{throw Error('版本已变化，请重新核对；已保存本机内容。')};
 const qid=k=>'cf32:'+k, same=(a,b)=>json(a)===json(b);
 async function start(s){if(activeSession!==s){activeSession=s;notices.clear();repaint()}s.c32q=new Map((await InkLocal32.list(s)).filter(r=>r.kind==='resolve32').map(r=>[r.item,r]));}
 function descriptors(lists){const m=new Map;for(const f of lists.flat()){const old=m.get(f.ID);if(old&&(old.Size!==f.Size||!same(old.Parts,f.Parts)))throw Error('原件描述不一致，已保留各版本。');m.set(f.ID,f)}return [...m.values()]}
 async function inspect(s,k,heads){const row=s.rows[k],refs=[...new Set([...(row?.rev?[row.rev]:[]),...versions(heads)])],sig=json(refs);s.c32cache ||= new Map();let saved=s.c32cache.get(k);if(saved?.sig===sig)return saved;
  const list=[];for(const h of heads.filter(h=>!h.deleted)){const info=await read(s,k,h,refs);const sources=Array.isArray(info.peer?.Devices)?info.peer.Devices:[];list.push({...info,sources,own:!!row?.rev&&h.rev===row.rev&&!!row.hash&&sources.includes(s.device),hash:await hash(info.n),h:{...h,updated:info.n.updated,deviceName:sources.find(id=>id!==s.device)?.slice(0,8)||sources[0]?.slice(0,8)||'来源设备未知'}})}
  const base=row?.rev&&list.length&&list.every(v=>v.peer?.Base===list[0].peer?.Base)?list[0].peer?.Base:null;
  saved={sig,list,base};if(s.c32cache.size>=40)s.c32cache.delete(s.c32cache.keys().next().value);s.c32cache.set(k,saved);return saved
 }
 async function applyLocal(s,k,n,files,local,stamp,extras={},available=local){
  const material=freeze(n),pending=[],keep=new Map((available&&assets(project(available)))||[]),known=new Set(files.map(f=>f.ID));for(const id of assets(material).keys())if(!keep.has(id)&&!known.has(id))throw Error('缺少原件描述，原有笔记已保留。');
  mapDoc(material,b=>{if(!['attachment','image'].includes(b.type)||keep.has(b.attrs.assetId))return b;const label=marker(stamp,pending.length);pending.push({label,node:b});return {type:'paragraph',content:[{type:'text',text:label}]}});
  api.validate(material.doc);check(s,local);if(!local&&api.notes().some(n=>n.id===material.id))stale();
  await track(s,()=>api.apply({...material,trash:false,versions:[],revision:local?.revision||0},local?'replace':'add'));
  await remember(s,k,{...(s.rows[k]||{}),id:n.id,title:n.title,folder:n.folder,files,pending,...extras});
 }
 async function preserve(s,k,v){const tag='cf32/copy/'+k+'/'+v.hash,sig=s.scope+':copy32:'+k+':'+v.hash;if(await store(sig))return;
  for(let attempt=0;attempt<16;attempt++){const id=await uuid(tag+(attempt?'/'+attempt:'')),item=await key(s.cfg.Vault,id),n=freeze(v.n);n.id=id;n.title+='（冲突副本）';
   const old=api.notes().find(x=>x.id===id),row=s.rows[item],hsh=await hash(n);
   if(old&&(old.trash||await hash(inflate(project(old),row))!==hsh)&&row?.copyOrigin32!==k)continue;
   if(!old){if(row?.rev||(s.currentHeads?.[item]||[]).length)continue;await applyLocal(s,item,n,v.files,null,v.h.rev,{copyOrigin32:k},v.local)}
   await store(sig,{id,rev:v.h.rev});return
  }throw Error('副本身份已被占用，原有版本已保留。')
 }
 async function localBranch(s,k,n,local,heads,row,hsh,list){
  // Publish an unrepresented offline edit as a fork, never make a divergent remote version its parent.
  if(!row?.rev||row.deleted||hsh===row.hash||list.some(v=>v.hash===hsh)||heads.some(h=>h.deleted))return false;
  const refs=assets(n);if((row.files||[]).some(f=>!refs.has(f.ID)))return false;
  const files=await prepare(s,n,row);if(!files)return false;check(s,local);const {Rev}=await call(s,'commit',{Item:k,Parents:[row.rev],Body:{Note:n,Files:files}});
  await remember(s,k,{...row,id:n.id,title:n.title,hash:hsh,rev:Rev,files});return true
 }
 async function commit(s,k,local,n,heads,allFiles){const row=s.rows[k],known=descriptors([row?.files||[],...allFiles]),files=await prepare(s,n,{...row,files:known});
  if(!files)return false;const hsh=await hash(n),parents=versions(heads);check(s,local);
  const {Rev}=await call(s,'commit',{Item:k,Parents:parents,StrictHeads32:true,Confirm:true,Body:{Note:n,Files:files}});check(s,local);
  if(await hash(inflate(project(local),row))!==hsh)await applyLocal(s,k,n,files,local,Rev,{rev:Rev,hash:hsh,deleted:false});
  else await remember(s,k,{...row,id:n.id,title:n.title,folder:n.folder,rev:Rev,hash:hsh,files,deleted:false});drop(local);return true
 }
 async function replay(s,k,local,heads,r){if(!local||local.trash||s.cfg.ReadOnly)return false;
  const row=s.rows[k],current=await hash(inflate(project(local),row)),wanted=await hash(r.note),basis=versions(heads);
  if(!same(r.basis,basis)){
   // A lost acknowledgement can already have persisted the identical result. Do not duplicate the write.
   // Otherwise keep the local decision as a new local edit; reconcile against the new remote heads as ordinary divergence.
   if(current!==wanted&&current===r.localHash){await applyLocal(s,k,r.note,r.files,local,r.basis[0]||'local');return false}
   if(current!==wanted)await preserve(s,k,{n:r.note,hash:wanted,files:r.files,h:{rev:r.basis[0]||wanted}});
   await InkLocal32.ack(s,r.id,r.generation);s.c32q.delete(k);return null
  }
  if(current!==wanted&&current!==r.localHash){await preserve(s,k,{n:r.note,hash:wanted,files:r.files,h:{rev:r.basis[0]||wanted}});await InkLocal32.ack(s,r.id,r.generation);s.c32q.delete(k);return null}
  if(current!==wanted){await applyLocal(s,k,r.note,r.files,local,r.basis[0]||'local');return false}
  if(!await commit(s,k,local,r.note,heads,[r.files]))return false;await InkLocal32.ack(s,r.id,r.generation);s.c32q.delete(k);return true
 }
 async function decide(s,k,local,heads,out,identity,selected){
  const entry=notices.get(local.id);if(session()!==s||entry?.token!==identity||entry.k!==k||s.userHold||s.cfg.ReadOnly )stale();
  local=api.notes().find(n=>n.id===local.id&&!n.trash);if(!local)stale();const row=s.rows[k],n=inflate(project(local),row),hsh=await hash(n),basis=versions(s.currentHeads?.[k]||[]);if(json([k,hsh,row?.rev,(s.currentHeads?.[k]||[]).map(h=>h.rev)])!==identity)stale();
  const state=entry.peers.find(v=>v.h.rev===(out.merge?.rev||selected));if(!state)stale();let chosen=freeze(n);const all=descriptors([row?.files||[],state.files]);
  if(out.action==='restore')chosen=freeze(state.n);else if(out.action==='merge'){const plan=out.merge;if(!plan||!Array.isArray(plan.indices)||typeof plan.extra!=='string'||plan.extra.length>6000)stale();const blocks=state.n.doc.content||[],allowed=new Set(InkConflict31.rows(blocks,n.doc.content||[]).filter(t=>t.diff).map(t=>t.i));if(plan.indices.some((v,i,a)=>!allowed.has(v)||(i&&v<=a[i-1])))stale();chosen.doc.content.push(...plan.indices.map(i=>freeze(blocks[i])));if(plan.extra.trim())chosen.doc.content.push({type:'paragraph',attrs:{blockId:crypto.randomUUID()},content:[{type:'text',text:plan.extra.trim()}]});chosen.updated=Date.now()}else if(!['local','both'].includes(out.action))stale();
  api.validate(chosen.doc);check(s,local);const rec=await InkLocal32.put(s,{id:qid(k),kind:'resolve32',item:k,basis,localHash:hsh,note:chosen,files:all});
  s.c32q ||=new Map();s.c32q.set(k,rec);
  if(await hash(chosen)!==hsh)await applyLocal(s,k,chosen,all,local,state.h.rev);drop(local);refresh();return {ok:true}
 }
 async function before(s,k,local,heads){
  if(activeSession!==s)await start(s);
  const r=s.c32q?.get(k);if(r){const done=await replay(s,k,local,heads,r);if(done!==null)return done}
  const row=s.rows[k];if(!local&&!row&&heads.length>1&&heads.every(h=>!h.deleted)&&!s.cfg.ReadOnly){const {list}=await inspect(s,k,heads);const seed=[...list].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:1))[0];await receive(s,k,seed.h);return false}
  if(heads.length===1&&row?.rev&&!row.deleted&&row.rev!==heads[0].rev&&!s.cfg.ReadOnly){const head=heads[0];
   if(head.deleted&&local&&!local.trash){const n=inflate(project(local),row),hsh=await hash(n);if(hsh!==row.hash){await preserve(s,k,{n,hash:hsh,files:row.files||[],h:{rev:hsh},local});check(s,local);await receive(s,k,head,local);drop(local);return true}}
   if(!head.deleted&&(!local||local.trash)){const v=await read(s,k,head);await preserve(s,k,{...v,hash:await hash(v.n),h:head});check(s,local);
    if(api.notes().some(x=>x.id===row.id&&!x.trash))stale();const {Rev}=await call(s,'commit',{Item:k,Parents:[head.rev],Delete:true,Confirm:true,StrictHeads32:true});await remember(s,k,{id:row.id,deleted:true,rev:Rev});drop(local);return true}
  }
  if(heads.length===1&&row?.rev===heads[0].rev){drop(local);return null}
  if(!local||local.trash||heads.some(h=>h.deleted)||!heads.length){drop(local);return null}
  const n=inflate(project(local),row),hsh=await hash(n),fork=heads.length>1||(!row||row.rev!==heads[0].rev&&hsh!==row.hash);
  if(!fork){drop(local);return null}if(s.cfg.ReadOnly)return null;
  const {list,base}=await inspect(s,k,heads);if(!list.length)return null;
  const sem=InkMerge32.content(n),peers=InkMerge32.candidates(list.filter(v=>InkMerge32.content(v.n)!==sem),s.device,hsh),all=list.map(v=>v.files),sameAll=list.every(v=>v.hash===hsh);
  if(sameAll){if(heads.length===1){drop(local);return null}return commit(s,k,local,n,heads,all)}
  if(base){const common=list.find(v=>v.h.rev===base)?.n||(await read(s,k,{rev:base})).n;const merged=InkMerge32.merge(common,[n,...list.map(v=>v.n)]);if(merged)return commit(s,k,local,merged,heads,all)}
  if(await localBranch(s,k,n,local,heads,row,hsh,list))return false;
  for(const v of list)if(v.hash!==hsh&&InkMerge32.content(v.n)!==sem)await preserve(s,k,v);
  if(!peers.length){return commit(s,k,local,n,heads,all)}
  const token=json([k,hsh,row?.rev,heads.map(h=>h.rev)]);notices.set(n.id,{s,k,token,peers});repaint();return true
 }
 function visible(s,k,local,token){const entry=notices.get(local.id);if(!entry||entry.s!==s||entry.k!==k||entry.token!==token)return [];return entry.peers}
 return {before,start,visible,decide,redraw}
}
const InkConflict31=(()=>{
 const canon=x=>JSON.stringify(x,(k,v)=>{if(!v||typeof v!=='object'||Array.isArray(v))return v;const keys=Object.keys(v).filter(key=>!(k==='attrs'&&key==='blockId')).sort();if(k==='attrs'&&!keys.length)return undefined;return Object.fromEntries(keys.map(key=>[key,v[key]]))})
 const empty=b=>b?.type==='paragraph'&&!(b.content||[]).some(v=>v.type==='text'?/\S/u.test(v.text||''):v.type!=='hardBreak')
 function rows(a,b){const counts=new Map();for(const x of b){if(empty(x))continue;const k=canon(x);counts.set(k,(counts.get(k)||0)+1)}
  return a.flatMap((block,i)=>{if(empty(block))return [];const k=canon(block),n=counts.get(k)||0;if(n)counts.set(k,n-1);return [{i,block,diff:!n}]})}
 function flat(b){if(!b)return '';if(b.type==='text')return b.text||'';if(b.type==='hardBreak')return '\n';
  if(b.type==='image'||b.type==='attachment')return (b.type==='image'?'图片':'附件')+'：'+(b.attrs?.name||b.attrs?.alt||'未命名');
  if(/math/i.test(b.type))return b.attrs?.latex||b.attrs?.formula||'数学公式';
  const text=(b.content||[]).map(flat).join(b.type==='tableRow'?' ｜ ':['table','bulletList','orderedList','taskList','blockquote','listItem'].includes(b.type)?'\n':'');return text||({horizontalRule:'分隔线',codeBlock:'空代码块',table:'表格',heading:'空标题',taskItem:'待办事项',paragraph:''}[b.type]??'嵌入内容')}
 const hh=t=>Number.isFinite(t)&&t>0&&!Number.isNaN(+new Date(t))?new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})+' 修改':''
 const el=(tag,cls,txt)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(txt!=null)x.textContent=txt;return x}
 const btn=(cls,txt)=>{const b=el('button',cls,txt);b.type='button';return b}
 const icon=mobile=>{const x=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(x.namespaceURI,'path');x.setAttribute('viewBox','0 0 24 24');x.setAttribute('aria-hidden','true');x.setAttribute('width','16');x.setAttribute('height','16');p.setAttribute('d',mobile?'M6 3h12v17H6z M10 17h4':'M3 4h18v13H3z M12 17v3 M8 21h8');p.setAttribute('fill','none');p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width','1.6');p.setAttribute('stroke-linejoin','round');x.append(p);return x}
 async function mount({dialog,note,heads,singleHead,readOnly,read,alive,valid,close,can,submit,mobile}){
  let gen=0,working=false,rev='',selected=new Set(),which=0,only=false,page=0,remote=null,left=[],right=[];const cache=new Map();
  dialog.className='ink-unified-compare ink-cmp31';dialog.setAttribute('aria-label','冲突版本对比');const top=el('header','cmp31-top'),title=el('h3',null,'冲突版本对比'),hint=el('p',null,'先比较两端的内容，再选择如何处理。本机笔记不会在预览时改变。'),x=btn('cmp31-x','×'),sw=btn('cmp31-filter','仅看差异'),version=el('div','cmp31-version'),sel=el('select'),meta=el('span'),hash=el('code');sw.setAttribute('role','switch');sw.setAttribute('aria-checked','false');x.setAttribute('aria-label','关闭对比');sel.setAttribute('aria-label','选择对端版本');top.append(title,x,hint,sw,version);version.append(sel,meta,hash);sel.hidden=heads.length===1;meta.hidden=!sel.hidden;
  function versionLabel(i,n){const h=heads[i];return ['对端版本 '+(i+1),h.deviceName||h.device_name||h.deviceId?.slice(0,8),hh(n?.updated??h.updated)].filter(Boolean).join(' · ')}
  function options(){for(let i=0;i<heads.length;i++){let o=sel.options[i];if(!o){o=document.createElement('option');sel.add(o)}o.value=String(i);o.textContent=versionLabel(i,cache.get(heads[i].rev)?.n)+' · '+heads[i].rev.slice(0,8)}sel.value=String(which);meta.textContent=versionLabel(which,remote?.n);hash.textContent=heads[which].rev.slice(0,8);hash.hidden=!sel.hidden}
  const middle=el('main','cmp31-scroll'),grid=el('div','cmp31-grid'),footer=el('footer','cmp31-foot'),feedback=el('div','cmp31-feedback'),retry=btn('cmp31-light','重新读取'),status=el('span'),ex=el('details','cmp31-extra'),summary=el('summary',null,'添加合并说明'),extra=el('textarea'),actions=el('div','cmp31-actions');feedback.setAttribute('role','status');extra.setAttribute('aria-label','合并说明');extra.placeholder='可选：补充一段合并说明';extra.maxLength=6000;ex.append(summary,extra);feedback.append(status,retry);footer.append(feedback,ex,actions);middle.append(grid);dialog.append(top,middle,footer);
  document.body.append(dialog);dialog.showModal();x.onclick=close;dialog.oncancel=e=>{e.preventDefault();close()};
  const controls=new Map();for(const [k,n] of [['local','保留本机'],['restore','保留对端'],['both','两份都保留'],['merge','合并已选段落']]){const b=btn(k==='merge'?'cmp31-primary':'',n);b.dataset.resolve=k;if(k==='restore'&&!singleHead)continue;controls.set(k,b);actions.append(b);b.onclick=e=>resolve(e,k,b)}
  function buttons(){for(const [key,b] of controls){b.disabled=working||!remote||readOnly||(key==='merge'&&selected.size===0&&!extra.value.trim());if(key==='merge'&&!working){b.textContent='合并（追加 '+selected.size+' 段）';b.title=b.disabled&&!working?'请选择对端差异段落，或添加合并说明':'保留本机正文并追加所选对端段落'}}sel.disabled=working;extra.disabled=working;actions.hidden=readOnly;ex.hidden=readOnly}
  async function resolve(e,key,b){if(!e.isTrusted||working||!remote||readOnly||!alive())return;let msg=can();if(msg){status.textContent=msg;return}if(key==='merge'&&!selected.size&&!extra.value.trim())return;const out={action:key,selected32:rev};if(key==='merge')out.merge={rev,indices:[...selected].sort((a,b)=>a-b),extra:extra.value.trim()};
   working=true;buttons();grid.inert=true;sw.disabled=true;const old=b.textContent;b.classList.add('cmp31-wait');b.setAttribute('aria-busy','true');b.textContent=key==='merge'?'合并中…':'正在处理…';status.textContent='正在核对版本并提交选择…';
   try{const result=await submit(out,b.textContent);if(!alive())return;if(result?.ok){close();return}status.textContent=result?.message||'未能确认结果，请重新核对。'}catch(err){if(alive())status.textContent=err?.message||'操作未完成，请重新核对。'}finally{working=false;sw.disabled=false;grid.inert=false;b.textContent=old;b.classList.remove('cmp31-wait');b.removeAttribute('aria-busy');buttons()}}
  function draw(resetScroll=false){grid.replaceChildren();const cfg=[left,right].map(a=>a.filter(r=>!only||r.diff));const pages=Math.max(1,Math.ceil(Math.max(...cfg.map(a=>a.length))/80));page=Math.min(page,pages-1);
   cfg.forEach((items,j)=>{const section=el('section','cmp31-card'),bar=el('div','cmp31-bar'),name=el('strong',null,j?'对端版本 · '+(heads[which].deviceName||'来源设备未知'):'本机版本'),badge=el('small',j?'cmp31-badge':'',j?right.filter(v=>v.diff).length+' 处差异':hh(note.updated));bar.append(icon(j||mobile),name,badge);section.append(bar);
    if(j&&!readOnly){const tools=el('div','cmp31-picks');for(const [a,n] of [[true,'全选差异'],[false,'清空']]){const b=btn('cmp31-light',n);b.disabled=working||!right.some(r=>r.diff);b.onclick=()=>{selected=new Set(a?right.filter(v=>v.diff).map(v=>v.i):[]);draw();buttons()};tools.append(b)}bar.append(tools)}
    const list=el('ol','cmp31-list');section.append(list);for(const v of items.slice(page*80,(page+1)*80)){const li=el('li',v.diff?'cmp31-diff':'cmp31-same'),label=el(j&&v.diff&&!readOnly?'label':'div','cmp31-line');if(j&&v.diff&&!readOnly){const c=el('input');c.type='checkbox';c.checked=selected.has(v.i);c.setAttribute('aria-label','追加对端第 '+(v.i+1)+' 段');c.onchange=()=>{if(c.checked)selected.add(v.i);else selected.delete(v.i);buttons()};label.append(c)}let t=flat(v.block);label.append(el('span',null,t.length>1600?t.slice(0,1600)+'…（仅缩短预览）':t));li.append(label);list.append(li)}if(!list.childElementCount)list.append(el('li','cmp31-muted',only?'此侧没有更多差异段落':'此侧没有非空段落'));grid.append(section)});
   if(pages>1){const pager=el('div','cmp31-pager');for(const [d,n] of [[-1,'上一页'],[1,'下一页']]){const b=btn('',n);b.disabled=page+d<0||page+d>=pages;b.onclick=()=>{page+=d;draw(true)};pager.append(b)}pager.prepend(el('small',null,(page+1)+' / '+pages));grid.append(pager)}if(resetScroll)middle.scrollTop=0}
  async function load(){const g=++gen;rev=heads[which].rev;remote=null;grid.replaceChildren();ex.open=false;extra.value='';page=0;selected=new Set();retry.hidden=true;status.textContent='正在读取对端版本…';buttons();options();
   try{const bounded=()=>{let timer;return Promise.race([read(heads[which]),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('读取超时，请重试。')),35000)})]).finally(()=>clearTimeout(timer))};const info=cache.get(rev)||await bounded();if(!alive()||g!==gen)return;if(!valid())throw Error('会话已变化，请关闭对比并重新连接。');cache.set(rev,info);remote=info;left=rows(note.doc.content||[],info.n.doc.content||[]);right=rows(info.n.doc.content||[],note.doc.content||[]);selected=new Set(right.filter(v=>v.diff).map(v=>v.i));options();draw(true);status.textContent=readOnly?'只读连接：可比较，不会写回。':!left.some(v=>v.diff)&&!right.some(v=>v.diff)?'没有可追加的差异段落；标题、顺序或其他笔记属性仍可能不同。':'合并保留本机原文，仅追加所选对端整段。';buttons()}catch(err){if(alive()&&g===gen){status.textContent='读取失败：'+(err?.message||'请稍后重试');retry.hidden=false;buttons()}}}
  retry.onclick=load;sel.onchange=()=>{which=Number(sel.value);void load()};sw.onclick=()=>{only=!only;sw.setAttribute('aria-checked',String(only));page=0;if(remote)draw(true)};extra.oninput=buttons;await load()
 }
 return {rows,mount}
})();
 const cf32=makeConflict32({api,json,project,inflate,hash:fingerprint,key:keyOf,uuid,assets,marker,mapDoc,call,read,receive,remember,check,prepare,track:trackIncomingPaths,store,compare:compareNote,refresh:()=>{again=true;setTimeout(()=>void round(),0)},session:()=>session});
 async function compareNote(s,w){
  if(!w.compare||s!==session||s.userHold||s.pendingAdmin||s.cfg.Local!==api.vault())return;for(let i=0;i<24&&busy;i++)await new Promise(ok=>setTimeout(ok,100));if(busy||s!==session)fail('正在核对，请稍后再比较。')
  const local=api.notes().find(n=>n.id===w.compare.id&&!n.trash)
  const heads=(s.currentHeads?.[w.k]||[]).filter(h=>!h.deleted);if(!local||!heads.length)return
  const note=inflate(project(local),s.rows[w.k]),hash=await fingerprint(note)
  const identity=json([w.k,hash,s.rows[w.k]?.rev,(s.currentHeads?.[w.k]||[]).map(h=>h.rev)])
  if(identity!==w.compare.token)fail('版本已变化，请重新核对后再比较。')
  const peers=cf32.visible(s,w.k,local,identity);if(!peers.length){again=true;setTimeout(()=>void round(),0);return}hideCompare();const dialog=el('dialog'),c=comparison={dialog};await InkConflict31.mount({dialog,note,heads:peers.map(v=>v.h),singleHead:true,readOnly:s.cfg.ReadOnly,mobile:!!api.mobilePolicy,read:h=>peers.find(v=>v.h.rev===h.rev),alive:()=>comparison===c,valid:()=>session===s,close:hideCompare,can:()=>session!==s||s.userHold?'同步已暂停，请重新核对。':'',submit:out=>cf32.decide(s,w.k,local,heads,out,identity,out.selected32)})}
 async function mergeDivergence(s,k,local,n,heads,token){
  const plan=s.choice?.merge,head=heads.find(h=>!h.deleted&&h.rev===plan?.rev)
  if(!head||s.choice?.token!==token||s.cfg.ReadOnly||!Array.isArray(plan.indices)||typeof plan.extra!=='string'||plan.extra.length>6000)fail('合并依据已改变，未改动原文。')
  const remote=await read(s,k,head),blocks=remote.n.doc.content||[],ids=plan.indices
  if(ids.length>blocks.length||ids.some((v,i)=>!Number.isInteger(v)||v<0||v>=blocks.length||i&&v<=ids[i-1]))fail('选择的段落无效。')
  const allowed31=new Set(InkConflict31.rows(blocks,n.doc.content||[]).filter(v=>v.diff).map(v=>v.i));if(ids.some(i=>!allowed31.has(i)))fail('不能追加相同或空白段落，请重新比较。')
  if(!ids.length&&!plan.extra.trim())return true
  // Keep the original local structure and any extra competing heads. Never flatten a rich block.
  for(const h of heads)if(!h.deleted&&h.rev!==head.rev)await receive(s,k,h,null,true)
  const merged=structuredClone(n);merged.doc.content=(merged.doc.content||[]).concat(ids.map(i=>structuredClone(blocks[i])))
  if(plan.extra.trim())merged.doc.content.push({type:'paragraph',content:[{type:'text',text:plan.extra.trim()}]})
  api.validate(merged.doc);const row=s.rows[k],descriptors=new Map()
  for(const f of [...(row?.files||[]),...remote.files]){
    const prev=descriptors.get(f.ID);if(prev&&(prev.Size!==f.Size||json(prev.Parts)!==json(f.Parts)))fail('附件版本不一致，未合并。');descriptors.set(f.ID,f)
  }
  const files=await prepare(s,merged,{...row,files:[...descriptors.values()]})
  if(!files){warn(k,'附件还在传输，原文保留；完成后请重新核对合并。');return false}
  check(s,local);const {Rev}=await call(s,'commit',{Item:k,Parents:heads.map(h=>h.rev),Confirm:true,Body:{Note:merged,Files:files}})
  // Re-read the confirmed durable body before replacing the editor. If the local note
  // moved during the write, normal reconciliation keeps it alongside the committed version.
  check(s,local);await receive(s,k,{rev:Rev},local);return true
 }


 function warn(k,label,actions=[],compare=null){warnings.push({k,label,actions,compare})}
 // A saved note can be read in plain-text preview while its originals are still being verified.
 // Neither this separate UI nor its data has a path to editor apply/save/delete, backup or conflict resolution.
 function textForHint(n){
  let out='',cut=false;const max=30000
  function append(t){if(!t||cut)return;if(out.length+t.length>max){out+=t.slice(0,max-out.length);cut=true}else out+=t}
  function walk(x){if(!x||typeof x!=='object'||cut)return
   if(x.type==='text'){append(String(x.text||''));return}
   if(x.type==='image'||x.type==='attachment'){append('〔附件传输中〕');return}
   if(x.type==='hardBreak'){append('\n');return};for(const y of x.content||[])walk(y)
   if(['paragraph','heading','listItem','codeBlock','tableRow','taskItem','blockquote'].includes(x.type))append('\n')
  }
  walk(n.doc);if(out.length&&/[\uD800-\uDBFF]$/.test(out))out=out.slice(0,-1)
  return {Text:out.trim(),Truncated:cut}
 }
 function hintUI(s){
  const current=s===session&&s?.cfg.Local===api.vault()?s:null, items=current?.incomingHints||[],host=document.querySelector('#editor')?.parentElement
  let panel=document.getElementById('ink-sync-readonly-hint')
  if(!host||!items.length){panel?.remove();return}
  if(!panel){panel=el('aside');panel.id='ink-sync-readonly-hint';panel.setAttribute('aria-label','待传原件的只读正文先览');panel.style.cssText='margin:6px 8px;padding:8px 10px;background:var(--accent-soft,var(--paper,Canvas));color:var(--ink,CanvasText);border-radius:10px;max-height:min(29vh,220px);overflow:auto;overflow-wrap:anywhere;min-width:0;box-sizing:border-box';host.insertBefore(panel,document.querySelector('#editor'))}
  const key=json(items.map(h=>[h.Device,h.Item,h.Title,h.Text,h.Files,h.Verified,h.Size,h.Truncated]));if(panel._contents===key)return;const open=new Set([...panel.querySelectorAll('details[open]')].map(e=>e.dataset.k));panel._contents=key;panel.replaceChildren()
  for(const h of items){
   const details=el('details'),summary=el('summary',(h.Title||'无标题笔记')+' · 正文先览'),identity=h.Device+'/'+h.Item;details.dataset.k=identity
   const first=el('p',(h.Text||'').split('\n').find(x=>x.trim())?.slice(0,90)||'附件笔记'),meta=el('small','原件待就绪 · '+h.Files+' 个附件'+(h.Size?' · 已核验 '+Math.floor(100*h.Verified/h.Size)+'%':'')+' · 只读，不改动本机笔记'),body=el('p',h.Text)
   first.style.cssText='font-size:12px;margin:4px 0';meta.style.cssText='display:block;font-size:11px;opacity:.76';body.style.cssText='white-space:pre-wrap;line-height:1.5;margin:6px 0';details.append(summary,body);if(h.Truncated)details.append(el('small','较长正文先显示前段；原件就绪后可查看完整笔记。'))
   details.open=open.has(identity);panel.append(details,first,meta)
  }
 }
 async function stageTextHint(s,k,n,local,heads,row,refs,hash){
  const fresh=[...refs].filter(([id])=>!row?.files?.some(f=>f.ID===id));if(!fresh.length||heads.length>1||heads.some(h=>h.deleted)||s.cfg.ReadOnly||s.paused)return
  const size=fresh.reduce((v,[,f])=>v+(Number.isSafeInteger(f.attrs.size)&&f.attrs.size>0?f.attrs.size:0),0)
  if(size<1048576&&fresh.every(([id])=>!s.fileMeta?.get(id)||s.fileMeta.get(id).Size<1048576))return
  let verified=0,actual=0;for(const [id,ref] of fresh){const f=s.fileMeta?.get(id);actual+=f?.Size||Math.max(0,Number(ref.attrs.size)||0);if(f)for(const part of f.Parts)if(s.checks.has(part.sha256))verified+=part.size}
  const percent=actual?Math.floor(Math.min(actual,verified)*10/actual):0, now=Date.now(),key=hash+'|'+heads.map(h=>h.rev).join('-')+'|'+percent
  s.sentHints||=new Map();const prev=s.sentHints.get(k);if(prev&&(prev.key===key&&now-prev.at<3600000||now-prev.at<1500))return
  check(s,local);const txt=textForHint(n);if(!txt.Text&&!n.title)return
  const hint={Item:k,Title:String(n.title||'').slice(0,256),Base:heads.map(h=>h.rev),Files:fresh.length,Size:actual,Verified:Math.min(verified,actual),...txt}
  try{await call(s,'hint-stage',{Item:k,Hint:hint});s.sentHints.set(k,{key,at:now})}catch{/* Optional sidecars never block authoritative sync; back off. */s.sentHints.set(k,{key:'',at:now+45000})}
 }
 async function process(s,k,local,heads){
  const done32=await cf32.before(s,k,local,heads);if(done32!=null)return done32;
  const row=s.rows[k],head=heads[0],isGone=!local||!!local.trash
  const name=local?.title||row?.title||'笔记 '+k.slice(0,8)
  const n=isGone?null:inflate(project(local),row)
  const hash=n?await fingerprint(n):''
  const token=json([k,hash,row?.rev,heads.map(h=>h.rev)])
  const action=s.choice?.token===token?s.choice.action:''
  const ask=(label,options,compare=false)=>warn(k,name+' · '+label,options.map(([text,a])=>({text,action:a,token})),compare?{id:n.id,token}:null)
  if(!head&&row?.rev)fail('远端缺少已确认的历史，已暂停。')
  if(!row&&!local&&head&&!head.deleted&&heads.length===1){
   await receive(s,k,head);return true
  }
  if(!row&&isGone&&!head)return true
  if(isGone&&heads.length===1&&head.deleted){
   if(row&&(!row.deleted||row.rev!==head.rev))await remember(s,k,{id:row.id,deleted:true,rev:head.rev})
   return true
  }
  if(row?.deleted&&isGone&&head?.rev===row.rev&&heads.length===1)return true
  if(row?.deleted&&head?.rev!==row.rev&&isGone&&heads.length===1&&!head?.deleted){
   ask('对端恢复了笔记，等待核对',[['恢复此版本','restore']])
   if(action==='restore')await receive(s,k,head,local)
   return true
  }
  const changed=hash!==row?.hash,remoteChanged=head?.rev!==row?.rev
  if(!isGone&&heads.length===1&&remoteChanged&&!head.deleted&&(changed||!row)){
   const remote=await read(s,k,head)
   if(await fingerprint(remote.n)===hash){
    await remember(s,k,{...row,id:n.id,folder:n.folder,rev:head.rev,hash,files:remote.files,deleted:false})
    return true
   }
  }
  if(heads.length>1||(!row&&head)||(!isGone&&row?.rev&&changed&&remoteChanged)||(isGone&&remoteChanged)||(head?.deleted&&changed&&!isGone&&!row?.deleted)){
   const options=[]
   if(isGone&&heads.length>1&&!s.cfg.ReadOnly){
    const live=heads.filter(h=>!h.deleted)
    if(!live.length)return true
    if(!row?.rev||row.deleted){
     if(action!=='restoreAll'){
      ask('首次核对发现多个版本，原条目尚未改动',[['恢复正文并保留其他版本副本','restoreAll']]);return true
     }
     const primary=live[0],{n:original,files}=await read(s,k,primary)
     for(const h of live.slice(1))await receive(s,k,h,null,true)
     check(s,local)
     if(!local&&api.notes().some(x=>x.id===original.id))fail('已出现同编号笔记，保留双方。')
     const {Rev}=await call(s,'commit',{Item:k,Parents:heads.map(h=>h.rev),Confirm:true,Body:{Note:original,Files:files}})
     await receive(s,k,{rev:Rev},local)
     return true
    }
    if(action!=='keepCopies'){
     ask('存在并发版本，请逐条核对',[['保留正文副本并确认原条目删除','keepCopies']]);return true
    }
    for(const h of heads)if(!h.deleted)await receive(s,k,h,null,true)
    check(s,local)
    if(api.notes().some(n=>!n.trash&&n.id===row?.id))fail('本机已恢复，取消删除。')
    const {Rev}=await call(s,'commit',{Item:k,Delete:true,Confirm:true,Parents:heads.map(h=>h.rev)})
    await remember(s,k,{id:row?.id,rev:Rev,deleted:true});return true
   }
   if(!isGone&&!s.cfg.ReadOnly)options.push(['保留本机及对端副本','both'],['选用本机版本','local'])
   if(heads.length===1&&!head.deleted)options.push(['采用远端版本','restore'])
   if(action==='restore'){await receive(s,k,head,local);return true}
   if(action==='merge'&&!isGone)return mergeDivergence(s,k,local,n,heads,token)
   if(!['both','local'].includes(action)){
    ask('版本冲突，双方内容均保留',options,!isGone&&heads.some(h=>!h.deleted));return true
   }
   if(action==='both'){
    for(const h of heads)if(!h.deleted&&h.rev!==row?.rev)await receive(s,k,h,null,true)
   }
  }else if(isGone){
   if(!row?.rev)return true
   if(action==='restore'){await receive(s,k,head,local);return true}
   if(action!=='delete'||s.cfg.ReadOnly){
    ask('等待确认删除',s.cfg.ReadOnly?[['取消删除','restore']]:[['确认删除','delete'],['取消删除','restore']]);return true
   }
   check(s,local)
   if(!local&&api.notes().some(x=>x.id===row.id))fail('笔记已恢复，取消删除。')
   const {Rev}=await call(s,'commit',{Item:k,Delete:true,Confirm:true,Parents:[row.rev]})
   await remember(s,k,{id:row.id,rev:Rev,deleted:true});return true
  }else if(!changed&&remoteChanged){
   await receive(s,k,head,local);return true
  }else if(!changed){
   if(row.pending?.length)return download(s,k,local,row)
   return true
  }
  if(!n)return true
  if(s.cfg.ReadOnly){warn(k,name+' · 只读模式下保留本机修改');return true}
  const refs=assets(n)
  const removal=row?.deleted||row?.files?.some(f=>!refs.has(f.ID))
  if(removal&&!['replace','local','both'].includes(action)){
   if(action==='restore'){await receive(s,k,head,local);return true}
   ask(row.deleted?'等待确认恢复':'等待确认移除原件引用',[['确认本次更改','replace'],['撤销本机更改','restore']]);return true
  }
  await stageTextHint(s,k,n,local,heads,row,refs,hash)
  const files=await prepare(s,n,row)
  if(!files)return false
  check(s,local)
  const parents=['both','local'].includes(action)?heads.map(h=>h.rev):row?.rev?[row.rev]:[]
  const {Rev}=await call(s,'commit',{Item:k,Body:{Note:n,Files:files},Parents:parents,Confirm:!!action})
  await remember(s,k,{id:n.id,title:n.title,folder:n.folder,rev:Rev,hash,files,pending:row?.pending?.filter(p=>refs.has(p.node.attrs.assetId))||[]})
  if(files.some(f=>f.ID===s.upload?.file?.ID))s.upload=null
  return !row?.pending?.length&&!remoteChanged
 }
 async function round(){
  if(busy){again=true;return}
  const s=session
  if(s&&s.cfg.Local!==api.vault()){await leave(s);return}
  if(!s||s.paused||s.pendingAdmin||s.disconnecting)return
  if(!api.ready()||hidden(s)){schedule(1300);return}
  busy=true;again=false
  // Bind each approval to one fresh scan. Taps arriving during a scan are
  // queued separately and must match both the local state and remote heads.
  s.choice=s.nextChoice;s.nextChoice=null
  let more=false,error='',kind='';const problem=e=>{if(e.kind==='attention'||kind!=='attention'&&e.kind!=='temporary')kind=e.kind||'other';else if(!kind)kind=e.kind}
  try{
   s.heldMedia=new Set();s.heldUploads=new Set();s.heldDownloads=new Set();s.previewBudget=2;s.holdForLink=false
   if(api.mobilePolicy){
    s.linkPolicy=await api.mobilePolicy(s.cfg.Local);const l=s.linkPolicy
    if(!['wifi','wired','unmetered','offline'].includes(l.link)&&!l.mobileText){s.holdForLink=true;report('正文已保存到本机，正在等待允许的网络。');return}
   }
   report('正在核对逐设备清单…')
   const wantHints=!s.lastHintPoll||Date.now()-s.lastHintPoll>3500
   const scan=await call(s,'scan',wantHints?{WantHints:true}:{}),{Heads={}}=scan
   if(wantHints){s.lastHintPoll=Date.now();const fresh=(scan.Hints||[]).filter(h=>typeof h.Text==='string'&&typeof h.Title==='string'),seenHint=new Set(fresh.map(x=>x.Device+'/'+x.Item))
    s.incomingHints=scan.HintScanComplete?fresh:[...fresh,...(s.incomingHints||[]).filter(x=>!seenHint.has(x.Device+'/'+x.Item))].slice(0,48);s.ownHintIDs=scan.OwnHintIDs||[]}
   if(s.incomingHints)s.incomingHints=s.incomingHints.filter(h=>h.Until*1000>Date.now()&&json((Heads[h.Item]||[]).map(a=>a.rev))===json(h.Base||[]))
   hintUI(s)
   s.currentHeads=Heads;await cf32.start(s)
   const local=new Map()
   for(const n of api.notes())local.set(await keyOf(s.cfg.Vault,n.id),structuredClone(n))
   if(wantHints&&!s.cfg.ReadOnly){for(const item of (s.ownHintIDs||[]).filter(id=>!local.has(id)||local.get(id).trash||s.rows[id]?.rev&&!(s.rows[id]?.pending||[]).length&&Heads[id]?.length===1&&Heads[id][0].rev===s.rows[id].rev&&local.get(id)?.title===s.rows[id].title).slice(0,3)){
    // Only clear absent/trash, or a fully reconciled local document with no outstanding body change.
    const ln=local.get(item),row=s.rows[item];if(ln&&!ln.trash&&(!row?.rev||await fingerprint(inflate(project(ln),row))!==row.hash))continue
    try{check(s,ln);await call(s,'hint-stage',{Item:item});s.sentHints?.delete(item)}catch{}
   }}
   const folders=new Map()
   for(const name of api.folders?.()||[])if(validFolder(name))folders.set(await logicalFolder(s.cfg.Vault,name),name)
   const allKeys=[...new Set([...Object.keys(Heads),...Object.keys(s.rows),...local.keys(),...folders.keys()])]
   const folder=k=>folders.has(k)||s.rows[k]?.kind==='folder'||Heads[k]?.[0]?.kind==='folder'
   const keys=allKeys.filter(k=>!folder(k)),folderKeys=allKeys.filter(folder).sort((a,b)=>Number(!!Heads[b]?.length)-Number(!!Heads[a]?.length)||((s.rows[b]?.name||folders.get(b)||'').split('/').length-(s.rows[a]?.name||folders.get(a)||'').split('/').length));s.textTotal=allKeys.length;s.textDone=0
   if(folderKeys.some(k=>local.has(k)))fail('文件夹编号冲突，已暂停。')
   const removals=keys.filter(k=>s.rows[k]?.rev&&!s.rows[k]?.deleted&&(!local.has(k)||local.get(k).trash))
   if(removals.length>=10&&removals.length*2>=Object.values(s.rows).filter(r=>r.kind!=='folder'&&!r.deleted).length)fail('大批笔记缺失，已暂停。请先核查本机库。')
   const heavy=k=>!!s.rows[k]?.pending?.length||JSON.stringify(local.get(k)?.doc||{}).includes('"assetId":"')
   keys.sort((x,y)=>Number(heavy(x))-Number(heavy(y)))
   warnings=[];s.budget=3
   for(const k of keys){
    if(session!==s||s.paused)return
    try{
     if(!await process(s,k,local.get(k),Heads[k]||[]))more=true;s.textDone++
    }catch(e){
     problem(e);error=e.message||'本轮尚未完成。';warn(k,error)
     if(/已暂停|库标识/.test(error))throw e
    }
   }
   for(const k of folderKeys){
    if(session!==s||s.paused)return
    try{await syncFolder(s,k,folders.get(k),Heads[k]||[]);s.textDone++}
    catch(e){problem(e);error=e.message||'文件夹核对失败。';warn(k,error);if(/已暂停|库标识/.test(error))throw e}
   }
   if(!error&&!s.userHold){
    s.firstConfirmed=true;if(!warnings.length&&!more&&!s.heldMedia.size)s.lastOK=Date.now();errors=0
    void queue(s)
    report(warnings.length?'有 '+warnings.length+' 项待核对，其他笔记继续同步。':s.heldMedia.size?'正文已核对 · '+s.heldMedia.size+' 个原件等待所选网络或手动下载':more?'正文已核对，正在处理原件或新版本…':'已完成本轮核对 · '+new Date().toLocaleTimeString())
   }
  }catch(e){problem(e);error=e.message||'同步连接失败。'}
  finally{
   busy=false;s.choice=null
   if(s.paused||s.disconnecting||error)s.nextChoice=null
   if(session===s){
    if(error&&kind==='network-policy'){s.holdForLink=true;report('正文已保存在本机，原件在队列中等待允许的网络。');error=''}
    if(error){
     if(!/编辑期间|正在保存/.test(error))errors++
     if(kind==='attention'||kind!=='temporary'&&errors>=4||/已暂停|库标识/.test(error))s.paused=true
     report(error+(s.paused?' 自动同步已暂停。':' 将自动重试。'))
    }
    paint()
    if(s.cfg.Provider==='hub'&&!s.holdForLink&&!again&&!error&&!more&&!s.paused&&!s.pendingAdmin){
     s.scanned=Date.now();clearTimeout(timer);timer=setTimeout(()=>waitNotice(s),350)
    }else schedule(again?450:error?Math.min(300000,1000*2**Math.min(errors,9)):more&&!s.heldMedia?.size?250:8000)
   }
  }
 }
 async function waitNotice(s){
  if(!s||s!==session||s.paused||busy||s.pendingAdmin)return
  if(hidden(s)||Date.now()-s.scanned>30000){schedule(500);return}
  busy=true;again=false
  let next=0
  try{
   const {Hub}=await call(s,'watch',{Item:s.cursor||''})
   if(s.cfg.Prefix&&view?.route)view.route.textContent=Hub?.Via==='lan'?'通知连接 · 局域网':'通知连接 · 服务地址'
   if(!Hub?.Cursor)throw Error('未获得服务变更标识。')
   if(Hub.Cursor!==s.cursor){s.cursor=Hub.Cursor;next=50}
  }catch(e){
   if(s!==session)return
   if(e.kind==='attention'||/授权无效/.test(e.message)){s.paused=true;report(e.message);paint();return}
   next=2500
  }finally{
   busy=false
   if(s===session&&!s.paused&&!s.pendingAdmin){
    if(again||next)schedule(again?80:next)
    else timer=setTimeout(()=>waitNotice(s),250)
   }
  }
 }
 const el=(tag,text)=>{const x=document.createElement(tag);if(text)x.textContent=text;return x}
 function paint(){
  cloudPaint();if(!view)return
  view.renderDash?.();view.renderMedia();
  const {list,run,end,settings,identity}=view
  list.replaceChildren();end.disabled=!session;run.disabled=!session||busy
  settings.hidden=!!session&&!view.destination
  const c=session?.capability,ro=session?.cfg.ReadOnly
  view.capCard.hidden=!session||(!c&&!ro)
  const checks=c?[['远端读取与列举',c.Read&&c.Enumeration],['写入后读回原内容',c.Write&&c.Readback],['同版本同时写入仅有一方成功',c.StrongValidator&&c.ConditionalWrites]]:[]
  const capText=ro?(session.downgraded?'已降级为只读 · 不会上传、更改或删除笔记。':'只读预览 · 未执行写入检测。'):checks.map(([name,ok])=>(ok?'已验证：':'未验证：')+name).join('\n')
  if(view.capText.textContent!==capText)view.capText.textContent=capText
  view.background.hidden=!session||session.cfg.ReadOnly||(!session.background&&(session.paused||!['hub','s3','webdav','github','gitea','forgejo','sftp','onedrive','googledrive','dropbox'].includes(session.cfg.Provider)))
  view.background.textContent=session?.background?'停止本次后台同步':'允许本次会话后台同步'
  view.backgroundInfo.hidden=view.background.hidden
  const durableAllowed=!!session&&!session.paused&&!session.lanOnly&&(api.tree?session.background:!!api.pick)&&['webdav','s3','sftp','hub','gitea','github','forgejo',...(!api.tree?['folder']:[]),...(session?.cfg?.Token?.startsWith('local-oauth-')?(['onedrive','googledrive','dropbox']):[])].includes(session.cfg.Provider)
  view.coldPublish.hidden=!api.tree||!durableAllowed||!!session?.cfg.ResumeHandle||!!view.durableState?.PublishSaved
  view.resumeToggle.hidden=!durableAllowed||!!session?.cfg.ResumeHandle||!!view.durableState?.ResumeOnOpen
  view.durableEntry.hidden=!(api.tree||api.pick)||!view.durableState?.Enabled&&!durableAllowed
  view.durableToggle.hidden=!api.tree&&!view.durableState?.Enabled
  view.durableToggle.textContent=view.durableState?.Enabled?(api.tree?'关闭预取并清除本机凭据':'关闭自动连接并清除本机凭据'):'启用退出后的正文预取'
  view.durableInfo.textContent=view.durableState?.Attention?'后台预取已暂停，请重新核对授权。':view.durableState?.ResumeOnOpen?'已开启：打开此库时自动双向同步，退出后仅预取正文。':view.durableState?.Enabled?'后台仅预取正文，不提交退出前的旧草稿。系统通常每 15 分钟或更久安排一次。':'仅在本机加密保存这个连接；退出后由 Android 在联网时预取正文，不上传草稿。' 
  if(api.tree&&view.durableState?.PublishSaved&&!view.durableState.Attention)view.durableInfo.textContent='退出后可同步已保存、已有共同版本且不含附件的正文。遇到删除或冲突，留到打开应用再核对。'
  if(!api.tree)view.durableInfo.textContent=view.durableState?.Enabled?'打开此库时会恢复双向同步；彻底退出应用后不会继续传输。':'只保存到本机 Windows 凭据保护区；重新打开时会先验证对端。'
  view.localLink.hidden=view.background.hidden||!api.tree||session?.cfg.Provider!=='hub'||!session.cfg.Region||!!session.cfg.Prefix||!/^https:\/\/(?:10[.]|192[.]168[.]|172[.](?:1[6-9]|2[0-9]|3[01])[.])(?:[0-9]{1,3}[.]){1,2}[0-9]{1,3}(?::[0-9]+)?\/?$/.test(session.cfg.Endpoint)
  view.localCheck.disabled=!!session?.jobID
  if(!session||session.jobID)view.localCheck.checked=!!session?.lanOnly
  if(session?.paused&&session.background)void disable(session).catch(()=>{})
  view.seriesSummary.hidden=!session?.seriesStatus
  view.movedHint.hidden=!session?.migratedHere;view.seriesSummary.textContent=session?.seriesStatus||''
  view.seriesStop.hidden=!session?.series
  view.seriesStop.disabled=!!session?.series?.running
  view.transfer.hidden=!session||!!session.cfg.ResumeHandle||session.cfg.Provider==='peer'
  view.route.hidden=!session?.cfg.Prefix||session?.cfg.Provider!=="hub"
  view.devices.hidden=!session||!!session.cfg.ResumeHandle||session.cfg.Provider!=='hub'||session.cfg.ReadOnly
  if(view.devices.hidden)view.deviceList.replaceChildren()
  view.revoke.hidden=!session?.grant
  view.revoke.textContent='撤销直连 '+(session?.grant?.Phone||'')
  view.connectButtons.hidden=!!session
  view.targetButtons.hidden=!session
  view.vaultField.hidden=!!session
  run.hidden=!!session?.cfg.ReadOnly
  for(const d of session?.preview||[]){
   const row=el('p',d.title+' ')
   if(d.head&&!d.restored){
    const s=session,b=el('button',d.path?'恢复文件夹':'恢复为独立副本');b.type='button'
    b.onclick=e=>{if(e.isTrusted)void restoreOne(s,d)};row.append(b)
   }
   list.append(row)
  }
  run.textContent=session?.userHold?'继续同步':session?.paused?'确认并开始自动同步':'立即核对'
  identity.textContent=session?.device?'库 '+session.cfg.Vault+' · 本机 '+session.device+(session.cfg.ReadOnly?' · 只读':''):''
  const owner=session
  for(const w of warnings){
   const p=el('p',w.label+' ')
   if(w.compare){const link=el('button','比较与合并');link.type='button';link.onclick=e=>{if(e.isTrusted&&owner===session)void compareNote(owner,w).catch(e=>report(e.message||'暂时不能比较版本。'))};p.append(link)}
   for(const a of w.actions){
    const button=el('button',a.text);button.type='button'
    button.disabled=!!owner?.nextChoice
    button.onclick=e=>{
     if(!e.isTrusted||!owner||session!==owner||owner.disconnecting||owner.leaving||owner.pendingAdmin)return
     if(owner.nextChoice){report('正在核对此前的选择，请稍后再试。');return}
     if(busy&&owner.paused){report('请等待当前操作完成后再选择。');return}
     owner.nextChoice=a;owner.paused=false
     button.disabled=true
     if(busy){again=true;report('已记录选择，下一轮将重新核对版本。');return}
     void round()
    }
    p.append(button)
   }
   list.append(p)
  }
 }
 function mount(root){
  if(!api.supported())return
  const box=el('section'),summary=el('h4','多端同步 · 独立库'),settings=el('div'),list=el('div'),message=el('p',status),identity=el('small')
  box.className='ink-unified ink-mobile-sync-card'
  box.style.cssText='padding:16px;display:grid;gap:10px;min-width:0;overflow-wrap:anywhere;border:1px solid color-mix(in srgb,currentColor 15%,transparent);border-radius:12px'
  message.setAttribute('role','status')
  const button=(parent,title,fn)=>{
   const b=el('button',title);b.type='button';b.className='neutral'
   b.onclick=async e=>{if(!e.isTrusted)return;try{await fn()}catch(err){report(err.message||'同步未完成。')}}
   parent.append(b);return b
  }
  const field=(label,type='text')=>{
   const l=el('label',label),x=el(type==='select'?'select':'input')
   if(type!=='select')x.type=type
   l.style.cssText='display:grid;gap:4px;margin:8px 0';x.style.cssText='width:100%;min-width:0;max-width:100%;box-sizing:border-box'
   x.autocomplete='off';l.append(x);settings.append(l);return x
  }
  settings.append(el('p','新建时请使用单独的空目录。加入前核对库编号。默认不保存密码和密钥。需要自动连接时，可在核验通过后选择仅在本机加密保存。'))
  const provider=field('存储通道','select')
  provider.add(new Option('WebDAV · HTTPS','webdav'))
  provider.add(new Option('砚记同步服务 · 变更通知','hub'))
  for(const name of ['GitHub','Gitea','Forgejo'])provider.add(new Option(name+' · 私有仓库',name.toLowerCase()))
  provider.add(new Option('Dropbox · 应用文件夹','dropbox'))
  provider.add(new Option('OneDrive · 应用文件夹','onedrive'))
  provider.add(new Option('Google Drive · 应用数据','googledrive'))
  provider.add(new Option('S3 / R2 · HTTPS','s3'))
  provider.add(new Option('SFTP · 已核对指纹的 SSH 服务','sftp'))
  if(api.tree)provider.add(new Option('安卓文档目录 · 只读预览','saf'))
  if(api.pick)provider.add(new Option('本地文件夹','folder'))
  const endpoint=field('独立目录地址'),pick=button(settings,'选择目录',async()=>{
   const p=provider.value,local=api.vault(),dest=await (api.tree||api.pick)()
   if(!dest||!box.isConnected||provider.value!==p||api.vault()!==local)return
   endpoint.value=dest
   if(p==='saf'){
    const r=await api.send({Provider:p,Local:local,Endpoint:dest,ReadOnly:true,Op:'saf-capability'})
    if(!box.isConnected||provider.value!==p||api.vault()!==local||endpoint.value!==dest)return
    if(!r.CanRead){endpoint.value='';fail(r.Error||'无法读取此目录，请重新选择。')}
    report(r.CanCreateFiles?'目录可读写文件，但未提供跨设备版本保护。已降级为只读核对，不会改动目录。':'目录可读。已选择只读核对，不会改动目录。')
   }
  })
  const certificate=field('固定 HTTPS 服务证书（可选，可信的 Base64 DER）')
  const prefix=field('桶内独立前缀（小写英文、数字、短横线）'),region=field('区域（R2 请填 auto）'),token=field('临时会话令牌（可选）','password')
  const user=field('用户名或 Access Key ID'),password=field('密码或 Secret Access Key','password'),vault=field('库编号（创建时可留空）')
  const sftpAuth=field('SSH 认证方式','select')
  sftpAuth.add(new Option('密码','password'));sftpAuth.add(new Option('本机私钥文件','key'))
  const privateFile=field('本机 SSH 私钥（仅用于本机签名）','file')
  let pem='',fileEpoch=0
  const resetPem=()=>{++fileEpoch;pem='';privateFile.value=''}
  privateFile.onchange=async()=>{
   const epoch=++fileEpoch;pem=''
   try{const f=privateFile.files?.[0];if(!f)return
    if(!f.size||f.size>65536)fail('请选择 64 KiB 以内的 SSH 私钥文件。')
    const v=await f.text()
    if(epoch!==fileEpoch||provider.value!=='sftp'||sftpAuth.value!=='key')return
    if(!/^-----BEGIN (?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----/.test(v))fail('文件不是支持的 SSH 私钥格式。')
    pem=v
   }catch{if(epoch===fileEpoch){resetPem();report('未能读取所选私钥。')}}
  }
  sftpAuth.onchange=()=>{resetPem();password.value=''
   if(provider.value==='sftp'&&sftpAuth.value==='key'){settings.insertBefore(privateFile.parentNode,password.parentNode);privateFile.parentNode.hidden=false}else{privateFile.parentNode.remove()}
   password.parentNode.firstChild.textContent=sftpAuth.value==='key'?'私钥口令（未加密时留空）':'密码或 Secret Access Key'
  }
  const key=field('端到端加密密钥（可选，64 位十六进制）','password')
  button(settings,'生成并显示新库密钥',()=>{
   if(!key.value)key.value=hex(crypto.getRandomValues(new Uint8Array(32)))
   key.type='text';report('请离线保管密钥，遗失后无法恢复。不加密时留空。')
  })
  const isCloud=p=>['googledrive','onedrive','dropbox'].includes(p)
  const callback=el('p','默认只在本次连接使用授权；如需在本机续期，请在登录前勾选。客户端回调地址：http://127.0.0.1:39877/inkstone/oauth。')
  const offlineLabel=el('label'),offline=el('input');offline.type='checkbox';offlineLabel.append(offline,document.createTextNode('允许此设备在授权到期时自动续期'));settings.append(offlineLabel)
  if(api.tree)button(settings,'清除此笔记库保存的配对授权',async()=>{if(!window.confirm('清除本机为此笔记库保存的设备令牌？如设备不再使用，也请在电脑端撤销授权。'))return;const r=await api.send({Op:'forget-hub-device',Confirm:true,Local:api.vault()});if(!r?.Stopped||r.Error)fail('未能清除本机设备授权。');forget();password.value='';report('已清除本机保存的配对授权。')})
  const clearCloud=button(settings,'清除此笔记库保存的网盘授权',async()=>{if((!api.pick&&!api.tree)||!window.confirm('清除此库保存在本机的网盘授权？其他设备及远端文件不会改动。'))return;const local=api.vault(),r=await api.send({Op:'forget-cloud-device',Confirm:true,Local:local});if(!r?.Stopped||r.Error)fail('尚未清除授权。');forget();token.value='';report('已清除此库在本机保存的网盘授权。')})
  let ticket
  const forget=()=>{
   const saved=ticket
   ticket=null
   if(saved)void api.send({...saved,Op:'logout'}).catch(()=>{})
  }
  const genRoot=button(settings,'为新库分配 Google 存储编号',async()=>{
   const saved=ticket,ns=endpoint.value.trim(),Local=api.vault()
   if(!saved||saved.Provider!=='googledrive'||!box.isConnected||saved.Local!==Local||saved.Endpoint!==ns||prefix.value.trim())fail('请先登录并留空存储编号；加入其他设备时请填该设备的编号。')
   genRoot.disabled=true
   try{const out=await api.send({...saved,Op:'allocate-google-root',Confirm:true})
    if(saved!==ticket||api.vault()!==Local||!box.isConnected||prefix.value.trim())return
    if(!/^[A-Za-z0-9_-]{8,100}$/.test(out.Generation||''))fail(out.Error||'无法分配存储编号。')
    prefix.value=out.Generation;report('存储编号已生成。另一端使用同一编号与库编号加入。')
   }finally{genRoot.disabled=false}
  })
  const browserInfo=callback.textContent
  const nativeGoogle=()=>api.tree&&provider.value==='googledrive'
  settings.append(callback)
  const login=button(settings,'用系统浏览器登录网盘',async()=>{
   const p=provider.value,ns=endpoint.value.trim(),id=user.value.trim(),Local=api.vault()
   if(busy||!isCloud(p)||(!nativeGoogle()&&!id)||!/^[a-z][a-z0-9-]{2,47}$/.test(ns))fail('请填写客户端编号和 3 至 48 位独立目录名，以小写字母开头。')
   login.disabled=true;forget();token.value=''
   report(nativeGoogle()?'请在系统授权页确认访问应用数据。':'请在系统浏览器完成授权。')
   try{
    const r=await api.send({Provider:p,Endpoint:ns,Op:'authorize',Local,User:id,Confirm:true,OfflineConsent:!!(api.pick||api.tree)&&offline.checked})
    if(!r.Access)fail(r.Error||'授权未完成。')
    if(Local!==api.vault()||!box.isConnected||p!==provider.value||ns!==endpoint.value.trim()||id!==user.value.trim()){
     await api.send({Provider:p,Endpoint:ns,Op:'logout',Local,Token:r.Access})
     return
    }
    ticket={Provider:p,Endpoint:ns,Local,Token:r.Access}
    token.value=r.Access
    report(r.OfflineEnabled?'网盘已授权，本机可自动续期。核验后可另选自动连接。':offline.checked?'本次登录成功，但服务未授予自动续期；本次连接仍可使用。':'网盘已临时授权。请核对目录和库编号。')
   }finally{login.disabled=false}
  })
  user.oninput=()=>{if(isCloud(provider.value)){forget();token.value=''}}
  endpoint.oninput=()=>{forget();token.value=password.value=key.value='';key.type='password';resetPem()}
  provider.onchange=()=>{
   forget();key.value='';key.type='password'
   certificate.value='';certificate.parentNode.hidden=!['webdav','s3'].includes(provider.value)
   const cloud=isCloud(provider.value)
   callback.hidden=login.hidden=!cloud;offlineLabel.hidden=!cloud||!(api.pick||api.tree);clearCloud.hidden=!cloud||!(api.pick||api.tree);offline.checked=false
   callback.textContent=nativeGoogle()?'使用 Google Play 服务，只访问砚记专用应用数据。可选在本机记住本次选择的账号；若系统要求再次确认，请回到前台授权。':browserInfo
   login.textContent=nativeGoogle()?'使用 Google 登录':'用系统浏览器登录网盘'
   user.parentNode.firstChild.textContent=cloud?'OAuth 客户端编号':'用户名或 Access Key ID'
   const folder=['saf','folder'].includes(provider.value)
   for(const x of [prefix,region,token]){x.parentNode.hidden=provider.value!=='s3';x.value=''}
   const git=['github','gitea','forgejo'].includes(provider.value)
   const hub=provider.value==='hub'
   const sftp=provider.value==='sftp'
   resetPem();sftpAuth.value='password';sftpAuth.parentNode.hidden=!sftp;privateFile.parentNode.remove()
   genRoot.hidden=provider.value!=='googledrive';prefix.parentNode.hidden=!hub&&provider.value!=='s3'&&genRoot.hidden
   prefix.parentNode.firstChild.textContent=provider.value==='googledrive'?'Google 存储编号（新库可分配，另一端填写同一编号）':hub?'优先使用局域网（可选，同一服务的内网 IP:端口）':'桶内独立前缀（小写英文、数字、短横线）'
   region.parentNode.hidden=!(git&&provider.value!=='github')&&!hub&&!sftp&&provider.value!=='s3'
   region.parentNode.firstChild.textContent=hub||git?'指定服务证书（可选，可信的 Base64 DER）':sftp?'SSH 主机指纹（从可信渠道核对 SHA256:…）':'区域（R2 请填 auto）'
   endpoint.parentNode.firstChild.textContent=cloud?'应用内独立目录名（小写字母、数字和短横线）':git?'私有仓库 HTTPS 地址（所有者/仓库，已初始化默认分支）':hub?'砚记服务 HTTPS 地址':sftp?'SFTP 地址（sftp://主机/独立目录）':provider.value==='s3'?'存储桶 HTTPS 地址':'独立目录地址'
   endpoint.readOnly=folder;endpoint.value='';pick.hidden=!folder
   user.parentNode.hidden=password.parentNode.hidden=folder
   password.parentNode.hidden=folder||cloud
   user.parentNode.hidden=folder||git||hub||!!nativeGoogle()
   password.parentNode.firstChild.textContent=git?'仅此仓库的访问令牌':hub?'设备访问令牌':'密码或 Secret Access Key'
   user.value=password.value=''
  }
  provider.onchange()
  const target=()=>({...(provider.value==='sftp'&&sftpAuth.value==='key'?{SFTPKey:pem||fail('请选择并等待本机私钥读取完成。')} : {}),Certificate:certificate.value.trim(),Provider:provider.value,Endpoint:endpoint.value.trim(),Prefix:prefix.value.trim(),Region:region.value.trim(),Token:token.value,User:user.value,Password:password.value,Key:key.value})
  const setup=async op=>{
   if(isCloud(provider.value)&&!token.value)fail('请先登录网盘。')
   if(provider.value==='googledrive'&&op!=='view'&&!/^[A-Za-z0-9_-]{8,100}$/.test(prefix.value.trim()))fail('请先分配新库的存储编号，或输入另一端指定的编号。')
   // SFTP writes require a verified hardlink-backed generation store; native code refuses incompatible servers.
   if(provider.value==='saf'&&op==='create')fail('所选文档目录不提供安全的并发写入，无法在这里新建同步库。可只读加入现有库，或选择 WebDAV、S3 等双向通道。')
   if(provider.value==='saf'&&op==='join')op='view'
   if(!endpoint.value.trim())fail('请先指定独立目录。')
   if(op==='create'&&!vault.value)vault.value=crypto.randomUUID()
   if(!vault.value)fail('请填写另一端显示的库编号。')
   if(peer||live)await dismiss()
   const cfg={...target(),Vault:vault.value.trim(),ReadOnly:op==='view'}
   key.type='password'
   await start(cfg,op==='view'?'join':op)
   resetPem();ticket=null;token.value=key.value=password.value=''
  }
  const connectButtons=el('div'),targetButtons=el('div')
  settings.append(connectButtons,targetButtons)
  button(connectButtons,'新建独立库',()=>setup('create'))
  button(connectButtons,'加入已有库',()=>setup('join'))
  button(connectButtons,'只读核对与恢复预览',()=>setup('view'))
  const profiles=el('details'),profileBody=el('div'),chooseSaved=el('select'),profileName=el('input'),transferText=el('textarea'),hint=el('small')
  profiles.append(el('summary','本库连接配置'),profileBody)
  chooseSaved.setAttribute('aria-label','已保存的连接配置');profileName.setAttribute('aria-label','配置名称');profileName.placeholder='例如：实验室 R2';profileName.maxLength=48
  transferText.setAttribute('aria-label','非敏感配置文本');transferText.rows=4;transferText.autocomplete='off'
  for(const input of [chooseSaved,profileName,transferText]){input.style.cssText='display:block;box-sizing:border-box;width:100%;margin:6px 0;min-width:0'}
  hint.textContent='仅存连接位置，不存账号、令牌或内容密钥。切换配置只填表；不会启动同步、迁移资料或访问网络。'
  profileBody.append(hint,chooseSaved,profileName)
  const transferHelp=el('p','跨设备文本仅含服务商、库编号和公开服务主机。目录、证书、前缀及凭据须在接收设备核对填写。请勿在任何名称或地址中填写密码。')
  const group=el('div')
  const mounts=()=>{if(session||busy||!box.isConnected)fail('请先断开当前同步再管理连接配置。');return api.vault()}
  const refreshProfiles=async(wanted='')=>{
   const local=api.vault(),entries=await readProfiles(local);if(local!==api.vault()||!box.isConnected)return
   chooseSaved.replaceChildren(new Option('选择已保存配置',''));for(const r of entries)chooseSaved.add(new Option(r.label,r.id));chooseSaved.value=entries.some(x=>x.id===wanted)?wanted:''
  }
  const picked=async()=>{const local=mounts(),id=chooseSaved.value,r=(await readProfiles(local)).find(x=>x.id===id);if(!r||local!==mounts())fail('请选择本库已有的配置。');return r}
  const capture=()=>cleanProfile({provider:provider.value,endpoint:endpoint.value.trim(),region:region.value.trim(),prefix:prefix.value.trim(),vault:vault.value.trim()},false)
  function fillProfile(data){mounts();if(!Array.from(provider.options).some(o=>o.value===data.provider))fail('此设备不支持该通道。');provider.value=data.provider;provider.onchange();key.type='password';key.value=token.value=password.value=user.value=certificate.value='';vault.value=data.vault;endpoint.value=data.endpoint;prefix.value=data.prefix||'';region.value=data.region||''}
  profiles.ontoggle=()=>{if(profiles.open)void refreshProfiles(chooseSaved.value).catch(()=>report('无法读取本机连接配置。'))}
  button(profileBody,'另存为新配置',async()=>{const local=mounts(),label=profileName.value.trim();if(!label||label.length>48||/[\x00-\x1f\x7f]/.test(label))fail('请填写 1–48 个字的配置名称。');const data=capture();const id=crypto.randomUUID();await mutateProfiles(local,rows=>{if(rows.length>=64)fail('每个本机库最多保存 64 个连接位置。');if(rows.some(r=>r.label===label))fail('名称已存在，请换一个名称。');return [...rows,{id,label,data}]});if(local!==api.vault()||!box.isConnected)return;await refreshProfiles(id);report('已保存非敏感连接位置；没有保存凭据。')})
  button(profileBody,'载入配置',async()=>{const r=await picked();fillProfile(cleanProfile(r.data,false));profileName.value=r.label;transferText.value='';report('已填入连接位置。请核对服务、凭据和库编号后再加入。')})
  button(profileBody,'移除此配置',async()=>{const local=mounts(),r=await picked();if(local!==mounts()||!window.confirm('仅移除本机保存的连接位置「'+r.label+'」？不会删除远端数据。'))return;await mutateProfiles(local,rows=>rows.filter(x=>x.id!==r.id));if(local===api.vault()&&box.isConnected){await refreshProfiles();report('该连接位置已从本机移除。')}})
  profileBody.append(transferHelp,transferText,group)
  button(group,'导出非敏感配置文本',()=>{mounts();const {provider:p,endpoint:e,vault:v}=cleanProfile(capture(),true);transferText.value=JSON.stringify({format:'inkstone-connection',version:1,provider:p,endpoint:e,vault:v},null,2);transferText.select();report('已生成可复制的配置文本。没有导出凭据、文件路径或存储前缀。')})
  button(group,'预填导入配置',()=>{mounts();if(transferText.value.length>4096)fail('配置文本过大。');let raw;try{raw=JSON.parse(transferText.value)}catch{fail('配置不是有效的 JSON 文本。')}if(!raw||raw.format!=='inkstone-connection'||raw.version!==1||Object.keys(raw).some(k=>!['format','version','provider','endpoint','vault'].includes(k)))fail('配置版本或字段不受支持。');const d=cleanProfile(raw,true);if(raw.endpoint!==d.endpoint)fail('跨设备配置仅接受公开主机，不接受路径、账号或密钥。');fillProfile(d);report('已预填公开配置。请独立核对服务主机，在本机选择目录并授权；尚未保存或连接。')})
  settings.append(profiles)

  const actions=el('div')
  const deviceList=el('div')
  async function manage(op='grants',item=''){
   const s=session
   if(!s||s.cfg.Provider!=='hub'||s.cfg.ReadOnly||s.pendingAdmin)return
   s.pendingAdmin=true;clearTimeout(timer)
   try{
    for(let i=0;busy&&i<60;i++)await new Promise(resolve=>setTimeout(resolve,100))
    if(busy||s!==session)fail('请等待本轮同步结束。')
    clearTimeout(timer)
    const {Hub}=await call(s,op,{Item:item,Confirm:true})
    if(s!==session||!box.isConnected)return
    deviceList.replaceChildren()
    if(Hub.Secret){
     const once=el('input');once.type='password';once.readOnly=true;once.value=Hub.Secret
     once.setAttribute('aria-label','一次性显示的设备令牌')
     deviceList.append(el('p','仅交给这台设备。请通过可信渠道单独传递，关闭后无法再次查看。'),once)
     button(deviceList,'显示或隐藏令牌',()=>{once.type=once.type==='password'?'text':'password'})
     button(deviceList,'清除令牌显示',()=>{once.value='';once.remove()})
    }
    for(const g of Hub.Grants||[]){
     const row=el('p',(g.Owner?'管理端 · ':'设备 · ')+(g.Device||'待首次提交')+' · '+g.ID.slice(0,10)+(g.Revoked?' · 已撤销':''))
     deviceList.append(row)
     if(!g.Owner&&g.Revoked)button(row,'重新签发令牌',()=>{
      row.querySelector('button')?.remove()
      button(row,'确认重新授权此设备',()=>manage('reissue',g.ID))
     })
     if(!g.Owner&&!g.Revoked)button(row,'撤销设备',async()=>{
      row.querySelector('button')?.remove()
      button(row,'确认撤销此设备',()=>manage('revoke',g.ID))
     })
    }
    button(deviceList,'签发新设备令牌',()=>manage('issue'))
    if(op==='revoke')report('访问令牌已撤销。已下载的副本仍保留，需要时请换钥迁移。')
   }finally{s.pendingAdmin=false;if(session===s)schedule(800)}
  }
  const capSelect=el('select'),thumbToggle=el('input'),cacheStatus=el('small')
  thumbToggle.type='checkbox';for(const n of [64,128,256,512])capSelect.add(new Option(n+' MiB',String(n)))
  const media=el('details'),mediaHead=el('summary','附件与移动网络'),mediaMode=el('select'),optCell=el('input'),optOriginal=el('input'),mediaStatus=el('small'),mediaList=el('div')
  media.append(mediaHead);media.hidden=true;mediaMode.setAttribute('aria-label','原件下载策略')
  for(const [key,title] of [['smart','智能按需下载'],['wifi','仅 Wi-Fi 或有线网络'],['all','全部下载'],['manual','仅手动下载']])mediaMode.add(new Option(title,key))
  const mr=(title,node)=>{const l=el('label',title);l.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:10px;margin:8px 0';l.append(node);media.append(l)}
  optCell.type=optOriginal.type='checkbox';mr('原件下载',mediaMode);mr('移动数据同步正文',optCell);mr('移动数据传输大原件',optOriginal);mr('移动数据加载缩略图',thumbToggle);mr('下载临时缓存上限',capSelect)
  button(media,'清理下载缓存',async()=>{const s=session;if(!s||s.cfg.Local!==api.vault())return;if(busy)fail('本轮传输还未结束，请稍后重试。');const left=await staging(s,'trim');if(s!==session)return;freePreviews(s);cacheStatus.textContent='临时缓存已清理（剩余 '+Math.ceil(left/MB)+' MiB）。本机笔记、附件原件和待上传数据均未删除。';paint()})
  cacheStatus.textContent='缓存仅包含可重新下载的临时分块与缩略图；不含本机唯一原件。';media.append(cacheStatus)
  mediaStatus.setAttribute('role','status');media.append(mediaStatus,mediaList)
  const saveMedia=async()=>{
   const s=session;if(!s?.scope||s.cfg.Local!==api.vault()||!api.mobilePolicy)return
   const out=await api.mobilePolicy(s.cfg.Local,{mode:mediaMode.value,mobileText:optCell.checked,mobileOriginals:optOriginal.checked,mobileThumbs:thumbToggle.checked,cacheMiB:Number(capSelect.value)})
   if(s!==session||s.cfg.Local!==api.vault())return
   const oldCap=s.linkPolicy?.cacheMiB||128;s.linkPolicy=out;if(out.cacheMiB<oldCap)await staging(s,'limit');schedule(60);paint()
  }
  for(const ctl of [mediaMode,optCell,optOriginal,thumbToggle,capSelect])ctl.onchange=e=>{if(e.isTrusted)void saveMedia().catch(e=>report(e.message))}
  const renderMedia=()=>{
   const s=session,p=s?.linkPolicy;media.hidden=!api.mobilePolicy||!p;if(media.hidden)return
   mediaMode.value=p.mode;optCell.checked=p.mobileText;optOriginal.checked=p.mobileOriginals;thumbToggle.checked=p.mobileThumbs;capSelect.value=String(p.cacheMiB||128)
   mediaStatus.textContent=p.link==='offline'?'当前未联网，原件留在队列中。':p.mode==='smart'?'优先正文；使用移动数据时按需读取大原件。':'原件策略仅影响传输，不会移除笔记中的附件。'
   if(!media.open)return
   const keep=document.activeElement?.getAttribute('data-media-focus');mediaList.replaceChildren()
   const tracked=new Map()
   for(const row of Object.values(s.rows||{})){for(const p of row.pending||[]){const id=p.node?.attrs?.assetId;if(!id||tracked.has(id))continue;const f=row.files?.find(x=>x.ID===id);if(f)tracked.set(id,{name:mediaName(f,p.node.attrs),size:f.Size})}}
   for(const id of s.pins||[])if(!tracked.has(id))tracked.set(id,{name:'已标记的原件 '+id.slice(0,8),size:0})
   const entries=[...tracked];let count=0
   for(const [id,a] of entries.slice(s.mediaPage||0,(s.mediaPage||0)+12)){
    const line=el('div'),label=el('span',a.name);line.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0';const u=s.previewURLs?.get(id);if(u){const im=el('img');im.src=u;im.alt='附件缩略图';im.decoding='async';im.style.cssText='width:54px;height:38px;object-fit:contain;border-radius:6px';line.append(im)}line.append(label)
    if(!s.pins?.has(id)){const once=button(line,'本次下载',()=>{s.requests.add(id);schedule(40);report('已加入下载队列，仍遵守移动数据限制。')});once.setAttribute('data-media-focus','read-'+id)}
    const toggle=button(line,s.pins?.has(id)?'取消离线标记':'始终离线可用',async()=>{
      if(s!==session||s.cfg.Local!==api.vault())return;const next=new Set(s.pins);if(next.has(id))next.delete(id);else next.add(id)
      await store(s.scope+':offline-pins-v1',[...next]);if(s!==session)return;s.pins=next;schedule(40);paint()
    });toggle.setAttribute('data-media-focus','pin-'+id);mediaList.append(line);count++
   }
   if(s.mediaPage>0)button(mediaList,'上一页',()=>{s.mediaPage=Math.max(0,s.mediaPage-12);paint()})
   if((s.mediaPage||0)+count<entries.length)button(mediaList,'下一页',()=>{s.mediaPage=(s.mediaPage||0)+12;paint()})
   if(keep&&mediaList.contains(document.activeElement)===false){const target=[...mediaList.querySelectorAll('[data-media-focus]')].find(x=>x.dataset.mediaFocus===keep);if(target)target.focus({preventScroll:true})}
  }
  media.ontoggle=()=>{if(media.open)renderMedia()}


  const durableEntry=el('div'),durableInfo=el('small')
  durableEntry.style.cssText='padding:9px 12px;border-radius:10px;background:var(--accent-soft,transparent);min-width:0'
  const durableToggle=button(durableEntry,'启用退出后的正文预取',async()=>{
   if(!view||!(api.tree||api.pick))return
   const local=api.vault(),on=!!view.durableState?.Enabled,s=session
   if(!on&&(!s?.background||s.paused||s.cfg.Local!==local||s.lanOnly))fail('请先启用此次连接的后台同步。')
   const r=await api.send(on?{Local:local,Op:'persistent-stop',Confirm:true}:{...s.cfg,Op:'persistent-start',Confirm:true,JobID:s.jobID})
   if(!r||r.Error||on&&!r.Stopped||!on&&!r.Enabled)fail(r?.Error||'后台设置未完成。')
   if(view?.durableEntry!==durableEntry||api.vault()!==local)return
   if(on&&s?.cfg.ResumeHandle){s.paused=true;await logout(s);stop()}
   await refreshDurable()
  })
  const resumeToggle=button(durableEntry,'打开此库时自动恢复双向同步',async()=>{
   const s=session,local=api.vault()
   if(!s||(api.tree&&!s.background)||s.paused||s.lanOnly||s.cfg.Local!==local||s.cfg.ResumeHandle)fail('请先用已验证的连接完成一次双向同步。')
   if(!window.confirm('在此设备加密记住当前专用连接？以后打开这个笔记库时，先核验对端，再自动同步本机已保存的改动。'+(api.tree?'应用退出时只预取正文，不会发布旧草稿。':'彻底退出应用后不会继续传输。')))return
   const r=await call(s,'persistent-start',{Confirm:true,ResumeOnOpen:true,JobID:s.jobID})
   if(!r.Enabled)fail('未保存自动重连授权。')
   await refreshDurable()
  })
  const coldPublish=button(durableEntry,'退出后也同步已保存的正文',async()=>{
   const s=session;if(!api.tree||!s?.background||s.paused||s.lanOnly||s.cfg.ResumeHandle||s.cfg.Local!==api.vault()||!s.device||!s.scope)fail('请使用当前已验证连接启用后台同步。')
   if(!window.confirm('允许应用退出后发布本机已保存的正文？仅同步已有共同版本且无附件的笔记；不会发布草稿、删除或覆盖冲突。专用连接加密保存在本机，可随时清除。'))return
   const r=await call(s,'persistent-start',{Confirm:true,ResumeOnOpen:true,PublishSaved:true,Scope:s.scope,Device:s.device,JobID:s.jobID});if(!r.Enabled)fail('尚未保存后台写入授权。')
   await refreshDurable()
  })
  durableEntry.append(durableInfo)
  const refreshDurable=async()=>{
   const local=api.vault();if(!(api.tree||api.pick)||!local)return
   const r=await api.send({Local:local,Op:'persistent-state'})
   if(view?.durableEntry!==durableEntry||api.vault()!==local||r?.Error)return
   view.durableState=r;paint()
  }
  const background=button(actions,'允许本次会话后台同步',toggle)
  const backgroundInfo=el('p',api.tree?'仅限本次会话。退到后台后按系统调度预取正文，并提交已同步纯文字笔记的保存内容。删除、冲突和附件回到前台处理。退出应用后需重新授权。':'仅限本次会话。允许窗口最小化时继续自动核对和同步。')
  const localLink=el('label'),localCheck=el('input')
  localCheck.type='checkbox';localLink.append(localCheck,' 仅用本地网络接收与发送后台正文，允许 Wi-Fi 或有线网络未联网。仅连接指定内网地址，核对服务证书。')
  actions.append(backgroundInfo,localLink)
  const devices=button(actions,'管理服务设备',()=>manage())
  const run=button(actions,'立即核对',async()=>{if(!session||busy)return;if(session.userHold){await holdSync(false);return};errors=0;session.paused=false;void round()})
  const clearFields=()=>{forget();for(const x of [user,password,key,endpoint,token,prefix,region,certificate])x.value='';key.type='password'}
  const revokeNow=async()=>{
   if(!session?.grant)return
   if(busy)fail('请等待本轮操作结束再撤销。')
   await sendPair('stop',session.grant)
   delete session.grant;report('已撤销本次局域网授权。');paint()
  }
  const revoke=button(actions,'撤销直连',revokeNow)
  const end=button(actions,'停止并断开',async()=>{
   const s=session
   if(!s||s.disconnecting)return
   if(s.series?.running)fail('请等待本次备份结束。')
   if(s.cfg.ResumeHandle&&!window.confirm('断开并清除这台设备保存的自动重连授权？本机笔记不会删除。'))return
   s.disconnecting=true
   try{
    await disable(s)
    await revokeNow();if(peer||live)await dismiss()
    if(s.cfg.ResumeHandle){const r=await api.send({Local:s.cfg.Local,Op:'persistent-stop',Confirm:true});if(!r?.Stopped)fail('未能清除自动连接授权。')}
    await logout(s)
    clearFields();view.destination=false;stop()
   }finally{s.disconnecting=false;if(session===s)schedule()}
  })
  const transfer=button(actions,'独立备份与迁移',()=>{
   if(busy)return
   if(view.destination)releaseMigration(session);clearFields();view.destination=!view.destination;paint()
  })
  targetButtons.append(el('p','请为每一份备份或迁移选择新的空目录。只复制已提交的版本。加密源须填写目标密钥。迁移换钥后请在服务端撤销旧设备权限，旧密钥仍可读取原库。'))
  for(const [op,title] of [['backup','创建只读备份']]){
   button(targetButtons,title,async()=>{
    const s=session,dest=target()
    if(!dest.Endpoint)fail('请填写或选择目标目录。')
    const moving=op!=='backup'
    if(moving&&(peer||live))fail('请先结束配对，再迁移。')
    if(!window.confirm(title+'？请核对独立的空目录 '+dest.Endpoint+' / '+dest.Prefix+(moving?'。迁移前将停止本次后台同步，成功后停止原库定期备份。请先确认其他设备已停止写入。':'')))return
    await replicate(s,op,dest)
    clearFields();view.destination=false;paint()
   })
  }
  const wizard=el('details'),guide=el('div'),moveState=el('p');wizard.append(el('summary','更换同步服务 / 换钥迁移'),guide)
  guide.append(el('p','准备切换时将停止旧连接的会话后台任务。先选独立备份位置保存恢复点，再选择空的新服务。旧服务的数据不删除；切换前请先保存其他设备正在编辑的笔记。'),moveState);targetButtons.append(wizard)
  function releaseMigration(s){
   if(!s?.migrationHold)return
   if(s.migrationInFlight){s.migrationHold.release=true;return}
   const hold=s.migrationHold;delete s.migrationHold
   if(s!==session||s.migratedHere||['late-source','stale-copy','switched'].includes(s.migration?.Stage))return
   s.paused=hold.paused;if(!s.paused)schedule(500)
  }
  async function migration(stage){
   const s=session,d=target()
   if(!s||busy||s.disconnecting||s.leaving||s.cfg.ReadOnly||s.grant||peer||live)fail('请先结束本轮操作和设备配对，再通过可写的主连接迁移。')
   if(s.cfg.ResumeHandle)fail('迁移需要重新手动核对服务凭据。请先断开自动连接后再进入。')
   if(!d.Endpoint)fail('请选择独立目标位置。')
   if(isCloud(d.Provider)&&(!ticket||ticket.Provider!==d.Provider||ticket.Endpoint!==d.Endpoint||ticket.Local!==s.cfg.Local||ticket.Token!==d.Token))fail('请为这个目标目录重新登录网盘。')
   if(d.Provider==='googledrive'&&stage!=='backup'&&!/^[A-Za-z0-9_-]{8,100}$/.test(d.Prefix))fail('请先分配新库的 Google 存储编号。')
   const labels={backup:'在当前选中的独立备份位置创建恢复点？',copy:'复制并逐项校验所有已提交的历史和原件？此步不会切换服务。',switch:'将此设备切换到已校验的新服务？旧服务标为只读并保留数据。请确保其他设备已保存并停止编辑；它们需要重新选择新服务。本机原自动连接授权将清除。'}
   let place=d.Endpoint;try{const u=new URL(d.Endpoint);place=u.protocol+'//'+u.host+u.pathname}catch{};if(d.Prefix)place+=' / '+d.Prefix
   if(labels[stage]&&!window.confirm(labels[stage]+'\n目标：'+place.slice(0,220)))return
   const oldPaused=s.paused,local=s.cfg.Local
   if(stage==='backup'&&!s.migrationHold)s.migrationHold={paused:oldPaused}
   s.paused=true;s.migrationInFlight=true;busy=true
   let switched=false,stageError=false;clearTimeout(timer)
   moveState.textContent=({backup:'正在建立独立恢复点并校验原件…',review:'正在只读核对目标位置…',copy:'正在复制历史与原件，逐项核验；尚未切换。',switch:'正在最终核对恢复点、新目标及旧服务版本。请勿重复提交。'})[stage]||''
   try{
    if(stage!=='review'&&s.background)await disable(s)
    if(stage==='backup'){
     const result=await call(s,'backup',{Item:'generation',Target:d,Confirm:true});if(!result.Generation)fail('没有收到已校验的恢复点。')
     await recordGeneration(local,s.cfg.Vault,d,result.Generation);s.migration=null;s.rollbackLocation=d
     moveState.textContent='恢复点 '+result.Generation+' 已核验。请把上方位置改为独立的新服务，然后核对差异。'
    }else{
     const op='migration-'+stage,id=s.migration?.ID||'';if(stage!=='review'&&!id)fail('请先核对新服务。')
     const r=await call(s,op,{Target:d,ReviewID:id,Confirm:true,...(stage==='switch'?{Rollback:s.rollbackLocation}: {})});if(!r.Migration)fail('未取得迁移核验结果。');const info=r.Migration;s.migration=info
     if(info.Stage==='stale-copy'||info.Stage==='late-source'){s.paused=true;moveState.textContent='旧服务出现迟到的修改。新旧数据都已保留，不自动切换；请只读核对并为最新内容重新创建备份。';return}
     if(info.Stage==='reviewed')moveState.textContent='目标为空 · '+info.Items+' 项 · '+info.Versions+' 个历史版本 · 原件约 '+(info.OriginalBytes/1048576).toFixed(1)+' MiB。已有独立恢复点；此时尚未写入目标。'
     else if(info.Stage==='resumable')moveState.textContent='已识别本机上次中断的迁移。只会续传此恢复点缺少的对象；已有内容核对后跳过。'
     else if(info.Stage==='copied')moveState.textContent='目标已核验。旧服务还在使用；保存并停止其他设备的编辑后，再确认切换。'
     else if(info.Stage==='switched'){switched=true;cancelSeries(s,'已迁移，旧位置的独立备份保留。');moveState.textContent='原服务已标记为只读，正在连接新服务。'}
     else fail('未识别的迁移状态。')
    }
   }catch(err){stageError=true;moveState.textContent=err.message||'这一步没有完成，可在此重试。';throw err}
   finally{busy=false;s.migrationInFlight=false;if(session===s){s.paused=switched||!!s.migrationHold||['late-source','stale-copy'].includes(s.migration?.Stage)?true:oldPaused
    if((stageError&&stage==='backup')||s.migrationHold?.release)releaseMigration(s);paint();if(!s.paused)schedule(500)}}
   if(switched&&s===session&&api.vault()===local){
    // Explicit switch retires this vault's old native authority. Never automatically
    // grant durable storage of the new credentials; let the owner opt in separately.
    try{const x=await api.send({Local:local,Op:'persistent-state'});if(x?.Enabled){const c=await api.send({Local:local,Op:'persistent-stop',Confirm:true});if(!c?.Stopped)fail('旧服务已切换为只读，但本机旧授权尚未清除。请手动清除后再加入新服务。')}}
    catch(e){report(e.message||'旧授权未确认清除，请手动检查。');return}
    if(session!==s||api.vault()!==local)return
    await logout(s);if(session!==s||api.vault()!==local)return
    const previousRows=structuredClone(s.rows),newCfg={...d,Vault:s.cfg.Vault,ReadOnly:false}
    // The newly authorized target may be a distinct native ticket. The form no longer owns it;
    // clearing the form MUST NOT log the new primary out while we're joining it.
    const inherited=isCloud(d.Provider)&&ticket?.Local===local&&ticket.Token===d.Token?ticket:null
    if(inherited)ticket=null;stop();clearFields();if(view)view.destination=false
    try{await start(newCfg,'join',previousRows);if(session&&!session.cfg.ReadOnly&&api.vault()===local){session.migratedHere=true;session.paused=false;schedule(30);report('已切换，正在与新服务对账。其他设备请重新加入新服务。');paint()}}
    catch(e){if(inherited)await api.send({...inherited,Op:'logout'}).catch(()=>{});report('旧服务保留只读，新服务已验证；请用新服务的地址和凭据重新加入。'+(e.message||''))}
   }
  }
  for(const [stage,title] of [['backup','1 · 创建迁移前备份'],['review','2 · 核对新服务差异'],['copy','3 · 复制并校验'],['switch','4 · 确认切换']])button(guide,title,()=>migration(stage))
  button(guide,'退出迁移向导',()=>{if(busy)return;releaseMigration(session);wizard.open=false;moveState.textContent='已退出迁移向导，已创建的恢复点和目标副本均保留。';paint()})
  const seriesSummary=el('p')
  const seriesStop=button(actions,'停止定期备份',()=>cancelSeries(session))
  const extra=el('section'),period=el('select'),count=el('select')
  period.setAttribute('aria-label','备份间隔');count.setAttribute('aria-label','本次最多备份')
  for(const [text,hours] of [['每小时',1],['每天',24],['每周',168],['每月（按日历）','month']])period.add(new Option(text,hours))
  for(const n of [3,7,30])count.add(new Option(n+' 份',n))
  const retention=el('select');retention.setAttribute('aria-label','备份保留方式')
  retention.add(new Option('日 / 周 / 月轮换恢复点','rotate'));retention.add(new Option('保留指定份数后暂停','limit'))
  const showPlan=()=>{count.hidden=retention.value!=='limit'};retention.onchange=showPlan;showPlan()
  extra.append(el('p','应用运行期间按计划备份。轮换列表取近 7 天、4 周、12 个月各期最新一份；较早原件保留在独立归档中，不会自动删除。'),period,retention,count)
  button(extra,'启用定期备份',()=>{
   const s=session,dest=target()
   if(!s||s.series||s.paused||s.disconnecting)fail('请先开始同步，或停止已有备份计划。')
   if(!['folder','s3'].includes(dest.Provider)||!dest.Endpoint||dest.Provider==='s3'&&!dest.Prefix)fail('请选择独立的本地目录或填写 S3 前缀。')
   if(s.cfg.Key&&!dest.Key)fail('加密库必须填写备份密钥。')
   if(!window.confirm('从现在起创建独立备份到 '+dest.Endpoint+' / '+dest.Prefix+' ？请另存密钥。'))return
   s.series={dest,completed:0,errors:0,limit:Number(count.value),rotate:retention.value==='rotate',unit:period.value,interval:nextBackupDelay(period.value,Date.now())}
   s.seriesStatus='已安排定期备份，等待空闲。'
   clearFields();view.destination=false;paint();scheduleSeries(s,20)
  })
  const inspection=el('section'),saved=el('select'),manual=el('input'),details=el('div')
  saved.setAttribute('aria-label','本机轮换恢复点');manual.setAttribute('aria-label','独立备份编号');manual.placeholder='粘贴另一台设备的 ink-… 备份编号'
  saved.onchange=()=>{if(saved.value)manual.value=saved.value};inspection.append(saved,manual)
  const selected=()=>{const d=target(), v=session?.cfg.Vault||vault.value.trim();if(!['folder','s3'].includes(d.Provider)||!d.Endpoint||!v)fail('请选择备份所在的独立目录或 S3 前缀，并核对原笔记库编号。');return {d,v,local:api.vault()}}
  button(inspection,'列出轮换恢复点',async()=>{const {d,v,local}=selected(),rows=await store(await backupCatalogKey(local,v,d));if(local!==api.vault()||!box.isConnected)return;const kept=retainedBackups(Array.isArray(rows)?rows:[],Date.now());saved.replaceChildren(new Option('请选择恢复点',''));for(const r of kept)saved.add(new Option(new Date(r.time).toLocaleString()+' · '+r.id.slice(-4),r.id));details.textContent=kept.length?'按日、周、月归档；选中后可预览。':'本机没有这处备份的创建记录，可粘贴已有的备份编号。'})
  button(inspection,'只读预览此备份',async()=>{
   details.replaceChildren();const {d,v,local}=selected(),id=manual.value.trim(),credentials=JSON.stringify(d);if(!bakName.test(id))fail('请先选择恢复点或填写正确的独立备份编号。')
   const r=await api.send({...d,Local:local,Vault:v,Op:'backup-inspect',Item:id,Confirm:true,Target:d})
   if(local!==api.vault()||!box.isConnected||manual.value.trim()!==id||JSON.stringify(target())!==credentials)return
   if(r?.Error||!r?.Preview)fail(r?.Error||'未取得备份预览。')
   const a=r.Preview;details.replaceChildren(el('p','笔记 '+a.Notes+' · 文件夹 '+a.Folders+' · 冲突 '+a.Conflicts+' · 回收记录 '+a.Trash))
   for(const t of a.Titles||[])details.append(el('div',t))
   details.append(el('small','已核验以上 '+(a.VerifiedTitles||0)+' 个标题（最多 24 个）。未下载原件，不会改动当前笔记库。'))
  })
  for(const input of [manual,key,endpoint,prefix,vault,token,password,user])input.addEventListener('input',()=>details.replaceChildren())
  for(const input of [provider,region,saved])input.addEventListener('change',()=>details.replaceChildren())
  button(inspection,'从此备份恢复独立副本…',async()=>{
   if(session||busy)fail('请先停止当前同步，再选择备份位置。不会覆盖正在使用的笔记。')
   const {d,v,local}=selected(),id=manual.value.trim();if(!bakName.test(id))fail('请先选择恢复点或填写正确的独立备份编号。')
   const cfg={...d,Local:local,Vault:v,BackupID:id,ReadOnly:true}
   await start(cfg,'join');key.type='password';password.value=token.value=key.value=''
  })
  inspection.append(details)
  const panels=el('details');panels.append(el('summary','独立备份恢复预览'),inspection)
  targetButtons.append(extra)
  actions.append(seriesSummary)
  const capCard=el('details'),capHeading=el('summary','连接检测结果'),capText=el('div')
  capCard.style.cssText='padding:9px 12px;border:1px solid var(--accent-border,color-mix(in srgb,currentColor 14%,transparent));border-radius:10px;min-width:0'
  capHeading.style.cssText='font-weight:600;color:var(--accent,inherit);cursor:pointer'
  capText.style.cssText='white-space:pre-line;line-height:1.65;margin-top:6px;font-size:.9em'
  capCard.append(capHeading,capText);const route=el("small"),movedHint=el("p","新服务已启用，原服务保留只读。");box.append(summary,settings,identity,movedHint,route,message,capCard,actions,media,durableEntry,deviceList,list,panels)
  const pairing=el('div')
  let pairLocal='',peer=null,video,live,watch,pausedBefore=false
  const sendPair=async(op,pair,extra={})=>{
   const Local=pairLocal||session?.cfg.Local||api.vault()
   const valid=()=>Local===api.vault()&&(!session||session.cfg.Local===Local)
   const cleanup=op==='stop'||op==='cancel'
   if(!cleanup&&!valid())fail('库已切换，配对已取消。')
   const q={Provider:'webdav',Vault:pair.QR?.Vault||session?.cfg.Vault||'',Op:'pair-'+op,Pair:pair,...extra,Local}
   const result=await api.send(q)
   if(!result?.Pair)fail(result?.Error||'配对已过期，请重新开始。')
   if(!cleanup&&!valid()){
    const Pair=result.Pair.QR?{QR:result.Pair.QR}:pair
    if(Pair.QR)await api.send({...q,Op:api.qr?'pair-stop':'pair-cancel',Pair}).catch(()=>{})
    fail('库已切换，配对已取消。')
   }
   return result.Pair
  }
  const endCamera=()=>{
   live?.getTracks().forEach(t=>t.stop());live=null
   if(video)video.srcObject=null
   video?.remove();video=null
  }
  const dismiss=async(cancel=true)=>{
   clearTimeout(watch);endCamera()
   const last=peer;peer=null;pairing.replaceChildren()
   if(last&&cancel)await sendPair(api.qr?'stop':'cancel',last).catch(()=>{})
   if(session&&api.qr&&session.cfg.Local===api.vault()){session.paused=pausedBefore;schedule(900)}
  }
  const countdown=()=>{
   clearTimeout(watch)
   if(pairLocal!==api.vault()||!box.isConnected||!peer||Date.now()>=peer.QR.Until*1000){
    void dismiss();report('配对已结束。');return
   }
   watch=setTimeout(countdown,1000)
  }
  const cancelPair=()=>button(pairing,'取消配对',async()=>{await dismiss();report('已取消配对。')})
  const hostPair=async(direct=false)=>{
   if(!session||session.grant||busy||peer||session.cfg.ReadOnly||(!direct&&session.cfg.Provider==='folder'))fail('请先连接可写库并等待本轮同步完成。每次仅授权一台手机。')
   const s=session
   pairLocal=s.cfg.Local
   const {Addresses=[]}=await sendPair('addresses',{})
   if(!Addresses.length)fail('未检测到局域网 IPv4 地址。')
   const addr=el('select')
   for(const ip of Addresses)addr.add(new Option(ip,ip))
   pairing.replaceChildren(el('p',direct?'请核对可信局域网地址。确认后手机可经本机读写此库，最多一小时，随时可撤销。':'请选择可信局域网地址。只传送存储地址和库编号，手机需单独登录。'),addr)
   const discoverRow=el('label'),discover=el('input');discover.type='checkbox';discover.checked=false;discoverRow.append(discover,document.createTextNode('三分钟内允许附近设备发现（可选）'));pairing.append(discoverRow)
   const allowDevice=el('input');allowDevice.type='checkbox'
   if(!direct&&s.cfg.Provider==='hub'){const row=el('label');row.append(allowDevice,document.createTextNode('为这台手机签发独立、可撤销的设备授权（不传电脑凭据或笔记库密钥）'));pairing.append(row)}
   button(pairing,'显示三分钟配对码',async()=>{
    if(s!==session||busy||peer)return
    pausedBefore=s.paused;s.paused=true
    try{
     const result=await sendPair('start',{Address:addr.value,Direct:direct,Discoverable:discover.checked,EnrollHub:allowDevice.checked},{...s.cfg})
     peer={QR:result.QR}
     const current=peer
     pairing.replaceChildren(api.qr('inkstone:pair:1:'+JSON.stringify(peer.QR)),el('p','在手机上扫描并核对两端显示的安全码。'))
     if(discover.checked)pairing.append(el('p',result.Presence?'附近名称：'+result.Presence+'（仅供识别，仍须扫码确认）':'此网络未能启用附近发现，仍可直接扫描二维码。'))
     const code=el('strong');pairing.append(code);cancelPair()
     let approved=false
     const approve=button(pairing,'两端一致，允许配对',async()=>{
      if(peer!==current||!peer.Phone)return
      const r=await sendPair('approve',peer,{Confirm:true})
      if(r.State==='waiting'){approved=true;approve.disabled=true;code.textContent+=' · 等待手机确认'}
     })
     approve.disabled=true
     const poll=async()=>{
      if(peer!==current)return
      if(!box.isConnected||Date.now()>=current.QR.Until*1000){await dismiss();return}
      try{
       const r=await sendPair('status',current)
       if(peer!==current)return
       if(r.State==='active'){
        s.grant={QR:current.QR,Phone:r.Phone}
        await dismiss(false);report('已授权局域网直连，可随时撤销。');paint();return
       }
       if(r.State==='closed'){await dismiss();report('配对会话已关闭，请在手机核对结果。');return}
       if(r.Code&&!approved){current.Phone=r.Phone;code.textContent=r.Code+' · 手机 '+r.Phone;approve.disabled=false}
      }catch{await dismiss();return}
      watch=setTimeout(poll,1100)
     }
     watch=setTimeout(poll,800)
    }catch(e){await dismiss();throw e}
   })
  }
  const scanned=async data=>{
   endCamera()
   if(!data?.startsWith('inkstone:pair:1:')||data.length>3400)fail('未识别有效的砚记配对码。')
   const QR=JSON.parse(data.slice('inkstone:pair:1:'.length))
   const current={QR,Proof:hex(crypto.getRandomValues(new Uint8Array(32)))}
   const response=await sendPair('hello',current)
   peer=current;countdown()
   pairing.replaceChildren(el('strong',response.Code),el('p','电脑 '+QR.Desktop+' · 库 '+QR.Vault+' · 本机 '+response.Phone+'。两端安全码一致后，请先在电脑允许。'))
   cancelPair()
   const allowDevice=el('input');allowDevice.type='checkbox'
   if(response.CanEnroll){const row=el('label');row.append(allowDevice,document.createTextNode('接收这台手机的独立设备授权，并加密保存在本机'));pairing.append(row)}
   button(pairing,'安全码一致，接收设置',async()=>{
    if(peer!==current)return
    const r=await sendPair('claim',{...current,AcceptEnrollment:!!response.CanEnroll&&allowDevice.checked})
    if(r.Code!==response.Code)fail('配对安全码已变，请取消重试。')
    if(!r.Config)fail('等待电脑确认，请在电脑允许后重试。')
    const c=r.Config
    if(c.Provider==='peer'){
     current.Phone=response.Phone
     await dismiss(false)
     await start({Provider:'peer',Vault:c.Vault,Endpoint:'peer-'+c.Desktop,Pair:current},'join')
     return
    }
    clearFields();resetPem();sftpAuth.value='password';provider.value=c.Provider;provider.onchange()
    endpoint.value=c.Endpoint;certificate.value=c.Certificate||'';prefix.value=c.Prefix;region.value=c.Region;vault.value=c.Vault
    key.value='';token.value='';password.value=r.DeviceHandle||''
    await dismiss(false)
    report((r.DeviceHandle?'本机已有独立设备授权，请核对连接。':'请核对地址并在本机登录。')+(c.Encrypted?'此库还需单独填写加密密钥。':'')+'然后选择加入已有库。')
   })
  }
  const scan=async()=>{
   if(peer||session)return
   pairLocal=api.vault()
   pairing.replaceChildren()
   const file=el('input');file.type='file';file.accept='image/*'
   pairing.append(el('p','扫描电脑上的配对码，或选择二维码图片。图像仅在本机识别。'),file)
   const nearby=el('p');const find=button(pairing,'查找附近待配对的电脑',async()=>{const local=api.vault();find.disabled=true;nearby.textContent='正在查找附近的砚记…'
    try{const r=await sendPair('nearby',{});if(!find.isConnected||local!==api.vault())return;const names=(r.Nearby||[]).filter(x=>/^ink-[0-9a-f]{12}$/.test(x)).slice(0,12)
     nearby.textContent=names.length?'附近（未验证）：'+names.join('、')+'。请扫描对应电脑的二维码。':'未发现附近正在配对的电脑。仍可直接扫码。'}
    catch{if(find.isConnected)nearby.textContent='此网络不能使用附近发现，仍可扫描二维码。'}finally{find.disabled=false}});pairing.append(nearby)
   const canvas=el('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})
   const decode=(source,w,h)=>{
    const scale=Math.min(1,1400/Math.max(w,h))
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)
    ctx.drawImage(source,0,0,canvas.width,canvas.height)
    return api.decodeQR(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height)
   }
   file.onchange=async()=>{
    const f=file.files?.[0];if(!f)return
    try{
     endCamera()
     if(f.size>8<<20)fail('图片超过 8 MiB。')
     const img=await createImageBitmap(f)
     let text
     try{text=decode(img,img.width,img.height)}finally{img.close()}
     await scanned(text)
    }catch{report('配对码无效或已过期。')}
   }
   button(pairing,'打开相机',async()=>{
    endCamera()
    if(!navigator.mediaDevices?.getUserMedia)fail('相机不可用，可选择二维码图片。')
    live=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
    if(!box.isConnected||document.hidden){endCamera();return}
    const v=video=el('video');v.muted=true;v.playsInline=true;v.style.width='100%';v.srcObject=live;pairing.append(v)
    await v.play()
    const deadline=Date.now()+180000
    const frame=async()=>{
     if(video!==v)return
     if(!box.isConnected||document.hidden||Date.now()>deadline){endCamera();return}
     try{
      const text=v.videoWidth&&decode(v,v.videoWidth,v.videoHeight)
      if(text){await scanned(text);return}
      setTimeout(frame,280)
     }catch{endCamera();report('请确认配对码有效，或选择二维码图片。')}
    }
    void frame()
   })
   button(pairing,'关闭相机',endCamera)
  }
  if(api.qr){button(actions,'配对手机',()=>hostPair(false));button(actions,'局域网直连',()=>hostPair(true))}
  if(api.decodeQR)button(connectButtons,'扫码配对',scan)
  box.append(pairing)

  view?.cleanup?.()
  // Three independent views. Keep the actual forms and actions, never clone a
  // credential input, submit a form, or enable synchronization just by switching tabs.
  const dashboard=el('nav'),syncPane=el('div'),backupPane=el('div'),historyPane=el('div')
  dashboard.setAttribute('aria-label','同步与备份分类');dashboard.setAttribute('role','tablist')
  dashboard.style.cssText='display:flex;gap:4px;padding:4px;border-radius:12px;background:var(--surface-muted,rgba(120,120,120,.10));margin:5px 0 12px'
  for(const n of [...box.children])if(n!==summary)syncPane.append(n)
  summary.textContent='同步与备份';box.append(dashboard,syncPane,backupPane,historyPane)
  const localBackup=Array.from(targetButtons.children).find(n=>n.tagName==='BUTTON'&&n.textContent==='创建只读备份'),backupWork=el('section')
  backupPane.append(backupWork);if(localBackup)backupWork.append(localBackup);backupWork.append(extra,seriesSummary,seriesStop);backupPane.append(panels)
  const qrCard=Array.from(connectButtons.querySelectorAll('button')).find(b=>b.textContent==='扫码配对'),topState=el('div')
  topState.style.cssText='padding:10px 12px;margin:6px 0;border-radius:12px;background:var(--accent-soft,rgba(120,120,120,.08));overflow-wrap:anywhere'
  if(qrCard){qrCard.textContent='扫描二维码，连接已有设备';qrCard.style.cssText='width:100%;min-height:42px;text-align:start;color:var(--accent,currentColor)';syncPane.prepend(qrCard)}
  syncPane.prepend(topState)
  function paintDash(){const s=session;topState.textContent=s?((providerNames[s.cfg.Provider]||'当前服务')+' · '+statusFor()+(s.lastOK?' · 最近成功 '+new Date(s.lastOK).toLocaleTimeString():'')):'笔记仍保存在本机。请选择一种同步方式，或连接已配置的设备。';if(qrCard)qrCard.hidden=!!s;backupWork.hidden=!s}
  const pages=[['多端同步',syncPane],['自动备份',backupPane],['版本历史',historyPane]]
  const tabs=[],backupActions=el('div'),backupMessage=el('p','备份和多端同步互相独立。恢复时先核对，再恢复为独立副本。'),historyMsg=el('p','查看当前笔记的历史版本；恢复会创建副本，不会覆盖现有正文。')
  backupPane.append(backupMessage,backupActions);historyPane.append(historyMsg)
  const command=(node,label,action)=>{const b=el('button',label);b.type='button';b.className='neutral';b.dataset.act=action;node.append(b);return b}
  let refreshLocalBackup=()=>{};
  if(api.archive){
   const group=el('section'),heading=el('strong','本机自动备份'),description=el('p','把已保存的笔记及原件存为独立 ZIP，不依赖主同步。ZIP 未加密，请选用自己控制的目录。保留最近 7 日、4 周、12 月的恢复点；较早 ZIP 不会自动删除。'),
   line=el('p'),buttons=el('div');line.setAttribute('role','status');group.style.cssText='padding:14px;border-radius:14px;background:var(--panel,Canvas);margin-block:10px';buttons.style.cssText='display:flex;gap:8px;flex-wrap:wrap';group.append(heading,description,line,buttons);backupPane.prepend(group);
   const interval=el('select');interval.setAttribute('aria-label','备份周期');for(const [v,n] of [['enable','每天'],['weekly','每周'],['monthly','每月']])interval.add(new Option(n,v));buttons.append(interval);
   const choices=el('select'),inspect=el('button','预览恢复点'),choiceLine=el('p');choices.setAttribute('aria-label','已核验的恢复点');inspect.type='button';inspect.className='neutral';group.append(choices,inspect,choiceLine);
   inspect.onclick=async e=>{if(!e.isTrusted)return;const local=api.vault();try{const p=await api.archive(local,'preview:'+choices.value);if(group.isConnected&&api.vault()===local)choiceLine.textContent=p.date+' · '+p.notes+' 篇笔记 · '+p.originals+' 个原件 · '+(p.history?'含历史版本':'不含历史版本')+'。未改动当前库；可在「本机备份与导入」选择此 ZIP 恢复为新副本。'}catch{if(group.isConnected&&api.vault()===local)choiceLine.textContent='未通过回读校验，不能恢复。'}};
   const ctrls={};let getLocal=()=>api.vault();const show=(r)=>{if(!r)return;line.textContent=(r.status||'')+(r.count?' · '+r.count+' 个可选恢复点':'');const previous=choices.value;choices.replaceChildren();for(let i=(r.dates||[]).length-1;i>=0;i--)choices.add(new Option(r.dates[i],String(i)));if([...choices.options].some(o=>o.value===previous))choices.value=previous;choices.hidden=inspect.hidden=!choices.options.length;
   ctrls.choose.disabled=!!r.enabled;interval.disabled=!!r.enabled;if(r.enabled&&r.period)interval.value=r.period;ctrls.enable.disabled=!r.ready||r.enabled;ctrls.disable.disabled=!r.enabled;ctrls.now.disabled=!r.ready};
   const act=async mode=>{const local=getLocal();try{const r=await api.archive(local,mode);if(group.isConnected&&getLocal()===local&&r)show(r)}catch{if(group.isConnected&&getLocal()===local)line.textContent='未能完成。请检查目录授权或稍后再试。'}};
   for(const [mode,label] of [['choose','选择独立目录'],['enable','开启定期备份'],['now','立即备份'],['disable','停止定期备份'],['status','刷新状态']]){
    const b=el('button',label);b.type='button';b.className='neutral';b.onclick=e=>{if(e.isTrusted)act(mode==='enable'?interval.value:mode)};btnsAdd(mode,b);
   }
   function btnsAdd(k,b){ctrls[k]=b;buttons.append(b)}
   refreshLocalBackup=()=>act('status');
  }
  command(historyPane,'当前笔记版本历史','versions');command(backupActions,'本机备份与导入','backup-menu')
  if(api.pick){const legacy=el('div');const goto=el('button','本机 Git 版本库');goto.type='button';goto.className='neutral';goto.dataset.settingsPage='local-versions';legacy.append(goto);historyPane.append(legacy)}
  let active=0
  const tabStyle=(btn,on)=>{btn.style.cssText='flex:1 1 0;min-width:0;padding:7px 3px;border:0;border-radius:9px;font:inherit;font-weight:'+ (on?'600':'500')+';background:'+(on?'var(--panel,Canvas)':'transparent')+';color:'+(on?'var(--accent,currentColor)':'inherit')+';box-shadow:'+(on?'0 1px 4px rgba(0,0,0,.12)':'none')}
  function chooseDash(i,focus=false){
    if(!Number.isInteger(i)||!pages[i])return;const previous=active;active=i
    // Use the existing independently reviewed destination fields. Clearing them
    // on context changes prevents a cloud credential being reused for a backup.
    if(previous!==i&&view?.destination){releaseMigration(session);clearFields();view.destination=false;paint()}
    if(i===1){
     refreshLocalBackup();backupPane.insertBefore(settings,backupWork)
     if(session&&!view.destination){clearFields();view.destination=true}
     if(view)paint();wizard.hidden=true;extra.hidden=!session
     backupActions.hidden=false;backupMessage.textContent=session?'选择与主同步位置分离的备份目录，设置周期或先做恢复预览。':'可以从独立备份恢复；启用定期远端备份前请先在「多端同步」加入笔记库。'
    }else{
     if(settings.parentNode!==syncPane){syncPane.insertBefore(settings,identity)}
     wizard.hidden=false;extra.hidden=false
    }
    for(let j=0;j<pages.length;j++){const [name,p]=pages[j],on=i===j;p.hidden=!on;p.setAttribute('role','tabpanel');p.setAttribute('aria-label',name);p.style.display=on?'':'none';const b=tabs[j];if(b){b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;tabStyle(b,on)}}
    paintDash();if(focus)tabs[i].focus({preventScroll:true})
    if(i===2&&previous!==2)root.dispatchEvent(new CustomEvent('inkstone-history-page',{bubbles:true}))
  }
  for(const [i,[name]]of pages.entries()){const b=el('button',name);b.type='button';b.setAttribute('role','tab');b.onclick=e=>{if(e.isTrusted)chooseDash(i)};b.onkeydown=e=>{const n=({ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2})[e.key];if(n!==undefined){e.preventDefault();chooseDash(n,true)}};tabs.push(b);dashboard.append(b)}
  chooseDash(0)


  root.prepend(box);view={renderDash:paintDash,renderMedia,cleanup:()=>{releaseMigration(session);resetPem();forget();if(peer||live)void dismiss()},seriesStop,seriesSummary,movedHint,background,backgroundInfo,localLink,localCheck,list,message,capCard,capText,durableEntry,durableInfo,durableToggle,resumeToggle,coldPublish,route,run,end,devices,deviceList,settings,identity,connectButtons,targetButtons,transfer,revoke,vaultField:vault.parentNode};paint();void refreshDurable().catch(()=>{})
 }
 // No secrets leave native storage. Older pull-only consents never authorize writes.
 let bootTimer=0,bootChecking=false,checkedLocal='',lastRetry=0
 async function reconnectOnOpen(){
  if(!(api.tree||api.pick)||session||busy||bootChecking||document.hidden)return
  let local;try{local=api.vault();if(!local||!api.supported()||!api.ready()){bootTimer=setTimeout(reconnectOnOpen,1300);return}}catch{bootTimer=setTimeout(reconnectOnOpen,1300);return}
  if(checkedLocal===local||Date.now()<lastRetry)return
  bootChecking=true
  try{
   const r=await api.send({Op:'resume-on-open',Local:local})
   if(!r||r.Error)throw Error(r?.Error||'无法检查本机连接。')
   if(session||api.vault()!==local||document.hidden)return
   if(!r.Enabled){rememberedHold=!!r.Paused;holdLocal=rememberedHold?local:'';cloudPaint();checkedLocal=local;return}
   if(r.Config?.Local!==local||!r.Config.ResumeHandle)fail('已保存的连接无效。')
   await start(r.Config,'join') // checks identity, old base and live storage capabilities before writing.
   const s=session
   if(!s||s.cfg.ResumeHandle!==r.Config.ResumeHandle||s.cfg.Local!==api.vault())return
   checkedLocal=local
   if(s.cfg.ReadOnly||s.downgraded||s.userHold)return
   s.paused=false;report('已恢复此库的双向同步，正在核对本机改动。');paint();schedule(50)
  }catch(e){lastRetry=Date.now()+30000;report(e.message||'自动连接失败，已保留本机笔记。');paint();bootTimer=setTimeout(reconnectOnOpen,31000)}
  finally{bootChecking=false}
 }
 const maybeReconnect=()=>{clearTimeout(bootTimer);if((api.tree||api.pick)&&!session)bootTimer=setTimeout(reconnectOnOpen,500)}
 maybeReconnect()
 window.addEventListener('inkstone-foreground',()=>{void resumed();maybeReconnect()})
 window.addEventListener('online',maybeReconnect)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)maybeReconnect()})

 const edited=()=>{if(!session){maybeReconnect();return}if(session&&session.cfg.Local!==api.vault()){void leave(session);return}if(busy)again=true;else schedule()}
 window.addEventListener('inkstone-local-save',()=>{
  const s=session
  if(s?.background&&api.tree&&!s.stopping){
   const Version=++s.queueVersion
   void call(s,'background-invalidate',{JobID:s.jobID,Version}).then(()=>{
    if(s.queueVersion===Version&&!s.stopping)void queue(s)
   }).catch(()=>{if(s===session)void disable(s).catch(()=>report('后台任务未确认停止。'))})
  }
  edited()
 })
 window.addEventListener('online',edited)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)edited()})
 return Object.freeze({mount,edited,state:()=>({connected:!!session,paused:!!session?.paused,busy,errors,ready:!!api.ready(),message:status})})
}
Object.defineProperty(window,'InkstoneUnified',{value:Object.freeze({connect})})
})()
