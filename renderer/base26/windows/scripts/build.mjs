import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { build } from 'esbuild'
import { buildAboutAssets } from './about-wish.mjs'
const read = path => readFile(path,'utf8')
async function writeAtomic(path, text){
 const tmp=path+'.'+randomUUID()+'.tmp'
 try{await writeFile(tmp,text,{flag:'wx'});await rename(tmp,path)}
 finally{await rm(tmp,{force:true})}
}
// Keep this authorized image local. A source snapshot without the image
// has no donation button and does not fetch a replacement.
let donation=null
try{
 const bytes=await readFile('src/about-donation.png')
 const sha=createHash('sha256').update(bytes).digest('hex')
 if(sha!=='ee7851267ab13b3d5b3dfdc6421bc92dc53ef57d01ecc1207abc47d3a0133bfd')throw new Error('The donation asset does not match the reviewed original.')
 donation='data:image/png;base64,'+bytes.toString('base64')
}catch(e){if(e?.code!=='ENOENT')throw e}
await mkdir("dist", { recursive: true })
const wish=await buildAboutAssets()
const bundle=await build({entryPoints:['src/main.js'],bundle:true,format:'iife',target:'chrome108',minify:true,legalComments:'eof',write:false,metafile:true,define:{...wish.defines,__INKSTONE_DONATION_IMAGE__:JSON.stringify(donation)},loader:{'.svg':'text'}})
const js=bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')
const hash=createHash('sha256').update(js).digest('base64')
const css = (await Promise.all(['src/app.css','src/settings.css','src/ai-copilot.css','src/ai-tools.css','src/attachment.css','src/editor-tools.css','src/themed-controls.css','src/workspace.css','src/nav-layout.css','src/share.css','src/desktop-finish.css','src/sync-layout.css','src/ai-update-polish.css','src/scrollbars.css','src/desktop-polish.css','src/surface-system.css','src/note-templates.css','src/workbench219.css'].map(read))).join('\n')
const template = await read('src/index.html')
const html=template.replace('__STYLES__',()=>css).replace('__JS__',()=>js).replace('__HASH__',hash).replace('__WISH_HASHES__',wish.hashes).replace('__LOGO__',(await readFile('src/logo.png')).toString('base64'))
await writeAtomic('dist/index.html',html)
const used = Object.values(bundle.metafile.outputs).flatMap(o=>Object.keys(o.inputs))
const npm = [...new Set(used.map(p=>p.match(/^(node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean))]
await writeAtomic('dist/npm-bundled.json', JSON.stringify(npm.sort()))
console.log('Built offline app: '+Buffer.byteLength(html).toLocaleString()+' bytes')

