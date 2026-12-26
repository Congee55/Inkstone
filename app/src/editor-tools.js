import {$,$$,icon,btn,row,pop,closePop,modal,esc,toast} from './ui.js'
import {selectionFormat} from './selection-format.js'
import {setupFormatPainter} from './format-painter.js'
import {HEADINGS,CODE_LANGUAGES,contextualNode,patchNode,imageWidth,validLanguage,validCodeRows} from './editor-nodes.js'
import {openImageCrop} from './image-crop.js'
import {activeFold,selectFold} from './editor.js'
import {setupEditorContext,copyEditorSelection,pasteEditorClipboard} from './editor-context.js'
import {tableMenuHTML,tableBranchHTML,insertTableWithHeaders,runTableAction} from './table-actions.js'

export {HEADINGS}
const tools=Object.freeze([
  ['undo','撤销 (Ctrl + Z)','Undo2'],['redo','重做 (Ctrl + Y)','Redo2'],
  ['formatPainter','格式刷 (Ctrl + Alt + P)','PaintRoller'],['style','段落样式','Type'],
  ['font','字号','Type'],['bold','加粗 (Ctrl + B)','Bold'],['italic','斜体 (Ctrl + I)','Italic'],
  ['underline','下划线 (Ctrl + U)','Underline'],['strike','删除线','Strikethrough'],
  ['superscript','上标','Superscript'],['subscript','下标','Subscript'],
  ['color','文字颜色','Baseline'],['background','文字背景色','Highlighter'],['clear','清除文字格式','Eraser'],
  ['bulletList','无序列表','List'],['orderedList','有序列表','ListOrdered'],['taskList','任务清单','ListChecks'],
  ['blockquote','引用块','Quote'],['codeBlock','代码块 (Ctrl + Alt + C)','SquareCode'],
  ['fold','折叠块 (Ctrl + Alt + F)','SquareChevronDown'],
  ['link','双向链接或网址 (Ctrl + L)','Link2'],['image','插入本地图片','Image'],
  ['attachment','插入文件附件','Paperclip'],['table','插入 / 编辑表格','Table2'],['rule','分割线','Minus'],['insert','更多插入工具','CirclePlus']
])
// First to move into More when space runs out. This set never enters
// toolbarMore/toolbarHidden, so reopening the side panel is lossless.
const overflowOrder=['subscript','superscript','clear','rule','strike','orderedList','codeBlock','blockquote',
 'taskList','bulletList','background','attachment','link','image','fold','formatPainter','table','underline','italic','color',
 'font','redo','bold','style','undo']
const separators=new Set(['style','bold','bulletList','blockquote','link','insert'])
const defaultOrder=tools.map(([key])=>key)
const byKey=new Map(tools.map(tuple=>[tuple[0],tuple]))
const toolOrder=values=>{
  if(!Array.isArray(values))return defaultOrder.slice()
  const order=[...new Set(values.filter(k=>byKey.has(k)))]
  // Keep the old custom order while introducing new tools beside their peers.
  for(const [key,after] of [['formatPainter','redo'],['superscript','strike'],['subscript','superscript'],['rule','table']]){
    if(!order.includes(key)&&order.includes(after))order.splice(order.indexOf(after)+1,0,key)
  }
  return [...new Set([...order,...defaultOrder])]
}
const scriptNames=['superscript','subscript']
function activeScript(ed){
  const active=ed?scriptNames.filter(name=>selectionFormat(ed.state).active[name]):[]
  // A range spanning both scripts is mixed, not two pressed buttons.
  return active.length===1?active[0]:null
}

function tool([key,label,name]){
  const data='data-tool="'+key+'"'
  if(key==='style')return `<button type="button" data-act="style" ${data} aria-label="段落样式" title="段落样式" class="style-button"><span>正文</span>${icon('ChevronDown',14)}</button>`
  if(key==='font')return `<div class="size-input" ${data}><input id="font-size" type="number" min="8" max="96" step="1" value="17" aria-label="字号（像素）" title="字号 8–96 px，输入后按回车">${btn('sizes','常用字号','ChevronDown','',12)}</div>`
  if(key==='color'||key==='background'){
    const inner=icon(name)
    return `<button type="button" class="icon-btn color-btn" data-act="${key}" ${data} title="${label}" aria-label="${label}">${inner}<b></b></button>`
  }
  if(key==='formatPainter')return btn(key,label,name,data+' aria-pressed="false" aria-keyshortcuts="Control+Alt+P"')
  if(key==='insert')return btn(key,label,name,data+' aria-controls="popup" aria-expanded="false" aria-haspopup="true"')
  if(key==='fold'||scriptNames.includes(key))return btn(key,label,name,data+' aria-pressed="false"')
  return btn(key,label,name,data)
}
export function editorToolbar(){
  return `<div id="toolbar" role="toolbar" aria-label="编辑工具">
    <div class="tools-scroll"><div class="tools">${tools.map(tool).join('')}</div></div>
    <div class="toolbar-order">${btn('toolbar-order','自定义工具栏（显示、隐藏或排序）','SlidersHorizontal','',16)}</div>
  </div>`
}
function styleOptions(){
  return row('paragraph','正文','Text','role="menuitem"')+HEADINGS.map(n=>row('heading','标题 '+n,'Heading'+n,'role="menuitem" data-level="'+n+'"','H'+n)).join('')
}
function editorBranchHTML(ed,action){
  if(action==='style')return styleOptions()
  if(action==='editor-code-height'){
    const code=contextualNode(ed,['codeBlock'])
    if(!code)return ''
    const rows=validCodeRows(code.node.attrs.maxRows)?code.node.attrs.maxRows:0
    return `<div class="pop-title">代码块高度 <output id="code-height-value" for="code-height-rows">${rows?rows+' 行':'不限高'}</output></div>
      <div class="code-height-controls"><input type="range" id="code-height-rows" aria-label="代码块高度（行）" aria-valuetext="${rows?rows+' 行':'不限高'}" min="0" max="35" step="1" value="${rows}">
      <div><small>0 · 不限高</small><small>35 行</small></div>
      <button type="button" class="primary" data-submit-field data-act="editor-code-apply-height">应用</button></div>`
  }
  if(action==='editor-code-language'){
    const code=contextualNode(ed,['codeBlock'])
    if(!code)return ''
    const language=code.node.attrs.language
    const custom=CODE_LANGUAGES.some(([id])=>id===language)?'':language
    return `<div class="pop-title">代码语言</div><div class="language-grid">
      ${CODE_LANGUAGES.map(([id,name])=>`<button type="button" role="menuitemradio" aria-checked="${language===id}" data-act="editor-code-set-language" data-lang="${id||''}">${esc(name)}</button>`).join('')}
      </div><div class="width-controls"><input type="text" id="custom-language" maxlength="32" aria-label="自定义代码语言" placeholder="自定义语言" value="${esc(custom)}"><button type="button" class="primary" data-submit-field data-act="editor-code-set-language">应用</button></div>`
  }
  if(!action.startsWith('editor-image-'))return tableBranchHTML(ed,action)
  const image=contextualNode(ed,['image'])
  if(!image)return ''
  const attrs=image.node.attrs
  if(action==='editor-image-align'){
    return [['left','居左','AlignLeft'],['center','居中','AlignCenter'],['right','居右','AlignRight']].map(([align,label,name])=>{
      const selected=align===(attrs.imageAlign||'center')
      return row('editor-image-set-align',label,name,'role="menuitemradio" aria-checked="'+selected+'" data-align="'+align+'"')
        .replace('</button>',(selected?icon('Check',15):'')+'</button>')
    }).join('')
  }
  if(action==='editor-image-size'){
    const width=attrs.width||Math.round(ed.view.nodeDOM(image.pos)?.getBoundingClientRect().width||300)
    return `<div class="pop-title">图片宽度（像素）</div><div class="width-controls">
      <input id="image-width" aria-label="图片宽度（像素）" type="number" min="24" max="8000" value="${esc(width)}">
      <button type="button" class="primary" data-submit-field data-act="editor-image-apply-width">应用</button></div>
      ${row('editor-image-reset-width','恢复原始显示宽度','RefreshCcw','role="menuitem"')}`
  }
  if(action==='editor-image-alt')return `<div class="pop-title">替代文字</div><div class="width-controls">
    <input type="text" id="image-alt" aria-label="图片说明" maxlength="180" placeholder="说明图片内容" value="${esc(attrs.alt)}">
    <button type="button" class="primary" data-submit-field data-act="editor-image-apply-alt">保存</button></div>`
  return ''
}
function rightMenu(ed,tableOnly=false){
  if(tableOnly)return {kind:'table',html:tableMenuHTML(ed)}
  const current=contextualNode(ed,['image','codeBlock','table','attachment'])
  const kind=current?.node.type.name||'text'
  const selected=!ed.state.selection.empty
  const item=(a,label,i,attrs='',hint='')=>row(a,label,i,'role="menuitem" '+attrs,hint)
  const branch=(a,label,i,hint='')=>item(a,label,i,'aria-label="'+label+'" aria-haspopup="menu" aria-expanded="false"',hint).replace('</button>',icon('ChevronRight',13)+'</button>')
  const clip=item('editor-cut-selection','剪切','Scissors',selected?'':'disabled','Ctrl X')+
    item('editor-copy-selection','复制','Copy',selected?'':'disabled','Ctrl C')+
    item('editor-paste','粘贴','ClipboardPaste','','Ctrl V')+
    item('editor-paste-plain','粘贴为纯文本','ClipboardPaste','','Ctrl Shift V')
  let contents=''
  if(kind==='table'){
    contents=tableMenuHTML(ed)
  }else if(kind==='attachment'){
    contents=item('editor-select-all','全选正文','CheckSquare','','Ctrl A')
  }else if(kind==='image'){
    const width=current.node.attrs.width
    contents=branch('editor-image-size','调整图片宽度','Maximize2',width?width+' px':'')+
      item('editor-image-crop','裁剪图片','Crop')+
      branch('editor-image-align','图片对齐','AlignCenter')+
      branch('editor-image-alt','编辑图片说明','Pencil')
  }else if(kind==='codeBlock'){
    const attrs=current.node.attrs
    const lang=CODE_LANGUAGES.find(([k])=>k===attrs.language)?.[1]||attrs.language||'纯文本'
    contents=branch('editor-code-language','代码语言','SquareCode',lang)+
      branch('editor-code-height','代码块高度','SlidersHorizontal',attrs.maxRows?attrs.maxRows+' 行':'不限高')+
      item('editor-code-wrap',attrs.wrap?'关闭自动换行':'开启自动换行','WrapText')+
      item('editor-code-select','选中全部代码','CheckSquare')
  }else{
    contents=(selected?item('code','行内代码','Code'):branch('style','段落样式','Type'))+
      item('link','插入链接','Link2','','Ctrl L')+
      (activeFold(ed.state)?item('editor-select-fold','选择整个折叠块','Expand','','Ctrl Shift A'):'')+
      item('editor-select-all','全选正文','CheckSquare','','Ctrl A')
  }
  if(kind==='text'&&selected&&selectionFormat(ed.state).hasText)contents+='<hr>'+item('ai-selection','用 AI 处理选区','Sparkles')
  return {kind,html:clip+'<hr>'+contents}
}

function insertTablePopup(anchor){
  const cells=[]
  for(let i=1;i<=8;i++)for(let j=1;j<=8;j++)cells.push(`<button type="button" data-act="editor-table-insert" data-r="${i}" data-c="${j}" aria-label="${i} 行 ${j} 列"></button>`)
  const p=pop(anchor,`<div class="pop-title">插入表格 <span id="table-grid-count">3 行 × 3 列</span></div><div class="table-grid">${cells.join('')}</div>
    <div class="table-size-fields"><label>行 <input id="table-rows" type="number" min="1" max="50" value="3" aria-label="行数"></label><label>列 <input id="table-cols" type="number" min="1" max="20" value="3" aria-label="列数"></label></div>
    <label class="table-header-choice"><input id="table-header-row" type="checkbox" checked> 第一行作为表头</label>
    <label class="table-header-choice"><input id="table-header-column" type="checkbox"> 第一列作为表头</label>
    <button class="primary table-create" data-act="editor-table-insert">插入表格</button>`,'table-size')
  if(!p)return
  const r=$('#table-rows',p),c=$('#table-cols',p),count=$('#table-grid-count',p)
  const draw=()=>{
    const rows=r.valueAsNumber,cols=c.valueAsNumber
    count.textContent=(rows||0)+' 行 × '+(cols||0)+' 列'
    $$('.table-grid button',p).forEach(b=>b.classList.toggle('lit',+b.dataset.r<=rows&&+b.dataset.c<=cols))
  }
  const follow=e=>{
    const b=e.target.closest('button[data-r]')
    if(!b)return
    r.value=b.dataset.r;c.value=b.dataset.c;draw()
  }
  $('.table-grid',p).addEventListener('pointerover',follow)
  $('.table-grid',p).addEventListener('focusin',follow)
  for(const f of [r,c]){
    f.oninput=draw
    f.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('.table-create',p).click()}}
  }
  draw()
}

export function setupEditorTools({getEditor,getOrder,saveOrder,getHidden=()=>[],saveHidden=()=>{},getMore=()=>null,saveMore=()=>{},setSize}){
  const bar=$('#toolbar'),list=$('.tools',bar),scroller=$('.tools-scroll',bar)
  const context=setupEditorContext({getEditor,renderMenu:rightMenu,renderBranch:editorBranchHTML,getHidden})
  const painter=setupFormatPainter({getEditor,bar,context})
  let pending=null,drag=null,suppressClick=false,lastOrder,lastVisibility,lastMore
  function orderDOM(){return $$('[data-tool]',list).map(i=>i.dataset.tool)}
  function applyOrder(order){
    const children=new Map($$('[data-tool]',list).map(i=>[i.dataset.tool,i]))
    const next=toolOrder(order)
    if(next.every((v,i)=>list.children[i]?.dataset.tool===v))return
    for(const k of next)if(children.has(k))list.append(children.get(k))
  }
  function moreKeys(){
    const values=getMore()
    return new Set(Array.isArray(values)?values.filter(k=>byKey.has(k)&&k!=='insert'):['rule'])
  }
  function hiddenKeys(values=getHidden()){return new Set(Array.isArray(values)?values:[])}
  const automatic=new Set()
  function applyVisibility(values=getHidden()){
    const hidden=hiddenKeys(values),more=moreKeys()
    const items=$$('[data-tool]',list)
    const orderBox=$(".toolbar-order",bar)
    // Fit the toolbar to the visible actions, but calculate overflow against
    // the containing pane rather than the newly shrunken toolbar itself.
    const style=getComputedStyle(bar)
    const px=(name,fallback)=>parseFloat(style.getPropertyValue('--tool-'+name))||fallback
    const hit=px('hit',32),gap=px('gap',1),divider=px('divider',9),inset=px('inset',8)
    const widths={style:px('style',78),font:px('font',62)}
    const frame=(orderBox?.getBoundingClientRect().width||px('order',41))+
      (parseFloat(style.borderLeftWidth)||0)+(parseFloat(style.borderRightWidth)||0)
    const available=Math.max(0,Math.min(px('cap',1024),bar.parentElement.clientWidth-px('outset',42))-frame)
    automatic.clear()
    const visible=key=>key==='insert'&&automatic.size>0||!hidden.has(key)&&!more.has(key)&&!automatic.has(key)
    function extent(){
      let total=2*inset,first=true
      for(const item of items){
        const key=item.dataset.tool
        if(!visible(key))continue
        total+=(widths[key]||hit)+(first?0:gap+(separators.has(key)?divider:0));first=false
      }
      return total
    }
    if(available)for(const key of overflowOrder){
      if(extent()<=available)break
      if(visible(key))automatic.add(key)
    }
    let first=true
    for(const el of items){
      const key=el.dataset.tool,off=!visible(key)
      if(el.hidden!==off)el.hidden=off
      el.classList.toggle('tool-separator',!off&&!first&&separators.has(key))
      if(!off)first=false
    }
    bar.classList.toggle('toolbar-empty',first)
    bar.style.setProperty('--tool-fit',Math.ceil(extent()+frame)+'px')
  }
  new ResizeObserver(()=>{
    if(drag)return
    applyVisibility()
    if($('#popup')?.dataset.owner==='insert')closePop()
  }).observe(bar.parentElement)
  function place(key,intoMore){
    if(!byKey.has(key)||key==='insert')return
    const more=moreKeys(),hidden=hiddenKeys()
    if(intoMore){more.add(key);hidden.delete('insert')}
    else more.delete(key)
    hidden.delete(key)
    saveMore(orderDOM().filter(k=>more.has(k)))
    saveHidden(defaultOrder.filter(k=>hidden.has(k)))
    applyVisibility()
  }
  function openMore(anchor){
    const current=$('#popup')
    if(current.dataset.owner==='insert'&&!current.classList.contains('more-tools'))closePop()
    const more=moreKeys(),hidden=hiddenKeys()
    const tray=document.createElement('div')
    tray.className='more-palette'
    tray.setAttribute('role','group')
    tray.setAttribute('aria-label','更多插入工具')
    for(const item of $$('[data-tool]',list)){
      const key=item.dataset.tool
      if(hidden.has(key)||!more.has(key)&&!automatic.has(key))continue
      // Copy the live button state, never the toolbar's unique identities.
      const shown=item.cloneNode(true)
      shown.hidden=false
      shown.classList.remove('tool-separator')
      delete shown.dataset.tool
      if(key==='font'){
        const field=$('input',shown)
        field.removeAttribute('id')
        field.setAttribute('value',$('#font-size').value)
      }
      ;(shown.matches('button')?shown:$('button',shown)).dataset.overflow=key
      tray.append(shown)
    }
    const popup=pop(anchor,tray.childElementCount?tray.outerHTML:row('toolbar-order','自定义工具栏','SlidersHorizontal'),'more-tools')
    popup?.addEventListener('pointerdown',startPress)
    if(popup){
      popup.onkeydown=e=>{
        if(e.isComposing||e.target.matches('input'))return
        const keys=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End']
        if(!keys.includes(e.key))return
        const buttons=$$('button:not(:disabled),input',popup)
        if(!buttons.length)return
        e.preventDefault();e.stopPropagation()
        const delta=['ArrowUp','ArrowLeft'].includes(e.key)?-1:1
        const i=e.key==='Home'?0:e.key==='End'?buttons.length-1:(buttons.indexOf(e.target)+delta+buttons.length)%buttons.length
        buttons[i].focus()
      }
      if(document.activeElement===anchor)$('button:not(:disabled),input',popup)?.focus({preventScroll:true})
    }
    const field=popup&&$('.size-input input',popup)
    if(field){
      field.addEventListener('focus',()=>field.select())
      field.addEventListener('keydown',e=>{
        if(e.key==='Enter'){e.preventDefault();e.stopPropagation();setSize(field.value)}
      })
      field.addEventListener('change',()=>{if(field.isConnected)setSize(field.value)})
    }
  }
  function saveNew(order){saveOrder(order);applyOrder(order);applyVisibility()}
  function shift(key,delta,source){
    const order=orderDOM(),i=order.indexOf(key),more=moreKeys(),hidden=hiddenKeys()
    let j=i+delta
    while(j>=0&&j<order.length&&(more.has(key)!==more.has(order[j])||(source==='toolbar'&&hidden.has(order[j]))))j+=delta
    if(i<0||j<0||j>=order.length)return
    ;[order[i],order[j]]=[order[j],order[i]]
    saveNew(order)
    if(source==='toolbar'){
      const item=list.querySelector('[data-tool="'+key+'"]');(item?.matches('button')?item:item?.querySelector('button,input'))?.focus()
    }
    else drawOrder(key,delta)
  }
  function drawOrder(key=null,delta=null){
    const order=orderDOM(),hidden=hiddenKeys(),more=moreKeys()
    function rows(items,inside){
      return items.map((id,i)=>{
        const [,label,iconName]=byKey.get(id)
        const to=inside?'主工具栏':'更多插入工具'
        return `<div class="tool-order-row" data-order-key="${id}" draggable="${id!=='insert'}">${icon(iconName,16)} <span title="${esc(label)}">${esc(label)}</span>
          <label class="tool-visibility"><input type="checkbox" data-visible-key="${id}" aria-label="显示 ${esc(label)}" ${hidden.has(id)?'':'checked'}><span>显示</span></label>
          <button type="button" class="tool-place" data-act="editor-toolbar-location" data-key="${id}" data-into="${inside?'main':'more'}" title="移到${to}" aria-label="将${esc(label)}移到${to}" ${id==='insert'?'disabled':''}>${inside?'移回主栏':'移入更多'}</button>
          <button type="button" class="icon-btn" data-act="editor-toolbar-shift" data-key="${id}" data-dir="-1" aria-label="上移 ${esc(label)}" ${i===0?'disabled':''}>${icon('ArrowUp',15)}</button>
          <button type="button" class="icon-btn" data-act="editor-toolbar-shift" data-key="${id}" data-dir="1" aria-label="下移 ${esc(label)}" ${i===items.length-1?'disabled':''}>${icon('ArrowDown',15)}</button>
        </div>`
      }).join('')
    }
    const main=order.filter(id=>!more.has(id)),extra=order.filter(id=>more.has(id))
    const m=modal('自定义编辑工具栏',`<p class="subtle tool-order-hint">长按工具可拖入对应区域</p>
      <div class="tool-destinations">
        <div data-drop-tools="main">${icon('SlidersHorizontal',16)}主工具栏</div>
        <div class="tool-overflow-key" data-drop-tools="more">${icon(byKey.get('insert')[2],16)}更多插入工具</div>
      </div>
      <div class="tool-order-list">
        <div class="tool-group">主工具栏</div>${rows(main,false)}
        <div class="tool-group">更多插入工具</div>${rows(extra,true)||'<div class="tool-group-empty">暂无工具</div>'}
      </div>
      <footer><button type="button" class="neutral" data-act="editor-toolbar-reset">恢复默认工具栏</button><button type="button" class="primary" data-act="close">完成</button></footer>`,'order-modal')
    for(const input of $$('[data-visible-key]',m))input.onchange=()=>{
      const id=input.dataset.visibleKey
      if(input.checked){
        hidden.delete(id)
        if(more.has(id)){hidden.delete('insert');$('[data-visible-key=insert]',m).checked=true}
      }else hidden.add(id)
      const values=defaultOrder.filter(k=>hidden.has(k))
      saveHidden(values);applyVisibility(values)
    }
    let dragging=null
    for(const row of $$('.tool-order-row[draggable=true]',m)){
      row.ondragstart=e=>{
        dragging=row.dataset.orderKey
        e.dataTransfer.effectAllowed='move'
        e.dataTransfer.setData('application/x-inkstone-tool',dragging)
      }
      row.ondragend=()=>{dragging=null;for(const zone of $$('[data-drop-tools]',m))zone.classList.remove('over')}
    }
    for(const zone of $$('[data-drop-tools]',m)){
      zone.ondragover=e=>{if(dragging){e.preventDefault();e.dataTransfer.dropEffect='move';zone.classList.add('over')}}
      zone.ondragleave=e=>{if(!zone.contains(e.relatedTarget))zone.classList.remove('over')}
      zone.ondrop=e=>{
        if(!dragging)return
        e.preventDefault()
        place(dragging,zone.dataset.dropTools==='more')
        drawOrder(dragging)
      }
    }
    if(key){
      const r=m.querySelector('[data-order-key="'+key+'"]')
      r?.scrollIntoView({block:'nearest'})
      ;(r?.querySelector('[data-dir="'+delta+'"]:not(:disabled)')||r?.querySelector('button:not(:disabled)'))?.focus()
    }
  }
  function abortPending(){if(!pending)return;clearTimeout(pending.timer);pending=null}
  function startPress(e){
    if(e.button!==0||e.target.closest('input')||drag)return
    const overflow=e.target.closest('[data-overflow]')
    const item=overflow?$$('[data-tool]',list).find(el=>el.dataset.tool===overflow.dataset.overflow):e.target.closest('[data-tool]')
    if(!item||!list.contains(item))return
    abortPending()
    const info={id:e.pointerId,x:e.clientX,y:e.clientY,item,order:orderDOM(),fromMore:!!overflow}
    info.timer=setTimeout(()=>{
      if(pending!==info||!item.isConnected||overflow&&!overflow.isConnected)return
      pending=null
      drag=info
      bar.dataset.dragging='true'
      item.dataset.dragged='true'
      item.removeAttribute('title')
      closePop()
      try{list.setPointerCapture(info.id)}catch{}
    },430)
    pending=info
  }
  function clearTargets(){
    for(const target of $$('[data-drop]',list))delete target.dataset.drop
  }
  function trackPress(e){
    if(pending&&Math.hypot(e.clientX-pending.x,e.clientY-pending.y)>9)abortPending()
    if(!drag||e.pointerId!==drag.id)return
    e.preventDefault()
    clearTargets()
    const bounds=scroller.getBoundingClientRect()
    const more=$('[data-tool=insert]',list),box=more.getBoundingClientRect()
    // Do not reorder as we hover: a moving “+” is an unreliable drop target.
    drag.intoMore=!drag.fromMore&&more!==drag.item&&!more.hidden&&e.clientX>=box.left&&e.clientX<=box.right&&e.clientY>=bounds.top&&e.clientY<=bounds.bottom
    if(drag.intoMore){more.dataset.drop='more';return}
    if(e.clientY<bounds.top-8||e.clientY>bounds.bottom+8||e.clientX<bounds.left-8||e.clientX>bounds.right+8){
      delete drag.before
      return
    }
    if(e.clientX<bounds.left+24)scroller.scrollLeft-=13
    if(e.clientX>bounds.right-24)scroller.scrollLeft+=13
    const anchors=$$('[data-tool]',list).filter(item=>item!==drag.item&&!item.hidden)
    const anchor=anchors.find(item=>{const r=item.getBoundingClientRect();return e.clientX<r.left+r.width/2})
    if(anchor)anchor.dataset.drop='before'
    else if(anchors.length)anchors.at(-1).dataset.drop='after'
    drag.before=anchor||null
  }
  function finishPress(e,cancel=false){
    if(pending&&(!e||e.pointerId===pending.id))abortPending()
    if(!drag||(e&&e.pointerId!==drag.id))return
    const grip=drag;drag=null
    if(list.hasPointerCapture(grip.id))list.releasePointerCapture(grip.id)
    clearTargets()
    delete bar.dataset.dragging;delete grip.item.dataset.dragged
    const [key,label]=byKey.get(grip.item.dataset.tool)
    if(key!=='font')grip.item.title=label
    if(!cancel&&grip.intoMore){
      place(key,true)
      toast('已移到更多插入工具')
    }else if(!cancel&&grip.before!==undefined){
      list.insertBefore(grip.item,grip.before)
      const reordered=orderDOM()
      if(grip.fromMore){
        saveNew(reordered);place(key,false);toast('已移回主工具栏')
      }else if(reordered.some((k,i)=>k!==grip.order[i])){
        saveNew(reordered);toast('工具栏顺序已保存')
      }
    }
    applyVisibility()
    suppressClick=true
    setTimeout(()=>suppressClick=false,0)
  }
  // A conventional mouse has no horizontal wheel. Keep every button reachable
  // when the note pane narrows, without intercepting zoom or a number input.
  scroller.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey||e.shiftKey||e.deltaX||!e.deltaY||e.target.closest('input')||scroller.scrollWidth<=scroller.clientWidth)return
    e.preventDefault()
    scroller.scrollLeft+=e.deltaY*(e.deltaMode===1?20:e.deltaMode===2?scroller.clientWidth:1)
    closePop()
  },{passive:false})
  list.addEventListener('pointerdown',startPress)
  document.addEventListener('pointermove',trackPress,{passive:false})
  document.addEventListener('pointerup',finishPress)
  document.addEventListener('pointercancel',e=>finishPress(e,true))
  list.addEventListener('lostpointercapture',e=>finishPress(e,true))
  document.addEventListener('click',e=>{if(suppressClick){suppressClick=false;e.preventDefault();e.stopImmediatePropagation()}},true)
  list.addEventListener('keydown',e=>{
    const item=e.target.closest('[data-tool]')
    if(!item||!e.altKey||!e.shiftKey||!['ArrowLeft','ArrowRight'].includes(e.key))return
    e.preventDefault();shift(item.dataset.tool,e.key==='ArrowLeft'?-1:1,'toolbar')
  })
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||e.isComposing)return
    if(drag||pending){e.preventDefault();e.stopPropagation();finishPress(null,true);return}
    const popup=$('#popup')
    if(!popup.hidden&&popup.dataset.owner==='insert'){
      e.preventDefault();e.stopPropagation()
      const hadFocus=popup.contains(document.activeElement)
      closePop()
      if(hadFocus)$('[data-tool=insert]',list)?.focus({preventScroll:true})
    }
  },true)
  window.addEventListener('blur',()=>finishPress(null,true))
  applyOrder(getOrder());applyVisibility()

  function sync(ed=getEditor()){
    painter.sync(ed)
    const order=getOrder(),hidden=getHidden(),more=getMore()
    if(!drag&&(order!==lastOrder||hidden!==lastVisibility||more!==lastMore)){
      applyOrder(order);applyVisibility(hidden)
      lastOrder=order;lastVisibility=hidden;lastMore=more
    }
    const script=activeScript(ed)
    for(const name of scriptNames){
      const button=$('[data-tool="'+name+'"]',list),active=script===name
      button.classList.toggle('active',active)
      button.setAttribute('aria-pressed',String(active))
    }
    const controls=[['blockquote','blockquote'],['codeBlock','codeBlock'],['table','table']]
    for(const [key,mark] of controls)$('[data-tool="'+key+'"]',list)?.classList.toggle('active',Boolean(ed&&selectionFormat(ed.state).active[mark]))
    const fold=$('[data-tool=fold]',list),inside=!!(ed?.state&&activeFold(ed.state))
    if(fold){fold.classList.toggle('active',inside);fold.setAttribute('aria-pressed',String(inside))}
    context.sync(ed)
  }
  function handle(action,el){
    if(action==='formatPainter'){painter.toggle();return true}
    if(action==='toolbar-order'){drawOrder();return true}
    if(action==='insert'){openMore(el);return true}
    if(action==='editor-toolbar-location'){place(el.dataset.key,el.dataset.into==='more');drawOrder(el.dataset.key);return true}
    if(scriptNames.includes(action)){
      const ed=getEditor()
      if(ed?.isEditable){
        const other=scriptNames.find(name=>name!==action)
        const chain=ed.chain().focus()
        const remove=activeScript(ed)===action
        if(remove)chain.unsetMark(action)
        else chain.unsetMark(other).setMark(action)
        if(!chain.run()&&!remove&&!ed.isActive(action))toast('这个位置不支持该操作')
        sync(ed)
      }
      return true
    }
    if(action==='editor-toolbar-shift'){shift(el.dataset.key,+el.dataset.dir,'dialog');return true}
    if(action==='editor-toolbar-reset'){resetOrder();drawOrder();toast('已恢复默认工具栏');return true}
    if(!action.startsWith('editor-')&&action!=='style'&&action!=='table')return false
    const ed=getEditor()
    if(!ed?.isEditable)return true
    const d=el?.dataset||{}
    const i=contextualNode(ed,['image']),c=contextualNode(ed,['codeBlock'])
    const isTable=ed.isActive('table')||!!contextualNode(ed,['table'])
    switch(action){
      case 'style':
        pop(el,styleOptions())
        break
      case 'table':
        if(isTable)context.openTableMenu(el)
        else insertTablePopup(el)
        break
      case 'editor-table-insert':{
        const rows=d.r?+d.r:$('#table-rows').valueAsNumber,cols=d.c?+d.c:$('#table-cols').valueAsNumber
        if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||rows>50||cols<1||cols>20||rows*cols>600){toast('请输入 1–50 行、1–20 列，且不超过 600 个格子');break}
        const withHeaderRow=$('#table-header-row').checked,withHeaderColumn=$('#table-header-column').checked
        closePop()
        if(!insertTableWithHeaders(ed,{rows,cols,withHeaderRow,withHeaderColumn}))toast('这里无法插入表格')
        sync(ed);break
      }
      case 'editor-table-command':
      case 'editor-cell-align':
      case 'editor-cell-color':
      case 'editor-cell-clear':
        if(isTable)runTableAction(ed,action,d)
        break
      case 'editor-image-apply-width':{
        const w=imageWidth($('#image-width').value)
        if(!w||w<24){toast('请输入 24–8000 px');break}
        if(i)patchNode(ed,i.pos,'image',{width:w})
        closePop();break
      }
      case 'editor-image-reset-width':if(i)patchNode(ed,i.pos,'image',{width:null});closePop();break
      case 'editor-image-crop':if(i)openImageCrop(ed,i.pos);break
      case 'editor-image-set-align':if(i&&['left','center','right'].includes(d.align))patchNode(ed,i.pos,'image',{imageAlign:d.align});break
      case 'editor-image-apply-alt':if(i)patchNode(ed,i.pos,'image',{alt:$('#image-alt').value.trim()});break
      case 'editor-code-set-language':{
        const language=(d.lang??$('#custom-language').value.trim())||null
        if(language&&!validLanguage(language)){toast('语言仅能包含字母、数字及 _ + # . -');break}
        if(c)patchNode(ed,c.pos,'codeBlock',{language});closePop();break
      }
      case 'editor-code-apply-height': {
        const rows=$('#code-height-rows')?.valueAsNumber
        if(c&&validCodeRows(rows))patchNode(ed,c.pos,'codeBlock',{maxRows:rows})
        closePop();break
      }
      case 'editor-code-wrap':
        if(c)patchNode(ed,c.pos,'codeBlock',{wrap:!c.node.attrs.wrap});break
      case 'editor-code-select':
        if(c){if(c.node.attrs.collapsed)patchNode(ed,c.pos,'codeBlock',{collapsed:false},{history:false});ed.chain().focus().setTextSelection({from:c.pos+1,to:c.pos+c.node.nodeSize-1}).run()}
        break
      case 'editor-copy-selection':
      case 'editor-cut-selection':
        copyEditorSelection(ed,{cut:action==='editor-cut-selection',isCurrent:()=>ed===getEditor()})
        break
      case 'editor-paste':
      case 'editor-paste-plain':
        pasteEditorClipboard(ed,{plain:action==='editor-paste-plain',isCurrent:()=>ed===getEditor()})
        break
      case 'editor-select-fold':selectFold(ed);break
      case 'editor-select-all':ed.commands.selectAll();ed.view.focus();break
      default:return false
    }
    sync(ed)
    return true
  }
  const resetOrder=()=>{saveOrder(null);saveHidden([]);saveMore(null);applyOrder(null);applyVisibility([])}
  return {sync,handle,resetOrder,applyOrder,applyVisibility}
}

