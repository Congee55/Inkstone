 // Small durable hand-off between the completed WebView IDB save and native WorkManager.
 // Only note identifiers and monotonic local sequence numbers, never note text, paths, or credentials.
 const memory=new Map(),prefix='inkstone.backup30.saved-identities:',enabled=new Map();let flushing=false,again=0;
 function record(l){if(memory.has(l))return memory.get(l);let v;try{v=JSON.parse(localStorage.getItem(prefix+l)||'null')}catch{}
  if(!v||!Number.isSafeInteger(v.seq)||!Array.isArray(v.rows))v={seq:0,rows:[]};
  const x={seq:v.seq,rows:new Map(v.rows.filter(z=>Array.isArray(z)&&(z[0]==='_meta'||id(z[0]))&&Number.isSafeInteger(z[1])))};
  memory.set(l,x);return x;
 }
 function persist(l,v){try{if(v.rows.size)localStorage.setItem(prefix+l,JSON.stringify({seq:v.seq,rows:[...v.rows]}));else localStorage.removeItem(prefix+l)}catch{}}
 function timer(ms=650){clearTimeout(again);again=setTimeout(()=>void flush(),ms);}
 function enqueue(l,ids){
  if(!id(l)||enabled.get(l)===false||!Array.isArray(ids)||!ids.length)return;
  const v=record(l);for(const n of ids)if(n==='_meta'||id(n))v.rows.set(n,++v.seq);
  persist(l,v);timer(70);
 }
 async function flush(){if(flushing)return;const l=base();if(!id(l))return;const v=record(l);if(!v.rows.size)return;
  const batch=[...v.rows].slice(0,64);flushing=true;let wait=0;
  try{const result=await action('saved30:'+batch.map(x=>x[0]).join(','),l);if(!result||result.local!==l)throw Error('unavailable');
   if(result.enabled===false)v.rows.clear();else for(const [n,s] of batch)if(v.rows.get(n)===s)v.rows.delete(n);
   persist(l,v);wait=v.rows.size?70:0;
  }catch{wait=5000}finally{flushing=false;if(wait&&onTop())timer(wait);}
 }
 window.addEventListener('inkstone-archive-persisted30',e=>enqueue(e.detail?.local,e.detail?.ids));
 window.addEventListener('inkstone-backup-state30',e=>{const v=e.detail;if(v?.target==='local'&&v.local===base())enabled.set(v.local,v.enabled)});
 window.addEventListener('online',()=>timer(20));document.addEventListener('visibilitychange',()=>{if(onTop())timer(20)});

