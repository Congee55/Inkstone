/* Enhance only the public-link form; publishing remains bound to the existing trusted confirmation. */
const Ink27Share=(()=>{
 const paths={eye:'<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.6"/>',off:'<path d="m3 3 18 18M10 6q7-2 12 6l-3 4M6 7l-4 5q5 8 15 5"/>',globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',key:'<circle cx="16" cy="8" r="5"/><path d="m12 12-9 9v-5l6-6"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v1"/>'};
 const svg=n=>'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" role="presentation" aria-hidden="true">'+paths[n]+'</svg>';
 return function(panel){if(!panel||panel.dataset.c27||document.body.classList.contains('ink-mobile'))return;panel.dataset.c27='1';const q=id=>panel.querySelector('#share-'+id),hint=panel.querySelector('.share-hint');hint?.insertAdjacentHTML('afterbegin',svg('info'));if(!q('server'))return;
  for(const [key,glyph] of [['server','globe'],['secret','key']]){const input=q(key),holder=document.createElement('span');holder.className='c27-field';input.replaceWith(holder);holder.innerHTML=svg(glyph);holder.append(input);if(key==='secret'){const eye=document.createElement('button');eye.type='button';eye.className='c27-eye';
   function mask(on){input.type=on?'text':'password';eye.innerHTML=svg(on?'off':'eye');eye.setAttribute('aria-label',on?'隐藏密钥':'显示密钥');eye.setAttribute('aria-pressed',String(on))}
   mask(false);eye.onclick=e=>{if(e.isTrusted)mask(input.type==='password')};holder.append(eye);new MutationObserver(()=>{if(panel.hidden)mask(false)}).observe(panel,{attributes:true,attributeFilter:['hidden']})}}
  const form=panel.querySelector('.share-service'),prefs=form.querySelector('.share-credentials'),actions=form.querySelector('.share-credentials-actions');
  if(prefs&&actions){const line=document.createElement('div');line.className='c27-prefs';prefs.replaceWith(line);line.append(prefs,actions);const msg=q('credential-state');if(msg){msg.classList.add('c27-state');prefs.append(msg)}}
 }
})();
