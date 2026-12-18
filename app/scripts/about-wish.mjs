// Build an isolated renderer from the unchanged, reviewed offline HTML.
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'

const fingerprint='8a7c426cba46155179ec97037fb53ba4ee0ed097124cbd160319b890baf33c8a'
const digest=(s,format='hex')=>createHash('sha256').update(s).digest(format)
const adapter=`(()=>{
 if(window.top===window)return
 const stop=()=>{ window.InkstoneWish?.stop(); parent.postMessage('inkstone-wish-done','*') }
 // In a WebView build only the trusted top document may have working RPC.
 // Fail closed if a future runtime ever delivers a bridge to this frame.
 if(typeof window.external?.invoke==='function'||typeof window.chrome?.webview?.postMessage==='function'||window._rpc!=null||
    Object.getOwnPropertyNames(window).some(k=>k.startsWith('__inkstone_rpc_')&&typeof window[k]==='function')){
  stop();return
 }
 document.addEventListener('keydown',e=>{
  if(e.isTrusted&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();stop()}
 },true)
 document.addEventListener('click',e=>{if(e.isTrusted)stop()})
 try{
  window.InkstoneWish.play()
  const overlay=document.querySelector('dialog')
  if(!overlay){stop();return}
  overlay.tabIndex=-1
  overlay.focus({preventScroll:true})
  overlay.addEventListener('close',stop,{once:true})
 }catch{stop()}
})()`
const skin=`<style>
html,body{margin:0;background:#080b22!important;font-family:system-ui,"Microsoft YaHei",sans-serif}
body>main{display:none!important}
dialog button[aria-label="关闭祝福"]{display:none!important}
</style>`

export async function buildAboutAssets(){
 const original=await readFile('src/about-moonlight.html')
 if(digest(original)!==fingerprint)throw Error('The reviewed Moonlight HTML changed; inspect the new file before embedding it.')
 const text=original.toString('utf8')
 // The pinned original has two inline scripts, no external dependencies. The
 // review covers both; the generated CSP does not grant general script access.
 const tags=[...text.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
 if(tags.length!==2||!text.includes('<head>')||!text.includes('</body>'))throw Error('Unrecognized Moonlight HTML.')
 const hashDirectives=[...tags.map(tag=>tag[1]),adapter].map(s=>"'sha256-"+digest(s.replace(/\r\n?/g,'\n'),'base64')+"'").join(' ')
 const policy="default-src 'none'; script-src "+hashDirectives+"; script-src-attr 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
 // Preserve all original HTML, CSS, image bytes and script source. The
 // transient viewer document adds only the frame policy, its layout shim and
 // a bounded adapter; the reviewed source artifact is not rewritten.
 const wrapped=text.replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+skin)
  .replace('</body>','<script>'+adapter+'</script></body>')

 return {
  hashes:hashDirectives,
  defines:{__INKSTONE_WISH_PAGE__:JSON.stringify(wrapped)},
 }
}
