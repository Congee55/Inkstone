const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {build}=require('esbuild')
const {resolve}=require('node:path')
;(async()=>{
 const js=(await build({stdin:{resolveDir:resolve(__dirname,'..'),contents:`
   import {makeEditor,parseHTML} from './src/editor.js'
   import {selectionFormat} from './src/selection-format.js'
   import {TextSelection,NodeSelection} from '@tiptap/pm/state'
   import {CellSelection} from '@tiptap/pm/tables'
   window.run=()=>{
    const ed=makeEditor(document.querySelector('#editor'),parseHTML(
      '<h1>标题</h1><p><strong>粗体</strong>、<em>斜体</em><u>线</u><s>划</s><span style="color:#aa33dd;font-size:20px">颜色</span>'+
      '<a href="https://example.invalid">网址</a><sup>12</sup><sub>34</sub><code>code</code></p>'+
      '<pre><code>raw</code></pre><blockquote><p><strong>引</strong></p></blockquote><ol><li><p>数字</p></li></ol>'+
      '<table><tr><th><p>a</p></th><th><p><strong>b</strong></p></th></tr><tr><td><p><strong>c</strong></p></td><td><p>d</p></td></tr></table>'
    ),{editable:true,changed(){},selected(){}})
    const pos=[],cells=[],nodes=[],diff=[]
    const tracked=['bold','italic','underline','strike','link','superscript','subscript','heading','foldTitle',
      'bulletList','orderedList','taskList','table','blockquote','codeBlock']
    let samples=0
    const verify=s=>{
      ed.view.dispatch(ed.state.tr.setSelection(s))
      const actual=selectionFormat(ed.state)
      for(const key of tracked)if(Boolean(actual.active[key])!==ed.isActive(key))diff.push({key,range:[s.from,s.to],actual:actual.active[key]})
      if(JSON.stringify(actual.style)!==JSON.stringify(ed.getAttributes('textStyle')))diff.push({style:actual.style,want:ed.getAttributes('textStyle')})
      if(actual.active.heading&&actual.level!==ed.getAttributes('heading').level)diff.push({level:actual.level})
      samples++
    }
    ed.state.doc.descendants((n,p)=>{
      if(n.type.name==='tableHeader'||n.type.name==='tableCell')cells.push(p)
      if(['table','codeBlock','blockquote'].includes(n.type.name))nodes.push(p)
      if(n.isTextblock){for(let j=0;j<=n.content.size;j++)pos.push(p+1+j);return false}
    })
    for(let i=0;i<pos.length;i++)for(let j=i;j<pos.length;j+=2)verify(TextSelection.create(ed.state.doc,pos[i],pos[j]))
    for(const pos of nodes)verify(NodeSelection.create(ed.state.doc,pos))
    for(const c of cells)verify(CellSelection.create(ed.state.doc,cells[0],c))
    ed.destroy()
    return {diff,samples}
   }
 `},bundle:true,write:false})).outputFiles[0].text
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true})
 try{
  const p=await b.newPage({offline:true})
  await p.setContent('<div id="editor"></div>')
  await p.addScriptTag({content:js})
  const {samples,diff}=await p.evaluate(()=>window.run())
  assert.ok(samples>170)
  assert.deepEqual(diff,[])
  console.log('PASS batched editor format states match underlying Tiptap across '+samples+' text/caret/node/cell selections')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
