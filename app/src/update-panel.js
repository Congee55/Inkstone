import {channelHTML,bindChannel,openUpdateLink} from './update-channel.js'
import {version} from '../package.json'
import {$,esc,icon} from './ui.js'
import portrait from './about-avatar.js'
import {showAboutWish} from './about-wish.js'

// GitHub mark from Primer Octicons (MIT; see THIRD-PARTY-NOTICES.txt).
const github='<svg xmlns="http://www.w3.org/2000/svg" width="21" height="21" fill="currentColor" aria-hidden="true" focusable="false" viewBox="0 0 16 16"><path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656"/></svg>'
const mail='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></svg>'
const heart='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z"/></svg>'
const donationImage=__INKSTONE_DONATION_IMAGE__
const scene='<svg viewBox="0 0 470 145" preserveAspectRatio="xMaxYMid slice"><path fill="currentColor" opacity=".14" d="M0 145V124l57-13 56-26 34 13 56-36 33 13 62-45 31 15 45 33 35-13 61 36v44Z"/><path fill="currentColor" opacity=".10" d="M0 145v-7l59-12 50 4 63-18 48 10 71-30 57 19 64-25 58 13v46Z"/><path d="M307 67q40 14 73-9c17-14-7-25-11-8-4 16 34 11 57-13" fill="none" stroke="currentColor" stroke-dasharray="3 4" opacity=".5"/><path d="m407 36 46-20-17 33-9-9-7 6 2-10Z" fill="currentColor" opacity=".53"/></svg>'
const channel={installed:'Windows x64 · 安装版',portable:'Windows x64 · 便携版',unknown:'Windows x64 · 安装类型未确认',browser:'离线浏览器版'}

export function updatePanelHTML(){
 const logo=$('#inkstone-brand-icon').href
 return '<section id="ink-update">'+
  '<div class="about-hero"><div class="about-scene" aria-hidden="true">'+scene+'</div><div class="update-head"><img class="update-mark" alt="" width="56" height="56" src="'+esc(logo)+'">'+
  '<div><strong class="ink-about">砚记 Inkstone</strong> <span class="about-version">v'+esc(version)+'</span><small id="update-edition">正在识别版本…</small><p>每一篇笔记，都留在你自己的硬盘里。</p></div></div></div>'+
  channelHTML()+
  '<div class="about-links"><div class="about-link about-author">'+
  '<button type="button" id="update-author" aria-label="查看作者祝福"><img alt="" width="38" height="38" src="'+portrait+'"></button>'+
  '<span><strong>Congee55</strong><small>砚记作者</small></span>'+
  (donationImage?'<button type="button" class="about-pill about-support" id="update-donate">'+heart+'捐赠</button>':'')+'</div>'+
  '<button type="button" class="about-link" id="update-project">'+github+'<span><strong>GitHub 项目仓库</strong><small>查看源码与版本发布</small></span><span class="about-pill about-visit" aria-hidden="true">访问 '+icon('ArrowUpRight',14)+'</span></button></div>'+
  '<div class="about-footer"><button type="button" id="update-feedback">'+mail+'意见反馈</button>'+
  '</div>'+
  '<p id="update-link-error" role="status" hidden></p></section>'
}

export async function bindUpdatePanel(root){
 const panel=$('#ink-update',root),field=id=>$('#update-'+id,panel)
 for(const action of ['project','feedback']){
  field(action).onclick=e=>{if(e.isTrusted)void openUpdateLink('github-'+action,'',panel)}
 }
 const donate=field('donate')
 if(donate&&donationImage)donate.onclick=e=>{
  if(!e.isTrusted)return
  const modal=document.createElement('dialog')
  modal.className='ink-about-donate'
  modal.setAttribute('aria-label','捐赠')
  modal.innerHTML='<button type="button" class="about-donate-close" aria-label="关闭捐赠" autofocus>'+icon('X',18)+'</button>'+
   '<img src="'+donationImage+'" alt="砚记作者提供的收款二维码" width="1086" height="1448">'
  modal.querySelector('button').onclick=()=>modal.close()
  modal.addEventListener('close',()=>{
   modal.remove()
   if(donate.isConnected)donate.focus({preventScroll:true})
  },{once:true})
  document.body.append(modal)
  try{modal.showModal()}catch{modal.remove()}
 }
 const author=field('author')
 author.ondblclick=e=>{if(e.isTrusted&&e.button===0)showAboutWish(author)}
 author.onclick=e=>{if(e.isTrusted&&e.detail===0)showAboutWish(author)}
 const host=globalThis.inkDesktopUpdateEdition
 let edition=typeof globalThis.inkDesktopState==='function'?'unknown':'browser'
 if(typeof host==='function'){
  edition='unknown'
  try{
   const kind=await host()
   if(kind==='installed'||kind==='portable')edition=kind
  }catch{/* An unreadable registration must not look like a fresh portable app. */}
 }
 if(!panel.isConnected)return
 field('edition').textContent=channel[edition]
 bindChannel(panel,edition)
}
