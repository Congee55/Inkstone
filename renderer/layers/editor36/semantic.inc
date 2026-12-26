 // C36: keep schema and rich content; discard only known transport/identity attributes.
 const technical=new Set(['createdAt','updatedAt','originDeviceId','deviceId','updated','revision','variant35','source35','sourceTime35']);
 function cloneNode(node,semantic=false){return visit(structuredClone(node));function visit(b){if(!b||typeof b!=='object'||Array.isArray(b)||typeof b.type!=='string')throw Error('无效的正文节点。');
  const x={...b};for(const k of technical)delete x[k];if(b.attrs){const a={...b.attrs};for(const k of technical)a[k]!==undefined&&delete a[k];if(semantic){delete a.blockId;if(b.type==='attachment'||b.type==='image')delete a.attachmentUuid}
   if(Object.keys(a).length)x.attrs=a;else delete x.attrs}
  if(b.content!==undefined){if(!Array.isArray(b.content))throw Error('无效的正文结构。');x.content=b.content.map(visit)}
  return x
 }}
 // Semantic projection only: do not call this on the stored/committed raw doc.
 // Ordinary collapsible HTML whitespace, NUL, ZWSP and BOM are editor padding
 // only in unmarked plain text of terminal top-level paragraphs. Layout spaces
 // (e.g. NBSP), bidi/joining characters, hard breaks and all structure survive.
 const padding36=/^[\t\n\f\r \u0000\u200b\ufeff]*$/u;
 function plain36(b,allowed){return Object.keys(b).every(k=>allowed.includes(k))&&(!b.attrs||Object.values(b.attrs).every(v=>v===null))&&(!b.marks||Array.isArray(b.marks)&&b.marks.length===0)}
 function placeholder(b){return b?.type==='paragraph'&&plain36(b,['type','content','attrs','marks'])&&(!b.content||b.content.every(t=>t.type==='text'&&plain36(t,['type','text','attrs','marks'])&&typeof t.text==='string'&&padding36.test(t.text)))}
 function content(n){if(!n||n.trash||n.deleted||n.doc?.type!=='doc'||!Array.isArray(n.doc.content))throw Error('无法核对正文。');
  const doc=cloneNode(n.doc,true);while(doc.content.length&&placeholder(doc.content.at(-1)))doc.content.pop();
  const days=n.doc.content.map((b,i)=>b.type==='heading'&&/^b-journal-day-\d{4}-\d{2}-\d{2}$/.test(b.attrs?.blockId)?[i,b.attrs.blockId]:null).filter(Boolean);
  return normal({title:n.title,folder:n.folder,tags:n.tags,star:n.star,doc,days,dailyDate:days.length?undefined:n.dailyDate,choices:n.metaChoices35})
 }
