import {trackDesktopWork} from './desktop-work.js'
import {validRef,hasAssetVault,readAsset,putAsset,base64} from './asset-store.js'
import {Node} from '@tiptap/core'
import {Plugin} from '@tiptap/pm/state'
import {previewPDF} from './attachment-pdf.js'
import {element as W,textExtensions as textKinds,docExtensions,previewText,previewOffice} from './attachment-previews.js'
import {icon,toast,modal,closeModal} from './ui.js'
import {placeAssetNodes} from './asset-placement.js'

const LIMIT=64*1024*1024
const ext=n=>n.split('.').pop().toLowerCase()
// Never let an uploaded MIME type turn an HTML/source file into active content.
const names=Object.assign(Object.create(null),{
 txt:'text/plain',csv:'text/csv',tsv:'text/tab-separated-values',json:'application/json',md:'text/markdown',pdf:'application/pdf',
 docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
 odt:'application/vnd.oasis.opendocument.text',ods:'application/vnd.oasis.opendocument.spreadsheet',odp:'application/vnd.oasis.opendocument.presentation',
 png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',jfif:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',avif:'image/avif',ico:'image/x-icon',
 mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',oga:'audio/ogg',opus:'audio/ogg',flac:'audio/flac',m4a:'audio/mp4',
 mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',ogv:'video/ogg'
})
for(const kind of textKinds)names[kind]??='text/plain'
function tidyName(n){
  const name=String(n||'未命名附件').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').trim()||'未命名附件'
  if(name.length<=140)return name
  // Truncating the extension would also disable preview/edit and change the
  // MIME assigned to the resource. Avoid splitting a surrogate pair.
  const suffix=name.match(/\.[a-zA-Z0-9_-]{1,20}$/)?.[0]||''
  return name.slice(0,140-suffix.length).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+suffix
}
export const attachmentValid=a=>typeof a.name==='string'&&a.name===tidyName(a.name)&&typeof a.mime==='string'&&a.mime.length<160
 &&Number.isInteger(a.size)&&a.size>=0&&a.size<=LIMIT&&typeof a.open==='boolean'
 &&(a.assetId?validRef(a):typeof a.data==='string'&&a.data.length===Math.ceil(a.size/3)*4&&/^[A-Za-z0-9+/]*={0,2}$/.test(a.data)&&
   ((a.data.endsWith('==')?2:a.data.endsWith('=')?1:0)===(3-a.size%3)%3))
async function resource(b,mime){
 return hasAssetVault()?{...await putAsset(b,mime,{image:false}),data:''}:{mime,size:b.length,data:base64(b),assetId:null}
}
async function importFile(f){
  if(f.size>LIMIT)throw Error('单个附件不能超过 64 MB')
  const name=tidyName(f.name),b=new Uint8Array(await f.arrayBuffer())
  return {name,...await resource(b,names[ext(name)]||'application/octet-stream'),open:false}
}
export async function attachFiles(editor,files,retained){
  if(!editor?.isEditable||editor.isDestroyed||!files.length)return
  try{
    if(files.length>10||files.reduce((s,f)=>s+f.size,0)>80*1024*1024)throw Error('单次最多 10 个附件，共 80 MB')
    const all=await Promise.all(files.map(importFile))
    if(editor.isDestroyed||!editor.isEditable)return toast('已切换笔记或模式，没有插入附件。')
    const ok=placeAssetNodes(editor,all.map(attrs=>({type:'attachment',attrs})),retained)
    if(!ok)throw Error('请在普通正文中插入附件')
  }catch(e){toast('未添加附件：'+e.message,true)}
}
function action(label,i,fn){const b=W('button','att-btn');b.type='button';b.title=label;b.setAttribute('aria-label',label);b.innerHTML=icon(i,16);b.onclick=fn;return b}
function checkMagic(b,type){
  const s=(start,end)=>String.fromCharCode(...b.subarray(start,end))
  switch(type){
    case 'image/png':return b[0]===137&&s(1,4)==='PNG'
    case 'image/jpeg':return b[0]===255&&b[1]===216&&b[2]===255
    case 'image/gif':return /^GIF8[79]a$/.test(s(0,6))
    case 'image/webp':return s(0,4)==='RIFF'&&s(8,12)==='WEBP'
    case 'image/bmp':return s(0,2)==='BM'
    case 'image/x-icon':return s(0,4)==='\x00\x00\x01\x00'
    case 'image/avif':return /^ftyp(avi[fs]|mif1)/.test(s(4,12))
    case 'audio/mpeg':return s(0,3)==='ID3'||b[0]===255&&(b[1]&224)===224
    case 'audio/wav':return s(0,4)==='RIFF'&&s(8,12)==='WAVE'
    case 'audio/ogg':case 'video/ogg':return s(0,4)==='OggS'
    case 'audio/flac':return s(0,4)==='fLaC'
    case 'video/webm':return s(0,4)==='\x1a\x45\xdf\xa3'
    case 'video/mp4':case 'audio/mp4':return s(4,8)==='ftyp'
    case 'application/pdf':return s(0,5)==='%PDF-'
    default:return false
  }
}
function mediaPreview(data,type,name,view,active){
  const image=type.startsWith('image/'),tag=image?'img':type.split('/')[0]
  const media=W(tag,'att-'+(image?'image':tag))
  const url=URL.createObjectURL(new Blob([data],{type}))
  if(image)media.alt=name
  else{
    media.controls=true
    media.autoplay=false
    media.preload='metadata'
    media.disableRemotePlayback=true
    media.disablePictureInPicture=true
    media.setAttribute('controlslist','nodownload noremoteplayback')
    media.setAttribute('aria-label',name)
  }
  media.onerror=()=>{if(active())view.replaceChildren(W('div','att-message','文件可能已损坏，或当前系统不支持该编码。请下载原件查看。'))}
  media.src=url
  view.append(media)
  return ()=>{
    media.onerror=null
    if(!image)media.pause()
    media.removeAttribute('src')
    if(!image)media.load()
    URL.revokeObjectURL(url)
  }
}
function editableText(a,kind){return textKinds.has(kind)&&a.size<=256*1024}
function renderPreview(a,view,active){
  let disposed=false,release
  const alive=()=>!disposed&&active()
  view.replaceChildren(W('div','att-message','正在读取预览…'))
  readAsset(a).then(data=>{
    if(alive())release=renderPreviewBytes(a,data,view,alive)
  }).catch(e=>{
    if(alive())view.replaceChildren(W('div','att-message','预览失败：'+e.message+'。可从更多操作重新选择原件。'))
  })
  return ()=>{disposed=true;release?.()}
}
function renderPreviewBytes(a,data,view,active){
  view.replaceChildren()
  view.scrollTop=0
  view.tabIndex=0
  view.setAttribute('role','region')
  view.setAttribute('aria-label','附件预览：'+a.name)
  try{
    if(!attachmentValid(a))throw Error('附件数据无效')
    const kind=ext(a.name),type=names[kind]
    if(!type){
      const convert=['doc','xls','ppt'].includes(kind)?'可先另存为 '+kind.toUpperCase()+'X 再预览。':''
      view.append(W('div','att-message','此类附件不提供内嵌预览，可下载原件。'+convert))
      return
    }
    if(textKinds.has(kind))previewText(data,kind,view)
    else if(docExtensions.has(kind))previewOffice(data,kind,view)
    else if(!checkMagic(data,type))throw Error('文件内容与扩展名不符，请检查原件。')
    else if(kind==='pdf')return previewPDF(data,view,active)
    else return mediaPreview(data,type,a.name,view,active)
  }catch(e){view.replaceChildren(W('div','att-message','预览失败：'+e.message))}
}
// setEditable() changes the view, not the document. Existing attachment
// node views do not receive update() on that transition.
const refreshMode=new WeakMap()
export const Attachment=Node.create({
  addProseMirrorPlugins(){
    return [new Plugin({view(view){
      let editable=view.editable
      return {update(v){
        if(editable===v.editable)return
        editable=v.editable
        for(const card of v.dom.querySelectorAll('.attachment-card'))refreshMode.get(card)?.()
      }}
    }})]
  },
  name:'attachment',group:'block',atom:true,selectable:true,draggable:false,
  addAttributes(){return Object.fromEntries(Object.entries({name:'未命名附件',mime:'application/octet-stream',data:'',assetId:null,size:0,open:false}).map(([k,d])=>[k,{default:d,rendered:false}]))},
  // Raw rich-HTML imports get a label, never silently bring embedded binary bytes into the vault.
  renderHTML({node}){return ['div',{'data-attachment-label':''},'附件：'+node.attrs.name]},
  addNodeView(){
    return ({node,editor,getPos})=>{
      let current=node,shown=null,shownKind='',serial=0,disposePreview
      const dom=W('section','attachment-card'),header=W('div','att-header'),glyph=W('span','att-glyph'),info=W('div','att-info'),title=W('strong'),meta=W('small'),tools=W('div','att-actions'),view=W('div','att-preview')
      dom.contentEditable='false';glyph.innerHTML=icon('FileText',21)
      info.append(title,meta);header.append(glyph,info,tools);dom.append(header,view)
      let ax
      const release=()=>{serial++;if(disposePreview){disposePreview();disposePreview=null}}
      function set(attrs){
        const p=editor.isDestroyed?undefined:getPos()
        if(typeof p!=='number'||!editor.isEditable)return false
        const {state,view:pm}=editor
        if(!state.doc.nodeAt(p)?.eq(current))return false
        pm.dispatch(state.tr.setNodeMarkup(p,undefined,{...current.attrs,...attrs}))
        return true
      }
      async function download(){
        if(!attachmentValid(current.attrs))return
        const attrs=current.attrs
        let payload
        try{payload=await readAsset(attrs)}catch(e){return toast('附件下载失败：'+e.message,true)}
        if(editor.isDestroyed||current.attrs!==attrs)return
        const u=URL.createObjectURL(new Blob([payload],{type:'application/octet-stream'}))
        const a=W('a');a.href=u;a.download=current.attrs.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),15000)
      }
      async function edit(mode){
        const a=current.attrs,nameLabel=mode==='rename'?'重命名附件':'编辑文本附件'
        if(!editor.isEditable||!attachmentValid(a)||mode==='text'&&!editableText(a,ext(a.name)))return
        let originalText,bom=false
        if(mode==='text'){
          try{
            const bytes=await readAsset(a)
            bom=bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf
            originalText=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
            if(originalText.includes('\x00'))throw Error('不是纯文本')
          }catch(e){return toast('只能编辑有效的 UTF-8 文本：'+e.message,true)}
          if(editor.isDestroyed||!editor.isEditable||current.attrs!==a||typeof getPos()!=='number')return
        }
        const d=modal(nameLabel,'<form class="att-edit"><label><span></span><div class="att-field"></div></label><footer><button class="primary" type="submit">保存</button></footer></form>')
        const field=mode==='rename'?W('input'):W('textarea');field.name=mode;field.value=mode==='rename'?a.name:originalText;field.required=mode==='rename';if(mode==='rename')field.maxLength=140
        d.querySelector('.att-edit label span').textContent=mode==='rename'?'文件名':'文本内容（UTF-8）'
        d.querySelector('.att-field').append(field)
        const initial=field.value,submit=d.querySelector('button[type=submit]')
        const valid=()=>field.isConnected&&d.open&&!editor.isDestroyed&&editor.isEditable&&current.attrs===a
        field.focus()
        d.querySelector('form').onsubmit=e=>{
          e.preventDefault()
          if(submit.disabled)return
          if(!valid())return toast('附件已改变，请重新打开编辑。',true)
          if(field.value===initial){closeModal();return}
          if(mode==='rename'){
            const name=tidyName(field.value)
            if(ext(name)!==ext(a.name)){toast('重命名不能更改文件扩展名',true);return}
            if(set({name}))closeModal()
            return
          }
          // Textareas normalize CRLF to LF. Preserve Windows line endings and
          // the original UTF-8 BOM on edit, and do not rewrite unchanged bytes.
          const crlf=originalText.includes('\r\n')&&!/[\r\n]/.test(originalText.replaceAll('\r\n',''))
          const text=crlf?field.value.replaceAll('\n','\r\n'):field.value
          const b=new TextEncoder().encode((bom?'\ufeff':'')+text)
          if(b.length>LIMIT){toast('内容超过附件大小上限',true);return}
          submit.disabled=true;field.readOnly=true
          return trackDesktopWork(async()=>{
            try{
              const attrs=await resource(b,a.mime)
              if(!valid()||!set(attrs))return toast('附件已改变，未覆盖新内容。',true)
              closeModal()
            }catch(e){toast('写入附件失败：'+e.message,true)}
            finally{submit.disabled=false;field.readOnly=false}
          })
        }
      }
      function replace(){
        if(!editor.isEditable)return
        const original=current.attrs
        const input=W('input');input.type='file'
        input.onchange=()=>trackDesktopWork(async()=>{
          const f=input.files?.[0];if(!f)return
          try{
            const next=await importFile(f)
            if(current.attrs!==original||!set({...next,open:original.open}))throw Error('附件或模式已改变，未替换')
          }catch(e){toast(e.message,true)}
        })
        input.click()
      }
      function copy(){
        const p=editor.isDestroyed?undefined:getPos()
        if(typeof p!=='number'||!editor.isEditable)return
        const {state,view:pm}=editor
        pm.dispatch(state.tr.insert(p+current.nodeSize,current.copy()))
      }
      function remove(){
        const p=editor.isDestroyed?undefined:getPos()
        if(typeof p!=='number'||!editor.isEditable)return
        editor.view.dispatch(editor.state.tr.delete(p,p+current.nodeSize))
      }
      function removeConfirm(){
        const d=modal('移除附件','<p>从当前笔记中移除此附件？可以使用撤销恢复。</p><footer><button type="button" class="danger">移除附件</button></footer>')
        d.querySelector('button.danger').onclick=()=>{closeModal();remove()}
      }
      let temporary=null
      const toggle=()=>{
        if(editor.isEditable)set({open:!current.attrs.open})
        else{temporary=!(temporary??current.attrs.open);render()}
      }
      const dl=action('下载附件','Download',download)
      const large=action('打开大预览','ArrowUpRight',()=>{
        const d=modal(current.attrs.name,'<div class="att-preview att-full-preview"></div>','att-full-dialog')
        const pane=d.querySelector('.att-full-preview')
        const dispose=renderPreview(current.attrs,pane,()=>pane.isConnected)
        if(dispose)d.addEventListener('close',dispose,{once:true})
      })
      const open=action('展开预览','ChevronDown',toggle)
      async function checkText(){
        const attrs=current.attrs
        ax.children[2].hidden=true
        if(ax.hidden||!editableText(attrs,ext(attrs.name)))return
        try{
          const decoded=new TextDecoder('utf-8',{fatal:true}).decode(await readAsset(attrs))
          if(!editor.isDestroyed&&current.attrs===attrs&&!ax.hidden&&!decoded.includes('\x00'))ax.children[2].hidden=false
        }catch{/* Non-UTF-8 or missing files may be previewed, never overwritten. */}
      }
      const menu=action('更多附件操作','Ellipsis',()=>{
        ax.hidden=!ax.hidden;menu.setAttribute('aria-expanded',String(!ax.hidden));checkText()
      })
      menu.setAttribute('aria-expanded','false')
      ax=W('div','att-menu');ax.hidden=true
      ax.append(action('复制附件卡片','Copy',copy),action('重命名附件','Pencil',()=>edit('rename')),action('编辑文本附件','FileText',()=>edit('text')),action('替换附件文件','Upload',replace),action('移除附件','Trash2',removeConfirm))
      tools.append(dl,large,open,menu,ax)
      function render(){
        const a=current.attrs,isOpen=temporary??a.open,kind=ext(a.name),type=names[kind]
        title.textContent=a.name;title.title=a.name
        large.hidden=!type
        meta.textContent=(a.name.includes('.')?kind.toUpperCase():'文件')+' · '+(a.size<1024?a.size+' B':a.size<1048576?(a.size/1024).toFixed(1)+' KB':(a.size/1048576).toFixed(1)+' MB')
        open.title=isOpen?'收起预览':'展开预览';open.setAttribute('aria-expanded',String(isOpen));open.setAttribute('aria-label',open.title)
        menu.hidden=!editor.isEditable
        if(menu.hidden){ax.hidden=true;menu.setAttribute('aria-expanded','false')}
        checkText()
        view.hidden=!isOpen
        if(!isOpen){if(shown!==null){release();view.replaceChildren();shown=null}return}
        if(shown===(a.assetId||a.data)&&shownKind===kind)return
        shown=a.assetId||a.data;shownKind=kind;release()
        const token=serial
        view.replaceChildren(W('div','att-message','正在读取预览…'))
        requestAnimationFrame(()=>{
          if(serial!==token||!dom.isConnected)return
          disposePreview=renderPreview(a,view,()=>serial===token&&dom.isConnected)
        })
      }
      refreshMode.set(dom,()=>{temporary=null;render()})
      render()
      return {dom,update(n){if(n.type!==current.type)return false;current=n;temporary=null;render();return true},
        selectNode(){dom.classList.add('ProseMirror-selectednode')},deselectNode(){dom.classList.remove('ProseMirror-selectednode');ax.hidden=true;menu.setAttribute('aria-expanded','false')},
        stopEvent:e=>!!e.target.closest?.('.att-actions,.att-preview'),ignoreMutation:()=>true,destroy:release}
    }
  }
})
