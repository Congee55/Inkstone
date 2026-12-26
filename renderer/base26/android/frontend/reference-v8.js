// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  const base=window.InkstoneMobileReferenceReader;
  if(!base)throw Error('Missing bundled reference extractor');
  function localName(file) {
    return String(file.name).replace(/[\u0000-\u001f\u007f]/g,'').slice(0,120);
  }
  window.MobileAiReference=Object.freeze({
    async extract(file,signal) {
      try {
        const v=await base.file(file,signal);
        return {ok:true,name:localName(file),text:v.text||'',...(v.kind==='image'?{mediaType:'image/jpeg',dataUrl:v.dataURL}:{})};
      } catch(e){return {ok:false,message:String(e?.message||'未读到文件。').slice(0,220)};}
    },
    async readUrl(request,url) {
      try{
        const r=await request('manageMobileAiReference',{action:'readUrl',url});
        if(!r?.ok || typeof r.raw!=='string' || r.raw.length>307200 || !['text/plain','text/html'].includes(r.mediaType))
          throw Error(r?.message||'未读到网页正文。');
        const text=base.web(r.raw,r.mediaType==='text/html');
        return {ok:true,name:String(r.name||'网页链接').slice(0,120),text,mediaType:r.mediaType};
      }catch(e){return {ok:false,message:String(e?.message||'未读到网页正文。').slice(0,220)};}
    }
  });
})();
