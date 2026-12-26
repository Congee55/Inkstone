// SPDX-License-Identifier: GPL-3.0-only
// Only read canonical saved IndexedDB notes; never open or upgrade a missing database.
async function inkReadSaved(a) {
 const id=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(x),sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
 if(!id(a.local)||!sha(a.scope)||typeof a.vault!=='string'||!Number.isSafeInteger(a.cursor))throw Error()
 const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(Error())})
 const db=async name=>{const r=indexedDB.open(name);r.onupgradeneeded=()=>r.transaction.abort();return req(r)}
 const json=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
 const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))),b=>b.toString(16).padStart(2,'0')).join('')
 // Recompute binding independently of the persisted UI row; do not cross vaults.
 const scopes=await Promise.all((a.provider==='hub'?['']:[a.prefix??null,a.prefix??'']).map(prefix=>digest(json([a.local,a.provider,a.endpoint,prefix,a.vault,a.device]))))
 if(!scopes.includes(a.scope))return {items:[],deferred:true}
 const item=async id=>{const h=await digest('inkstone/item/'+a.vault+'/'+id);return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')}
 const name='inkstone.notes.2.web';if(localStorage.getItem('inkstone.pending.2.'+name)!==null)return {items:[],deferred:true}
 const journal=await db('inkstone-unified-1');let rows
 try{rows=await req(journal.transaction('queue').objectStore('queue').get(a.scope))}finally{journal.close()}
 if(!rows||typeof rows!=='object'||Array.isArray(rows))return {items:[],deferred:true}
 const keys=Object.keys(rows).sort(),start=keys.length?a.cursor%keys.length:0
 const notes=await db(name);try{
 let meta,trash,flight;
 {const st=notes.transaction('state').objectStore('state');[meta,trash,flight]=await Promise.all([req(st.get('vault')),req(st.get('trashIntent')),req(st.get('flight'))])}
 if(!meta||meta.vaultId!==a.local||!Number.isSafeInteger(meta.serial)||trash||flight)return {items:[],deferred:true}
 const recent=[meta.current,...(Array.isArray(meta.recent)?meta.recent:[])].filter(id).slice(0,7),byID=new Map(Object.entries(rows).filter(([,r])=>r&&id(r.id)).map(([k,r])=>[r.id,k]))
 const selected=new Set(recent.map(x=>byID.get(x)).filter(Boolean));for(let i=0;i<Math.min(24,keys.length);i++)selected.add(keys[(start+i)%keys.length])
 const slice=[];for(const k of selected){const v=rows[k];if(v&&!v.deleted&&v.kind!=='folder'&&id(v.id)&&sha(v.hash)&&sha(v.rev)&&!v.pending?.length&&!v.files?.length)slice.push([k,v])}
 const items=[];let used=0
 const safeDoc=d=>{
   if(!d||typeof d!=='object'||d.type!=='doc')return false
   const stack=[[d,0]];let count=0
   while(stack.length){const [n,depth]=stack.pop();if(!n||typeof n!=='object'||typeof n.type!=='string'||++count>18000||depth>96||n.type==='image'||n.type==='attachment'||n.attrs?.assetId||n.attrs?.src||n.attrs?.data||n.text?.includes?.('〔原件下载中 · '))return false
     if(n.content!==undefined){if(!Array.isArray(n.content))return false;for(const x of n.content)stack.push([x,depth+1])}}
   return true
 }
 for(let i=0;i<slice.length&&items.length<3;i++){const [k,r]=slice[i],n=await req(notes.transaction('notes').objectStore('notes').get(r.id))
  if(!n||n.id!==r.id||n.trash||!Number.isSafeInteger(n.revision)||n.revision<=0||typeof n.title!=='string'||typeof n.folder!=='string'||!Array.isArray(n.tags)||n.tags.some(t=>typeof t!=='string')||!Number.isSafeInteger(n.created)||!Number.isSafeInteger(n.updated)||!safeDoc(n.doc)||await item(n.id)!==k)continue
  const note={id:n.id,title:n.title,folder:n.folder,tags:n.tags,star:!!n.star,doc:n.doc,created:n.created,updated:n.updated,schemaVersion:2}
  const bytes=new TextEncoder().encode(JSON.stringify(note)).length;if(bytes>262144||used+bytes>524288)continue
  if(await digest(json({...note,updated:0}))===r.hash)continue
  used+=bytes;items.push({Item:k,Base:r.rev,BaseHash:r.hash,Note:note})
 }
 return {items,cursor:keys.length?(start+Math.min(24,keys.length))%keys.length:0}
 }finally{notes.close()}
}

