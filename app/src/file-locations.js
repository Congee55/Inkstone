import { $$, esc, icon, toast } from './ui.js'
import { openVaultDirectory } from './vault-desktop.js'

const storageKey=id=>'inkstone.backup.last-manual.1.'+id
const validId=id=>typeof id==='string'&&id.length>0&&id.length<200
const actualPath=path=>typeof path==='string'&&path.length<=32767&&/^[A-Za-z]:[\\/]/.test(path)&&!/[\x00-\x1f]/.test(path)
export function rememberManualArchive(id,path){
 if(!validId(id)||!actualPath(path))return
 try{localStorage.setItem(storageKey(id),path)}catch{}
}
function lastManualArchive(id){
 if(!validId(id))return ''
 try{const p=localStorage.getItem(storageKey(id));return actualPath(p)?p:''}catch{return ''}
}

export function locationEntry(label,path,kind='',glyph='FileText',description='',app=false){
 const button=(name,text,attr)=>`<button type="button" class="icon-btn" title="${esc(text)}" aria-label="${esc(text)}" ${attr}>${icon(name,16)}</button>`
 const copy=path?button('Copy','复制'+label+'路径','data-copy-path="'+esc(path)+'"'):''
 const open=path&&kind?button('FolderOpen','打开'+label,(app?'data-app-open':'data-vault-open')+'="'+esc(kind)+'"'):''
 const headline=kind==='root'?'':'<strong>'+esc(label)+'</strong>'
 return `<div class="ink-location">${kind==='root'?'':'<span class="ink-location-icon">'+icon(glyph,17)+'</span>'}<div>${headline}${path?'<code>'+esc(path)+'</code>':''}${description?'<small class="ink-location-hint">'+esc(description)+'</small>':''}</div><div class="ink-location-actions">${copy}${open}</div></div>`
}

export function bindLocationActions(root){
 $$('[data-copy-path]',root).forEach(b=>b.onclick=async()=>{
  try{await navigator.clipboard.writeText(b.dataset.copyPath);toast('路径已复制')}
  catch{toast('无法访问剪贴板，请手动复制')}
 })
 $$('[data-vault-open]',root).forEach(b=>b.onclick=()=>openVaultDirectory(b.dataset.vaultOpen).catch(e=>toast(e.message,true)))
 $$('[data-app-open]',root).forEach(b=>b.onclick=async()=>{
  try{await window.inkAppOpenFileLocation(b.dataset.appOpen)}
  catch{toast('无法打开此文件夹；可复制路径后检查。',true)}
 })
}
export async function loadAppFileLocations(target,{group,vaultId,agentPath}){
 if(!target)return
 const show=(error=false)=>{if(target.isConnected)target.textContent=error?'无法读取本机文件位置。':'正在查找本机文件位置…'}
 show()
 if(typeof window.inkAppFileLocations!=='function'){show(true);return}
 try{
  const rows=await window.inkAppFileLocations()
  if(!target.isConnected)return
  const locations=new Map((Array.isArray(rows)?rows:[]).map(x=>[x.kind,x]))
  const entry=(kind,label,glyph,hint='')=>{
   const row=locations.get(kind)
   return locationEntry(label,row?.path||'',row?.canOpen?kind:'',glyph,hint,true)
  }
  const zip=locations.get('backup'),engine=locations.get('opencode'),last=lastManualArchive(vaultId)
  const backupHint=zip?.state==='unavailable'?'当前无法核实备份配置。':!zip?.path?'尚未选择定期备份目录。':zip.state==='enabled'?'定期备份已启用。':'已设置目录，定期备份未启用。'
  const jump=(page,label)=>`<div class="ink-location-jump"><button type="button" class="neutral" data-settings-cat="${page}">${label}</button></div>`
  target.innerHTML=
   group('导出与备份',entry('downloads','Windows 默认下载','Download','附件与部分导出会使用下载流程；手动另存时，以实际选择的位置为准。')+
    entry('backup','定期 ZIP 备份目录','DatabaseBackup',backupHint)+
    (locations.has('backupLast')?entry('backupLast','最近一次定期备份','ArchiveRestore'):'')+
    (last?locationEntry('上次手动生成的 ZIP',last,'','ArchiveRestore','记录的是生成时的位置；移动或删除后不会自动更新。'):'')+
    jump('export','前往备份与交换'))+
   group('程序与智能体', entry('program','砚记程序目录','PanelTop')+
    entry('application','本机配置目录','Settings2','这里是砚记的本机配置，与笔记库和程序目录分开。')+
    entry('profile','桌面界面数据','Folder','WebView2 的本机应用资料。不属于笔记备份。')+
    entry('opencode','受管 OpenCode','Sparkles',engine?.state==='present'?'已找到文件；使用前仍会校验。':'由砚记下载安装的默认位置，目前尚未找到程序。')+
    (agentPath?locationEntry('自选 OpenCode 文件',agentPath,'','FileText','智能体设置中填写的位置。'):
     locations.has('opencodeDetected')?entry('opencodeDetected','自动检测到的 OpenCode','FileText','候选文件，实际运行前仍会校验版本与哈希。'):'')+
    jump('agent','前往智能体设置'))
  bindLocationActions(target)
 }catch{show(true)}
}
