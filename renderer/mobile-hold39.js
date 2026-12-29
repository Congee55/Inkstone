// The settings route must expose the same local-only Resume action as the cloud badge.
const InkHold39=(()=>{let check,go,surface,entry,button,pending=false;
 function paint(){if(!surface||!entry)return;const active=!!check?.();
  if(active){if(entry.previousElementSibling!==surface)surface.after(entry);button.disabled=pending}else entry.remove()}
 function bind(c,g){check=c;go=g;paint()}
 function mount(a){if(surface!==a){entry?.remove();surface=a;entry=document.createElement('p');const label=document.createElement('span');label.textContent='此库的同步已暂停；继续后重新核对。 ';button=document.createElement('button');button.type='button';button.textContent='继续同步';entry.append(label,button);button.onclick=async e=>{if(!e.isTrusted||!check?.()||pending)return;pending=true;paint();try{await go()}catch{label.textContent='尚未确认恢复。请检查连接后重试。 '}finally{pending=false;paint()}}}paint()}
 return {bind,mount}
})();
