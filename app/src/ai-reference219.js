import {esc as h,icon} from './ui.js'
import {aiFileAccept} from './ai-attachments219.js'

export const referenceSections=[
 ['attachments','附件','Paperclip'],['notes','笔记','FileText'],['folders','文件夹','Folder'],['library','笔记库','BookOpen']
]
export const referenceCheck=()=>`<span class="cp-ref-check" aria-hidden="true">${icon('Check',12)}</span>`
export function referenceMarkup({refTab,whole},body){
 const hasBody=['attachments','notes','folders'].includes(refTab)
 const nav=`<nav class="cp-ref-nav" aria-label="引用来源">${referenceSections.map(([id,label,glyph])=>{
  const lib=id==='library',expanded=refTab===id
  return `<button type="button" id="cp-ref-${id}" data-cp-ref-tab="${id}" ${lib?`role="checkbox" aria-checked="${whole}" data-copilot="whole-library"`:`aria-expanded="${expanded}" ${expanded?'aria-controls="cp-ref-body"':''}`}>${icon(glyph,16)}<span class="cp-ref-label">${label}</span>${lib?referenceCheck():'<span class="cp-ref-arrow">'+icon('ChevronRight',14)+'</span>'}</button>`
 }).join('')}</nav>`
 return `<div class="cp-ref-columns" data-reference-detail="${hasBody}" data-cp-ref-current="${refTab}">
  <section class="cp-ref-card cp-ref-main" aria-labelledby="cp-ref-title"><h3 id="cp-ref-title">添加引用</h3>${nav}</section>
  ${hasBody?`<section class="cp-ref-card cp-ref-child" id="cp-ref-body" tabindex="0" aria-labelledby="cp-ref-${refTab}"><div class="cp-ref-detail-inner">${body}</div></section>`:''}</div>`
}
export function attachmentPicker({attachment}){
 const a=attachment||{},busy=a.pending?'disabled':'',webBusy=a.pending==='web'
 return `<div class="cp-attachment-picker">
  <label class="cp-attachment-file">${icon('FileUp',17)}<span>选择本机文件</span><input data-cp-attach-input aria-label="选择本机附件" type="file" multiple accept="${h(aiFileAccept)}" ${busy}></label>
  <div class="cp-web-link">
   <label class="cp-web-label" for="cp-web-url">网页链接</label>
   <div class="cp-web-row" aria-busy="${webBusy}"><input id="cp-web-url" data-cp-web-url type="text" inputmode="url" autocomplete="off" spellcheck="false" maxlength="1600" value="${h(a.url)}" placeholder="https://…" ${a.pending?'readonly':''}><button type="button" data-copilot="preview-web" ${busy}>${webBusy?'读取中…':'读取'}</button></div>
  </div>
  ${a.pending?`<div class="cp-web-working"><span role="status">${webBusy?'正在读取公开网页…':'正在本机读取…'}</span><button type="button" data-copilot="cancel-attach">停止</button></div>`:''}
  ${a.web?`<div class="cp-attachment-preview"><strong title="${h(a.web.label)}">${h(a.web.label)}</strong><pre tabindex="0" aria-label="网页正文预览">${h(a.web.text)}</pre><div class="cp-web-result"><span role="status">读取成功</span><button type="button" data-copilot="add-web-result">加入引用</button></div></div>`:''}
 </div>`
}
