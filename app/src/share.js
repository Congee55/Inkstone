import {themedConfirmation} from './themed-confirm.js'
import {Fragment,Slice} from '@tiptap/pm/model'
import {captureSlice,wikiName} from './doc-identity.js'
import {imageData} from './asset-store.js'
import {parseCrop} from './editor-nodes.js'
import {makeContent,exportHTML} from './export-formats.js'
import {md} from './files.js'
import {trackDesktopWork} from './desktop-work.js'
import {$,$$,icon,esc,title,modal,download,toast} from './ui.js'

const bridge=()=>['inkShareStart','inkSharePoll','inkShareCancel'].every(k=>typeof globalThis[k]==='function')
const button=(name,label,glyph,kind='neutral')=>'<button type="button" id="share-'+name+'" class="'+kind+'">'+icon(glyph,15)+label+'</button>'
const when=ms=>new Date(ms).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const row=(what,detail,content)=>'<div class="share-row"><div><strong>'+what+'</strong>'+(detail?'<small>'+detail+'</small>':'')+'</div>'+content+'</div>'
const toggle=(name,text,initial=false)=>'<input type="checkbox" role="switch" id="share-'+name+'" aria-label="'+text+'" '+(initial?'checked':'')+'>'
const safeTags=new Set('p br strong b em i u s del sub sup code pre blockquote hr h1 h2 h3 h4 h5 h6 mark table thead tbody tfoot tr th td ul li ol details summary span div'.split(' '))
const slug=/^(?![a-f0-9]{32}$)[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
const publicURL=(server,item)=>server+'/share/'+(item.alias||item.id)
function snapshotTree(root){
 const children=[]
 for(const n of root.childNodes){
  if(n.nodeType===Node.TEXT_NODE)children.push(n.data)
  else if(n.nodeType===Node.ELEMENT_NODE){
   const inner=snapshotTree(n)
   if(safeTags.has(n.localName))children.push([n.localName,inner])
   else children.push(...inner)
  }
 }
 return children
}
// Serialized editor nodes, never the live DOM (which includes UI buttons,
// hidden history, preview cards and local identifiers). The online snapshot,
// Markdown and clipboard paths never resolve or read an asset.
function sanitize(editor){
 const template=document.createElement('template')
 template.innerHTML=editor.getHTML()
 const root=template.content
 for(const a of $$('a',root))a.replaceWith(...a.childNodes)
 for(const a of $$('[data-attachment-label],[data-attachment]',root))a.replaceWith(document.createTextNode('［附件已省略］'))
 const images=$$('img',root)
 for(const img of images)img.replaceWith(document.createTextNode('［图片已省略］'))
 for(const n of $$('[title],[alt]',root)){n.removeAttribute('title');n.removeAttribute('alt')}
 return template.innerHTML
}
// Optional local-only images are rendered to fresh PNGs. Never leak the
// original EXIF, filename or hidden pixels of a cropped image.
async function illustrated(editor){
 const template=document.createElement('template')
 template.innerHTML=editor.getHTML()
 const root=template.content
 for(const a of $$('a',root))a.replaceWith(...a.childNodes)
 for(const a of $$('[data-attachment-label],[data-attachment]',root))a.replaceWith(document.createTextNode('［附件已省略］'))
 const attrs=[]
 editor.state.doc.descendants(n=>{if(n.type.name==='image')attrs.push(n.attrs)})
 const images=$$('img',root)
 if(images.length!==attrs.length)throw Error('图片顺序无法核实，未导出。')
 for(const [i,node] of images.entries()){
  const a=attrs[i],crop=a.crop?parseCrop(a.crop):[0,0,1,1]
  if(!crop)throw Error('图片裁剪范围无效，未导出。')
  const im=new Image()
  im.src=await imageData(a)
  await im.decode()
  const [x,y,w,h]=crop,sw=w*im.naturalWidth,sh=h*im.naturalHeight
  const ratio=Math.min(1,1920/sw,1920/sh)
  const c=document.createElement('canvas')
  c.width=Math.max(1,Math.round(sw*ratio));c.height=Math.max(1,Math.round(sh*ratio))
  c.getContext('2d').drawImage(im,x*im.naturalWidth,y*im.naturalHeight,sw,sh,0,0,c.width,c.height)
  const picture=document.createElement('img')
  picture.alt='图片';picture.src=c.toDataURL('image/png')
  if(node.hasAttribute('width'))picture.setAttribute('width',node.getAttribute('width'))
  if(node.hasAttribute('data-image-align'))picture.dataset.imageAlign=node.dataset.imageAlign
  node.replaceWith(picture);c.width=c.height=1
 }
 return template.innerHTML
}
function snapshot(name,editor){
 const html=sanitize(editor)
 const view=makeContent({title:name},html)
 // The publication format already has a separate title.
 view.querySelector('.export-title')?.remove()
 const tree=snapshotTree(view)
 const markdown='# '+name+'\n\n'+md.turndown(html).replace(/\\\[\\\[([^\n]+?)\\\]\\\]/g,'[[$1]]')+'\n'
 return {html,tree,markdown}
}
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('')
function serverOrigin(value){
 let u
 try{u=new URL(value.trim())}catch{}
 if(!u||u.protocol!=='https:'||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!value.trim().match(/^https:\/\/[a-z0-9.-]+(?::443)?\/?$/i))throw Error('请填写自建服务的 HTTPS 根地址，不能包含账号、路径或参数。')
 return u.origin
}
async function linkToNote(editor,n,label,unique){
 if(navigator.clipboard?.write&&globalThis.ClipboardItem){
  const mark=editor.schema.marks.wikiTarget.create({targetId:n.id,label:''})
  const slice=new Slice(Fragment.from(editor.schema.text(label,[mark])),0,0)
  const pack=captureSlice(editor.view,slice)
  const types={'text/plain':new Blob([label],{type:'text/plain'}),'text/html':new Blob([pack.html],{type:'text/html'})}
  await navigator.clipboard.write([new ClipboardItem(types)])
  pack.retain(false)
  return '已复制库内引用，可在本窗口另一篇笔记中粘贴。'
 }
 if(!unique||label!=='[['+title(n)+']]')throw Error('仅支持纯文本剪贴板。请用 Ctrl + L 在目标笔记中选择原文，以免指向同名笔记。')
 await navigator.clipboard.writeText(label)
 return '已复制按标题匹配的库内引用。'
}
export function manageShare({note,editor,current,vault,unique}){
 if(!note||note.trash||!editor||editor.isDestroyed)return toast('请先打开一篇笔记。')
 const online=bridge(),credentials=online&&typeof globalThis.inkShareCredential==='function',name=title(note),doc=editor.state.doc,ref='[['+wikiName(name)+']]'
 const tabs=[['local','离线副本','Files'],['internal','库内引用','Link2'],['online','公开链接','Globe']]
 const m=modal('管理分享',
 '<div class="share-window"><div class="share-tabs" role="tablist" aria-label="分享方式">'+
 tabs.map(([key,label,glyph])=>'<button type="button" role="tab" id="share-tab-'+key+'" aria-controls="share-'+key+'" aria-selected="'+(key==='local')+'" tabindex="'+(key==='local'?0:-1)+'">'+icon(glyph,16)+label+'</button>').join('')+
 '</div><div class="share-title">'+icon('FileText',16)+'<strong>'+esc(name)+'</strong><small>仅当前笔记</small></div>'+
 '<section id="share-local" role="tabpanel" aria-labelledby="share-tab-local">'+
 '<div class="share-group">'+
 row('只读网页','可用浏览器离线查看，保留排版与折叠。',button('html','保存 HTML','Download','primary'))+
 row('在网页中附上图片','仅嵌入显示范围内的静态副本，不含附件原件。',toggle('images','在网页中附上图片'))+
 '</div><div class="share-group">'+
 row('Markdown 文本','适合写作、AI 对话和跨软件导入。',button('copy-md','复制 Markdown','Copy'))+
 '<div class="share-actions">'+button('view-md','查看 .md','BookOpen')+button('file-md','保存 .md','FileDown')+'</div></div>'+
 '<p class="share-hint">只生成副本，不上传。分享范围包含折叠正文；不附加标签、历史、附件名和超链接地址。发出后不能远程撤回。</p></section>'+
 '<section id="share-internal" role="tabpanel" aria-labelledby="share-tab-internal" hidden>'+
 '<h3>在同一笔记库中引用</h3><div class="share-input-line"><input aria-label="库内引用" id="share-wiki" readonly value="'+esc(ref)+'">'+button('copy-ref','复制引用','Copy','primary')+'</div>'+
 '<p class="share-hint">请粘贴到同一窗口的另一篇砚记笔记。此引用不会上传内容或给其他人授予访问权；不是可在浏览器打开的网页。'+(!unique?'存在同名笔记，请保留剪贴板格式。':'')+'</p></section>'+
 '<section id="share-online" role="tabpanel" aria-labelledby="share-tab-online" hidden>'+
 '<p class="share-hint">公开链接需要单独部署砚记分享服务。</p>'+
 (online?'<div class="share-group share-service">'+
 '<label>分享服务地址<input id="share-server" inputmode="url" type="url" autocomplete="off" spellcheck="false" placeholder="https://你的分享服务域名"></label>'+
 '<label>专用发布密钥<input type="password" id="share-secret" autocomplete="new-password" maxlength="64" placeholder="输入 64 位发布密钥"></label>'+
 (credentials?'<div class="share-credentials"><label><input type="checkbox" id="share-remember-address">记住服务地址</label><label><input type="checkbox" id="share-remember-secret">本地加密记住密钥</label></div>'+
 '<div class="share-credentials-actions"><span id="share-credential-state" class="share-hint" aria-live="polite"></span>'+button('forget-credential','清除凭据','Trash2')+button('save-credential','保存凭据','ShieldCheck')+'</div>':'')+
 '<div class="share-actions">'+button('connect','查询本篇分享','RefreshCcw')+button('all','查看全部分享','List')+'</div></div>'+
 '<div id="share-remote"></div>':'<p class="share-offline">'+icon('HardDrive',17)+'离线浏览器版不联网。请在 Windows 桌面版配置公开分享，或使用离线副本。</p>')+
 '</section><div id="share-preview" hidden><label for="share-text">Markdown 内容</label><textarea id="share-text" rows="7" readonly spellcheck="false"></textarea></div>'+
 '<div id="share-message" role="status" aria-live="polite"></div></div>','ink-share')
 $('#modal-title',m).insertAdjacentHTML('afterbegin',icon('Globe',20))
 const box=$('.share-window',m),get=k=>$('#share-'+k,box)
 const active=()=>m.open&&box.isConnected
 const stable=()=>active()&&current()===note&&!note.trash&&title(note)===name&&!editor.isDestroyed&&editor.state.doc===doc
 const requireNote=()=>{if(!stable())throw Error('原笔记已发生变化。请关闭并重新打开分享面板。')}
 let local,scope,pending,pageToken,busy=false
 let savedCredential=false,storedFor='',credentialEpoch=0,credentialStarted=false
 const snapshotNow=()=>{requireNote();return local??=snapshot(name,editor)}
 const status=(s,error=false)=>{if(active()){get('message').textContent=s;get('message').classList.toggle('error',error)}}
 function bind(k,fn){
  const target=get(k)
  if(!target)return
  target.onclick=async e=>{
   if(!e.isTrusted||busy||!active()||!target.isConnected||target.disabled)return
   busy=true;box.setAttribute('aria-busy','true');status('')
   try{await fn()}catch(err){status(err?.message||'操作未完成，请重试。',true)}
   finally{busy=false;box.removeAttribute('aria-busy')}
  }
 }
 function view(text){
  get('preview').hidden=false
  get('text').value=text
  get('text').focus({preventScroll:true})
  get('text').scrollIntoView({block:'nearest'})
 }
 async function copy(text,what){
  try{await navigator.clipboard.writeText(text);status('已复制'+what+'。')}
  catch{view(text);get('text').select();status('无法访问剪贴板，请按 Ctrl + C 手动复制。',true)}
 }
 function select(key){
  if(busy)return
  get('preview').hidden=true;get('text').value='';status('')
  for(const [k] of tabs){
   const b=get('tab-'+k)
   b.setAttribute('aria-selected',String(key===k));b.tabIndex=key===k?0:-1
   get(k).hidden=key!==k
  }
  if(key!=='online'&&online){get('secret').value='';get('remote').replaceChildren()}
  if(key==='online'&&credentials&&!credentialStarted){credentialStarted=true;void refreshCredential(true)}
  $('.modal-body',m).scrollTop=0
 }
 for(const [idx,[key]] of tabs.entries()){
  const b=get('tab-'+key)
  b.onclick=()=>select(key)
  b.onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight'].includes(e.key)||busy)return
   e.preventDefault();const next=tabs[(idx+(e.key==='ArrowLeft'?2:1))%3][0]
   select(next);get('tab-'+next).focus()
  }
 }
 bind('copy-ref',async()=>{
  requireNote()
  try{status(await linkToNote(editor,note,ref,unique))}
  catch{get('wiki').select();status('无法复制带标识的引用。可在目标笔记中按 Ctrl + L 选择原文。',true)}
 })
 bind('copy-md',()=>copy(snapshotNow().markdown,'Markdown'))
 bind('view-md',()=>view(snapshotNow().markdown))
 bind('file-md',()=>{download(name+'.md',snapshotNow().markdown,'text/markdown;charset=utf-8');status('已请求保存 Markdown 副本。')})
 bind('html',()=>trackDesktopWork(async()=>{
  requireNote();status('正在制作离线副本…')
  const html=get('images').checked?await illustrated(editor):snapshotNow().html
  const file=await exportHTML({title:name},html)
  requireNote()
  download(name+'.html',file,'text/html;charset=utf-8')
  status('已请求保存离线网页。')
 }))
 if(!online)return
 function reset(){
  get('remote').replaceChildren();get('preview').hidden=true;get('text').value='';status('')
 }
 function paintCredential(){
  if(!credentials||!active())return
  get('forget-credential').disabled=!savedCredential
  get('credential-state').textContent=storedFor?'可使用此服务的已存密钥':'密码和令牌仅保存于本机'
  get('secret').placeholder=storedFor?'留空使用已存密钥':'输入 64 位发布密钥'
 }
 function credentialRoot(){
  try{return serverOrigin(get('server').value)}catch{return ''}
 }
 async function refreshCredential(initial=false){
  if(!credentials)return
  const epoch=++credentialEpoch,server=credentialRoot()
  storedFor='';paintCredential()
  try{
   const value=await globalThis.inkShareCredential({action:'status',server})
   if(!active()||epoch!==credentialEpoch)return
   if(value?.error){savedCredential=true;paintCredential();status(value.error,true);return}
   savedCredential=Boolean(value?.saved)
   if(initial&&!get('server').value&&value?.server)get('server').value=value.server
   if(initial){
    get('remember-address').checked=Boolean(value?.rememberAddress)
    get('remember-secret').checked=Boolean(value?.rememberSecret)
   }
   storedFor=value?.available&&(server||initial)?credentialRoot():''
   paintCredential()
  }catch{if(active()&&epoch===credentialEpoch)status('无法检查本机分享凭据。',true)}
 }
 get('server').oninput=()=>{get('secret').value='';reset();void refreshCredential()}
 get('secret').oninput=reset
 if(credentials){
  paintCredential()
  bind('save-credential',async()=>{
   const server=serverOrigin(get('server').value),secret=get('secret').value.trim()
   const rememberAddress=get('remember-address').checked,rememberSecret=get('remember-secret').checked
   if(!rememberAddress&&!rememberSecret)throw Error('请选择要记住的内容。')
   if(rememberSecret&&(!(storedFor===server&&!secret)&&!/^[a-f0-9]{64}$/.test(secret)))throw Error('请填写 64 位小写十六进制发布密钥。')
   ++credentialEpoch
   get('server').disabled=get('secret').disabled=true
   try{
    const value=await globalThis.inkShareCredential({action:'save',server,secret:rememberSecret?secret:'',rememberAddress,rememberSecret})
    if(value?.error)throw Error(value.error)
    savedCredential=Boolean(value?.saved)
    storedFor=value?.available?server:''
    if(rememberSecret&&value?.available)get('secret').value=''
    paintCredential();status('已保存到此 Windows 账户，不随备份或同步传输。')
   }finally{get('server').disabled=get('secret').disabled=false}
  })
  bind('forget-credential',async()=>{
   ++credentialEpoch
   const value=await globalThis.inkShareCredential({action:'forget'})
   if(value?.error)throw Error(value.error)
   savedCredential=false;storedFor=''
   get('remember-address').checked=get('remember-secret').checked=false
   get('secret').value='';reset()
   paintCredential();status('已清除此设备上的分享凭据。')
  })
 }
 function address(){
  const server=serverOrigin(get('server').value),secret=get('secret').value.trim()
  const useStored=credentials&&!secret&&storedFor===server
  if(!useStored&&!/^[a-f0-9]{64}$/.test(secret))throw Error('请使用独立分享服务的专用发布密钥（64 位小写十六进制）。')
  return useStored?{server,secret,useStored}:{server,secret}
 }
 const clean=()=>{
  get('secret').value=''
  if(get('password'))get('password').value=''
  if(pending)void globalThis.inkShareCancel(pending).catch(()=>{})
 }
 m.addEventListener('close',clean,{once:true})
 async function request(payload,confirmed=false){
  requireNote()
  const auth=address()
  get('server').disabled=get('secret').disabled=true
  const edited=payload.action==='publish'||payload.action==='revoke'
  status(edited?'正在提交，关闭窗口不会撤销已经完成的操作…':'正在核对分享服务…')
  try{
   scope??=await sha('inkstone-share-v1/'+vault+'/'+note.id)
   requireNote()
   pending=await globalThis.inkShareStart({...auth,payload:{scope,...payload},confirmed})
   for(let i=0;i<130;i++){
    if(!active())throw Error('窗口已关闭。')
    const reply=await globalThis.inkSharePoll(pending)
    if(!reply?.pending){
     pageToken=pending
     pending=null
     if(reply?.error||!reply?.result)throw Error(reply?.error||'无法核实结果，请重新查询。')
     requireNote()
     return reply.result
    }
    await new Promise(done=>setTimeout(done,180))
   }
   throw Error('请求超时，请重新查询后再操作。')
  }catch(err){
   if(edited&&active())reset()
   throw Error((err?.message||'分享请求失败。')+(edited?' 请重新查询结果。':''))
  }finally{
   if(pending)void globalThis.inkShareCancel(pending).catch(()=>{})
   pending=null
   get('server').disabled=get('secret').disabled=false
  }
 }
 function showItem(item){
  const server=address().server,box=get('remote'),link=item?publicURL(server,item):''
  box.innerHTML='<h3>单篇分享链接</h3>'+
   (item?'<div class="share-input-line"><input id="share-public" aria-label="分享链接" readonly value="'+esc(link)+'">'+button('copy-public','复制链接','Copy')+'</div>'+
    '<div class="share-actions">'+button('copy-raw','复制 .md 链接','FileText')+(typeof globalThis.inkShareOpen==='function'?button('open-page','打开分享页','ArrowUpRight'):'')+button('revoke','取消分享','Trash2','share-danger')+'</div>'+
    '<small>'+esc(item.views+' 次读取 · '+(item.locked?'有密码':'持链接可读')+' · '+(item.until?(item.until<=Date.now()?'已到期':'有效至 '+when(item.until)):'永久有效'))+'</small>':
    '<p class="share-hint">这篇笔记尚未发布。仅在确认后发送快照，后续编辑不会自动同步。</p>')+
   '<div class="share-group share-options"><label>自定义地址（可选）<span class="share-input-line"><span>/share/</span><input id="share-alias" value="'+esc(item?.alias||'')+'" placeholder="3–40 位小写字母、数字或连字符" maxlength="40" spellcheck="false"></span></label>'+
   '<small>留空生成随机地址。短地址容易被猜到，停用后不可复用。修改短地址不会撤销原随机地址。</small>'+
   row('访问密码',item?.locked?'留空保留原密码，移除保护须先取消分享。':'建议使用与其他账号不同的密码。',toggle('lock','设置访问密码',!!item?.locked))+
   '<input type="password" id="share-password" autocomplete="new-password" maxlength="128" aria-label="自定义密码" placeholder="'+(item?.locked?'留空保留原密码':'至少 10 个字符')+'" '+(item?.locked?'':'hidden')+'>'+
   row('链接有效期','从本次发布起计算。','<select id="share-days" aria-label="链接有效期"><option value="1">1 天</option><option value="7" selected>7 天</option><option value="30">30 天</option><option value="0">永久有效</option></select>')+
   row('显示发布时间','',toggle('time','显示发布时间',true))+row('显示砚记品牌','',toggle('brand','显示砚记品牌',true))+'</div>'+
   '<div class="share-actions">'+button('review',item?'预览更新':'预览分享','BookOpen','primary')+'</div><div id="share-confirm"></div>'
  if(item){
   bind('copy-public',()=>copy(link,'分享链接'))
   bind('copy-raw',()=>copy(link+'.md','Markdown 链接'))
   bind('revoke',()=>revoke(item))
   bind('open-page',async()=>{
    const ticket=pageToken
    const confirmed=await themedConfirmation({title:'在默认浏览器打开',target:link,
     message:'将使用浏览器的网络设置，链接可能保存在浏览历史中。',accept:'打开浏览器',
     onAccept:async()=>{
      if(!active()||pageToken!==ticket)throw Error('分享页面已失效，请重新查询。')
      return globalThis.inkShareOpen({ticket,url:link})
     }})
    if(confirmed)status('已请求使用默认浏览器打开分享页。')
   })
   if(item.locked)get('lock').disabled=true
  }
  if(item?.until&&item.until<=Date.now()){
    $('.share-options',box).remove();get('review').remove()
    get('copy-public').disabled=get('copy-raw').disabled=true
    if(get('open-page'))get('open-page').disabled=true
    status('已到期的快照不能续发。请先取消分享，或等服务清理后换一个新地址发布。')
    return
  }
  get('lock').onchange=()=>{get('password').hidden=!get('lock').checked;get('password').value=''}
  const options=$('.share-options',box)
  options.addEventListener('input',()=>{get('confirm').replaceChildren();get('preview').hidden=true})
  bind('review',()=>{
   const alias=get('alias').value.trim(),password=get('password').value
   if(alias&&!slug.test(alias))throw Error('短地址需 3–40 位小写字母、数字或连字符，首尾不能为连字符，不能是 32 位十六进制编号。')
   if(get('lock').checked&&(!item?.locked||password)&&[...password].length<10)throw Error('访问密码请使用至少 10 个字符。')
   if(password&&password===address().secret)throw Error('访问密码不能与发布密钥相同。')
   const {markdown,tree}=snapshotNow()
   const days=Number(get('days').value)
   const payload={action:'publish',title:name,markdown,tree,version:item?.version||'',alias,days,password,showTime:get('time').checked,brand:get('brand').checked}
   if(new TextEncoder().encode(JSON.stringify(payload)).length>1024*1024)throw Error('分享文本过长，请改用离线副本。')
   const warning=(get('lock').checked?'持链接并知道密码的人可以阅读。':'任何拿到链接的人都可以阅读。')+
    ' 包含折叠正文，不附图片、附件、标签、历史或超链接地址。服务端保存明文，请先检查下方内容。'
   confirmHTML('<strong>'+esc(server)+'</strong><p>'+esc((days?days+' 天有效。':'永久有效。')+warning)+'</p><textarea readonly aria-label="分享正文预览" rows="6"></textarea>',item?'确认更新此链接':'确认发布本篇',async()=>{
    const res=await request(payload,true)
    showItem(res.item);status('分享已发布。可复制链接，在浏览器中查看。')
   })
   $('textarea',get('confirm')).value=markdown
  })
 }
 function confirmHTML(html,buttonText,action){
  const el=get('confirm')
  el.innerHTML=html+'<div class="share-actions">'+button('cancel','返回','X')+button('submit',buttonText,'Check',buttonText==='确认取消分享'?'danger':'primary')+'</div>'
  bind('cancel',()=>el.replaceChildren())
  bind('submit',()=>trackDesktopWork(action))
  el.scrollIntoView({block:'nearest'})
  get('cancel').focus({preventScroll:true})
 }
 function revoke(item){
  confirmHTML('<strong>取消「'+esc(item.title)+'」的分享？</strong><p>公开链接和 .md 地址都将失效，不影响本机笔记。已经下载的副本无法收回。</p>','确认取消分享',async()=>{
   await request({action:'revoke',scope:item.scope,version:item.version},true)
   reset();status('已取消分享。')
  })
 }
 async function list(offset=0){
  reset()
  const res=await request({action:'list',offset}),items=res.items||[],server=address().server
  get('remote').innerHTML='<h3>全部分享</h3>'+
   (items.map((item,i)=>row(esc(item.title),esc(item.until?when(item.until)+' 到期':'永久有效'),'<span class="share-actions">'+button('copy-'+i,'复制','Copy')+button('revoke-'+i,'取消','Trash2','share-danger')+'</span>')).join('')||'<p>暂无分享。</p>')+
   '<div class="share-actions">'+(offset?button('prev','上一页','ChevronLeft'):'')+(res.more?button('next','下一页','ChevronRight'):'')+'</div><div id="share-confirm"></div>'
  items.forEach((item,i)=>{
   bind('copy-'+i,()=>copy(publicURL(server,item),'链接'))
   bind('revoke-'+i,()=>revoke(item))
  })
  bind('prev',()=>list(offset-30));bind('next',()=>list(offset+30));status('')
 }
 bind('connect',async()=>{reset();const res=await request({action:'status'});status('');showItem(res.item)})
 bind('all',()=>list())
}
