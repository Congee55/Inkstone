// Same manifest and content allowlist as vault_backup.go. The browser path
// deliberately has a lower working-set limit; desktop can stream larger vaults.
import {zipSync,unzipSync,strToU8,strFromU8} from 'fflate'
import {checkedDoc} from './editor.js'
import {uid} from './ui.js'
import {validRef,compactAssets,readAsset,putAsset} from './asset-store.js'
import {remapDocument} from './doc-identity.js'

const MB=1024*1024,MAX=256*MB,NAMES=10000
const cleanId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)&&!/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id)
const safeFolder=s=>typeof s==='string'&&s.length>0&&s.length<=100&&!/[\\\x00-\x1f]/.test(s)&&s.split('/').every(p=>p&&p!=='.'&&p!=='..')
const keep=(record,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(record,k)).map(k=>[k,record[k]]))
const json=x=>strToU8(JSON.stringify(x))
const parse=bytes=>JSON.parse(strFromU8(bytes))
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
const limit=name=>name==='manifest.json'?24*MB:name==='meta.json'?8*MB:
  /^attachments\/[a-f0-9]{64}\.[a-z0-9]{2,6}$/.test(name)?64*MB:
  /^notes\/[a-z0-9][a-z0-9_-]{0,79}\.json$/.test(name)&&cleanId(name.slice(6,-5))?128*MB:-1

export function boundedUnzip(bytes,limitFor=limit){
  if(bytes.byteLength>MAX)throw Error('此 ZIP 大于 256 MiB，请使用桌面版「恢复到新库」。')
  const seen=new Map()
  let total=0
  const files=unzipSync(bytes,{filter({name,size,originalSize,compression}){
    const max=limitFor(name)
    if(seen.has(name)||seen.size>=NAMES||max<0||originalSize>max||size>bytes.length||
      ![0,8].includes(compression)||!compression&&size!==originalSize)throw Error('ZIP 包含不安全、重复、过大或不支持的内容。')
    seen.set(name,originalSize)
    total+=originalSize
    if(total>MAX)throw Error('展开后的内容超过 256 MiB，请使用桌面版恢复。')
    return true
  }})
  for(const [name,size] of seen)if(files[name]?.length!==size)throw Error('ZIP 文件长度不匹配。')
  return files
}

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
    return validate?checkedDoc(doc):doc
  }
  const out=keep(n,['id','title','folder','tags','star','trash','created','updated','deleted','schemaVersion','revision'])
  out.doc=docOf(n.doc)
  out.versions=history?(n.versions||[]).map(v=>({at:v.at,title:v.title,doc:docOf(v.doc)})):[]
  if(out.versions.length&&Number.isFinite(n.lastVersion))out.lastVersion=n.lastVersion
  return out
}

export async function exportArchive(meta,notes,history=true){
  const files=Object.create(null),items=[],refs=new Map()
  let total=0
  const add=async(path,bytes)=>{
    total+=bytes.length
    if(bytes.length>limit(path)||items.length>=NAMES-1||total>MAX||files[path])throw Error('文件超限或重名，未生成不完整的备份。大库请使用 Windows 桌面版。')
    files[path]=bytes
    items.push({path,bytes:bytes.length,sha256:await hash(bytes)})
  }
  const snapshot=portableMeta(meta)
  if(!notes.some(n=>!n.trash&&n.id===snapshot.current))throw Error('未找到可恢复的当前笔记。')
  await add('meta.json',json(snapshot))
  for(const n of notes){
    const prepared=await compactAssets(history?n:{...n,versions:[]})
    const record=portableNote(prepared,history,refs)
    await add('notes/'+record.id+'.json',json(record))
  }
  for(const [id,attrs] of refs)await add('attachments/'+id,await readAsset(attrs))
  const manifest=json({kind:'inkstone-archive',version:2,vaultId:snapshot.vaultId,history,createdAt:new Date().toISOString(),entries:items})
  if(manifest.length+total>MAX||manifest.length>limit('manifest.json'))throw Error('备份清单超限。')
  files['manifest.json']=manifest
  const result=zipSync(files,{level:3})
  if(result.length>MAX)throw Error('备份超出浏览器恢复容量，请使用桌面版。')
  // Re-open our own output before making it available for download.
  await readArchive(result)
  return result
}

export async function readArchive(bytes){
  const files=boundedUnzip(bytes)
  if(!files['manifest.json']||!files['meta.json'])throw Error('缺少砚记备份清单或库元数据。')
  const m=parse(files['manifest.json']),known=new Set(['manifest.json'])
  if(m.kind!=='inkstone-archive'||m.version!==2||!cleanId(m.vaultId)||typeof m.history!=='boolean'||
    !Array.isArray(m.entries)||m.entries.length!==Object.keys(files).length-1)throw Error('不是完整的砚记 v2 备份。')
  for(const e of m.entries){
    const body=files[e.path]
    if(known.has(e.path)||!(body instanceof Uint8Array)||body.length!==e.bytes||await hash(body)!==e.sha256)
      throw Error('清单、文件长度或 SHA-256 不符，不会导入任何笔记。')
    if(e.path.startsWith('attachments/')&&e.path.slice(12,76)!==e.sha256)throw Error('附件名称与内容不符。')
    known.add(e.path)
  }
  const meta=portableMeta(parse(files['meta.json'])),entries=[],assets=new Map()
  if(meta.vaultId!==m.vaultId)throw Error('备份来源库编号不一致。')
  for(const path of known){
    if(!path.startsWith('notes/'))continue
    const n=portableNote(parse(files[path]),m.history,assets,true)
    if('notes/'+n.id+'.json'!==path)throw Error('笔记文件名与编号不符。')
    entries.push(n)
  }
  if(!entries.some(n=>n.id===meta.current&&!n.trash)||entries.length+assets.size+2!==known.size)
    throw Error('备份缺少当前笔记或对应的附件。')
  for(const [id,a] of assets)if(files['attachments/'+id]?.length!==a.size)throw Error('附件缺失或大小与引用不符。')
  // Nothing is written before validation and explicit user confirmation.
  return {meta,count:entries.length,assetCount:assets.size,async asCopies(){
    const ids=new Map(entries.map(n=>[n.id,uid()]))
    const copies=entries.map(n=>({...n,id:ids.get(n.id),revision:1,schemaVersion:2,
      doc:remapDocument(n.doc,ids),versions:n.versions.map(v=>({...v,doc:remapDocument(v.doc,ids)}))}))
    for(const [id,a] of assets){
      const ref=await putAsset(files['attachments/'+id],a.mime)
      if(ref.assetId!==id)throw Error('写入后附件哈希不一致。')
    }
    const folderTrash=meta.folderTrash.map(g=>({...g,folderIdentities:g.folders.map(path=>({path,id:crypto.randomUUID()})),ids:g.ids.map(id=>ids.get(id)).filter(Boolean)}))
    return {entries:copies,folders:meta.folders,folderTrash}
  }}
}
