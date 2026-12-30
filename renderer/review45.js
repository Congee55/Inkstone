// Device-local display preference. Never dispatch a document transaction for wrapping.
const InkView45=(()=>{
 const key='inkstone.display.code-wrap.v1',listeners=new Set();
 const read=()=>{try{return localStorage.getItem(key)==='on'}catch{return false}};
 let value=read();
 const publish=v=>{value=v;for(const f of listeners)f(v);for(const e of document.querySelectorAll('[data-code-wrap45]'))e.checked=v};
 function change(v){try{localStorage.setItem(key,v?'on':'off')}catch{return false}publish(v);return true}
 window.addEventListener('storage',e=>{if(e.key===key||e.key===null)publish(read())});
 function bind(f){listeners.add(f);f(value);return ()=>listeners.delete(f)}
 function switchControl(cb){
  const holder=document.createElement('span'),track=document.createElement('i');holder.className='ink-switch45';track.setAttribute('aria-hidden','true');holder.append(cb,track);return holder
 }
 function setting(root){
  const font=root?.querySelector('[data-setting="codeFont"]'),row=font?.closest('label,.ink-pref-row');
  if(!row||root.querySelector('[data-code-wrap45]'))return;
  const el=document.createElement('label'),name=document.createElement('span'),box=document.createElement('input');
  el.className='ink-setting-row ink-codepref45';name.textContent='代码块自动换行';box.type='checkbox';box.className='ink-switch-input45';box.setAttribute('role','switch');box.dataset.codeWrap45='';box.checked=value;el.append(name,switchControl(box));(row.closest('.ink-font-grid')||row).after(el);
  box.onchange=()=>{if(!change(box.checked)){box.checked=value;box.setCustomValidity('无法保存本机显示设置');box.reportValidity()}else box.setCustomValidity('')};
 }
 function keepSelection(s,doc,pos){
  if(!s||s.empty)return false;
  // AllSelection may not be a TextSelection and a block-edge / padding hit may not map to a position.
  if(s.from===0&&s.to===doc.content.size)return true;
  return s.$cursor!==undefined&&Number.isInteger(pos)&&s.from<=pos&&pos<=s.to
 }
 return {on:()=>value,change,bind,switchControl,setting,keepSelection};
})();
const InkBoard45=(()=>{
 function diagnostic(section,s,show,report){
  let d=section.querySelector(':scope > [data-write38]');
  if(!show||!s?.diag38){d?.remove();return}
  if(!d){d=document.createElement('details');d.dataset.write38='';const label=document.createElement('summary'),txt=document.createElement('pre'),copy=document.createElement('button');
   label.textContent='脱敏诊断';copy.textContent='复制诊断';copy.type='button';copy.onclick=async()=>{try{if(!navigator.clipboard?.writeText)throw Error();await navigator.clipboard.writeText(txt.textContent);copy.textContent='已复制'}catch{const range=document.createRange();range.selectNodeContents(txt);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);copy.textContent='已选中，可手动复制'}};d.append(label,txt,copy);section.append(d)}
  const txt=d.querySelector('pre'),v=report(s);if(txt.textContent!==v){txt.textContent=v;d.querySelector('button').textContent='复制诊断'}
 }
 return {diagnostic};
})();
