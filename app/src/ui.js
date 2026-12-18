import {
  createElement, CirclePlus, Plus, Check, ChevronDown, ChevronRight, ChevronLeft,
  ChevronsDownUp, ChevronsUpDown, PanelLeftClose, PanelLeftOpen, ArchiveRestore, FileText,
  NotebookPen, NotebookTabs, Folder, FolderOpen, FolderPlus, Settings2, Trash2,
  CheckSquare, ListTodo, Star, Search, CalendarDays, History, Copy, Link2, Trash,
  Moon, Sun, Laptop, Command, Menu, X, Ellipsis, Tags, Tag, Pin, BookOpen, Pencil,
  PencilLine, Undo2, Redo2, PaintRoller, Baseline, Bold, Italic, Underline, Strikethrough, Superscript, Subscript, AArrowUp, Highlighter,
  Eraser, Heading1, Heading2, Heading3, List, ListOrdered, Quote, Code, SquareCode, Table2,
  Image, Minus, SquareChevronDown, Maximize2, Minimize2, ListTree, ListCollapse, LayoutTemplate,
  Download, Upload, FileDown, FileUp, Waypoints, Split, Rows3, Columns3, BetweenHorizontalStart,
  DatabaseBackup, Lock, ShieldQuestion, ShieldCheck, HelpCircle, Keyboard, FilePlus2, SquarePen, BadgeCheck,
  HardDrive, Book, ArrowUpRight, ArrowLeft, ArrowRight, MoveRight, MoveHorizontal, FileClock, RefreshCcw, Text,
  Printer, Hash, AlignLeft, CornerDownLeft, CircleAlert, PanelTop, CheckCheck, Files,
  ArrowDown, ArrowUp, Type, PaintBucket, Square, CircleCheck, Expand, SwatchBook, Dot, Info,
  Braces, TextSearch, ListChecks, Link, Notebook, Brackets, BookMarked, Sparkles, Crop, Grip, Paperclip, AlignCenter, AlignRight, TableCellsMerge, TableCellsSplit, WrapText, SlidersHorizontal, Palette, Heading4, Heading5, Heading6, Scissors, ClipboardPaste, Wrench, Globe
} from 'lucide'
const icons={CirclePlus,Plus,Check,ChevronDown,ChevronRight,ChevronLeft,ChevronsDownUp,ChevronsUpDown,PanelLeftClose,PanelLeftOpen,ArchiveRestore,FileText,NotebookPen,NotebookTabs,Folder,FolderOpen,FolderPlus,Settings2,Trash2,CheckSquare,ListTodo,Star,Search,CalendarDays,History,Copy,Link2,Trash,Moon,Sun,Laptop,Command,Menu,X,Ellipsis,Tags,Tag,Pin,BookOpen,Pencil,PencilLine,Undo2,Redo2,PaintRoller,Baseline,Bold,Italic,Underline,Strikethrough,Superscript,Subscript,AArrowUp,Highlighter,Eraser,Heading1,Heading2,Heading3,List,ListOrdered,Quote,Code,SquareCode,Table2,Image,Minus,SquareChevronDown,Maximize2,Minimize2,ListTree,ListCollapse,LayoutTemplate,Download,Upload,FileDown,FileUp,Waypoints,Split,Rows3,Columns3,BetweenHorizontalStart,DatabaseBackup,Lock,ShieldQuestion,ShieldCheck,HelpCircle,Keyboard,FilePlus2,SquarePen,BadgeCheck,HardDrive,Book,ArrowUpRight,ArrowLeft,ArrowRight,MoveRight,MoveHorizontal,FileClock,RefreshCcw,Text,Printer,Hash,AlignLeft,CornerDownLeft,CircleAlert,PanelTop,CheckCheck,Files,ArrowDown,ArrowUp,Type,PaintBucket,Square,CircleCheck,Expand,SwatchBook,Dot,Info,Braces,TextSearch,ListChecks,Link,Notebook,Brackets,BookMarked,Sparkles,Crop,Grip,Paperclip,AlignCenter,AlignRight,TableCellsMerge,TableCellsSplit,WrapText,SlidersHorizontal,Palette,Heading4,Heading5,Heading6,Scissors,ClipboardPaste,Wrench,Globe}
const cached = new Map()
export function icon(name,size=17) {
  if (!name) return ''
  if(name==='ShieldBolt')return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 22s7.5-3.15 7.5-9.7v-6L12 3 4.5 6.3v6C4.5 18.85 12 22 12 22z"/><path d="m12.7 8.3-2.7 4.2h3.6l-2.1 3.5"/></svg>`
  const key=name+size
  if(!cached.has(key)) {
    if (!icons[name]) throw new Error('Unknown icon '+name)
    const svg=createElement(icons[name])
    for(const [k,v] of Object.entries({width:size,height:size,'stroke-width':1.8,'aria-hidden':true,focusable:false}))svg.setAttribute(k,v)
    cached.set(key,svg.outerHTML)
  }
  return cached.get(key)
}
export const $=(sel,root=document)=>root.querySelector(sel)
export const $$=(sel,root=document)=>[...root.querySelectorAll(sel)]
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const uid=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16)).join('')
export const dateKey=(d=new Date())=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
export const timeStr=(n)=>new Date(n).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
export const title=n=>n?.title.trim()||'无标题笔记'
// Keep generated copies within the same limit as title editing and sync.
export const copyTitle=(n,suffix='（副本）')=>title(n).slice(0,140-suffix.length).replace(/[\uD800-\uDBFF]$/,'')+suffix
export function btn(action,label,name,extra='',size=17){return `<button type="button" class="icon-btn" data-act="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${icon(name,size)}</button>`}
export function row(action,label,name,extra='',hint=''){return `<button type="button" class="menu-row" data-act="${action}" ${extra}>${icon(name)}<span>${esc(label)}</span>${hint?' <small>'+esc(hint)+'</small>':''}</button>`}
let toastTimer
export function toast(msg,urgent=false){
  const el=$('#toast');el.textContent=msg;el.classList.toggle('warn',urgent);el.classList.add('show')
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),urgent?5500:2400)
}
let popupTrigger,focusTrigger
function setPopupTrigger(anchor){
  popupTrigger?.setAttribute('aria-expanded','false')
  popupTrigger=anchor?.getAttribute?.('aria-controls')==='popup'?anchor:null
  popupTrigger?.setAttribute('aria-expanded','true')
}
export function closePop(restore=false){
  const p=$('#popup')
  if(restore===true&&focusTrigger?.isConnected)focusTrigger.focus({preventScroll:true})
  focusTrigger=null
  p.onkeydown=null
  setPopupTrigger()
  p.hidden=true;p.className='';p.innerHTML='';delete p.dataset.owner
}
export function pop(anchor,html,cls='') {
  const p=$('#popup')
  const r=anchor.getBoundingClientRect()
  const owner=anchor.dataset.act
  if(!p.hidden&&owner&&p.dataset.owner===owner&&!anchor.closest?.('#popup')){closePop();return null}
  focusTrigger=anchor?.focus?anchor:null
  p.onkeydown=null
  setPopupTrigger(anchor)
  p.dataset.owner=owner||''
  p.className=cls;p.innerHTML=html;p.hidden=false
  const width=p.offsetWidth,height=p.offsetHeight
  p.style.left=Math.max(8,Math.min(innerWidth-width-8,r.left))+'px'
  p.style.top=(r.bottom+height+10<innerHeight?r.bottom+6:Math.max(8,r.top-height-6))+'px'
  return p
}
export function modal(heading,html,cls=''){
  closePop()
  const m=$('#modal')
  m.className=cls
  m.innerHTML=`<header><h2 id="modal-title">${esc(heading)}</h2>${btn('close','关闭','X')}</header><div class="modal-body">${html}</div>`
  if(!m.open)m.showModal()
  requestAnimationFrame(()=>m.querySelector('[autofocus]')?.focus())
  return m
}
export function closeModal(){const m=$('#modal');if(m.open)m.close();m.innerHTML=''}
export function form(heading,html,submit,handler,{danger=false,cls=''}={}){
  const m=modal(heading,`<form>${html}<footer><button type="button" class="neutral" data-act="close">取消</button><button type="submit" class="${danger?'danger':'primary'}">${esc(submit)}</button></footer></form>`,cls)
  $('form',m).onsubmit=e=>{e.preventDefault();const fields=new FormData(e.target);const result=handler(fields);if(result!==false)closeModal()}
  return m
}
export function download(filename,content,mime){
  const url=URL.createObjectURL(new Blob([content],{type:mime}))
  const a=document.createElement('a');a.href=url;a.download=filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-');document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)
}
export function countText(t){
  // An English word or number next to Chinese must not consume the CJK run.
  return (t.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}])+/gu)||[]).length
}
export const bytes=n=>n>1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'

