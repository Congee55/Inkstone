import { $, $$, icon } from './ui.js'
import { pending, hasSaveError, flushSaves } from './storage.js'
import { desktopBusy } from './vault-desktop.js'
import {desktopExitPending,desktopWorkPending,setDesktopExitPending} from './desktop-work.js'

// Windows-only changes stay out of meta.settings, note exports, sync,
// AI's Settings Registry, and the offline browser build's live controls.
const native=()=>typeof globalThis.inkDesktopState==='function'&&typeof globalThis.inkDesktopSet==='function'
const row=(glyph,label,control)=>`<label class="ink-setting-row"><span>${icon(glyph,16)}<span>${label}</span></span>${control}</label>`
export function desktopSettingsHTML(){
 if(!native())return ''
 return `<section class="ink-setting-group" id="ink-desktop-settings">
  <h4>Windows 启动与关闭</h4><div>
   ${row('Laptop','开机后启动<small>登录当前 Windows 账户时启动</small>',
    '<input type="checkbox" role="switch" class="ink-pref-toggle" aria-label="开机后启动" data-desktop="autoStart" disabled>')}
   ${row('Moon','静默启动<small id="desktop-silent-hint">只显示托盘图标，单击打开窗口</small>',
    '<select aria-label="静默启动" data-desktop="silent" disabled><option value="off">关闭</option><option value="login">仅开机启动时</option><option value="always">每次启动时</option></select>')}
   ${row('PanelTop','点击窗口 <span class="ink-close-key" aria-label="关闭">'+icon('X',13)+'</span> 时<small>可在托盘图标的右键菜单中退出</small>',
    '<select aria-label="点击窗口关闭按钮时" data-desktop="close" disabled><option value="exit">直接退出程序</option><option value="tray">最小化到系统托盘</option><option value="ask">每次询问</option></select>')}
  </div>
  <p id="desktop-status" class="ink-pref-explain" role="status" aria-live="polite">正在读取本机设置…</p>
  <button type="button" class="neutral" data-desktop-repair hidden>改为启动当前程序</button>
  <button type="button" class="neutral" data-desktop-retry hidden>重新读取</button>
 </section>`
}

let refreshTraySettings
if(native())globalThis.addEventListener('ink-desktop-tray-state',()=>refreshTraySettings?.())

export function bindDesktopSettings(root){
 const panel=$('#ink-desktop-settings',root)
 if(!panel||!native())return
 const status=$('#desktop-status',panel),repair=$('[data-desktop-repair]',panel),retry=$('[data-desktop-retry]',panel)
 const auto=$('[data-desktop=autoStart]',panel),silent=$('[data-desktop=silent]',panel),close=$('[data-desktop=close]',panel)
 const fields=$$('[data-desktop]',panel)
 let busy=false,last=null,refreshQueued=false
 const message=text=>{status.textContent=text;status.hidden=!text}
 function show(s,problem=''){
  if(!s||typeof s.autoStart!=='boolean'||!['off','login','always'].includes(s.silent)||!['exit','tray','ask'].includes(s.close)){
   throw Error('无法确认桌面设置的当前值')
  }
  last=s
  auto.checked=s.autoStart
  auto.disabled=!!s.startupError&&!s.autoStart
  silent.value=s.silent
  close.value=s.close
  silent.disabled=close.disabled=false
  for(const field of [silent,close]){
   for(const opt of field.options)opt.disabled=s.trayAvailable===false&&!['off','exit'].includes(opt.value)
  }
  $('#desktop-silent-hint',panel).textContent=s.silent==='login'&&!s.autoStart?'需先开启「开机后启动」才会生效':'只显示托盘图标，单击打开窗口'
  repair.hidden=!s.moved
  repair.disabled=false
  retry.hidden=true
  message([problem,s.tip,s.startupError,s.moved?'开机启动项仍指向旧位置。':'',s.trayAvailable===false?'系统托盘暂不可用，窗口不会自动隐藏。可选择「直接退出程序」。':''].filter(Boolean).join(' '))
 }
 async function sync(key,value){
  if(busy||!panel.isConnected)return
  busy=true
  const active=document.activeElement
  panel.setAttribute('aria-busy','true')
  for(const el of [...fields,repair,retry])el.disabled=true
  try{
   const result=key?await globalThis.inkDesktopSet(key,value):await globalThis.inkDesktopState()
   if(key&&result?.[key]!== (key==='autoStart'?value==='on':value))throw Error('未能核实桌面选项，请重试')
   if(panel.isConnected)show(result)
  }catch(error){
   if(!panel.isConnected)return
   const why=String(error?.message||error||'无法读取桌面设置')
   // A failed write must not leave an optimistic checkbox on screen.
   try{
    if(!key)throw error
    const current=await globalThis.inkDesktopState()
    if(panel.isConnected)show(current,why)
   }catch{
    if(last)show(last,why)
    else message(why)
    for(const el of [...fields,repair])el.disabled=true
    retry.hidden=false
   }
  }finally{
   busy=false
   panel.removeAttribute('aria-busy')
   retry.disabled=false
   if(panel.isConnected&&fields.includes(active)&&document.activeElement===document.body)active.focus({preventScroll:true})
   if(refreshQueued){
    refreshQueued=false
    void sync()
   }
  }
 }
 for(const el of fields)el.onchange=()=>sync(el.dataset.desktop,el===auto?(el.checked?'on':'off'):el.value)
 repair.onclick=()=>sync('autoStart','on')
 retry.onclick=()=>sync()
 refreshTraySettings=()=>{
  if(!panel.isConnected)return
  if(busy)refreshQueued=true
  else void sync()
 }
 sync()
}

// Called only when the native shell commits to quitting, not when hiding.
// The native side blocks further
// keyboard/mouse edits until the queue finishes or the user cancels quitting.
// Do not submit an empty save here: it could hide an earlier failed write.
let starting=true
export function desktopReady(){starting=false}
async function nativeArchivePending(){
 const archive=globalThis.inkVaultArchive
 if(typeof archive!=='function')return false
 let timer
 try{
  const status=await Promise.race([archive({action:'status'}),new Promise(ok=>{timer=setTimeout(ok,400)})])
  // A rejected/timed-out check is not proof that a write has safely finished.
  return status?.busy!==false
 }catch{return true}
 finally{clearTimeout(timer)}
}
if(typeof globalThis.inkDesktopExitReady==='function'){
 globalThis.addEventListener('ink-desktop-exit',async({detail:id})=>{
  if(!Number.isInteger(id)||id<=0||id>0xffffffff||desktopExitPending())return
  const deadline=performance.now()+9000
  setDesktopExitPending(true)
  try{
   if(!starting&&!hasSaveError())void flushSaves()
   let saved=false
   while(!hasSaveError()&&performance.now()<deadline){
    if(!starting&&!pending()&&!desktopBusy()&&!desktopWorkPending()&&!await nativeArchivePending()){
     // A clipboard or backup callback may complete and schedule a write
     // while the native archive status is in flight.
     if(!pending()&&!desktopBusy()&&!desktopWorkPending()&&!hasSaveError()){
      saved=true
      break
     }
    }
    await new Promise(resolve=>setTimeout(resolve,60))
   }
   try{await globalThis.inkDesktopExitReady(id,saved)}catch{/* Native timeout prompts before any forced exit. */}
  }finally{setDesktopExitPending(false)}
 })
}
