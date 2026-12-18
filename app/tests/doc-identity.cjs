// T10: real release UI + real Tiptap in an isolated fixture, no production data.
const assert=require('node:assert/strict'),{chromium}=require('playwright'),{build}=require('esbuild')
const {pathToFileURL}=require('node:url'),path=require('node:path')
const entry=pathToFileURL(path.resolve(process.env.INKSTONE_ENTRY||'dist/index.html')).href
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox']})
 try{
  const p=await b.newPage({offline:true,viewport:{width:1450,height:960}})
  p.setDefaultTimeout(6000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  const L=s=>p.locator(s),ready=()=>p.waitForFunction(()=>document.querySelector('#save-state')?.innerText.includes('已保存'))
  const selected=()=>L('#tabs .selected [data-act=open]').getAttribute('data-id')
  const create=async name=>{
   await L('#sidebar [data-act=new]').click();await L('#title').fill(name);await ready();return selected()
  }
  const tree=id=>L('#tree .note-line[data-id="'+id+'"]')
  const wiki=L('#editor .wiki-link').first()
  await p.goto(entry);await ready()
  const a=await create('同名笔记'),d=await create('同名笔记'),source=await create('测试来源')
  assert.notEqual(a,d)
  await L('#editor .ProseMirror').click()
  await p.keyboard.insertText('来自 [[同名笔记|别名]]')
  await wiki.waitFor();assert.equal(await wiki.getAttribute('data-wiki-target'),'')
  await wiki.click()
  assert.equal(await L('#modal [data-act=wiki-resolve]').count(),2)
  await L('#modal [data-act=wiki-resolve][data-id="'+d+'"]').click()
  assert.equal(await selected(),d)
  assert.match(await L('#link-count').textContent(),/1 条/)
  await L('#title').fill('新名称');await ready()
  await tree(d).dragTo(L('#tree [data-act=toggle-folder][title="工作记录"]'))
  await ready()
  assert.equal(await tree(d).evaluate(e=>e.closest('.group').querySelector('[data-act=toggle-folder]').title),'工作记录')
  await tree(a).click()
  assert.match(await L('#link-count').textContent(),/0 条/)
  await tree(source).click();await ready();await p.reload();await ready()
  assert.equal(await wiki.textContent(),'[[新名称|别名]]')
  assert.equal(await wiki.getAttribute('data-wiki-target'),d)
  await wiki.click();assert.equal(await selected(),d)
  assert.match(await L('#link-count').textContent(),/1 条/)
  console.log('PASS T10 release: same-title picker selected exact second note; rename, folder move, alias, backlinks and restart')
  const js=(await build({stdin:{contents:[
   "import {makeEditor} from './src/editor.js'",
   "import * as id from './src/doc-identity.js'",
   "window.fixture={makeEditor,id}"
  ].join('\n'),resolveDir:process.cwd()},bundle:true,format:'iife',target:'chrome108',write:false})).outputFiles[0].text
  const f=await b.newPage({offline:true})
  f.on('pageerror',e=>errors.push(e.message))
  await f.setContent('<div id="editor"></div><div id="other"></div>')
  await f.addScriptTag({content:js})
  const result=await f.evaluate(()=>{
   const {id,makeEditor}=window.fixture
   const attrs={blockId:null}
   const para=text=>({type:'paragraph',attrs,content:[{type:'text',text}]})
   const table={type:'table',attrs,content:[{type:'tableRow',attrs,content:['甲','乙'].map(t=>({type:'tableCell',attrs,content:[para(t)]}))}]}
   const legacy={id:'old1',title:'来源',doc:{type:'doc',content:[para('abcd'),table,para('[[唯一]] 与 [[唯一|显示]] 与 [[同名]] 与 [[待建]]')]}}
   const notes=[{id:'old2',title:'唯一'},{id:'old3',title:'同名'},{id:'old4',title:'同名'}]
   const x=id.normalizeNote(structuredClone(legacy),notes),y=id.normalizeNote(structuredClone(legacy),[...notes].reverse())
   const ids=n=>[...(n.attrs?.blockId?[n.attrs.blockId]:[]),...(n.content||[]).flatMap(ids)]
   const copy=id.remapDocument(x.doc,new Map([['old2','new2']]))
   const renamed=id.visibleDocument(x.doc,[{id:'old2',title:'修改'}]).content.at(-1).content.map(n=>n.text).join('')
   const opts={editable:true,changed(){},selected(){},titleIndex:()=>id.titlesFor(notes)}
   const e=window.ed=makeEditor(document.querySelector('#editor'),x.doc,opts)
   const other=window.otherEd=makeEditor(document.querySelector('#other'),y.doc,opts)
   window.currentIds=ed=>ids(ed.getJSON())
   const original=ids(x.doc)
   e.commands.setTextSelection(3);e.commands.splitBlock()
   const split=currentIds(e)
   e.commands.undo();const undo=currentIds(e)
   e.commands.redo();const redo=currentIds(e)
   e.commands.setTextSelection(e.state.doc.child(0).nodeSize+1);e.commands.joinBackward()
   const join=currentIds(e)
   e.commands.undo();const restore=currentIds(e)
   e.commands.redo()
   const c=e.state.doc.child(0)
   e.view.dispatch(e.state.tr.insert(0,c))
   const duplicate=currentIds(e)
   e.view.focus()
   const at=e.state.doc.child(0).nodeSize+e.state.doc.child(1).nodeSize
   e.commands.setNodeSelection(at)
   return {original,second:ids(y.doc),links:[...id.linkRefs(x.doc).ids],unresolved:[...id.linkRefs(x.doc).names],
    copy:ids(copy),copyLinks:[...id.linkRefs(copy).ids],renamed,split,undo,redo,join,restore,duplicate}
  })
  const {original,second,links,unresolved,copy,copyLinks,renamed,split,undo,redo,join,restore,duplicate}=result
  assert.equal(original.length,8);assert.equal(new Set(original).size,8)
  assert.deepEqual(original,second);assert.deepEqual(links,['old2']);assert.deepEqual(unresolved,['同名','待建'])
  assert.equal(new Set([...copy,...original]).size,16);assert.deepEqual(copyLinks,['new2'])
  assert.equal(renamed,'[[修改]] 与 [[修改|显示]] 与 [[同名]] 与 [[待建]]')
  assert.equal(new Set(split).size,9);assert.equal(split[0],original[0])
  assert.deepEqual(undo,original);assert.deepEqual(redo,split);assert.deepEqual(join,original);assert.deepEqual(restore,split)
  assert.equal(new Set(duplicate).size,9);assert.equal(duplicate[1],original[0])
  await f.keyboard.press('Control+c')
  await f.evaluate(()=>{otherEd.view.focus();otherEd.commands.setTextSelection(2)})
  await f.keyboard.press('Control+v')
  const pasted=await f.evaluate(()=>({ids:currentIds(otherEd),tables:otherEd.getJSON().content.filter(n=>n.type==='table').length}))
  assert.equal(pasted.tables,2)
  assert.equal(new Set(pasted.ids).size,pasted.ids.length)
  assert.ok(original.every(x=>pasted.ids.includes(x)))
  assert.deepEqual(errors,[])
  console.log('PASS T10 editor: two identical legacy migrations with reversed title order, shared attrs, nested table paragraphs; copy/remap, split/join/undo/redo, pre-insert duplicate, real Ctrl+C/V across two Tiptap editors; all IDs unique')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
