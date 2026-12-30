// This input is a new, sanitized export fragment, never the live editor or its stored document.
function inkExport42(fragment,bodyAlign){
 const allowed=['left','center','right','justify'];
 for(const el of fragment.querySelectorAll('p')){
  if(el.closest('td,th,pre,code'))continue;
  if(!el.style.textAlign&&allowed.includes(bodyAlign)&&bodyAlign!=='left')el.style.textAlign=bodyAlign;
  if(el.style.textAlign==='justify'){el.style.whiteSpace='pre-wrap';el.style.textAlignLast='start'}
 }
 return fragment
}
