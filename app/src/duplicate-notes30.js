// SPDX-License-Identifier: GPL-3.0-only
// Factory identities only; never infer a private user's note identity from a title or content hash.
const InkDup30=(()=>{
 const titles=['砚记使用手册','知识库整理清单','一周阅读计划','灵感收集','周复盘'];
 const ids=['5aa0f7d9-1209-840e-96d9-78c9dcb8890f','7d79684f-717d-8e28-ae61-3e5f807571c2','23ba1031-da92-86a7-b0d1-69d7ad725189','4431cd70-2398-8877-b4ba-e6f640cf2f8e','eebbb0c8-7d71-81a4-9b9e-faa2674fc839'];
 const epoch=Date.UTC(2026,11,17); // built-in template edition, not the user's creation/edit time
 function seed(a){if(a.length!==titles.length||a.some((n,i)=>n.title!==titles[i]))throw Error('内置示例版本不一致。');a.forEach((n,i)=>{n.id=ids[i];n.created=n.updated=epoch+i});return a}
 let factory,baseline;
 function reference(fn){factory=fn;baseline=null}
 const json=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const fields=new Set(['id','title','folder','doc','tags','star','trash','created','updated','versions','schemaVersion','revision']);
 function blockID(id,path){const s=id+'/'+path+'/0';let a=2166136261,b=2246822507;for(let i=0;i<s.length;i++){let c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,3266489909)}return 'b-'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')}
 // Exact template document (including formatting, tasks, links, tags, star and folder).
 // Accept only initial path-derived block IDs, not copied/edited blocks with new IDs.
 function shape(n,byId){let ok=true;
  function walk(x,p){if(!x||typeof x!=='object')return x;const z={...x};
   if(z.attrs&&Object.hasOwn(z.attrs,'blockId')){if(z.attrs.blockId!==blockID(n.id,p))ok=false;z.attrs={...z.attrs,blockId:'(factory)'}}
   if(z.marks)z.marks=z.marks.map(m=>{if(m.type!=='wikiTarget')return m;let t=byId.get(m.attrs?.targetId);if(!t||!titles.includes(t.title))ok=false;return {...m,attrs:{...m.attrs,targetId:t?.title}}});
   if(z.content)z.content=z.content.map((c,i)=>walk(c,p+'_'+i));return z}
  const doc=walk(n.doc,'0');return ok?json([n.title,n.folder,n.tags,!!n.star,doc]):null
 }
 function targets(doc,cb){if(!doc)return;for(const m of doc.marks||[])if(m.type==='wikiTarget')cb(m.attrs?.targetId);for(const c of doc.content||[])targets(c,cb)}
 // This is strictly a preview; absence of old provenance means never auto-trash.
 function plan(notes){
  if(!factory)return [];
  let simple=notes.filter(n=>!n.trash&&titles.includes(n.title)&&n.updated===n.created&&Number.isSafeInteger(n.created)&&n.schemaVersion===2&&!n.versions?.length&&Object.keys(n).every(k=>fields.has(k)));
  if(new Set(simple.map(n=>n.title)).size===simple.length)return [];
  if(!baseline){const a=factory(),m=new Map(a.map(n=>[n.id,n]));baseline=new Map(a.map(n=>[n.title,shape(n,m)]))}
  const all=new Map(notes.map(n=>[n.id,n])),sets=new Map();for(const n of simple){const expected=baseline.get(n.title);if(!expected||shape(n,all)!==expected)continue;if(!sets.has(n.title))sets.set(n.title,[]);sets.get(n.title).push(n)}
  const extra=new Map();for(const [title,g] of sets){g.sort((a,b)=>Number(ids.includes(b.id))-Number(ids.includes(a.id))||a.created-b.created||a.id.localeCompare(b.id));for(const n of g.slice(1))extra.set(n.id,{id:n.id,title,keep:g[0].id,rev:n.revision||0})}
  // Never strand a wiki link from a retained note, its history, or a previously trashed note.
  const todo=notes.filter(n=>!extra.has(n.id));for(let i=0;i<todo.length;i++){const n=todo[i],protect=id=>{if(extra.delete(id))todo.push(all.get(id))};targets(n.doc,protect);for(const v of n.versions||[])targets(v.doc,protect)}
  return [...extra.values()].sort((a,b)=>a.title.localeCompare(b.title)||a.id.localeCompare(b.id))
 }
 function mount(x){const api=x.api;if(!api?.trashExamples30||!x.sync)return;
  const rows=plan(api.notes());if(!rows.length)return;
  const box=document.createElement('details'),summary=document.createElement('summary'),help=document.createElement('p'),list=document.createElement('ul'),btn=document.createElement('button'),msg=document.createElement('p');
  const vault=api.vault();box.className='s29-guide dup30-review';summary.textContent='核对重复内置示例（'+rows.length+'）';help.textContent='以下笔记与未修改的内置示例一致。请核对编号；不操作会保留全部，确认只移到本机回收站。请在断开同步后核对；不会自动删除云端记录。';
  btn.textContent='确认将列出的重复示例移到回收站';btn.type='button';btn.className='s29-button';msg.setAttribute('role','status');
  for(const r of rows){const li=document.createElement('li');li.textContent=r.title+'：保留 '+r.keep.slice(0,8)+'…，移至回收站 '+r.id.slice(0,8)+'…';li.title=r.keep+' / '+r.id;list.append(li)}
  box.append(summary,help,list,btn,msg);x.sync.append(box);
  btn.addEventListener('click',async e=>{if(!e.isTrusted||btn.disabled)return;btn.disabled=true;try{
   if(!box.isConnected||vault!==api.vault()||x.session())throw Error('请先断开同步，重新打开本页核对。');
   if(!api.ready()||json(plan(api.notes()))!==json(rows))throw Error('笔记已变化或正在保存，请重新打开本页核对。');
   await api.trashExamples30(rows.map(r=>r.id));msg.textContent='已移到回收站，可恢复。你的其他笔记未改动。';list.hidden=true;btn.hidden=true;
  }catch(err){msg.textContent=err.message;btn.disabled=false}})
 }
 // A restore-as-copy is allowed once per remote library / immutable source revision.
 // A locally edited or trashed restore copy never gets overwritten on a repeated click.
 async function recoveredId(vault,item,rev){if(!vault||!item||!rev)throw Error('备份缺少版本身份，未恢复。');const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json(['inkstone/restore-once/v1',vault,item,rev])));const h=[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')}
 return Object.freeze({seed,reference,plan,mount,recoveredId});
})();
globalThis.InkDup30=InkDup30;
export {InkDup30};
