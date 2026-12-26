// SPDX-License-Identifier: GPL-3.0-only
// Block identity and origin are not an authorization or proof of authorship.
const InkIdentity35=(()=>{
 const bytes=()=>crypto.getRandomValues(new Uint8Array(16)),hex=a=>Array.from(a,x=>x.toString(16).padStart(2,'0')).join('');
 function block(){const a=bytes();let t=Date.now();for(let i=5;i>=0;i--){a[i]=t%256;t=Math.floor(t/256)}a[6]=0x70|(a[6]&15);a[8]=0x80|(a[8]&63);const h=hex(a);return 'b-'+[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-')}
 let cached;function device(){if(cached)return cached;const fresh=()=>crypto.randomUUID();try{const k='inkstone.editor-origin.c35';let d=localStorage.getItem(k);if(!/^[0-9a-f-]{36}$/.test(d||'')){d=fresh();localStorage.setItem(k,d)}return cached=d}catch{return cached=fresh()}}
 function birth(id){return /^b-[a-f0-9]{8}-[a-f0-9]{4}-7/.test(id)?parseInt(id.slice(2,15).replace('-',''),16):null}
 const origin=new Map;
 function make(){const id=block();if(origin.size>=8192)origin.delete(origin.keys().next().value);origin.set(id,true);return id}
 function attrs(id){const t=birth(id);return t?{createdAt:t,originDeviceId:origin.has(id)?device():null}:{}}
 function freshDoc(d){const doc=structuredClone(d);const walk=n=>{if(!n||n.type==='text'||n.type==='hardBreak')return;if(n.type!=='doc'&&['paragraph','heading','table','tableRow','tableCell','tableHeader','codeBlock','foldBlock','foldTitle','image','attachment','taskItem','listItem','blockquote','bulletList','orderedList','taskList','horizontalRule'].includes(n.type)&&!n.attrs?.blockId){const id=make();n.attrs={...n.attrs,blockId:id,...attrs(id)}}n.content?.forEach(walk)};walk(doc);return doc}
 return {make,attrs,freshDoc}
})();
