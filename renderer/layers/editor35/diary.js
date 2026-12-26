// SPDX-License-Identifier: GPL-3.0-only
// Merge one logical month. The editor's existing day marker is structural;
// never identify a diary from a title or folder. Retain blocks, not plain text.
const InkDiary35=(()=>{
 const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const cmp=(a,b)=>a<b?-1:a>b?1:0;
 const day=b=>b?.type==='heading'&&/^b-journal-day-(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))$/.exec(b.attrs?.blockId)?.[1]||'';
 function month(n){const d=(n?.doc?.content||[]).map(day).filter(Boolean);return d.length&&d.every(x=>x.slice(0,7)===d[0].slice(0,7))?d[0].slice(0,7):''}
 function sections(n){const m=new Map;let key='';m.set(key,[]);for(const b of n?.doc?.content||[]){const d=day(b);if(d){key=d;if(m.has(d)){const first=m.get(d)[0];if(sem(first)!==sem(b)){const copy=structuredClone(b);copy.attrs={...copy.attrs,blockId:'b-daytitle35-'+short(d+'|'+m.get(d).length+'|'+sem(b))};m.get(d).push(copy)}continue}m.set(d,[])}m.get(key).push(b)}return m}
 function sig(b){const x=structuredClone(b);if(x?.attrs){delete x.attrs.variant35;delete x.attrs.source35;delete x.attrs.sourceTime35}return canonical(x)}
 function sem(b){if(!b)return '';function at(n){if(!n||typeof n!=='object')return n;const x={...n};if(x.attrs){const a={...x.attrs};for(const k of ['blockId','createdAt','originDeviceId','variant35','source35','sourceTime35','attachmentUuid'])delete a[k];if(Object.keys(a).length)x.attrs=a;else delete x.attrs}if(x.content)x.content=x.content.map(at);return x}return canonical(at(b))}
 // FNV only generates a display identifier. Full canonical block strings are
 // compared for equality; distinct colliding variants never overwrite each other.
 function short(s){let a=2166136261,b=0xc2b2ae35;for(let i=0;i<s.length;i++){a=Math.imul(a^s.charCodeAt(i),16777619);b=Math.imul(b^s.charCodeAt(i),3266489909)}return [a,b].map(n=>(n>>>0).toString(16).padStart(8,'0')).join('')}
 const empty=b=>b?.type==='paragraph'&&!(b.content||[]).length;
 function combine(base,branches,asDiary){
  const rows=ls=>{const seen=new Map,used=new Set,reserved=new Set(ls.map(b=>b.attrs?.blockId).filter(Boolean));return ls.map(b=>{const raw=b.attrs?.blockId||'',seed=raw||'b-old35-'+short(sem(b));let n=seen.get(seed)||0;seen.set(seed,n+1);let k=seed;
   if(!raw||n){k='b-old35-'+short(seed)+'-'+n;while(used.has(k)||reserved.has(k))k='b-old35-'+short(seed)+'-'+(++n);b={...b,attrs:{...b.attrs,blockId:k}}}
   used.add(k);return [k,b]})};
  const bs=rows(base),vs=branches.map(v=>rows(v.blocks)),bm=new Map(bs),maps=vs.map(v=>new Map(v)),result=new Map,computed=new Set;
  const keys=[...new Set([...bm.keys(),...maps.flatMap(m=>[...m.keys()])])].sort();
  for(const k of keys){
   const b=bm.get(k),choices=new Map;
   for(let i=0;i<maps.length;i++){const v=maps[i].get(k);if(sem(v)===sem(b))continue;
    const s=sem(v),rec={v,who:v?.attrs?.source35||branches[i].who,time:v?.attrs?.sourceTime35??branches[i].time};const old=choices.get(s);if(!old||cmp(canonical([rec.who,rec.time,sig(v)]),canonical([old.who,old.time,sig(old.v)]))<0)choices.set(s,rec)}
   if(choices.size<2){const x=choices.size?[...choices.values()][0].v:b;if(x)result.set(k,[x]);continue}
   if(!asDiary&&!(empty(b)&&[...choices.values()].every(x=>x.v&&!empty(x.v))))return null;
   const variants=[...choices.entries()].filter(([,x])=>x.v).sort(([a],[b])=>cmp(a,b));if(!variants.length)continue;
   const out=[];
   for(const [j,[s,{v,who,time}]] of variants.entries()){
    let id=j?'b-v35-'+short(k+'|'+s):k;let n=0;while(j&&(computed.has(id)||keys.includes(id)))id='b-v35-'+short(k+'|'+s)+'-'+(++n);computed.add(id);
    // A structural day marker remains unique even when its displayed heading
    // was edited independently; the second version is an ordinary heading.
    const node={...v,attrs:{...v.attrs,blockId:id,variant35:k,source35:who||v.attrs?.originDeviceId||'未知设备',sourceTime35:time}};
    if(j&&['attachment','image'].includes(node.type)){const h=short(id)+short('asset/'+id);node.attrs.attachmentUuid=h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20)}
    out.push(node)
   }result.set(k,out)
  }
  // In each gap retain branch order by adjacency; prefer the existing base
  // order except when a single consistent reorder is observed.
  const bk=bs.map(x=>x[0]).filter(k=>result.has(k)),set=new Set(bk),orders=vs.map(r=>r.map(x=>x[0]).filter(k=>set.has(k)));
  const changed=orders.filter(o=>{const have=new Set(o);return canonical(o)!==canonical(bk.filter(k=>have.has(k)))});
  if(!asDiary&&changed.some(o=>o.length!==bk.length||canonical(o)!==canonical(changed[0])))return null;
  const order=changed.length&&changed.every(o=>o.length===bk.length&&canonical(o)===canonical(changed[0]))?changed[0]:bk;
  const edges=new Map([...result.keys()].map(k=>[k,new Set])),deg=new Map([...result.keys()].map(k=>[k,0]));
  const edge=(a,b)=>{if(a&&b&&a!==b&&!edges.get(a).has(b)){edges.get(a).add(b);deg.set(b,deg.get(b)+1)}};
  order.forEach((k,i)=>edge(order[i-1],k));for(const seq of vs){let last;for(const [k] of seq){if(!result.has(k))continue;if(!set.has(k)||!set.has(last))edge(last,k);last=k}}
  const tie=(a,b)=>{const x=result.get(a)[0].attrs||{},y=result.get(b)[0].attrs||{};return (x.createdAt||0)-(y.createdAt||0)||cmp(x.originDeviceId||'',y.originDeviceId||'')||cmp(a,b)};
  const heap=[],push=k=>{let i=heap.length;heap.push(k);while(i){const p=(i-1)>>1;if(tie(heap[p],k)<=0)break;heap[i]=heap[p];i=p}heap[i]=k},pop=()=>{const k=heap[0],x=heap.pop();if(heap.length){let i=0;while(2*i+1<heap.length){let j=2*i+1;if(j+1<heap.length&&tie(heap[j+1],heap[j])<0)j++;if(tie(x,heap[j])<=0)break;heap[i]=heap[j];i=j}heap[i]=x}return k};
  for(const [k,d] of deg)if(!d)push(k);let out=[],fallback,fp=0;while(deg.size){let k;if(heap.length){k=pop();if(!deg.has(k))continue}else{if(!asDiary)return null;fallback||=[...deg.keys()].sort(tie);while(!deg.has(fallback[fp]))fp++;k=fallback[fp++]}out.push(...result.get(k));deg.delete(k);for(const v of edges.get(k))if(deg.has(v)){const d=deg.get(v)-1;deg.set(v,d);if(!d)push(v)}}
  // A third device may meet two independently merged heads. Collapse repeated
  // variants only within the same explicitly recorded fork, never by title/text alone.
  const groups=new Map;for(const node of out){const g=node.attrs?.variant35;if(!g)continue;const map=groups.get(g)||new Map;groups.set(g,map);const k=sem(node),old=map.get(k);
   if(!old||cmp(canonical([node.attrs.source35,node.attrs.sourceTime35]),canonical([old.attrs.source35,old.attrs.sourceTime35]))<0)map.set(k,node)}
  const done=new Set,used=new Set(out.filter(n=>!n.attrs?.variant35).map(n=>n.attrs?.blockId));const merged=[];
  for(const n of out){const g=n.attrs?.variant35;if(!g){merged.push(n);continue}if(done.has(g))continue;done.add(g);let first=true;
   for(const [key,node] of [...groups.get(g)].sort(([a],[b])=>cmp(a,b))){let id=first?g:'b-v35-'+short(g+'|'+key);const seed=id;let attempt=0;while(used.has(id))id=seed+'-'+(++attempt);used.add(id);
    const clone=structuredClone(node);clone.attrs={...node.attrs,blockId:id};
    if(!first){function remap(x,path){if(path&&x.attrs?.blockId)x.attrs.blockId='b-v35-'+short(id+path);
      if(x.type==='image'||x.type==='attachment'){x.attrs||={};const h=short(id+path)+short('asset/'+id+path);x.attrs.attachmentUuid=[h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20)].join('-')}
      x.content?.forEach((c,i)=>remap(c,path+'/'+i))}remap(clone,'')}
    first=false;merged.push(clone)
   }
  }
  return merged
 }
 // Invalid historical addresses can reappear in different day sections or
 // nested list/table children. Keep content, references and genuine duplicates
 // distinct; reserve every existing name before deterministically repairing
 // only otherwise ambiguous subsequent addresses. No valid unique ID changes.
 function distinct(blocks){
  const reserved=new Set,used=new Set,au=new Set,ar=new Set;function all(n){if(n.attrs?.blockId)reserved.add(n.attrs.blockId);if(n.attrs?.attachmentUuid)ar.add(n.attrs.attachmentUuid);n.content?.forEach(all)}blocks.forEach(all);
  let section='';function visit(n,path){let a=n.attrs;const id=a?.blockId;if(id&&used.has(id)){let seed='b-dup35-'+short(section+'|'+path+'|'+id),v=seed,k=0;while(used.has(v)||reserved.has(v))v=seed+'-'+(++k);n={...n,attrs:a={...a,blockId:v}}}if(a?.blockId)used.add(a.blockId);
   if((n.type==='attachment'||n.type==='image')&&a?.attachmentUuid){let v=a.attachmentUuid;if(au.has(v)){let salt=0;do{const x=section+'/'+path+'/'+(a.blockId||'')+'/'+salt++,h=short(x)+short('asset/'+x);v=[h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20)].join('-')}while(au.has(v)||ar.has(v));n={...n,attrs:{...a,attachmentUuid:v}}}au.add(v)}
   if(n.content)n={...n,content:n.content.map((x,i)=>visit(x,path+'/'+i))};return n}
  return blocks.map((n,i)=>{const d=day(n);if(d)section=d;return visit(n,''+i)})
 }
 function merge(b,vs,meta=[]){
  const m=vs.map(month).find(Boolean),diary=!!m&&vs.every(v=>month(v)===m)&&(!b||month(b)===m);
  if(vs.length>34||[...vs,...(b?[b]:[])].some(n=>!Array.isArray(n?.doc?.content)||n.doc.content.length>10000))return null;
  if(!diary&&!b||!vs.length||vs.some(v=>v.id!==vs[0].id)||b&&b.id!==vs[0].id)return null;
  const basis=b||{...vs[0],doc:{type:'doc',content:[]}},part=n=>diary?sections(n):new Map([['',n?.doc?.content||[]]]);
  const bm=part(b),branches=vs.map(part);if(!bm||branches.some(x=>!x))return null;
  const blocks=[];for(const key of [...new Set([...bm.keys(),...branches.flatMap(x=>[...x.keys()])])].sort((a,b)=>!a?-1:!b?1:cmp(b,a))){
   const v=combine(bm.get(key)||[],branches.map((x,i)=>({blocks:x.get(key)||[],who:meta[i]?.device||'',time:vs[i].updated})),diary);if(!v)return null;
   if(key&&v.length&&!v.some(day)){const marker=bm.get(key)?.[0];if(marker)blocks.push(marker)}
   blocks.push(...v)
  }
  const out=structuredClone(basis);for(const k of new Set(vs.flatMap(Object.keys))){
   if(k==='doc'||k==='metaChoices35')continue;if(k==='lineage35'){const rec=InkLineage35.records([...(b?.lineage35||[]),...vs.flatMap(v=>v.lineage35||[])]);if(!rec.length)return null;out[k]=rec;continue}
   if(k==='updated'){out[k]=Math.max(...vs.map(x=>x[k]));continue}
   if(k==='created'&&diary){out[k]=Math.min(...vs.map(x=>x[k]));continue}
   const vals=vs.map(x=>x[k]).filter(x=>!b||canonical(x)!==canonical(b[k]));
   if(!vals.length)continue;
   if(!vals.every(x=>canonical(x)===canonical(vals[0]))){
    if(!diary)return null;
    if(k==='tags'){out[k]=[...new Set(vs.flatMap(n=>n.tags||[]))].sort(cmp);continue}
    if(k==='star'){out[k]=vs.some(n=>n.star===true);continue}
    if(k==='title'||k==='folder'){const values=[...new Set(vals.filter(x=>typeof x==='string'))].sort(cmp);if(!values.length)return null;
     out[k]=values[0];out.metaChoices35={...out.metaChoices35,[k]:values};continue}
    return null
   }
   out[k]=structuredClone(vals[0])
  }
  if(diary){const h={};for(const k of ['title','folder']){const options=[...new Set([...(out.metaChoices35?.[k]||[]),...vs.flatMap(n=>n.metaChoices35?.[k]||[]),...(b?.metaChoices35?.[k]||[])])].filter(x=>typeof x==='string'&&x.length<=1024).sort(cmp);if(options.length)h[k]=options.slice(0,64)}if(Object.keys(h).length)out.metaChoices35=h;else delete out.metaChoices35}
  out.doc={...basis.doc,content:distinct(blocks)};return out
 }
 return {month,merge,combine}
})();
