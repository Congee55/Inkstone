// SPDX-License-Identifier: GPL-3.0-only
// Conservative multi-way 3-way merge. All versions are complete projected notes, never text flattened.
const InkMerge32=(()=>{
 const eq=(a,b)=>normal(a)===normal(b),normal=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const ambiguous=Symbol('ambiguous'), choose=(b,vs)=>{const changed=vs.filter(v=>!eq(b,v));return changed.every(x=>eq(changed[0],x))?(changed.length?changed[0]:b):ambiguous};
 const blockId=b=>b?.attrs?.blockId;
 function doc(base,vs){let whole=choose(base,vs);if(whole!==ambiguous)return whole;
  if(![base,...vs].every(d=>d?.type==='doc'&&Array.isArray(d.content)))return ambiguous;
  const hdr=d=>Object.fromEntries(Object.entries(d).filter(([k])=>k!=='content'));const header=choose(hdr(base),vs.map(hdr));if(header===ambiguous)return ambiguous;
  // Stable editor IDs first. Legacy paragraphs with no ID are aligned only when neighbouring
  // unique unchanged anchors bound exactly one old and one new block of the same type.
  const keys=d=>d.content.map(b=>blockId(b)?'id:'+blockId(b):'legacy:'+normal(b));
  const bkeys=keys(base),vkeys=vs.map(keys);if(bkeys.length>10000||vkeys.some(k=>k.length>10000))return ambiguous;
  if([bkeys,...vkeys].some(q=>new Set(q).size!==q.length))return ambiguous;
  const pos=new Map(bkeys.map((k,i)=>[k,i]));
  for(let j=0;j<vkeys.length;j++){const a=vkeys[j],have=new Set(a),missing=bkeys.some(k=>k.startsWith('legacy:')&&!have.has(k));if(!missing)continue;
   const anchors=[[-1,-1],...a.flatMap((k,i)=>pos.has(k)?[[pos.get(k),i]]:[]),[bkeys.length,a.length]];
   for(let x=1;x<anchors.length;x++){const [lo,vo]=anchors[x-1],[hi,vi]=anchors[x];if(hi<=lo)return ambiguous;
    const nb=hi-lo-1,nv=vi-vo-1;if(!nb||!nv)continue;
    if(nb===1&&nv===1&&bkeys[lo+1].startsWith('legacy:')&&a[vo+1].startsWith('legacy:')&&base.content[lo+1].type===vs[j].content[vo+1].type)a[vo+1]=bkeys[lo+1];
    else if(bkeys.slice(lo+1,hi).some(k=>k.startsWith('legacy:')))return ambiguous
   }
  }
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
})()