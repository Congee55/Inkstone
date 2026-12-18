import {$,closePop,icon} from './ui.js'

// The native caption remains the fallback until both the renderer and the
// Windows host agree to use the integrated frame.
const darkScheme=matchMedia('(prefers-color-scheme: dark)')
let mode='', lastCaption=''
export function applyDesktopTheme(theme){
 mode=theme
 const set=globalThis.inkDesktopTheme
 if(typeof set!=='function')return
 const dark=mode==='dark'||mode==='system'&&darkScheme.matches
 const vars=getComputedStyle(document.documentElement)
 const background=vars.getPropertyValue('--tabs').trim()
 const text=vars.getPropertyValue('--title').trim()
 const key=[dark,background,text].join('|')
 if(lastCaption===key)return
 lastCaption=key
 const failed=()=>{if(lastCaption===key)lastCaption=''}
 try{Promise.resolve(set(dark,background,text)).catch(failed)}catch{failed()}
}
darkScheme.addEventListener('change',()=>{if(mode==='system')applyDesktopTheme(mode)})

const validId=id=>Number.isInteger(id)&&id>0&&id<=0xffffffff
let active
function dismiss(state,choice){
 if(active!==state)return
 active=undefined
 state.dialog.close()
 state.dialog.remove()
 if(choice)Promise.resolve(globalThis.inkDesktopCloseChoice(state.id,choice)).catch(()=>{})
}
function describe(kind,canHide){
 if(kind==='unsaved')return {
  title:'保存尚未完成', glyph:'CircleAlert', warn:true,
  description:'还不能确认保存、备份或导入已完成。强制退出可能中断操作，或丢失未写入的内容。',
  buttons:[['force','强制退出','danger'],['cancel','继续等待','primary']]
 }
 if(kind==='unavailable')return {
  title:'系统托盘暂不可用', glyph:'Info',
  description:'当前窗口已保留。你可以继续使用砚记，也可以在保存完成后退出。',
  buttons:[['exit','保存并退出','neutral'],['cancel','保留窗口','primary']]
 }
 return {
  title:'关闭砚记', glyph:'Minimize2',
  description:canHide?'隐藏窗口后，砚记将继续运行。随时可以单击系统托盘图标重新打开。':
   'Windows 尚未确认系统托盘可用。你可以保留窗口，或在保存完成后退出。',
  buttons:[['cancel','取消',canHide?'ghost':'primary'],['exit','保存并退出','neutral'],...(canHide?[['tray','隐藏到托盘','primary']]:[])]
 }
}
if(typeof globalThis.inkDesktopCloseChoice==='function'&&typeof globalThis.inkDesktopCloseShown==='function'){
 globalThis.addEventListener('ink-desktop-close',({detail})=>{
  const {id,kind,canHide}=detail||{}
  if(!validId(id)||!['ask','unavailable','unsaved'].includes(kind)||active?.id===id)return
  if(active)dismiss(active)
  closePop()
  const design=describe(kind,canHide===true)
  const dialog=document.createElement('dialog')
  dialog.id='ink-desktop-close'
  dialog.className='ink-desktop-close'
  dialog.setAttribute('aria-labelledby','ink-desktop-close-title')
  dialog.setAttribute('aria-describedby','ink-desktop-close-detail')
  dialog.innerHTML=`<div class="ink-desktop-close-body">
   <div class="ink-desktop-close-mark${design.warn?' warning':''}">${icon(design.glyph,21)}</div>
   <div><h2 id="ink-desktop-close-title">${design.title}</h2><p id="ink-desktop-close-detail">${design.description}</p></div>
   <button type="button" class="icon-btn ink-desktop-close-dismiss" aria-label="取消" title="取消">${icon('X',16)}</button>
   </div><footer>${design.buttons.map(([action,text,cls])=>`<button type="button" class="${cls}" data-close-choice="${action}"${action==='cancel'?' autofocus':''}>${text}</button>`).join('')}</footer>`
  document.body.append(dialog)
  const state={id,dialog}
  active=state
  $('.ink-desktop-close-dismiss',dialog).onclick=()=>dismiss(state,'cancel')
  dialog.querySelectorAll('button[data-close-choice]').forEach(button=>{
   button.onclick=()=>dismiss(state,button.dataset.closeChoice)
  })
  dialog.addEventListener('keydown',e=>e.stopPropagation())
  dialog.addEventListener('cancel',e=>{e.preventDefault();dismiss(state,'cancel')})
  dialog.addEventListener('close',()=>dismiss(state,'cancel'))
  try{
   dialog.showModal()
   $('[autofocus]',dialog).focus({preventScroll:true})
   Promise.resolve(globalThis.inkDesktopCloseShown(id)).catch(()=>dismiss(state))
  }catch{dismiss(state)} // The native host applies its safe fallback on timeout.
 })
 globalThis.addEventListener('ink-desktop-close-clear',({detail:id})=>{
  if(active?.id===id)dismiss(active)
 })
}

export function setupDesktopFrame(){
 const ready=globalThis.inkWindowFrameReady,action=globalThis.inkWindowFrameAction
 if(typeof ready!=='function'||typeof action!=='function')return
 const wrap=$('#window-caption'),line=$('#tabs-line'),toggle=$('[data-window=maximize]',wrap)
 document.body.append(wrap)
 const act=name=>{try{Promise.resolve(action(name)).catch(()=>{})}catch{}}
 globalThis.addEventListener('ink-window-frame',({detail})=>{
  const enabled=detail?.integrated===true,maximized=detail?.maximized===true
  wrap.hidden=!enabled
  document.documentElement.classList.toggle('ink-integrated-frame',enabled)
  const title=maximized?'还原窗口':'最大化'
  toggle.title=title;toggle.setAttribute('aria-label',title)
  toggle.innerHTML=icon(maximized?'Copy':'Square',maximized?12:13)
 })
 wrap.addEventListener('click',e=>{
  const button=e.target.closest('[data-window]')
  if(button)act(button.dataset.window)
 })
 const dragTarget=target=>target===line||target?.id==='caption-drag'||target?.id==='tabs'
 let down
 line.addEventListener('pointerdown',e=>{
  if(!wrap.hidden&&e.button===0&&dragTarget(e.target))down={id:e.pointerId,x:e.clientX,y:e.clientY}
 })
 window.addEventListener('pointermove',e=>{
  if(down?.id!==e.pointerId)return
  if(!(e.buttons&1)){down=null;return}
  if(Math.hypot(e.clientX-down.x,e.clientY-down.y)>=4){down=null;act('drag')}
 })
 for(const type of ['pointerup','pointercancel','blur'])window.addEventListener(type,()=>{down=null})
 line.addEventListener('dblclick',e=>{
  if(!wrap.hidden&&dragTarget(e.target)){e.preventDefault();act('maximize')}
 })
 try{Promise.resolve(ready()).catch(()=>{})}catch{}
}
