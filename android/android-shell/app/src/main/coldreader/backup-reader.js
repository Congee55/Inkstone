// SPDX-License-Identifier: GPL-3.0-only
// Only accessible to a dedicated bridgeless, network-disabled WebView created by the Android archive worker.
const inkArchive = (() => {
 let db, originals, snapshot, ids, refs=new Map(),pos=0, entry, metaJSON, notesDone=false;
 const req=r=>new Promise((yes,no)=>{r.onsuccess=()=>yes(r.result);r.onerror=()=>no(Error('storage'))});
 const open=n=>{const r=indexedDB.open(n);r.onupgradeneeded=()=>r.transaction.abort();return req(r)};
 async function state(){const s=db.transaction('state').objectStore('state'), [v,t,f]=await Promise.all(['vault','trashIntent','flight'].map(k=>req(s.get(k))));if(t||f||!v||localStorage.getItem('inkstone.pending.2.inkstone.notes.2.web')!==null)throw Error('busy');return v}
 const bytes=j=>new Blob([JSON.stringify(j)],{type:'application/json'});
 const checkVault=async()=>{let v=await state();if(v.vaultId!==snapshot.vaultId||v.serial!==snapshot.serial)throw Error('changed');};
 const sha30=async b=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",await b.arrayBuffer()))].map(x=>x.toString(16).padStart(2,"0")).join("");
 async function establish(path,blob){entry={path,blob};const out={path,size:blob.size};
 // Immutable originals already carry a validated content address; native verifies bytes on first copy.
 if(path.startsWith("attachments/"))out.sha256=path.slice(12,76);else out.sha256=await sha30(blob);
 if(path==="meta.json"){const {serial,current,sidebar,tabs,recent,closedFolders,...semantic}=snapshot;out.semantic=await sha30(bytes(semantic));}
 return out;}
 let assets,ix=0,liveCurrent=false;const revs=new Map();
 async function fence(){await checkVault();const tx=db.transaction(['state','notes']);const st=tx.objectStore('state');const [stamp,busy,flight,actual]=await Promise.all([req(st.get('vault')),req(st.get('trashIntent')),req(st.get('flight')),new Promise((yes,no)=>{const found=new Map(),r=tx.objectStore('notes').openCursor();r.onerror=()=>no(Error('storage'));r.onsuccess=()=>{const c=r.result;if(!c){yes(found);return}found.set(c.key,[c.value.revision,c.value.updated,c.value.trash===true]);c.continue()}})]);
 if(busy||flight||stamp.vaultId!==snapshot.vaultId||stamp.serial!==snapshot.serial||JSON.stringify(portableMeta(stamp))!==JSON.stringify(snapshot)||actual.size!==revs.size||[...revs].some(([k,t])=>JSON.stringify(t)!==JSON.stringify(actual.get(k))))throw Error('changed');
 if(localStorage.getItem('inkstone.pending.2.inkstone.notes.2.web')!==null)throw Error('busy');}
 return async (q)=>{
 if(q.op==='open'){if(db||!cleanId(q.local))throw Error('scope');db=await open('inkstone.notes.2.web');const v=await state();if(v.vaultId!==q.local)throw Error('scope');try{snapshot=portableMeta(v)}catch{throw Error('archive-meta')};ids=await req(db.transaction('notes').objectStore('notes').getAllKeys());if(!ids.length||ids.some(i=>!cleanId(i)))throw Error('invalid');await checkVault();return {serial:snapshot.serial,notes:ids.length}}
 if(!snapshot)throw Error('closed');
 if(q.op==='next'){if(!metaJSON){metaJSON=true;return establish('meta.json',bytes(snapshot))}
  if(pos<ids.length){const id=ids[pos++],n=await req(db.transaction('notes').objectStore('notes').get(id));if(!n||n.id!==id)throw Error('missing');if(!Number.isSafeInteger(n.revision)||n.revision<1)throw Error('revision');
  let clean;try{clean=portableNote(n,true,refs)}catch(e){throw Error(String(e.message).includes('资源')?'archive-resource':'archive-note')};
  const placeholder=d=>{const work=[d];while(work.length){const node=work.pop();if(typeof node.text==='string'&&/〔原件下载中 · [0-9a-f]{12} · [0-9]+〕/.test(node.text))return true;if(node.content)work.push(...node.content)}return false};
  if(placeholder(clean.doc)||clean.versions.some(v=>placeholder(v.doc)))throw Error('original pending');
  revs.set(id,[n.revision,n.updated,n.trash===true]);
   if(id===snapshot.current&&!n.trash)liveCurrent=true;return establish('notes/'+id+'.json',bytes(clean))}
  if(!notesDone){await checkVault();if(!liveCurrent)throw Error('missing');notesDone=true;assets=[...refs.entries()];if(assets.length)originals=await open('inkstone.assets.2')}
  if(ix<assets.length){const [id,a]=assets[ix++];const b=await req(originals.transaction('originals').objectStore('originals').get(snapshot.vaultId+':'+id));if(!(b instanceof Blob)||b.size!==a.size)throw Error('missing original');return establish('attachments/'+id,b)}
  await checkVault();entry=null;return {done:true}}
 if(q.op==='chunk'){if(!entry||q.path!==entry.path||!Number.isSafeInteger(q.offset)||q.offset<0||q.offset>=entry.blob.size)throw Error('range');const b=new Uint8Array(await entry.blob.slice(q.offset,q.offset+192*1024).arrayBuffer());let s='';for(let i=0;i<b.length;i+=16384)s+=String.fromCharCode(...b.subarray(i,i+16384));return {b:btoa(s)}}
 if(q.op==='verify'){await fence();return {verified:true}}
 throw Error('unsupported')
 }
})();
