import {networkSettingsHTML,bindNetworkSettings} from './network-settings.js'
import {updatePanelHTML,bindUpdatePanel} from './update-panel.js'
import {headingPrefs} from './heading-folds.js'
import {bindBackupPanel} from './backup-panel.js'
import { $, $$, esc, icon, modal, toast } from './ui.js'
import { desktopSettingsHTML, bindDesktopSettings } from './desktop-settings.js'
import { providerHTML,bindProvider } from './ai-provider.js'
import { renderAgentSettings, agentPrefs } from './ai-agent-settings.js'
import { isDesktopVault, vaultInfo, chooseVaultFolder, moveVault } from './vault-desktop.js'
import { bindLocationActions, locationEntry, loadAppFileLocations } from './file-locations.js'
import { fontNames, validFontName, typographySettings, sliderRanges, sliderChoices, applySliderPreview, tabLayouts, accentNames } from './notebook-prefs.js'

const categories=[
 ['general','常规','SlidersHorizontal','开机后启动 静默启动 系统托盘 退出 关闭 Windows 打开 最近 星标 阅读模式 拼写 字数 反向链接'],
 ['appearance','外观','Sun','主题 浅色 深色 自定义 明暗 强调色 颜色 透明度 标签页 布局 单排 滚动 多排 标题宽度 成列'],
 ['editor','编辑器','Pencil','笔记字体 中文字体 英文字体 西文字体 代码字体 自定义字体 等宽 字号 行距 行高 排版 宽度 字间距 对齐 段落 首行缩进 选区 工具栏 段落样式 引用 标题样式 下划线 大纲与折叠 文档大纲 标题 层级 标题折叠 展开 目录'],
 ['files','数据与存储','DatabaseBackup','文件与附件 储存 存储 保存 目录 日志 路径 附件 下载 OpenCode 备份与交换 导出与备份 markdown json zip yaml 自动 定期 备份 历史 恢复 导入 副本'],
 ['sync','同步与备份','RefreshCcw','WebDAV S3 R2 对象存储 定期 自动 版本历史 设备 GitHub'],
 ['share-entry','公开分享','Globe','公开链接 分享服务'],
 ['network','网络与代理','Globe','HTTP SOCKS5 Windows 直连 PAC Clash Verge v2rayN Mihomo IP 端口 绕过 连接超时 网络诊断'],
 ['ai','AI 与智能体','Sparkles','助手 接口 模型 API 密钥 测试连接 OpenCode MCP Agent 工具 权限 规划 知识库 日志 撤销'],
 ['about','关于与更新','HelpCircle','关于 版本 更新 升级 软件 安装 便携 GitHub 反馈'],
]
const plain=(name)=>'<button class="neutral" type="button" data-setting-action="'+name+'">'
let last='appearance',lastAI='ai',lookups=0

function opts(key,values,settings){
 return '<select data-setting="'+key+'">'+values.map(([id,t])=>`<option value="${esc(id)}" ${settings[key]==id?'selected':''}>${esc(t)}</option>`).join('')+'</select>'
}
const symbols={firstLineIndent:'ArrowRight',accentColor:'Palette',settingsTransparency:'SwatchBook',tabLayout:'NotebookTabs',theme:'Sun',zhFont:'BookOpen',enFont:'Type',codeFont:'Code',size:'AArrowUp',width:'Columns3',line:'Rows3',paragraphGap:'BetweenHorizontalStart',letterSpacing:'MoveRight',bodyAlign:'AlignLeft',startup:'NotebookPen',startReading:'BookOpen',spellcheck:'BadgeCheck',backlinks:'Waypoints',wordCount:'Hash',headingStyle:'Heading1',quoteStyle:'Quote',underlineStyle:'Underline',outlineDepth:'ListTree',headingFolding:'SquareChevronDown',headingFoldDepth:'ChevronsDownUp'}
function val(key,label,input){return `<label class="ink-setting-row"><span>${icon(symbols[key],16)}<span>${label}</span></span>${input}</label>`}
const group=(label,html)=>`<section class="ink-setting-group"><h4>${label}</h4><div>${html}</div></section>`
const toggle=(key,label,on)=>val(key,label,`<input class="ink-pref-toggle" type="checkbox" role="switch" data-setting="${key}" ${on?'checked':''}>`)
function fontField(key,label,s){
 const options=fontNames[key],value=s[key],custom=!!value&&!options.some(([id])=>id===value)
 const automatic=key==='codeFont'?'默认等宽':s.font==='serif'?'默认 · 宋体':s.font==='mono'?'默认 · 等宽':'系统默认'
 const picker=opts(key,[['',automatic],...options,['custom','自定义…']],{[key]:custom?'custom':value})
 return '<div class="ink-font-choice">'+val(key,label,picker)+`<div class="ink-pref-custom" data-family-field="${key}" ${custom?'':'hidden'}><input aria-label="自定义${label}" data-local-font="${key}" placeholder="已安装的字体名称" spellcheck="false" maxlength="80" value="${esc(custom?value:'')}"><small>仅使用本机已安装的字体。</small></div></div>`
}
// The old routes remain valid for menu commands, backup shortcuts, and the
// document outline. Only the parent categories appear in the navigation.
const pages={
 editor:[['editor','文字排版'],['style','段落样式'],['outline','大纲与折叠']],
 files:[['files','文件与附件'],['export','导入与导出'],['legacy-import','旧版数据迁移']]
}
const parentPage=id=>({style:'editor',outline:'editor',export:'files','legacy-import':'files','local-versions':'sync',agent:'ai'})[id]||id
const matchingPage=(category,filter)=>{
 if(!filter)return category
 const aliases=category==='editor'?[['style','段落样式 引用 标题样式 下划线'],['outline','大纲与折叠 文档大纲 标题层级 标题折叠 展开 目录']]:
  category==='files'?[['export','备份与交换 导出与备份 markdown json zip yaml 自动 定期 备份 历史 恢复 导入 副本']]:[]
 return aliases.find(([,tags])=>tags.includes(filter))?.[0]||category
}
const typographyDefaults={font:'sans',zhFont:'',enFont:'',codeFont:'',size:16,line:1.75,width:840,paragraphGap:'default',letterSpacing:0,firstLineIndent:0,
 bodyAlign:'left',headingStyle:'default',quoteStyle:'default',underlineStyle:'default'}
const compositePreview=`<div class="ink-pref-sample"><h4>实时预览</h4><div class="ink-settings-preview ink-style-preview">
 <h2>标题示例 · 记录晨光</h2>
 <p>天刚亮，窗边的书页有了温度。Morning light.　<code>note.save()</code></p><p>把今天的第一个想法写下来。</p>
 <blockquote>在平常的事物里发现新意。</blockquote>
 <u>用下划线标注重点</u>
</div></div>`
const resetCard=()=>group('重置','<div class="ink-pref-resets">'+plain('typography-reset')+'恢复默认排版</button>'+plain('toolbar-reset')+'恢复默认工具栏</button></div>')
function radioGroup(key,label,values,selected){
 const isColor=key==='accentColor'
 const items=values.map(([id,text])=>`<label ${isColor?'title="'+text+'"':''}><input type="radio" name="ink-pref-${key}" data-setting="${key}" value="${id}" aria-label="${text}" ${selected===id?'checked':''}>
   <span ${isColor?'data-swatch="'+id+'"':''}>${isColor?icon('Check',14):text}</span></label>`).join('')
 return `<div class="ink-setting-row ink-choice-row"><span>${icon(symbols[key],16)}<span>${label}</span></span>
  <div role="radiogroup" aria-label="${label}" class="${isColor?'ink-pref-colors':'ink-pref-themes'}">${items}</div></div>`
}
function displayRange(key,value){
 if(value==='default')return '随字号'
 if(key==='letterSpacing'&&value===0)return '默认'
 if(key==='width'&&value===2000)return '铺满'
 if(key==='firstLineIndent')return value+' 字'
 if(key==='line')return value+' 倍'
 if(key==='settingsTransparency')return value+'%'
 return value+' px'
}
function slider(key,label,s){
 const [min,max,step]=sliderRanges[key]
 const value=sliderChoices(key).includes(s[key])?s[key]:(typographyDefaults[key]??0)
 const raw=value==='default'?-1:value,shown=displayRange(key,value)
 const control=`<span class="ink-range-control"><input data-setting="${key}" type="range" min="${min}" max="${max}" step="${step}"
  value="${raw}" aria-label="${label}" aria-valuetext="${shown}" style="--fill:${(raw-min)*100/(max-min)}%">
  <output id="setting-${key}">${shown}</output></span>`
 return val(key,label,control)
}
function bindRange(el,ctx){
 const key=el.dataset.setting
 const read=()=>key==='paragraphGap'&&el.value==='-1'?'default':el.valueAsNumber
 let committed=read()
 el.oninput=()=>{
  const v=read(),shown=displayRange(key,v)
  el.nextElementSibling.value=shown
  el.setAttribute('aria-valuetext',shown)
  el.style.setProperty('--fill',((el.valueAsNumber-Number(el.min))*100/(Number(el.max)-Number(el.min)))+'%')
  applySliderPreview(document.documentElement,key,v)
 }
 // Drag previews are immediate; persist a single change at pointer release.
 // Blur also covers keyboard users who leave the dialog mid-interaction.
 el.onchange=el.onblur=()=>{
  const v=read()
  if(v===committed)return
  committed=v
  ctx.update(key,v)
 }
}
export function openSettings(ctx,wanted){
 let cat=wanted==='agent'?'ai':categories.some(x=>x[0]===parentPage(wanted))?wanted:last,filter=''
 let aiTab=wanted==='agent'?'agent':wanted==='ai'?'ai':lastAI,stopProvider
 const m=modal('设置',`<div class="ink-settings-shell">
   <nav aria-label="设置分类"><input id="settings-search" placeholder="搜索设置…" aria-label="搜索设置"><div id="settings-nav"></div></nav>
   <section id="settings-content"></section></div>`,'ink-settings')
 const inner=()=>$('#settings-content',m)
 function updateNav(){
  const selected=parentPage(cat)
  const hits=categories.filter(x=>!filter||x.join(' ').toLowerCase().includes(filter))
  $('#settings-nav',m).innerHTML=hits.map(([key,label,i])=>`<button class="ink-settings-nav-item${key===selected?' current':''}" aria-current="${key===selected?'page':'false'}" data-settings-cat="${key}">${icon(i,17)}${label}</button>`).join('')
  if(!hits.length)$('#settings-nav',m).textContent='未找到分类'
 }
 $('#settings-search',m).oninput=e=>{filter=e.target.value.toLowerCase().trim();updateNav()}
 m.onclick=e=>{
  const target=e.target.closest('[data-ai-section],[data-settings-cat],[data-settings-page]')
  if(!target)return
  if(target.dataset.aiSection){
   const next=target.dataset.aiSection
   if(next===aiTab)return
   aiTab=lastAI=next;draw()
   inner().querySelector('[aria-selected=true]')?.focus()
  }else{
   const id=target.dataset.settingsPage||target.dataset.settingsCat
   if(id==='agent'){cat='ai';aiTab=lastAI='agent'}
   else if(categories.some(([key])=>key===parentPage(id))){
    cat=target.closest('#settings-nav')?matchingPage(id,filter):id
    if(cat==='ai')aiTab=lastAI
   }else return
   last=cat;updateNav();draw()
   if(target.dataset.settingsPage)inner().querySelector('[data-settings-page][aria-selected=true]')?.focus({preventScroll:true})
  }
 }
 function draw(){
  stopProvider?.();stopProvider=null
  const root=inner()
  const stored=ctx.settings(),s={...stored,...typographySettings(stored)},category=parentPage(cat)
  const heading=categories.find(c=>c[0]===category)[1]
  const tabs=pages[category]
  root.innerHTML='<h3>'+heading+'</h3>'+(tabs?`<div class="ink-setting-pages" role="tablist" aria-label="${heading}分组">${tabs.map(([id,label])=>
   `<button type="button" role="tab" id="prefs-tab-${id}" aria-controls="prefs-panel" data-settings-page="${id}" aria-selected="${cat===id}" tabindex="${cat===id?0:-1}">${label}</button>`).join('')}</div>`:'')
  if(tabs)$('.ink-setting-pages',root).onkeydown=e=>{
   if(!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return
   e.preventDefault()
   const all=$$('[data-settings-page]',root),at=all.indexOf(e.target),n=all.length
   const next=e.key==='Home'?0:e.key==='End'?n-1:(at+(e.key==='ArrowRight'?1:-1)+n)%n
   if(next!==at)all[next].click()
  }
  let html=''
  root.scrollTop=0
  if(cat==='general'){
   html=desktopSettingsHTML()+group('启动时',val('startup','打开笔记',opts('startup',[['last','上次打开的笔记'],['recent','最近编辑的笔记'],['star','最近编辑的星标笔记']],s))+
    toggle('startReading','以阅读模式启动',s.startReading===true))+
    group('编辑与阅读',toggle('spellcheck','拼写检查',s.spellcheck===true)+toggle('wordCount','状态栏显示字数',s.wordCount!==false)+toggle('backlinks','文末显示反向链接',s.backlinks!==false))
  }
  if(cat==='appearance'){
   html=group('界面',
    radioGroup('theme','明暗主题',[['light','浅色'],['dark','深色'],['system','跟随系统']],s.theme||'light')+
    radioGroup('accentColor','主题强调色',Object.entries(accentNames),s.accentColor)+
    slider('settingsTransparency','设置页透明度',s)+
    val('tabLayout','标签页布局',opts('tabLayout',Object.entries(tabLayouts),s)))
  }
  if(cat==='editor'){
   html='<section class="ink-setting-group" aria-label="文字排版"><div class="ink-range-grid">'+
    '<div class="ink-font-grid">'+fontField('zhFont','中文字体',s)+fontField('enFont','英文字体',s)+fontField('codeFont','代码字体',s)+'</div>'+
    slider('size','正文字号',s)+slider('line','行距',s)+slider('paragraphGap','段落间距',s)+
    slider('letterSpacing','字间距',s)+slider('width','正文宽度',s)+slider('firstLineIndent','首行缩进',s)+
    val('bodyAlign','正文对齐',opts('bodyAlign',[['left','左对齐'],['justify','两端对齐'],['center','居中'],['right','右对齐']],s))+'</div></section>'+
    compositePreview+resetCard()
  }
  if(cat==='style'){
   html=group('版式与标记',val('headingStyle','标题样式',opts('headingStyle',[['default','默认'],['accent','主题色'],['line','底部分隔线']],s))+
    val('quoteStyle','引用样式',opts('quoteStyle',[['default','默认'],['plain','简洁边线'],['card','卡片']],s))+
    val('underlineStyle','下划线',opts('underlineStyle',[['default','实线'],['dotted','点线'],['wavy','波浪线']],s)))+
    compositePreview+resetCard()
  }
  if(cat==='outline'){
   const p=headingPrefs(s)
   const levels=Array.from({length:6},(_,i)=>[i+1,i?'标题 1–'+(i+1):'仅标题 1'])
   html=group('文档大纲',val('outlineDepth','显示标题级别',opts('outlineDepth',levels,{outlineDepth:p.outlineDepth})))+
     group('标题区段',toggle('headingFolding','允许折叠标题区段',p.enabled)+
       val('headingFoldDepth','可折叠的标题级别',opts('headingFoldDepth',levels,{headingFoldDepth:p.foldDepth})))+
     '<p class="subtle ink-pref-explain">标题折叠只在本次打开时生效，不影响搜索、导出或正文中的折叠块。</p>'
  }
  if(cat==='files'){
   html=isDesktopVault()?`<div class="ink-vault-card">
     <div class="ink-vault-heading">${icon('HardDrive',18)}<strong>默认保存位置</strong>${plain('vault-choose')}更改目录</button></div>
     <div id="vault-home"></div><div id="vault-move-review"></div>
    </div><div id="vault-paths" aria-live="polite"></div><div id="app-file-paths" aria-live="polite"></div>`:
    '<div class="ink-tip"><strong>浏览器本地存储</strong><p>笔记保存在当前浏览器的本地存储中。导出的文件由浏览器保存至其下载目录或你另存的位置；网页无法读取本机目录。</p><button class="neutral" data-act="backup-menu">JSON 备份与导入</button></div>'
  }
  if(cat==='export'){
   html='<div class="ink-library-json"><strong>整库 JSON</strong><button class="neutral" type="button" data-act="backup-menu">JSON 备份与导入</button></div>'
  }
  if(cat==='share-entry'){html='<div class="ink-setting-group"><h4>公开链接</h4><p>只分享你选择的笔记。同步凭据和备份不会公开。</p><button class="neutral" type="button" data-public-share-settings>管理当前笔记的公开链接</button></div>'}
  if(cat==='legacy-import'||cat==='local-versions'){html=(cat==='local-versions'?'<button type="button" class="neutral" data-settings-page="sync">返回同步与备份</button>':'')+'<div id="sync-settings-panel"></div>'}
  if(cat==='sync'){
   html='<div id="sync-settings-panel"></div>'
  }
  if(cat==='ai'){
   lastAI=aiTab
   html=`<div class="ink-ai-tabs" role="tablist" aria-label="AI 设置">
    ${[['ai','模型服务','Sparkles'],['agent','智能体','ShieldCheck']].map(([id,name,glyph])=>
      `<button type="button" role="tab" id="ink-ai-${id}-tab" aria-controls="ink-ai-pane" data-ai-section="${id}" aria-selected="${id===aiTab}" tabindex="${id===aiTab?0:-1}">${icon(glyph,16)}${name}</button>`).join('')}
    </div><div id="ink-ai-pane" role="tabpanel" aria-labelledby="ink-ai-${aiTab}-tab">${aiTab==='ai'?providerHTML():''}</div>`
  }
  if(cat==='network')html=networkSettingsHTML()
  if(cat==='about')html=updatePanelHTML()
  root.insertAdjacentHTML('beforeend',tabs?`<div id="prefs-panel" role="tabpanel" aria-labelledby="prefs-tab-${cat}">${html}</div>`:html)
  if(cat==='about')void bindUpdatePanel(root)
  if(cat==='general')bindDesktopSettings(root)
  if(cat==='network')stopProvider=bindNetworkSettings(root)
  if(cat==='export')bindBackupPanel($('#prefs-panel',root),ctx.archive)
  const foldDepth=$('[data-setting=headingFoldDepth]',root)
  const foldEnabled=$('[data-setting=headingFolding]',root)
  if(foldDepth)foldDepth.disabled=!foldEnabled.checked
  $$('input[type=range][data-setting]',root).forEach(el=>bindRange(el,ctx))
  $$('[data-setting]:not([type=range])',root).forEach(el=>el.oninput=()=>{
   const k=el.dataset.setting
   if(Object.hasOwn(fontNames,k)){
    const field=$('[data-family-field='+k+']',root)
    field.hidden=el.value!=='custom'
    if(!field.hidden){
     const input=$('input',field)
     input.focus()
     if(validFontName(input.value.trim()))ctx.update(k,input.value.trim())
     return
    }
   }
   const numeric=['outlineDepth','headingFoldDepth'].includes(k)
   const value=el.type==='checkbox'?el.checked:numeric?Number(el.value):el.value
   ctx.update(k,value)
   if(k==='headingFolding')foldDepth.disabled=!value
  })
  $$('[data-local-font]',root).forEach(el=>el.oninput=()=>{
   const name=el.value.trim(),ok=!name||validFontName(name)
   el.setAttribute('aria-invalid',String(!ok))
   el.nextElementSibling.textContent=ok?'仅使用本机已安装的字体。':'仅可输入字体名称，不能使用路径或网址。'
   if(ok)ctx.update(el.dataset.localFont,name)
  })
  const action=(key,cb)=>{const b=$('[data-setting-action='+key+']',root);if(b)b.onclick=cb}
  action('typography-reset',()=>{
   ctx.updateBatch({...typographyDefaults})
   const scroll=root.scrollTop
   draw();root.scrollTop=scroll
   $('[data-setting-action=typography-reset]',root)?.focus({preventScroll:true})
   toast('已恢复默认排版')
  })
  action('toolbar-reset',()=>{ctx.resetToolbar();toast('已恢复默认工具栏')})
  if(cat==='sync'||cat==='legacy-import'||cat==='local-versions')ctx.sync($('#sync-settings-panel',root),cat==='legacy-import'?'gitee':cat==='local-versions'?'git':'')
  if(cat==='share-entry')root.querySelector('[data-public-share-settings]').onclick=e=>{if(e.isTrusted)ctx.publicShare?.()}
  if(cat==='ai'){
   const pane=$('#ink-ai-pane',root)
   if(aiTab==='ai')stopProvider=bindProvider(pane,ctx)
   else renderAgentSettings(pane,ctx)
   $('.ink-ai-tabs',root).onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
    e.preventDefault()
    const next=e.key==='Home'?'ai':e.key==='End'?'agent':aiTab==='ai'?'agent':'ai'
    const button=$('[data-ai-section='+next+']',root)
    if(next!==aiTab)button.click()
    else button.focus()
   }
  }
  action('vault-choose',async()=>{
   try{
    const path=await chooseVaultFolder()
    const review=$('#vault-move-review',root)
    if(!path||!review)return
    review.innerHTML=`<div class="ink-tip"><strong>确认更改保存位置</strong><p class="wrappable">${esc(path)}</p><p>请选择空文件夹。复制并校验全部笔记和附件后才会切换，旧目录保留。</p><button id="confirm-vault-move" class="primary">复制并切换</button> <button id="cancel-vault-move" class="neutral">取消</button></div>`
    $('#cancel-vault-move',review).onclick=()=>review.replaceChildren()
    $('#confirm-vault-move',review).onclick=async e=>{
     const b=e.target;b.disabled=true;$('#cancel-vault-move',review).disabled=true
     try{if(!await ctx.flush())throw Error('有笔记尚未保存，未更改目录');await moveVault(path);toast('已切换保存目录，旧目录仍保留');if(m.classList.contains('ink-settings')&&cat==='files')draw()}
     catch(err){toast(err.message||'未切换保存目录',true);b.disabled=false;const cancel=$('#cancel-vault-move',review);if(cancel)cancel.disabled=false}
    }
   }catch(e){toast(e.message,true)}
  })
  if(cat==='files'&&typeof window.inkVaultRebuildSearch==='function'){
   const panel=document.createElement('div')
   panel.className='ink-vault-card'
   panel.innerHTML='<strong>笔记检索</strong><p class="subtle">索引是可重建的数据，不是笔记原件。重建期间仍可搜索和编辑。</p><button type="button" class="neutral">重建检索索引</button><p role="status"></p>'
   const button=$('button',panel),status=$('[role=status]',panel)
   button.onclick=async()=>{
    button.disabled=true;status.textContent='正在重建…'
    try{await window.inkVaultRebuildSearch();status.textContent='索引已重建'}
    catch{status.textContent='索引暂不可重建。原笔记未改变。'}
    finally{button.disabled=false}
   }
   $('#prefs-panel',root).append(panel)
  }
  if(cat==='files'&&isDesktopVault()){
   const token=++lookups, target=$('#vault-paths',root)
   target.textContent='正在查找当前保存路径…'
   loadAppFileLocations($('#app-file-paths',root),{group,vaultId:ctx.vaultId?.(),agentPath:agentPrefs(ctx).path})
   Promise.resolve(vaultInfo(ctx.currentId())).then(info=>{
    if(token!==lookups||!target.isConnected)return
    const assets=info.attachments||[]
    $('#vault-home',root).innerHTML=locationEntry('保存目录',info.root,'root')
    target.innerHTML=group('笔记库目录',locationEntry('笔记目录',info.notesPath,'notes','Notebook')+locationEntry('附件目录',info.attachmentsPath,'attachments','Paperclip'))+
     group('当前笔记',locationEntry('笔记文件',info.notePath)+
      (assets.length?`<details class="ink-location-assets"><summary>附件文件 · ${assets.length}</summary>${assets.map(a=>locationEntry(a.name,a.path,'','Paperclip')).join('')}</details>`:'<p class="ink-empty-path">这篇笔记还没有附件</p>'))
    bindLocationActions(root)
   }).catch(e=>{target.textContent=e.message||'无法读取路径'})
  }
 }
 updateNav();draw()
}
