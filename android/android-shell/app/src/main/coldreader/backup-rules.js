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
const MB=1024*1024, PART=192*1024
const imageType=/^image\/(png|jpeg|gif|webp)$/
const MIME=/^[a-zA-Z0-9_.+-]+\/[a-zA-Z0-9_.+-]+$/
const ext=new Map(Object.entries({
 'image/jpeg':'jpg','image/png':'png','image/gif':'gif','image/webp':'webp','image/bmp':'bmp','image/avif':'avif',
 'application/pdf':'pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx',
 'application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx','application/msword':'doc',
 'text/plain':'txt','text/markdown':'md','text/csv':'csv','audio/mpeg':'mp3','audio/wav':'wav','video/mp4':'mp4'
}))
const suffix=mime=>ext.get(mime.toLowerCase())||'bin'
const validRef=(a,image=false)=>!!a&&typeof a.assetId==='string'&&/^[0-9a-f]{64}\.[a-z0-9]{2,6}$/.test(a.assetId)
 &&typeof a.mime==='string'&&a.mime.length<160&&MIME.test(a.mime)&&a.assetId.endsWith('.'+suffix(a.mime))
 &&Number.isSafeInteger(a.size)&&a.size>=0&&a.size<=(image?15:64)*MB&&(!image||imageType.test(a.mime))
 &&!a.src&&!a.data&&!a.inkstoneDiskFile&&!a.inkstoneDiskMime
const cleanId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)&&!/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id)
const safeFolder=s=>typeof s==='string'&&s.length>0&&s.length<=100&&!/[\\\x00-\x1f]/.test(s)&&s.split('/').every(p=>p&&p!=='.'&&p!=='..')
const keep=(record,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(record,k)).map(k=>[k,record[k]]))
function portableMeta(meta){
  if(!cleanId(meta.vaultId)||!Number.isSafeInteger(meta.serial)||meta.serial<1||!cleanId(meta.current)||
    !Array.isArray(meta.folders)||!meta.folders.every(safeFolder))throw Error('笔记库元数据无效。')
  const m=keep(meta,['vaultId','serial','current','folders','sidebar'])
  if(meta.folderIdentities!==undefined)m.folderIdentities=globalThis.InkstoneFolderIDs.scoped(meta.folderIdentities,meta.folders)
  for(const k of ['tabs','recent','noteOrder'])m[k]=Array.isArray(meta[k])?meta[k].filter(cleanId):[]
  m.closedFolders=Array.isArray(meta.closedFolders)?meta.closedFolders.filter(safeFolder):[]
  m.folderTrash=(meta.folderTrash||[]).map(item=>{
    if(!safeFolder(item.root)||!Array.isArray(item.folders)||!item.folders.every(safeFolder)||
      !Array.isArray(item.ids)||!item.ids.every(cleanId)||!Number.isSafeInteger(item.at))throw Error('回收站记录无效。')
    const g=keep(item,['root','folders','ids','at']);if(item.folderIdentities!==undefined)g.folderIdentities=globalThis.InkstoneFolderIDs.scoped(item.folderIdentities,item.folders);return g
  })
  m.settings=keep(meta.settings||{},['theme','font','size','line','width'])
  return m
}

function portableNote(n,history,assets,validate=false){
  if(!cleanId(n.id)||typeof n.title!=='string'||(n.folder!==''&&!safeFolder(n.folder))||
    !Array.isArray(n.tags)||n.tags.some(t=>typeof t!=='string')||
    ![undefined,1,2].includes(n.schemaVersion))throw Error('笔记编号、版本或元数据无效。')
  const docOf=doc=>{
    function walk(node,depth=0){
      if(!node||depth>100)throw Error('文档节点无效或嵌套过深。')
      if(['image','attachment'].includes(node.type)){
        const a=node.attrs
        if(!validRef(a,node.type==='image'))throw Error('备份包含无效或未分离的资源。')
        const prev=assets.get(a.assetId)
        if(prev&&prev.size!==a.size)throw Error('资源引用大小不符。')
        assets.set(a.assetId,a)
      }
      for(const c of node.content||[])walk(c,depth+1)
    }
    walk(doc)
    return doc
  }
  const out=keep(n,['id','title','folder','tags','star','trash','created','updated','deleted','schemaVersion','revision'])
  out.doc=docOf(n.doc)
  out.versions=history?(n.versions||[]).map(v=>({at:v.at,title:v.title,doc:docOf(v.doc)})):[]
  if(out.versions.length&&Number.isFinite(n.lastVersion))out.lastVersion=n.lastVersion
  return out
}

