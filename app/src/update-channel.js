import {$,icon,toast} from './ui.js'
import {desktopExitPending,desktopWorkPending} from './desktop-work.js'
import {hasSaveError} from './storage.js'

const bridge=()=>globalThis.inkDesktopRelease
const pending=s=>['checking','downloading','verifying'].includes(s)
const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB'
const repo='https://github.com/Congee55/Inkstone'
// Only trusted clicks in the About UI call this helper. The native bridge
// independently validates the fixed action and, for a tag, its last result.
export async function openUpdateLink(kind,releasePage='',panel){
 if(!['github-project','github-feedback','github-page'].includes(kind))return
 const target=kind==='github-project'?repo:kind==='github-feedback'?repo+'/issues':
  /^https:\/\/github\.com\/Congee55\/Inkstone\/releases\/tag\/v[0-9A-Za-z.+%_-]+$/.test(releasePage)?releasePage:repo+'/releases'
 const error=panel&&$('#update-link-error',panel)
 if(error){error.hidden=true;error.textContent=''}
 try{
  if(typeof bridge()!=='function'){globalThis.open(target,'_blank','noopener,noreferrer');return}
  await bridge()(kind==='github-page'&&target!==repo+'/releases'?kind+':'+target.split('/').at(-1):kind)
 }catch{
  if(panel?.isConnected&&error){error.textContent='无法打开默认浏览器：'+target;error.hidden=false}
 }
}
const checkText='检查更新'
const presentation=(s,edition)=>{
 const v=s.version?'v'+s.version:''
 const lab=(s.prerelease?'测试版 ':'')+v
 switch(s.state){
  case 'notice':return ['发现新版本 '+lab,'这是版本提醒。未验证发布者签名，不能应用内安装。']
  case 'listed':return ['版本一致 · '+lab,'GitHub 发布版本与当前一致。没有可信签名，不会运行任何安装包。']
  case 'ahead':return ['当前版本较新','最新正式版为 '+lab+'；不会降级。']
  case 'no-release':return ['没有适用的版本','没有可见正式版。']
  case 'checking':return ['正在检查…','正在读取发行信息；如已配置官方签名，也会核对发布者签名。']
  case 'available':return ['发现新版本 '+lab,(s.bytes?size(s.bytes)+' · ':'')+(edition==='installed'?'已核实签名清单，建议先备份。':'已核实签名清单。便携版不会自动安装。')]
  case 'downloading':return ['正在下载 '+lab,'随时可以取消，不会改动原程序。']
  case 'verifying':return ['正在校验并准备安装…','核对发布包和程序 SHA-256、版本及 Windows 签名。']
  case 'ready':return [s.canInstall?'已验证安装包':'下载已完成',s.canInstall?'可以保存笔记并继续安装。':edition==='portable'?'便携包请解压到独立目录后使用。':'没有通过 Windows 签名校验，已阻止应用内安装。']
  case 'current':return ['已是最新版本','签名发布信息与当前版本一致。']
  default:return s.error?['本次检查或下载未完成','原程序不受影响。']:['软件更新','']
 }
}
export function channelHTML(){
 return '<section id="release-channel">'+
  '<div class="release-overview"><div class="release-main"><div class="release-symbol" aria-hidden="true">'+icon('RefreshCcw',25)+'</div>'+
  '<div class="release-summary"><strong id="release-title">软件更新</strong><p id="release-description" role="status" aria-live="polite">正在识别运行环境…</p></div>'+
  '<div class="update-line release-buttons">'+
  '<button type="button" class="primary" id="release-check" hidden>'+checkText+'</button>'+
  '<button type="button" class="primary" id="release-download" hidden>立即更新</button>'+
  '<button type="button" class="primary" id="release-install" hidden>保存并安装</button>'+
  '<button type="button" class="neutral" id="release-cancel" hidden>取消下载</button>'+
  '<button type="button" class="neutral" id="release-folder" hidden>打开下载位置</button>'+
  '</div></div>'+
  '<div class="release-meter" id="release-meter" hidden><progress id="release-progress" aria-label="下载更新"></progress>'+
  '<div id="release-stats"></div></div>'+
  '<p class="subtle" id="release-last"></p>'+
  '<div class="release-context" id="release-context" hidden><div class="release-warning" id="release-warning" hidden>'+icon('CircleAlert',17)+'<div><strong id="release-warning-title"></strong><p id="release-error" role="alert"></p></div></div>'+
  '<div class="release-actions"><button type="button" id="release-github-page" hidden>打开发布页手动下载</button>'+
  '<button type="button" class="primary" id="release-retry" hidden>重新检查</button></div>'+
  '</div>'+
  '<div class="release-policy" id="release-startup" hidden><label class="release-auto" for="release-automatic">'+icon('History',17)+'<span>自动检查更新</span>'+
  '<input type="checkbox" role="switch" id="release-automatic"><i aria-hidden="true"></i></label></div>'+
  '</div></section>'
}
export function bindChannel(panel,edition){
 const box=$('#release-channel',panel)
 if(!box)return
 const field=id=>$('#release-'+id,panel)
 const valid=['installed','portable'].includes(edition)&&typeof bridge()==='function'
 let releasePage=''
 field('github-page').onclick=e=>{if(e.isTrusted&&!field('github-page').hidden)void openUpdateLink('github-page',releasePage,panel)}
 if(!valid){
  field('description').textContent=edition==='browser'?'离线网页不运行 Windows 更新程序。':'未能确认安装类型，不会自动下载安装。'
  return
 }
 let busy=false,timer,automatic=false,phase='idle',autoIntent=false,attempt=''
 const set=(el,value)=>{if(el.textContent!==value)el.textContent=value}
 const report=(message,checkFailed=false)=>{
  const private404=/^GitHub 发布源返回 404[：:]/.test(message)
  set(field('warning-title'),private404?'暂时无法检查版本（404）':'未完成更新操作')
  set(field('error'),private404?'GitHub 未返回可见发布。若仓库私有，请登录后查看。':message)
  field('warning').hidden=!message
  field('context').hidden=!message
  field('github-page').hidden=!checkFailed
  field('context').classList.toggle('has-warning',!!message)
  field('description').hidden=private404||!field('description').textContent
 }
 function draw(s){
  phase=s.state
  const working=pending(phase),ready=phase==='ready'
  releasePage=s.releasePage||''
  const [label,msg]=presentation(s,edition)
  set(field('title'),/^GitHub 发布源返回 404[：:]/.test(s.error||'')?'软件更新':label);set(field('description'),msg)
  field('meter').hidden=!['downloading','verifying'].includes(phase)
  const total=s.bytes||0,received=Math.min(total,s.received||0)
  if(total)field('progress').max=total
  field('progress').value=received
  set(field('stats'),(total?Math.floor(received*100/total)+'% · '+size(received)+' / '+size(total):'正在连接…')+
   (phase==='downloading'?' · '+size(s.bytesRate||0)+'/s':''))
  field('check').hidden=phase==='available'||phase==='downloading'||phase==='verifying'||!!s.error&&phase==='idle'
  field('check').disabled=phase==='checking'
  field('check').className=ready?'neutral':'primary'
  set(field('check'),phase==='checking'?'正在检查…':checkText)
  field('download').hidden=phase!=='available'
  set(field('download'),edition==='installed'?'立即更新':'下载便携版')
  field('install').hidden=!ready||!s.canInstall||edition!=='installed'
  field('folder').hidden=!ready
  field('retry').hidden=!s.error||working||ready
  attempt=s.canRetryDownload?'download':'check'
  set(field('retry'),attempt==='download'?'重试下载':'重新检查')
  field('cancel').hidden=phase!=='downloading'
  field('startup').hidden=false
  field('automatic').checked=automatic=!!s.automatic
  set(field('last'),s.checked?'上次检查 '+new Date(s.checked*1000).toLocaleString('zh-CN'):'')
  report(s.error||'',!!s.error&&!!s.checkFailed&&!working)
  if(!working&&phase!=='ready')autoIntent=false
  if(ready&&s.canInstall&&autoIntent&&edition==='installed'){
   autoIntent=false
   setTimeout(()=>void call('install-approved'),0)
  }
 }
 async function call(action){
  if(!box.isConnected||busy||desktopExitPending())return
  if(['install','install-approved'].includes(action)&&(hasSaveError()||desktopWorkPending())){
   report('请先处理保存异常或等待后台操作完成，再使用「保存并安装」。');return
  }
  clearTimeout(timer);busy=true
  if(action!=='status'){
   box.setAttribute('aria-busy','true')
   if(action==='check')field('check').disabled=true
  }
  if(action==='download-auto')autoIntent=true
  if(action==='cancel')autoIntent=false
  try{
   const s=await bridge()(action)
   if(box.isConnected)draw(s)
  }catch{
   autoIntent=false
   if(box.isConnected){field('check').disabled=false;report('请稍后重试。',action==='check')}
  }finally{
   busy=false;box.removeAttribute('aria-busy')
   field('automatic').disabled=pending(phase)
   field('automatic').checked=automatic
   if(box.isConnected&&pending(phase))timer=setTimeout(()=>call('status'),300)
  }
 }
 for(const name of ['check','download','cancel','folder','install','retry']){
  const el=field(name)
  el.onclick=e=>{
   if(!e.isTrusted||el.hidden||el.disabled)return
   let a=name==='retry'?attempt:name
   if(a==='download'&&edition==='installed')a='download-auto'
   void call(a)
  }
 }
 field('automatic').onchange=e=>{
  const el=e.target,want=el.checked;el.checked=automatic
  if(e.isTrusted&&!el.disabled)void call(want?'automatic-on':'automatic-off')
 }
 void call('status')
}
// Automatic startup lookup cannot download or install.
if(typeof bridge()==='function'){
 const notify=async()=>{
  try{
   const s=await bridge()('status')
   if(!s.automatic)return
   if(s.state==='checking'){setTimeout(notify,800);return}
   if((s.state==='available'||s.state==='notice')&&!$('#ink-update')&&$('#toast'))toast('砚记 '+s.version+' 可用。在「关于与更新」查看。')
  }catch{/* Checking is non-blocking. */}
 }
 setTimeout(notify,1400)
}
