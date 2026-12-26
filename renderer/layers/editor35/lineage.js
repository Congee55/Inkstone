// SPDX-License-Identifier: GPL-3.0-only
// A lineage receipt does not delete anything or grant permission. The archived
// source UUID/revision, attachment references and its native version history
// remain intact. A source is hidden only after BOTH bodies have been verified
// in their own item DAG and the canonical month's head has been acknowledged.
const InkLineage35=(()=>{
 const validID=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(x);
 function date(x){if(typeof x!=='string'||!/^\d{4}-\d\d-\d\d$/.test(x))return '';const t=new Date(x+'T00:00:00Z');return Number.isFinite(t.getTime())&&t.toISOString().startsWith(x)?x:''}
 function records(x){if(!Array.isArray(x)||x.length>4096)return [];const out=new Map;for(const r of x){if(!r||!validID(r.id)||typeof r.rev!=='string'||!/^[a-f0-9]{64}$/.test(r.rev)||typeof r.hash!=='string'||!/^[a-f0-9]{64}$/.test(r.hash))return [];out.set(r.id+'/'+r.rev,{id:r.id,rev:r.rev,hash:r.hash})}return [...out.keys()].sort().map(k=>out.get(k))}
 function month(n){const ds=(n?.doc?.content||[]).filter(b=>b.type==='heading'&&b.attrs?.blockId?.startsWith('b-journal-day-')).map(b=>date(b.attrs.blockId.slice(14)));if(!ds.length&&date(n?.dailyDate))ds.push(n.dailyDate);return ds.length&&ds[0]&&ds.every(d=>d&&d.slice(0,7)===ds[0].slice(0,7))?ds[0].slice(0,7):''}
 function key(n){const m=month(n);return m?'journal-month-'+m:''}
 const table=new Map;let epoch=0;
 function cache(v){let c=table.get(v);if(!c){c=new Map;try{const rows=JSON.parse(localStorage.getItem('inkstone.lineage35/'+v)||'[]');if(Array.isArray(rows)&&rows.length<=8192)for(const a of rows){if(a&&validID(a.id)&&validID(a.to))c.set(a.id,a)}}catch{};table.set(v,c)}return c}
 function bind(v,n,to,rev,hash){const c=cache(v);const r={id:n.id,to,rev,hash,native:n.revision||0,updated:n.updated};if(JSON.stringify(r)===JSON.stringify(c.get(n.id)))return false;if(c.size>=8192&&!c.has(n.id))return false;c.set(n.id,r);epoch++;try{localStorage.setItem('inkstone.lineage35/'+v,JSON.stringify([...c.values()]))}catch{}return true}
 function redirect(v,all,n){if(!n||!v)return null;const r=cache(v).get(n.id);if(!r||r.native!==(n.revision||0)||r.updated!==n.updated||key(n)!==r.to)return null;const target=all.find(a=>a.id===r.to);if(!target||key(target)!==r.to||!target.lineage35?.some(a=>a.id===n.id&&a.hash===r.hash&&a.rev===r.rev))return null;return target}
 function canonical(n,id,meta){const out=structuredClone(n);out.id=id;delete out.dailyDate;delete out.lineage35;if(date(n.dailyDate)&&!(out.doc.content||[]).some(b=>b.type==='heading'&&b.attrs?.blockId?.startsWith('b-journal-day-')))out.doc.content=[{type:'heading',attrs:{level:2,blockId:'b-journal-day-'+n.dailyDate},content:[{type:'text',text:n.dailyDate}]},...(out.doc.content||[])];for(const k of ['title','folder','tags','star','schemaVersion'])out[k]=structuredClone(meta[k]);return out}
 async function reconcile(A,s,heads){
  const {api,project,inflate,hash,key:remoteKey,read,track,merge,check}=A;
  if(!s||s.cfg.ReadOnly||s.userHold||s.paused||s.pendingAdmin||s.forks32||s.c32material?.size||s.c32q?.size||!api.ready())return false;
  const all=api.notes(), groups=new Map;for(const n of all){if(n.trash)continue;const id=key(n);if(!id)continue;if(!groups.has(id))groups.set(id,[]);groups.get(id).push(structuredClone(n))}
  // At most one mutation per pass. Each independent old UUID remains a valid
  // recoverable revision graph; no unverified tombstone is generated.
  for(const id of [...groups.keys()].sort()){
   const group=groups.get(id),existing=structuredClone(all.find(n=>n.id===id));if(existing&&(existing.trash||key(existing)!==id))continue;
   const sources=group.filter(n=>n.id!==id).sort((a,b)=>a.id<b.id?-1:1);if(!sources.length)continue;
   async function verified(n){const k=await remoteKey(s.cfg.Vault,n.id),row=s.rows[k],hh=heads[k];if(!row?.rev||row.deleted||row.pending?.length||hh?.length!==1||hh[0].deleted||hh[0].rev!==row.rev)return null;
    const body=inflate(project(n),row),finger=await hash(body);if(finger!==row.hash)return null;return {n,body,k,rev:row.rev,hash:finger,files:row.files||[]}}
   const owner=existing?await verified(existing):null;if(existing&&!owner)continue;
   const src=sources[0],receipts=records(owner?.body.lineage35),pending=[];
   for(const n of sources){const item=await verified(n);if(!item)continue;
    if(owner&&receipts.some(r=>r.id===n.id&&r.rev===item.rev&&r.hash===item.hash)){
     check(s,n);check(s,existing);bind(s.cfg.Local,n,id,item.rev,item.hash)
    }else pending.push(item)
   }
   if(!pending.length)continue;
   const part=pending[0],next=records([...receipts,{id:part.n.id,rev:part.rev,hash:part.hash}]);if(!next.length)continue;
   const meta=owner?.body||{...part.body,title:id.slice(-7)},rhs=canonical(part.body,id,meta),lhs=owner?canonical(owner.body,id,meta):null;
   let old=null;
   if(owner){const history=receipts.filter(r=>r.id===part.n.id).slice(-10);for(const r of history){const info=await read(s,part.k,{rev:part.rev},[part.rev,r.rev]);if(info.peer?.Base!==r.rev)continue;const ancestor=await read(s,part.k,{rev:r.rev});if(await hash(ancestor.n)===r.hash){old=canonical(ancestor.n,id,meta);break}}}
   let out=lhs?merge(old,[lhs,rhs],[{device:owner?.body.doc?.content?.[0]?.attrs?.originDeviceId||''},{device:part.body.doc?.content?.[0]?.attrs?.originDeviceId||''}]):rhs;
   if(!out)continue;out.lineage35=next;
   // Metadata differences are not used to identify notes. Keep the canonical
   // folder/title; preserve all original metadata on its unchanged source.
   out.tags=[...new Set([...(lhs?.tags||[]),...rhs.tags,...part.body.tags])].sort();out.star=!!(lhs?.star||part.body.star);
   api.validate(out.doc);check(s,part.n);check(s,existing);if(!existing&&api.notes().some(n=>n.id===id))continue;
   await track(s,()=>api.apply({...out,trash:false,versions:[],revision:existing?.revision||0},existing?'replace':'add'));s.full31=false;s.stableSerial32=null;return true
  }return false
 }
 function fields(n){const ext={};if(key(n)&&n?.metaChoices35){const h={};for(const k of ['title','folder']){const x=n.metaChoices35[k];if(Array.isArray(x)&&x.length&&x.length<=64&&x.every(v=>typeof v==='string'&&v.length<=1024))h[k]=[...new Set(x)].sort()}if(Object.keys(h).length)ext.metaChoices35=h}if(date(n?.dailyDate))ext.dailyDate=n.dailyDate;if(n?.id===key(n)&&n?.lineage35){const r=records(n.lineage35);if(r.length)ext.lineage35=r}return ext}
 return {records,date,key,fields,redirect,reconcile,epoch:()=>epoch}
})();
