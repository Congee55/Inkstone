"""Inject only the reviewed foreground sync adapter after the v4 agent patch."""
import base64
import hashlib
import re
from pathlib import Path

SAVE_LANDMARK = 'await Pr.stage(t,a,r,Bo,QA),om=null,lf=null,'
LANDMARK = ',eS(je.settings.historyPolicy,n=>Re(n,!0)),e7e(),hE(),pue()'
ADAPTER = r"""(()=>{const valid=id=>typeof id==="string"&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id);
const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const base=()=>je.mobileSyncV5;
const verifyProfile=p=>typeof p==="string"&&/^[a-z0-9-]{12,90}$/.test(p);
const ready=()=>Boolean(je?.vaultId&&ct&&!ak&&!fe("#modal")?.hasAttribute("data-clearing"));
function preflight(profile){
 if(!ready()||!verifyProfile(profile))throw Error("本机仍在打开、保存失败或处理其他操作，已暂停自动拉取。");
 const old=base();
 if(old&&old.profile!==profile)throw Error("该笔记库已关联另一个同步目标；请用手动导入，不会重新绑定或覆盖。");
 const known=Object.create(null);
 const liveIds=new Set(Tr.filter(n=>!n.trash).map(n=>n.id));
 for(const [id,row] of Object.entries(old?.rows||{})){
  if(!valid(id)||!digest(row.hash)||!Number.isSafeInteger(row.revision))throw Error("本机同步基线异常，已停止。");
  if(!liveIds.has(id))throw Error("检测到手机笔记删除，已暂停自动拉取；远端未改变。");
  known[id]=row.hash;
 }
 return {known,localVault:je.vaultId};
}
async function apply(profile,data,choice=null){
 const {known,localVault}=preflight(profile);
 if(data.profile!==profile||!valid(data.vaultId)||!Number.isSafeInteger(data.generation)||data.generation<1||!digest(data.stamp)||
 !data.hashes||typeof data.hashes!=="object"||Object.keys(data.hashes).length>2000||!Array.isArray(data.notes)||data.notes.length>10)
  throw Error("远端同步结果无效，未写入。");
 const old=base();
 if(old&&(old.vault!==data.vaultId||data.generation<old.generation||data.generation===old.generation&&data.stamp!==old.stamp))
  throw Error("远端库或版本异常，已暂停自动拉取。");
 if(Object.keys(known).some(id=>!Object.hasOwn(data.hashes,id)))throw Error("远端笔记缺失，已暂停自动拉取。");
 if(old?.stamp===data.stamp&&data.notes.length===0)return {added:0,updated:0,unchanged:true};
 const ids=new Set(data.notes.map(n=>n.id));
 if(ids.size!==data.notes.length||Object.entries(data.hashes).some(([id,hash])=>!valid(id)||!digest(hash)||(known[id]!==hash)!==ids.has(id)))
  throw Error("增量正文和清单不一致，未写入。");
 const guards=new Map(),conflicts=[];
 for(const n of data.notes){
  if(!valid(n?.id)||!Object.hasOwn(data.hashes,n.id)||!Array.isArray(n.tags)||
     typeof n.title!=="string"||typeof n.folder!=="string"||!Number.isSafeInteger(n.created)||!Number.isSafeInteger(n.updated)||n.created<0||n.updated<0)
    throw Error("远端笔记格式无效，未写入。");
  const exists=Tr.find(x=>x.id===n.id);
  if(exists&&(exists.trash||!Object.hasOwn(known,n.id)))
   throw Error("检测到同编号笔记或删除。已暂停同步，未覆盖。");
  if(exists&&exists.revision!==old.rows[n.id].revision)
   conflicts.push({id:n.id,revision:exists.revision,title:exists.title});
  guards.set(n.id,{exists,revision:exists?.revision});
 }
 if(conflicts.length&&!choice){
  const err=Error("检测到本机也有修改。两份内容都保留，未覆盖。");
  if(!gi()&&!qs())err.syncConflict={profile,localVault,stamp:data.stamp,conflicts};
  throw err;
 }
 if(choice&&(choice.profile!==profile||choice.localVault!==localVault||choice.stamp!==data.stamp||
    !Array.isArray(choice.conflicts)||choice.conflicts.length!==conflicts.length||
    conflicts.some(r=>!choice.conflicts.some(x=>x.id===r.id&&x.revision===r.revision))))
  throw Error("任一版本已变化，请重新检查后再选择如何处理。未覆盖任何内容。");
 const next=await ko(data.notes.map(n=>({...n,doc:Oa(n.doc),versions:[],trash:false,revision:0})));
 if(je.vaultId!==localVault||base()!==old)throw Error("本机库或同步状态在下载期间改变，未写入。");
 preflight(profile);
 if(document.visibilityState!=="visible"||window.InkstoneAndroidForeground===false)throw Error("已离开前台，未应用远端修改。");
 const current=_r()?.id;
 let updated=0;
 const copies=[];
 if(choice&&(gi()||qs()))throw Error("请先完成手机保存，再保留冲突版本。");
 for(const n of next){
  const {exists,revision}=guards.get(n.id);
  const now=Tr.find(x=>x.id===n.id);
  if(exists!==now||now?.revision!==revision||now?.trash)
   throw Error("本机笔记在下载期间修改，已暂停自动拉取。");
  if(exists){
   if(n.id===current&&(ct?.isFocused||ct?.view?.composing||document.activeElement===fe("#title")))throw Error("正在编辑该笔记，未应用远端更新。");
   if(conflicts.some(x=>x.id===exists.id)){
    const copy=structuredClone(exists);
    copy.id=tn();
    const suffix="（手机冲突副本）";
    copy.title=copy.title.slice(0,140-suffix.length)+suffix;
    copy.revision=0;copy.updated=Date.now();
    copies.push(copy);
   }
   const snapshot={...exists,versions:[...(exists.versions||[])]};
   af(snapshot,{force:true});
   if(snapshot.historyWarning)throw Error("原文历史快照超出本机预算，已停止自动拉取。请先备份或提高历史预算。");
   n.versions=snapshot.versions;n.lastVersion=snapshot.lastVersion;n.revision=revision;
   updated++;
  }
 }
 const replacements=new Map(next.map(n=>[n.id,n]));
 Tr=Tr.map(n=>replacements.get(n.id)||n).concat(next.filter(n=>!guards.get(n.id).exists),copies);
 for(const n of next)if(n.folder&&!je.folders.includes(n.folder))je.folders.push(n.folder);
 const rows=Object.create(null);
 for(const [id,hash] of Object.entries(data.hashes)){
  const n=replacements.get(id);
  rows[id]={hash,revision:n?(n.revision||0)+1:old.rows[id].revision};
 }
 je.mobileSyncV5={profile,vault:data.vaultId,generation:data.generation,stamp:data.stamp,rows};
 if(!current&&next.length){je.current=next[0].id;je.tabs=[next[0].id];hE();}
 else if(replacements.has(current))hE();
 else{ss();Bc();Yu();}
 // Save stages the new notes and association together in one IndexedDB transaction.
 if(!await gn(...next,...copies))throw Error("远端内容仅在本机待保存状态，尚未确认写入。原文保留于历史快照。请按保存提示重试，或应急导出。");
 return {added:next.length-updated,updated,copies:copies.length};
}
// The note store itself is the durable outbox: a strictly saved note
// revision differing from its remotely confirmed revision remains pending.
const FLIGHT="mobile-sync-push-v1", MAX_ORIGINAL=6*1024*1024, MAX_PENDING_BYTES=12*1024*1024;
const sampleMarkers={
 "开始使用/砚记使用手册":"这里是你的本地笔记库。",
 "开始使用/知识库整理清单":"把正在推进的事项放到项目笔记里",
 "阅读与摘录/一周阅读计划":"观察自己什么时候最容易专注",
 "阅读与摘录/灵感收集":"有时，一条短短的批注比整页摘录留得更久。",
 "工作记录/周复盘":"先列事实，再谈感受。"
};
const isUntouchedSample=n=>{
 if(n.revision!==1||n.created!==n.updated)return false;
 const pair=n.folder+"/"+n.title;
 return Object.hasOwn(sampleMarkers,pair)&&JSON.stringify(n.doc).includes(sampleMarkers[pair]);
};
const shouldSync=(n,head)=>!n.trash&&(head?.rows[n.id]||!isUntouchedSample(n));
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
function gate(profile) {
 const info=preflight(profile);
 if(!Pr?.db||gi()||qs()||ct?.view?.composing) throw Error("请先完成本机保存，待同步修改仍保留在手机上。");
 return info;
}
function snapshot(note){
 const {id,title,folder,doc,tags,star,created,updated,revision}=note;
 if(!valid(id)||typeof title!=="string"||typeof folder!=="string"||doc?.type!=="doc"||!Array.isArray(tags)||
    ![created,updated,revision].every(x=>Number.isSafeInteger(x)&&x>=0)||revision<1)
   throw Error("待同步笔记格式无效，未上传。");
 return {id,title,folder,doc:structuredClone(doc),tags:[...tags],star:star===true,created,updated,revision};
}
function checkFlight(profile,flight,info){
 const id=flight?.note?.id;
 if(!flight||!valid(flight.token)||flight.profile!==profile||flight.localVault!==info.localVault||
    flight.vault!==base()?.vault||!digest(flight.expectedStamp)||!Number.isSafeInteger(flight.generation)||flight.generation<1||
    !flight.known||!id||!Tr.some(n=>n.id===id&&!n.trash&&n.revision>=flight.note.revision))
   throw Error("发现未确认上传与当前笔记库、同步设置或已删除笔记不一致，已暂停写入远端。");
}
function readFlight() {
 return req(Pr.db.transaction("state").objectStore("state").get(FLIGHT));
}
function changeFlight(flight,expectedToken){
 return new Promise((ok,no)=>{
  const tx=Pr.db.transaction("state","readwrite",{durability:"strict"});
  tx.oncomplete=()=>ok();tx.onabort=()=>no(tx.error||Error("同步记录已被其他操作修改，未提交。"));
  tx.onerror=()=>{};
  const state=tx.objectStore("state");
  const got=state.get(FLIGHT);
  got.onsuccess=()=>{
   try{
    if((got.result?.token||"")!==expectedToken)return tx.abort();
    if(flight)state.put(flight,FLIGHT);else state.delete(FLIGHT);
   }catch{tx.abort();}
  };
 });
}
async function recover(profile){
 const info=gate(profile), existing=await readFlight();
 if(!existing)return null;
 checkFlight(profile,existing,info);
 // The remote acknowledgement may have been persisted before the process
 // died; consume its stale flight instead of replaying it a second time.
 const row=base().rows[existing.note.id];
 if(row?.revision===existing.note.revision&&
    (existing.known[existing.note.id]!==row.hash||base().generation>=existing.generation)){
  await changeFlight(null,existing.token);
  return null;
 }
 return existing;
}
async function nextPush(profile){
 const info=gate(profile), head=base();
 if(!head?.stamp||await readFlight())return null;
 const rows=await Pr.rows();
 if(je.vaultId!==info.localVault||base()!==head)throw Error("同步目标在准备上传期间改变，未上传。");
 gate(profile);
 const live=rows.filter(n=>shouldSync(n,head));
 if(live.length>2000)throw Error("本机笔记库超过双向同步的 2,000 篇限制，未上传。");
 const pending=live.filter(n=>head.rows[n.id]?.revision!==n.revision).sort((a,b)=>a.updated-b.updated||a.id.localeCompare(b.id));
 if(!pending.length)return null;
 const note=snapshot(pending[0]), now=Tr.find(n=>n.id===note.id);
 if(!now||now.trash||now.revision!==note.revision)throw Error("本机笔记在准备上传期间变化，待下一轮同步。");
 const flight={token:crypto.randomUUID(), profile,localVault:info.localVault,vault:head.vault,
  expectedStamp:head.stamp,generation:head.generation,known:info.known,note};
 await changeFlight(flight,"");
 return flight;
}
async function pushPayload(profile,flight){
 const info=gate(profile);
 checkFlight(profile,flight,info);
 const note=structuredClone(flight.note), vault=je.vaultId;
 let totalInline=0;
 async function attach(node,depth=0){
  if(!node||depth>100)throw Error("待同步文档结构无效，未上传。");
  if(node.type==="image"||node.type==="attachment"){
   const attrs=node.attrs, image=node.type==="image";
   if(!attrs)throw Error("附件缺少原件信息，未上传。");
   if(attrs.assetId){
    if(!Number.isSafeInteger(attrs.size)||attrs.size<0||attrs.size>MAX_ORIGINAL)
      throw Error("单个原件超过 6 MiB，手机未上传这篇笔记。");
    totalInline+=Math.ceil(attrs.size/3)*4;
    if(totalInline>MAX_PENDING_BYTES)throw Error("此笔记的原件超出一次手机同步上限，未上传。");
    // The desktop renderer verifies original bytes and size when reading
    // IndexedDB, without fetching arbitrary URLs or filesystem paths.
    const data=Pg(await Rs(attrs));
    delete attrs.assetId;
    if(image){
     attrs.src="data:"+attrs.mime+";base64,"+data;
     delete attrs.mime;delete attrs.size;
    }else attrs.data=data;
   }
  }
  for(const child of node.content||[])await attach(child,depth+1);
 }
 await attach(note.doc);
 if(je.vaultId!==vault||(await readFlight())?.token!==flight.token||!Tr.some(n=>n.id===note.id&&!n.trash))throw Error("同步目标或笔记在上传前改变，未上传。");
 const payload={profile,localVault:flight.localVault,expectedStamp:flight.expectedStamp,expectedGeneration:flight.generation,known:flight.known,notes:[note]};
 if(new TextEncoder().encode(JSON.stringify(payload)).byteLength>MAX_PENDING_BYTES)
  throw Error("此笔记的正文或原件超过手机同步上限，未上传。");
 return payload;
}
async function uploaded(profile,flight,result){
 const info=preflight(profile);
 checkFlight(profile,flight,info);
 const id=flight.note.id, prev=base(), rows=Object.create(null);
 const remote=result?.hashes;
 if(result?.profile!==profile||result.vaultId!==flight.vault||!digest(result.stamp)||
    !Number.isSafeInteger(result.generation)||result.generation<flight.generation||result.generation>flight.generation+1||
    result.generation===flight.generation&&result.stamp!==flight.expectedStamp||
    !remote||!Object.hasOwn(remote,id)||!digest(remote[id])||
    result.revisions?.[id]!==flight.note.revision||
    Object.keys(remote).length!==Object.keys(flight.known).length+(Object.hasOwn(flight.known,id)?0:1)||
    Object.keys(flight.known).some(k=>k!==id&&remote[k]!==flight.known[k]))
   throw Error("未收到可确认的远端提交结果。保留待同步记录，原文不会被覆盖。");
 if(prev.stamp!==flight.expectedStamp)throw Error("本机同步清单已改变，待下一轮重新核对。");
 for(const [key,row] of Object.entries(prev.rows))rows[key]=row;
 rows[id]={hash:remote[id],revision:flight.note.revision};
 je.mobileSyncV5={...prev,rows,stamp:result.stamp,generation:result.generation};
 if(!await gn())throw Error("远端已响应，但本机未保存同步记录；保留待复核状态。");
 await changeFlight(null,flight.token);
 return {pushed:1};
}
async function pending(profile){
 const info=gate(profile), head=base();
 const rows=await Pr.rows();
 if(je.vaultId!==info.localVault||base()!==head)throw Error("同步状态已改变，请重试。");
 return rows.filter(n=>shouldSync(n,head)&&head?.rows[n.id]?.revision!==n.revision).length;
}
const unified=window.InkstoneUnified.connect({
 supported:()=>!!window.InkstoneNet?.available,
 tree:()=>window.InkstoneNet.request("syncPickTree"),
 archive:(local,mode)=>window.InkstoneNet.request(mode==="choose"?"archiveChoose":"archiveAction",{local,mode}),
 mobilePolicy:(local,policy)=>window.InkstoneNet.request("syncLinkPreference",policy?{local,policy}:{local}),
 decodeQR:(pixels,w,h)=>window.jsQR(pixels,w,h)?.data,
 ready:()=>ready()&&Pr?.db&&!gi()&&!qs()&&!ct.view.composing&&window.InkstoneAndroidForeground!==false,
 current:()=>_r()?.id, vault:()=>je.vaultId,notes:()=>Tr,read:Rs,put:Il,validate:Oa,
 folderRegistry:()=>je, bindFolder:async(name,id)=>{
     if(!je.folders.includes(name))throw Error("原文件夹不存在，未变更。");
     window.InkstoneFolderIDs.bind(je,name,id);if(!await gn())throw Error("文件夹身份尚未保存。");
   },moveSyncedFolder:async(from,to,id)=>{
     if(!je.folders.includes(from))throw Error("原文件夹不存在，未变更。");
     if(je.folders.some(p=>p.startsWith(from+"/"))||Tr.some(n=>!n.trash&&n.folder===from))throw Error("旧位置还有子目录或笔记，已保留，等待子项先核对。");
     if(je.folders.includes(to)&&window.InkstoneFolderIDs.entry(je,to).id!==undefined)throw Error("同名文件夹已存在，未合并。");
     // A note which arrived in this run can already have produced an implicit destination; never merge a distinct explicit folder.
     const mapped=window.InkstoneFolderIDs.clean(je.folderIdentities),src=mapped.find(r=>r.path===from);
     if(src?.id&&src.id!==id||mapped.some(r=>r.path===to))throw Error("目标文件夹另有身份，未合并。");
     const next=[...mapped.filter(r=>r.path!==from),{path:to,id}];je.folderIdentities=window.InkstoneFolderIDs.clean(next);
     je.folders=[...new Set(je.folders.map(x=>x===from?to:x))];je.closedFolders=[...new Set((je.closedFolders||[]).map(x=>x===from?to:x))];ss();Bc();Yu();
     if(!await gn())throw Error("文件夹改名尚未保存。");
   },folders:()=>je.folders,changeFolder:async(name,add,id)=>{
    const paths=je.folders
    if(add===paths.includes(name))return
    if(!add&&(paths.some(p=>p.startsWith(name+'/'))||Tr.some(n=>!n.trash&&(n.folder===name||n.folder?.startsWith(name+'/')))))throw Error("文件夹非空，未执行移除。")
    if(add){if(id)window.InkstoneFolderIDs.bind(je,name,id);je.folders=[...paths,name]}
    else{
     je.folders=paths.filter(p=>p!==name)
     je.closedFolders=(je.closedFolders||[]).filter(p=>p!==name)
     je.folderTrash||=[]
     je.folderTrash.unshift({root:name,folders:[name],folderIdentities:window.InkstoneFolderIDs.take(je,[name]),ids:[],at:Date.now()})
    }
    ss();Bc();Yu()
    if(!await gn())throw Error("文件夹变更尚未保存，已暂停。")
   },
 send:unified=>window.InkstoneNet.request("syncUnified",{unified}),
 apply:async(n,mode)=>{
  const old=Tr.find(x=>x.id===n.id)
  if((mode==="add")===!!old)throw Error("目标在同步期间改变，未覆盖。")
  if(old){
   const snap={...old,versions:[...(old.versions||[])]}
   af(snap,{force:true})
   if(snap.historyWarning)throw Error("原文历史快照超出预算，已停止。")
   n.versions=snap.versions;n.lastVersion=snap.lastVersion;n.revision=old.revision
  }
  const next=old?Tr.map(x=>x===old?n:x):Tr.concat(n)
  if(!next.some(x=>!x.trash))throw Error("无法移除最后一篇笔记。")
  const active=_r()?.id
  Tr=next
  if(!n.trash&&!je.folders.includes(n.folder))je.folders.push(n.folder)
  if(n.trash&&active===n.id){je.current=Tr.find(x=>!x.trash).id;je.tabs=[je.current]}
  if(active===n.id)hE();else{ss();Bc();Yu()}
  if(!await gn(n))throw Error("本机仍在等待保存，请检查存储空间。")
 }
})
Object.defineProperty(window,"InkstoneSyncCore",{value:Object.freeze({unified,preflight,apply,localVault:()=>ready()?je.vaultId:"",
 boundProfile:()=>base()?.profile||"", recover,nextPush,pushPayload,uploaded,pending,
 markSending:async(profile,flight)=>{
  checkFlight(profile,flight,preflight(profile));
  const stored=await readFlight();
  if(stored?.token!==flight.token)throw Error("同步记录已改变，未上传。");
  if(!stored.sent)await changeFlight({...stored,sent:true},flight.token);
 },
 abandon:(profile,flight)=>{checkFlight(profile,flight,preflight(profile));return changeFlight(null,flight.token);}})});
})()"""

def patch(document):
    subs = list(re.finditer(r'<script>(.*?)</script>', document, re.S))
    if len(subs) != 1 or subs[0].group(1).count(LANDMARK) != 1:
        raise ValueError('Cannot locate reviewed foreground sync adapter landmark')
    m = subs[0]
    body = m.group(1)
    if 'InkstoneMobileAgentCore' not in body:
        raise ValueError('Foreground sync adapter must follow verified agent adapter')
    def digest(s):
        return 'sha256-' + base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()
    old = digest(body)
    if document.count(old) != 1:
        raise ValueError('Foreground sync bundle does not match CSP')
    if body.count(SAVE_LANDMARK) != 1:
        raise ValueError('Cannot locate exact IndexedDB confirmed-save hook')
    changed = body.replace(SAVE_LANDMARK, SAVE_LANDMARK + '(!r&&a.length&&queueMicrotask(()=>window.dispatchEvent(new Event("inkstone-local-save")))),', 1)
    changed = changed.replace(LANDMARK, ',' + ADAPTER + LANDMARK, 1)
    for a,b in [('(r?15:10)*1048576','(r?15:64)*1048576'),('(e?15:10)*1048576','(e?15:64)*1048576'),('var k2=10*1024*1024','var k2=64*1024*1024'),('>k2*2)', '>80*1024*1024)')]:
        if changed.count(a)!=1:
            raise ValueError('Cannot locate original attachment size guard '+a)
        changed=changed.replace(a,b)
    changed=changed.replace(r'\u8FC7 10 MB', r'\u8FC7 64 MB').replace(r'\u5171 20 MB',r'\u5171 80 MB')
    shared=(Path(__file__).resolve().parents[2]/'sync-adapters/render/unified.js').read_text('utf-8')
    # Exact reviewed mobile renderer: preserve logical IDs on folder creation, move, soft-delete and restore.
    for a,b in [
        ('if(b||se!==Gu(R)){','window.InkstoneFolderIDs.move(t,le,X);window.InkstoneFolderIDs.remapTrash(t.folderTrash,X);if(b||se!==Gu(R)){'),
        ('t.folders.push(X),c(),gf(t,X)','window.InkstoneFolderIDs.create(t,X),t.folders.push(X),c(),gf(t,X)'),
        ('t.folderTrash.unshift({root:se,folders:O,ids:b.map(G=>G.id),at:F})','t.folderTrash.unshift({root:se,folders:O,folderIdentities:window.InkstoneFolderIDs.take(t,O),ids:b.map(G=>G.id),at:F})'),
        ('for(let F of b)F.trash=!1','try{window.InkstoneFolderIDs.restore(t,se.folders,se.folderIdentities)}catch(F){Re(F.message,!0);return}for(let F of b)F.trash=!1'),
        ('je.folders.includes(e)||je.folders.push(e);let i=Ws(t,e,','je.folders.includes(e)||(e&&e!=="未分类"&&window.InkstoneFolderIDs.create(je,e),je.folders.push(e));let i=Ws(t,e,')
        ,('return[{types:dZ,attributes:{blockId:{default:null,rendered:!1,keepOnSplit:!1}}}]','return[{types:dZ,attributes:{blockId:{default:null,rendered:!1,keepOnSplit:!1}}},{types:["image","attachment"],attributes:{attachmentUuid:{default:null,rendered:!1,keepOnSplit:!1}}}]')
        ,('n.attrs.blockId=Yf());for(let i of n.marks','n.attrs.blockId=Yf(),["image","attachment"].includes(n.type)&&(n.attrs.attachmentUuid=n.attrs.blockId.slice(2)));for(let i of n.marks')
        ,('for(let[i,s]of n)t.setNodeAttribute(i,"blockId",s);return t','for(let[i,s]of n){t.setNodeAttribute(i,"blockId",s);let u=t.doc.nodeAt(i);if(u&&(u.type.name==="image"||u.type.name==="attachment"))t.setNodeAttribute(i,"attachmentUuid",s.slice(2))}return t')
        ,('map(h=>n.schema.nodeFromJSON({...h,attrs:{...h.attrs,blockId:h.attrs.blockId||Yf()}}))','map(h=>{let v=h.attrs.blockId||Yf();return n.schema.nodeFromJSON({...h,attrs:{...h.attrs,blockId:v,...(["image","attachment"].includes(h.type)?{attachmentUuid:h.attrs.attachmentUuid||v.slice(2)}:{})}})})')
        ,('let e=tS(t,["vaultId","serial","current","folders","sidebar"]);', 'let e=tS(t,["vaultId","serial","current","folders","sidebar"]);if(t.folderIdentities!==undefined)e.folderIdentities=globalThis.InkstoneFolderIDs.scoped(t.folderIdentities,t.folders);')
        ,('return tS(r,["root","folders","ids","at"])', 'const g=tS(r,["root","folders","ids","at"]);if(r.folderIdentities!==undefined)g.folderIdentities=globalThis.InkstoneFolderIDs.scoped(r.folderIdentities,r.folders);return g')
        ,('i.folderTrash.map(c=>({...c,ids:c.ids.map(u=>o.get(u)).filter(Boolean)}))', 'i.folderTrash.map(c=>({...c,folderIdentities:c.folders.map(path=>({path,id:crypto.randomUUID()})),ids:c.ids.map(u=>o.get(u)).filter(Boolean)}))')
    ]:
        if changed.count(a)!=1:raise ValueError('Mobile folder identity hook mismatch: '+a)
        changed=changed.replace(a,b)
    changed=shared+'\n;'+changed
    return (document[:m.start(1)] + changed + document[m.end(1):]).replace(old, digest(changed), 1)

