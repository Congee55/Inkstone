import {validRef,imageSource,releaseSource} from './asset-store.js'
import {Extension} from '@tiptap/core'
import {CodeBlock} from '@tiptap/extension-code-block'
import {Image} from '@tiptap/extension-image'
import {closeHistory} from '@tiptap/pm/history'
import {NodeSelection,TextSelection} from '@tiptap/pm/state'
import {icon,$,toast,modal} from './ui.js'

export const HEADINGS=Object.freeze([1,2,3,4,5,6])
export const CODE_LANGUAGES=Object.freeze([
  [null,'纯文本'],['javascript','JavaScript'],['typescript','TypeScript'],['python','Python'],
  ['html','HTML'],['css','CSS'],['json','JSON'],['yaml','YAML'],['sql','SQL'],
  ['bash','Shell'],['powershell','PowerShell'],['java','Java'],['c','C'],
  ['cpp','C++'],['cs','C#'],['go','Go'],['rust','Rust'],['r','R'],['markdown','Markdown']
])
export const validCodeRows=n=>Number.isInteger(n)&&n>=0&&n<=35
const parseCodeRows=s=>typeof s==='string'&&/^(?:[0-9]|[12][0-9]|3[0-5])$/.test(s)?Number(s):0
const languagePattern=/^[a-zA-Z0-9][a-zA-Z0-9_+#.-]{0,31}$/
export const validLanguage=s=>typeof s==='string'&&languagePattern.test(s)
const languageName=s=>CODE_LANGUAGES.find(([k])=>k===s)?.[1]||s||'纯文本'
const titleValue=s=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120):''
const sameNode=(sel,node)=>sel instanceof NodeSelection&&sel.node===node
export function contextualNode(editor,names) {
  const {selection}=editor.state
  if(selection.node&&names.includes(selection.node.type.name))return {pos:selection.from,node:selection.node}
  const $p=selection.$from
  for(let d=$p.depth;d>0;d--)if(names.includes($p.node(d).type.name))return {node:$p.node(d),pos:$p.before(d)}
  return null
}
export function patchNode(editor,pos,type,attrs,{history=true}={}) {
  const {state,view}=editor,node=state.doc.nodeAt(pos)
  if(node?.type.name!==type)return false
  const onlyChanges=Object.entries(attrs).some(([key,v])=>node.attrs[key]!==v)
  if(!onlyChanges)return true
  const tr=state.tr.setNodeMarkup(pos,undefined,{...node.attrs,...attrs}).setMeta('addToHistory',history)
  if(history&&type==='image')closeHistory(tr)
  if(state.selection instanceof NodeSelection&&state.selection.from===pos)tr.setSelection(NodeSelection.create(tr.doc,pos))
  view.dispatch(tr)
  return true
}
export function codeTitle(editor,pos){
  const node=editor.state.doc.nodeAt(pos)
  if(node?.type.name!=='codeBlock'||!editor.isEditable)return
  const orig=editor.state.doc
  const m=modal('设置代码块标题',`<form><label>代码标题<input id="code-title-input" aria-label="代码标题" name="title" maxlength="120" placeholder="如：数据清洗脚本" autofocus></label><footer><button class="neutral" type="button" data-act="close">取消</button><button type="submit" class="primary">保存</button></footer></form>`)
  const field=$('input',m);field.value=node.attrs.title||''
  $('form',m).onsubmit=e=>{
    e.preventDefault()
    if(!editor.isDestroyed&&editor.state.doc===orig&&editor.isEditable)patchNode(editor,pos,'codeBlock',{title:titleValue(field.value)})
    m.close();m.innerHTML=''
  }
}
async function copyCode(code){
  try{
    if(!navigator.clipboard?.writeText)throw Error()
    await navigator.clipboard.writeText(code);toast('代码已复制')
  }catch{
    const m=modal('复制代码','<p class="subtle">系统没有开放剪贴板。已选中代码，请按 Ctrl + C。</p><textarea id="copy-code-text" aria-label="可复制的代码" readonly spellcheck="false"></textarea>')
    const text=$('textarea',m);text.value=code;text.focus();text.select()
  }
}
export const InkCode=CodeBlock.extend({
  addAttributes(){
    const parent=this.parent?.()||{}
    return {
      ...parent,
      language:{...parent.language,parseHTML:el=>{const v=parent.language?.parseHTML?.(el);return validLanguage(v)?v:null}},
      title:{default:'',parseHTML:el=>titleValue(el.getAttribute('data-code-title')),
        renderHTML:a=>a.title?{'data-code-title':titleValue(a.title)}:{}},
      collapsed:{default:false,parseHTML:el=>el.getAttribute('data-code-collapsed')==='true',
        renderHTML:a=>a.collapsed?{'data-code-collapsed':'true'}:{}},
      wrap:{default:false,parseHTML:el=>el.getAttribute('data-code-wrap')==='true',
        renderHTML:a=>a.wrap?{'data-code-wrap':'true'}:{}},
      maxRows:{default:0,parseHTML:el=>parseCodeRows(el.getAttribute('data-code-rows')),
        renderHTML:a=>validCodeRows(a.maxRows)&&a.maxRows?{'data-code-rows':String(a.maxRows)}:{}}
    }
  },
  addKeyboardShortcuts(){
    return {...this.parent?.(),
      'Mod-Enter':()=>{
        const {state,view}=this.editor,{selection}=state
        const c=contextualNode(this.editor,['codeBlock'])
        if(!c)return false
        const pos=c.pos+c.node.nodeSize,next=state.doc.nodeAt(pos),tr=state.tr
        if(next?.type.name!=='paragraph'||next.content.size)tr.insert(pos,state.schema.nodes.paragraph.create())
        tr.setSelection(TextSelection.near(tr.doc.resolve(pos+1)))
        if(tr.selection.eq(selection))return false
        view.dispatch(tr.scrollIntoView());return true
      }
    }
  },
  addNodeView(){
    return ({editor,node,getPos})=>{
      let current=node
      const dom=document.createElement('section'),header=document.createElement('header'),pre=document.createElement('pre')
      const contentDOM=document.createElement('code')
      dom.className='ink-code';header.className='ink-code-header';header.contentEditable='false'
      header.innerHTML=`<button type="button" class="ink-code-toggle" aria-label="收起代码" aria-expanded="true" title="收起代码">${icon('ChevronDown',17)}</button><span class="ink-code-title"></span><span class="ink-code-language"></span><button type="button" class="ink-code-pan" hidden aria-label="横向查看代码" title="横向查看代码 · 左右键滚动">${icon('MoveHorizontal',14)}</button><button type="button" class="ink-code-edit" aria-label="设置代码标题" title="设置代码标题">${icon('Pencil',14)}</button><button type="button" class="ink-code-copy" aria-label="复制代码" title="复制代码">${icon('Copy',14)}<span>复制</span></button>`
      const toggle=$('.ink-code-toggle',header),title=$('.ink-code-title',header),lang=$('.ink-code-language',header),
        edit=$('.ink-code-edit',header),copy=$('.ink-code-copy',header),pan=$('.ink-code-pan',header)
      let frame=0
      const refreshPan=()=>{
        if(frame)return
        frame=requestAnimationFrame(()=>{
          frame=0
          pan.hidden=dom.dataset.collapsed==='true'||dom.dataset.wrap==='true'||pre.scrollWidth-pre.clientWidth<=1
        })
      }
      const sizeObserver=new ResizeObserver(refreshPan)
      sizeObserver.observe(pre)
      const update=n=>{
        if(n.type.name!=='codeBlock')return false
        current=n
        const {collapsed,wrap,maxRows}=n.attrs
        const newTitle=n.attrs.title||'代码块',newLang=languageName(n.attrs.language)
        dom.dataset.collapsed=String(!!collapsed);dom.dataset.wrap=String(!!wrap)
        const limit=validCodeRows(maxRows)?maxRows:0
        dom.dataset.capped=String(limit>0)
        dom.style.setProperty('--code-display-rows',String(limit))
        pre.setAttribute('aria-label',limit?'代码内容，最多显示 '+limit+' 行，滚动查看完整内容':'完整代码')
        toggle.title=collapsed?'展开代码':'收起代码'
        toggle.setAttribute('aria-label',toggle.title+'：'+newTitle);toggle.setAttribute('aria-expanded',String(!collapsed))
        if(title.textContent!==newTitle)title.textContent=newTitle
        if(lang.textContent!==newLang)lang.textContent=newLang
        refreshPan()
        return true
      }
      header.addEventListener('mousedown',e=>{if(e.target.closest('button'))e.preventDefault()})
      toggle.addEventListener('click',e=>{
        e.preventDefault();e.stopPropagation()
        const pos=getPos()
        if(typeof pos!=='number')return
        const {state,view}=editor,active=state.doc.nodeAt(pos)
        if(active?.type.name!=='codeBlock')return
        const collapsed=!active.attrs.collapsed
        const {from,to}=state.selection
        const tr=state.tr.setNodeMarkup(pos,undefined,{...active.attrs,collapsed}).setMeta('addToHistory',false)
        if(collapsed&&to>pos&&from<pos+active.nodeSize)tr.setSelection(NodeSelection.create(tr.doc,pos))
        view.dispatch(tr)
      })
      edit.addEventListener('click',e=>{
        e.preventDefault();e.stopPropagation()
        const pos=getPos()
        if(typeof pos==='number')codeTitle(editor,pos)
      })
      copy.addEventListener('click',e=>{
        e.preventDefault();e.stopPropagation();copyCode(current.textContent)
      })
      const panToKey=e=>{
        if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
        if(pre.scrollWidth<=pre.clientWidth)return
        e.preventDefault();e.stopPropagation()
        if(e.key==='Home')pre.scrollLeft=0
        else if(e.key==='End')pre.scrollLeft=pre.scrollWidth
        else pre.scrollBy({left:(e.key==='ArrowLeft'?-1:1)*Math.max(40,pre.clientWidth*.25)})
      }
      pan.addEventListener('keydown',panToKey)
      pan.addEventListener('click',e=>{
        e.preventDefault();e.stopPropagation()
        pan.focus({preventScroll:true})
        pre.scrollLeft=pre.scrollWidth-pre.clientWidth-pre.scrollLeft<=1?0:pre.scrollWidth
      })
      pre.append(contentDOM);dom.append(header,pre);update(node)
      return {dom,contentDOM,update,destroy(){sizeObserver.disconnect();cancelAnimationFrame(frame)},stopEvent:e=>header.contains(e.target),
        // This scroll-visibility flag is painted by the application, not note
        // content. Ignoring its mutation prevents remounting the node on every
        // pointer enter/leave, which would reset scroll and lose button focus.
        ignoreMutation:m=>m.type!=='selection'&&(m.target===dom||header.contains(m.target)||
          m.type==='attributes'&&m.target===pre&&['data-ink-scroll-visible','aria-label'].includes(m.attributeName))}
    }
  }
}).configure({enableTabIndentation:true,tabSize:4})
export const isImage=s=>typeof s==='string'&&/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(s)
export const imageWidth=v=>typeof v==='string'&&/^\d{1,4}$/.test(v)||typeof v==='number'&&Number.isInteger(v)?(+v>=1&&+v<=8000?+v:null):null
export const fullCrop=Object.freeze([0,0,1,1])
export function parseCrop(value){
  if(typeof value!=='string'||!/^[\d.,]{7,60}$/.test(value))return null
  const a=value.split(',')
  if(a.length!==4||a.some(s=>!/^(?:0|1)(?:\.\d{1,6})?$/.test(s)))return null
  const [x,y,w,h]=a.map(Number)
  return w>=.0099&&h>=.0099&&x+w<=1.000002&&y+h<=1.000002?[x,y,w,h]:null
}
export function formatCrop(c){
  const [x,y,w,h]=c
  const p=[x,y,w,h].map(v=>Math.round(v*1e5))
  p[2]=Math.min(p[2],1e5-p[0]);p[3]=Math.min(p[3],1e5-p[1])
  const rounded=p.map(v=>v/1e5)
  return rounded.every((v,i)=>v===fullCrop[i])?null:rounded.join(',')
}
const alignments=['left','center','right']
export const LocalImage=Image.extend({
  addInputRules(){return []},
  addAttributes(){
    return {...this.parent?.(),
      assetId:{default:null,rendered:false},mime:{default:null,rendered:false},size:{default:null,rendered:false},
      width:{default:null,parseHTML:el=>imageWidth(el.getAttribute('width')),renderHTML:a=>imageWidth(a.width)?{width:imageWidth(a.width)}:{}},
      height:{default:null,parseHTML:()=>null,renderHTML:()=>({})},
      crop:{default:null,parseHTML:el=>parseCrop(el.getAttribute('data-image-crop'))?el.getAttribute('data-image-crop'):null,
        renderHTML:a=>parseCrop(a.crop)?{'data-image-crop':a.crop}:{}},
      imageAlign:{default:'center',parseHTML:el=>alignments.includes(el.getAttribute('data-image-align'))?el.getAttribute('data-image-align'):'center',
        renderHTML:a=>a.imageAlign==='left'||a.imageAlign==='right'?{'data-image-align':a.imageAlign}:{}}
    }
  },
  parseHTML(){return [{tag:'img[src]',getAttrs:el=>isImage(el.getAttribute('src'))?{}:false}]},
  addNodeView(){
    return ({editor,node,getPos})=>{
      let current=node,gesture
      const dom=document.createElement('figure'),frame=document.createElement('div'),img=document.createElement('img')
      dom.className='ink-image';dom.contentEditable='false';frame.className='ink-image-frame'
      img.draggable=false
      frame.append(img);dom.append(frame)
      const geometry=()=>{
        const crop=parseCrop(current.attrs.crop)
        const actual=!!(crop&&img.naturalWidth&&img.naturalHeight)
        dom.dataset.cropped=String(actual)
        if(!gesture){
          const w=imageWidth(current.attrs.width)||(actual?Math.max(1,Math.round(img.naturalWidth*crop[2])):null)
          dom.style.width=w?w+'px':''
        }
        if(actual){
          const [x,y,w,h]=crop
          frame.style.aspectRatio=(img.naturalWidth*w)+' / '+(img.naturalHeight*h)
          img.style.width=(100/w)+'%';img.style.height=(100/h)+'%'
          img.style.left=(-100*x/w)+'%';img.style.top=(-100*y/h)+'%'
        }else{
          frame.style.removeProperty('aspect-ratio')
          for(const k of ['width','height','left','top'])img.style.removeProperty(k)
        }
      }
      img.onload=geometry
      let serial=0,srcKey,temporary
      function release(){
        ++serial;releaseSource(temporary);temporary=null
        img.removeAttribute('src')
      }
      function changeSource(a){
        const next=a.assetId||a.src
        if(next===srcKey)return
        srcKey=next;release()
        if(!a.assetId){if(isImage(a.src))img.src=a.src;return}
        const run=serial
        if(!validRef(a,true)){img.alt='图片引用无效';return}
        imageSource(a).then(src=>{
          if(run!==serial){releaseSource(src);return}
          temporary=src;img.src=src
        }).catch(e=>{
          if(run!==serial)return
          img.alt='图片暂时不可用：'+(a.alt||a.assetId);img.title=e.message
        })
      }
      const update=n=>{
        if(n.type.name!=='image')return false
        current=n
        changeSource(n.attrs)
        img.alt=n.attrs.alt||'';img.title=n.attrs.title||''
        dom.dataset.align=n.attrs.imageAlign||'center'
        geometry();return true
      }
      function choose(){
        const pos=getPos()
        if(typeof pos==='number'&&!sameNode(editor.state.selection,current))editor.commands.setNodeSelection(pos)
      }
      // Before click, native mousedown would focus the old text caret of a
      // just-mounted note. Select the image without that browser scroll.
      frame.addEventListener('mousedown',e=>{
        if(e.button===0&&editor.isEditable)e.preventDefault()
      })
      frame.addEventListener('click',()=>{
        if(!editor.isEditable)return
        const paper=dom.closest('#paper'),top=paper?.scrollTop,left=paper?.scrollLeft
        choose()
        editor.view.focus()
        if(paper&&dom.isConnected){paper.scrollTop=top;paper.scrollLeft=left}
      })
      for(const [dir,label] of Object.entries({nw:'左上',n:'上',ne:'右上',e:'右',se:'右下',s:'下',sw:'左下',w:'左'})){
       const grab=document.createElement('button')
       grab.type='button';grab.className='ink-image-resize';grab.dataset.dir=dir
       grab.setAttribute('aria-label','从'+label+'方缩放图片');grab.tabIndex=-1
       grab.style.left=(dir.includes('w')?0:dir.includes('e')?100:50)+'%'
       grab.style.top=(dir.includes('n')?0:dir.includes('s')?100:50)+'%'
       grab.style.cursor=dir+'-resize'
       dom.append(grab)
       grab.addEventListener('pointerdown',e=>{
        if(!editor.isEditable||e.button!==0||gesture)return
        e.preventDefault();e.stopPropagation();choose()
        const {width,height}=frame.getBoundingClientRect()
        gesture={pointer:e.pointerId,x:e.clientX,y:e.clientY,size:width,ratio:width/Math.max(1,height),node:current}
        grab.setPointerCapture(e.pointerId)
        dom.dataset.resizing='true'
       })
       grab.addEventListener('pointermove',e=>{
        if(!gesture||gesture.pointer!==e.pointerId)return
        const dx=(e.clientX-gesture.x)*(dir.includes('w')?-1:dir.includes('e')?1:0)
        const dy=(e.clientY-gesture.y)*(dir.includes('n')?-1:dir.includes('s')?1:0)
        if(Math.hypot(dx,dy)>2)gesture.started=true
        const horizontal=dx*(current.attrs.imageAlign==='center'?2:1)
        const vertical=dy*gesture.ratio
        const delta=Math.abs(horizontal)>=Math.abs(vertical)?horizontal:vertical
        const limit=Math.min(8000,dom.parentElement?.clientWidth||500)
        gesture.width=Math.max(24,Math.min(limit,Math.round(gesture.size+delta)))
        if(gesture.started)dom.style.width=gesture.width+'px'
       })
       function finish(e,commit){
        if(!gesture||gesture.pointer!==e.pointerId)return
        const {started,width,node}=gesture;gesture=null
        if(grab.hasPointerCapture(e.pointerId))grab.releasePointerCapture(e.pointerId)
        delete dom.dataset.resizing
        const pos=getPos()
        if(commit&&started&&editor.isEditable&&node===current&&typeof pos==='number')patchNode(editor,pos,'image',{width})
        else update(current)
       }
       grab.addEventListener('pointerup',e=>finish(e,true))
       grab.addEventListener('pointercancel',e=>finish(e,false))
       grab.addEventListener('lostpointercapture',e=>finish(e,false))
      }
      update(node)
      return {dom,update,
        selectNode:()=>dom.classList.add('ProseMirror-selectednode'),
        deselectNode:()=>dom.classList.remove('ProseMirror-selectednode'),
        stopEvent:e=>!!e.target.closest?.('.ink-image-resize')||
          e.type==='mousedown'&&e.button===0&&frame.contains(e.target),ignoreMutation:()=>true,destroy:release
      }
    }
  }
}).configure({allowBase64:true})

const cellColor=s=>typeof s==='string'&&/^#[\da-f]{6}$/i.test(s)?s:null
const cellForeground=hex=>{
  const rgb=hex.slice(1).match(/../g).map(n=>{
    const v=parseInt(n,16)/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4
  })
  return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]<.177?'#ffffff':'#17161d'
}
export const validCellColor=cellColor
export const CellAppearance=Extension.create({
  name:'cellAppearance',
  addGlobalAttributes(){return [{
    types:['tableCell','tableHeader'],
    attributes:{
      background:{default:null,parseHTML:el=>cellColor(el.getAttribute('data-cell-background')),
        renderHTML:a=>cellColor(a.background)?{'data-cell-background':a.background,style:'background-color: '+a.background+'; color: '+cellForeground(a.background)}:{}},
    }
  }]}
})

