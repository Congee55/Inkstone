"""Expose only the Android note-agent adapter in the verified desktop bundle.

The desktop source archive is independently checked by build.py. The second
guard checks that the exact reviewed, original bundled script is present;
its replacement is rehashed for the unchanged offline CSP.
"""
import base64
import hashlib
import re

ORIGINAL = 'sha256-dtmvkvZ5etlo4EY3myDRi2PGHcTN9ZTFKDYWB9nTcog='
LANDMARK = 'RV=WRe(),eS(je.settings.historyPolicy'
# Android selected-note sessions allow only a child created under an
# already authorized folder. The Registry's destFolder and no-root checks
# are still applied and the adapter requires an explicitly aliased parent.
FOLDER_LANDMARK = 'newFolder:i}},{condition:"folders"});'

ADAPTER = r"""(()=>{const creates=new Set(["create_note","create_folder"]),writes=new Set(["append_note","replace_block_text","rename_note","set_star","move_note","add_tags","remove_tags","create_task","complete_task","create_backlink","insert_heading","insert_table","insert_code_block","delete_note","delete_folder",...creates]),reads=new Set(["read_note","read_note_blocks","list_tasks","list_folders","read_attachment","search_notes","get_folder_tree"]), allowed=new Set([...reads,...writes]);
const within=(path,root)=>path===root||path.startsWith(root+"/");
const folderInventory=()=>[...je.folders];
const inventory=(q,{offset=0,limit=60}={})=>{const search=String(q||"").trim().toLocaleLowerCase().slice(0,140),now=_r()?.id;
 offset=Number.isSafeInteger(offset)&&offset>=0?offset:0;limit=Number.isSafeInteger(limit)?Math.max(1,Math.min(150,limit)):60;
 return Tr.filter(n=>!n.trash&&(search===""||n.title.toLocaleLowerCase().includes(search)||n.folder.toLocaleLowerCase().includes(search))).sort((a,b)=>(b.id===now)-(a.id===now)||b.updated-a.updated).slice(offset,offset+limit).map(n=>({id:n.id,title:n.title,folder:n.folder,current:n.id===now}));};
const rev=n=>Number.isSafeInteger(n.revision)&&n.revision>0?n.revision:n.updated;
const plainAttachment=x=>x?.type==="attachment"&&/\.(?:txt|md|markdown|csv|tsv)$/i.test(x.name)&&Number.isSafeInteger(x.size)&&x.size>0&&x.size<=1024*1024;
async function attachmentInventory(id){
 const n=Tr.find(n=>n.id===id&&!n.trash);
 if(!n||!ct)return [];
 const pinned=rev(n),task=RV.start({mode:"agent",scope:"selected",noteIds:[id],permission:"readonly",attachments:true,
  disabled:RV.list().filter(x=>x.name!=="list_attachments").map(x=>x.name)});
 try{return (await task.invoke("list_attachments",{id,limit:24})).items.filter(plainAttachment).map(x=>({id,index:x.index,name:x.name,revision:pinned}));}
 finally{task.finish();}
}
const launch=({ids=[],folders=[],wholeVault=false,write=false,confirm,signal,files=[],permissions=null,deleteRequest=''}={})=>{
 const current=_r(),vault=je.vaultId,namespace=je.localNamespace;
 if(!current||!ct||!Array.isArray(ids)||!Array.isArray(folders)||new Set(ids).size!==ids.length||folders.some(f=>typeof f!=="string"||!je.folders.includes(f)))throw Error("引用范围已变化，请重新选择。");
 const live=Tr.filter(n=>!n.trash),liveById=new Map(live.map(n=>[n.id,n]));
 if(ids.some(id=>typeof id!=="string"||!liveById.has(id)))throw Error("引用笔记已变化，请重新选择。");
 const explicitIds=new Set(ids),explicitFolder=f=>folders.some(root=>within(f,root));
 const inExplicit=n=>explicitIds.has(n.id)||explicitFolder(n.folder);
 const profile=()=>window.MobileAgentPermissions?.get?.()||{mode:"readonly",vault:false,delete:false};
 const sameProfile=(a,b)=>!!a&&!!b&&a.mode===b.mode&&a.vault===b.vault&&a.delete===b.delete;
 const guard=()=>{if(signal?.aborted||je.vaultId!==vault||je.localNamespace!==namespace||permissions&&!sameProfile(profile(),permissions))throw Error("任务已停止，或权限／笔记库已变化。");};
 guard();
 const all=wholeVault===true||permissions?.vault===true,selected=live.filter(n=>all||inExplicit(n));
 const allowedIds=new Set(selected.map(n=>n.id)),pinned=new Map(selected.map(n=>[n.id,rev(n)]));
 const pinnedFolders=new Set(je.folders.filter(f=>all||explicitFolder(f)||selected.some(n=>n.folder===f)));
 if(!Array.isArray(files)||files.length>2||files.some(f=>!Number.isInteger(f.index)||typeof f.name!=="string"||!explicitIds.has(f.id)||rev(liveById.get(f.id))!==f.revision))throw Error("附件未授权或已变化。");
 const fileKeys=new Map(files.map(f=>[f.id+":"+f.index,f]));
 if(fileKeys.size!==files.length)throw Error("不可重复选择附件。");
 const enabled=write===true&&!!permissions&&permissions.mode!=="readonly"&&typeof confirm==="function";
 const isDelete=op=>op==="delete_note"||op==="delete_folder";
 // An indirect instruction in a selected note, attachment, webpage or
 // provider answer can never supply this grant. Only the direct composer
 // command can qualify, and it must name exactly one affected target.
 const directDelete=(op,args,n)=>{
  const raw=typeof deleteRequest==="string"?deleteRequest.trim().normalize("NFC"):"";
  if(!raw||raw.length>220||/[\r\n]/.test(raw))return false;
  const cn=raw.match(/^(?:请|帮我|请帮我)?\s*(?:删除|移除)\s*(笔记|文件夹)\s*[:：]\s*(.+)$/);
  const move=raw.match(/^(?:请|帮我|请帮我)?\s*(?:将|把)\s*(笔记|文件夹)\s*[《「“]([^《》「」“”]+)[》」”]\s*(?:移到|移入)回收站[。！!]?$/);
  const en=raw.match(/^delete\s+(note|folder)\s*:\s*(.+)$/i);
  const match=cn||move||en;
  if(!match)return false;
  const isFolder=/^(文件夹|folder)$/i.test(match[1]);
  const source=match[2].trim().replace(/^(?:《([^》]+)》|「([^」]+)」|“([^”]+)”|"([^"]+)")$/,"$1$2$3$4");
  if(isFolder)return op==="delete_folder"&&source===args.folder.normalize("NFC");
  return op==="delete_note"&&!!n&&source===String(n.title).normalize("NFC")&&
    selected.filter(item=>!item.trash&&String(item.title).normalize("NFC")===source).length===1;
 };
 const disabled=RV.list().filter(x=>!allowed.has(x.name)||!enabled&&writes.has(x.name)||isDelete(x.name)&&!permissions?.delete).map(x=>x.name);
 // Registry uses library mode for grouped metadata transactions; this adapter
 // restricts every exposed command and never returns data outside the launch scope.
 // An explicit selected folder grants empty descendants and folder metadata.
 let nextConfirm=null;
 const task=RV.start({mode:"agent",scope:all||folders.length?"library":ids.length?"selected":"app",noteIds:[...allowedIds],
  permission:enabled?"confirm":"readonly",confirm:async preview=>{
   guard();const grant=nextConfirm;const approval=grant?.auto||await confirm(preview);
   guard();grant?.check();return approval===true;
  },signal,disabled,attachments:files.length>0});
 const receipts=new Map();
 const latest=id=>Tr.find(n=>n.id===id&&!n.trash);
 function checkId(id){
  const n=latest(id);
  if(!allowedIds.has(id)||!n||rev(n)!==pinned.get(id))throw Error("笔记不在授权内或已变化，请重新提交。");
  return n;
 }
 function checkFolder(name){
  if(!pinnedFolders.has(name)||!je.folders.includes(name))throw Error("目录不在授权内或已变化，请重新提交。");
 }
 function checkMutation(op,args){
  guard();
  const n=args.id?checkId(args.id):null;
  if(op==="create_note"||op==="move_note")checkFolder(args.folder);
  if(op==="create_folder")checkFolder(args.parent);
  if(op==="create_backlink")checkId(args.targetId);
  if(op==="create_note")for(const id of args.sourceIds||[])checkId(id);
  if(op==="delete_folder"){
   checkFolder(args.folder);
   if(!(all||explicitFolder(args.folder)))throw Error("请直接引用要移到回收站的文件夹。");
   for(const f of je.folders.filter(f=>within(f,args.folder)))checkFolder(f);
   for(const row of Tr.filter(row=>!row.trash&&within(row.folder,args.folder)))checkId(row.id);
  }
  // Whole-library search permission alone never grants unsupervised writes.
  return permissions.mode==="auto"&&(n?inExplicit(n):explicitFolder(args.folder??args.parent??""))&&
    (!isDelete(op)||directDelete(op,args,n));
 }
 async function invoke(op,args={}){
  guard();
  if(!allowed.has(op)||writes.has(op)&&!enabled||isDelete(op)&&!permissions?.delete)throw Error("此工具未获本轮授权。");
  if(op==="list_folders")return {items:[...pinnedFolders].filter(f=>je.folders.includes(f)),nextOffset:null};
  if(op==="get_folder_tree"){
   const names=[...pinnedFolders].filter(f=>je.folders.includes(f));
   const items=names.slice(args.offset,args.offset+args.limit).map(folder=>({
    folder,parent:folder.includes("/")?folder.slice(0,folder.lastIndexOf("/")):"",
    count:selected.filter(n=>n.folder===folder&&!n.trash).length
   }));
   return {items,nextOffset:args.offset+args.limit<names.length?args.offset+args.limit:null};
  }
  if(op==="search_notes"){
   if(!allowedIds.size)return {items:[],nextOffset:null};
   if(args.folder)checkFolder(args.folder);
   // Existing Registry search processes only the pinned scope for selected
   // tasks. When Registry needs library scope for folder metadata with
   // selected subtrees, launch an isolated selected-note search session.
   const readTask=all||!folders.length?task:RV.start({mode:"agent",scope:"selected",noteIds:[...allowedIds],permission:"readonly",signal,
     disabled:RV.list().filter(x=>x.name!=="search_notes").map(x=>x.name)});
   try{
    const result=await readTask.invoke(op,args);guard();
    result.items.forEach(row=>checkId(row.id));return result;
   }finally{if(readTask!==task)readTask.finish();}
  }
  if(!creates.has(op)&&op!=="delete_folder")checkId(args.id);
  if(op==="read_attachment"){
   const pick=fileKeys.get(args.id+":"+args.index);
   if(!pick||args.offset!==undefined||args.startPage!==undefined||!Number.isInteger(args.limit)||args.limit<1||args.limit>1200)throw Error("附件未单独授权。");
   const expected=(await attachmentInventory(args.id)).find(x=>x.index===pick.index&&x.name===pick.name&&x.revision===pick.revision);
   guard();if(!expected)throw Error("所选附件已变化，未读取。");
  }
  if(nextConfirm)throw Error("另一个操作正在等待确认。");
  const check=()=>checkMutation(op,args);
  if(writes.has(op))nextConfirm={auto:check(),check};
  let receipt;
  try{receipt=await task.invoke(op,args);}
  finally{nextConfirm=null;}
  if(writes.has(op)&&receipt.changed&&receipt.verified===true&&receipt.operationId){
   const id=receipt.id||args.id,n=Tr.find(row=>row.id===id);
   if(n||op==="create_folder"||op==="delete_folder")receipts.set(receipt.operationId,{task:receipt.taskId,id:n?.id,rev:n?rev(n):null,trash:!!n?.trash});
  }else guard();
  return receipt;
 }
 async function undo(event,operationId){
  if(!(event instanceof Event)||!event.isTrusted||!event.target.closest?.("[data-mobile-agent-undo]"))throw Error("请手动撤销。");
  const rec=receipts.get(operationId),n=Tr.find(row=>row.id===rec?.id);
  if(!rec||je.vaultId!==vault||je.localNamespace!==namespace||rec.id&&(!n||rev(n)!==rec.rev||!!n.trash!==rec.trash))throw Error("笔记修订已变化，不能直接撤销。");
  const got=await RV.undo(rec.task,operationId);
  if(got?.verified===true)receipts.delete(operationId);
  return got;
 }
 return Object.freeze({invoke,undo,finish:task.finish,currentId:current.id,guard,
  notes:()=>selected.filter(n=>!n.trash).map(n=>({id:n.id,title:n.title,folder:n.folder})),
  preselect:()=>selected.filter(n=>explicitIds.has(n.id)).map(n=>({id:n.id,title:n.title,folder:n.folder})),
  auto:(command,args)=>enabled&&checkMutation(command,args)});
};
Object.defineProperty(window,"InkstoneMobileAgentCore",{configurable:true,value:Object.freeze({inventory,folderInventory,attachmentInventory,launch})});
})()"""


# Android-only typed commands and journal extensions. Snapshot folder-trash
# metadata along with the actual affected notes to verify commit/rollback.
COMMANDS = r"""
si("回收站","delete_note","将一篇已授权笔记移入回收站。",Ut({id:yn},["id"]),(c,a)=>{
 const n=c.note(a.id),at=Date.now(),m=c.app.meta;
 if(m.tabs.includes(n.id))throw Error("请先关闭这篇笔记再移入回收站。");
 return {after:{notes:[{...og(n),trash:true,deleted:at,updated:at}]},summary:"移到回收站："+pt(n),
 from:pt(n)+" · "+n.folder,to:"回收站（可恢复）",result:{id:n.id},depends:[n],
 check:()=>{if(c.app.meta.tabs.includes(n.id))throw Error("笔记已打开，未移动。");}};
},{condition:"notes",risk:3});
si("回收站","delete_folder","将已授权文件夹及其中笔记移入回收站。",Ut({folder:ug},["folder"]),(c,a)=>{
 const root=a.folder,m=c.app.meta,all=c.app.allNotes(),branch=f=>f===root||f.startsWith(root+"/");
 if(!root||root==="未分类"||root==="未归类"||!m.folders.includes(root)||!c.folders().includes(root))throw Error("此目录不可移到回收站。");
 const items=all.filter(n=>!n.trash&&branch(n.folder)),paths=m.folders.filter(branch);
 if(items.length>40||paths.length>40)throw Error("请分批操作：每次最多四十篇笔记或四十个文件夹。");
 if(items.some(n=>!c.canSee(n.id)||m.tabs.includes(n.id)))throw Error("文件夹含未授权或已打开的笔记，未移动。");
 if((m.folderTrash||[]).some(f=>f.root===root||branch(f.root)||root.startsWith(f.root+"/")))throw Error("回收站内已有重叠目录，请先检查回收站。");
 const at=Date.now(),ids=items.map(n=>n.id),idset=new Set(ids),originalPaths=JSON.stringify(paths);
 const originalTrash=JSON.stringify(m.folderTrash||[]),originalClosed=JSON.stringify(m.closedFolders||[]),originalFolders=JSON.stringify(m.folders);
 if(m.folderTrash?.some(f=>f.at===at))throw Error("操作冲突，请稍后重试。");
 const checkedPreview=[...paths.map(path=>"目录 · "+path),...items.map(n=>"笔记 · "+n.folder+" / "+pt(n))].join("\n");
 return {after:{notes:items.map(n=>({...og(n),trash:true,deleted:at,updated:at})),
  folders:m.folders.filter(f=>!branch(f)),closedFolders:(m.closedFolders||[]).filter(f=>!branch(f)),
  folderTrash:[{root,folders:paths,ids,at},...(m.folderTrash||[])]},
  summary:"移到回收站："+root+"（"+paths.length+" 个目录、"+items.length+" 篇笔记）",
  from:checkedPreview,to:"回收站（可整组恢复）",depends:items,
  check:()=>{
   const now=c.app.allNotes().filter(n=>!n.trash&&branch(n.folder));
   if(now.length!==ids.length||now.some(n=>!idset.has(n.id)||m.tabs.includes(n.id))||
      JSON.stringify(m.folders.filter(branch))!==originalPaths||JSON.stringify(m.folderTrash||[])!==originalTrash||
      JSON.stringify(m.closedFolders||[])!==originalClosed||JSON.stringify(m.folders)!==originalFolders)throw Error("目录、笔记或回收站在确认中发生变化。");
  }};
},{condition:"notes",risk:3});
"""

# All landmarks are unique and are reached only after exact fixture hash.
JOURNAL_PATCHES = (
    ('e.folders&&(r.folders=[...t.meta.folders]),e.nav&&',
     'e.folders&&(r.folders=[...t.meta.folders]),e.folderTrash&&(r.folderTrash=structuredClone(t.meta.folderTrash||[])),e.closedFolders&&(r.closedFolders=[...t.meta.closedFolders||[]]),e.nav&&'),
    ('let c=[];e.folders&&(n.folders=[...e.folders]);for(let f of e.notes||[])',
     'let c=[];e.folders&&(n.folders=[...e.folders]);e.folderTrash&&(n.folderTrash=structuredClone(e.folderTrash));e.closedFolders&&(n.closedFolders=[...e.closedFolders]);for(let f of e.notes||[])'),
    ('||e.folders&&!zs(e.folders,h.meta.folders)||e.nav&&!zs(e.nav,V1(h.meta))',
     '||e.folders&&!zs(e.folders,h.meta.folders)||e.folderTrash&&!zs(e.folderTrash,h.meta.folderTrash||[])||e.closedFolders&&!zs(e.closedFolders,h.meta.closedFolders||[])||e.nav&&!zs(e.nav,V1(h.meta))'),
    ('n.folders&&(e.folders=n.folders),n.nav&&(e.nav=n.nav);for(let i of n.notes',
     'n.folders&&(e.folders=n.folders),n.folderTrash&&(e.folderTrash=n.folderTrash),n.closedFolders&&(e.closedFolders=n.closedFolders),n.nav&&(e.nav=n.nav);for(let i of n.notes'),
)


def patch(document):
    # The unique normal script encodes the verified Inkstone source. Do not
    # match JSON, templated action markup or style/script-like text in strings.
    scripts = tuple(re.finditer(r'<script>(.*?)</script>', document, re.S))
    if len(scripts) != 1:
        raise ValueError('Unrecognized article: expected one upstream script')
    m = scripts[0]
    body = m.group(1)
    digest = lambda s: 'sha256-' + base64.b64encode(hashlib.sha256(s.encode('utf-8')).digest()).decode('ascii')
    if body.count(LANDMARK) != 1 or body.count(FOLDER_LANDMARK) != 1 or document.count(ORIGINAL) != 1 or digest(body) != ORIGINAL:
        raise ValueError('Android agent adapter requires the verified Registry and CSP')
    new_body = body.replace(LANDMARK, 'RV=WRe(),' + ADAPTER + ',eS(je.settings.historyPolicy', 1)
    new_body = new_body.replace(FOLDER_LANDMARK, FOLDER_LANDMARK.replace('"folders"', '"notes"') + COMMANDS, 1)
    for old, new in JOURNAL_PATCHES:
        if new_body.count(old) != 1:
            raise ValueError('Unrecognized journal landmark')
        new_body = new_body.replace(old, new, 1)
    document = document[:m.start(1)] + new_body + document[m.end(1):]
    return document.replace(ORIGINAL, digest(new_body), 1)
