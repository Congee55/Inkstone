import {TableMap,isInTable,selectedRect} from '@tiptap/pm/tables'
import {closeHistory} from '@tiptap/pm/history'
import {$,row,icon,toast} from './ui.js'
import {validCellColor} from './editor-nodes.js'

const commands={
  rowBefore:['addRowBefore','在上方插入行','Rows3'],
  rowAfter:['addRowAfter','在下方插入行','Rows3'],
  colBefore:['addColumnBefore','在左侧插入列','Columns3'],
  colAfter:['addColumnAfter','在右侧插入列','Columns3'],
  deleteRow:['deleteRow','删除所选行','Minus'],
  deleteColumn:['deleteColumn','删除所选列','Minus'],
  merge:['mergeCells','合并选区单元格','TableCellsMerge'],
  split:['splitCell','拆分单元格','TableCellsSplit'],
  delete:['deleteTable','删除整个表格','Trash2']
}
const fills=['#f5e5af','#ffe0c9','#ffced8','#e9dbfa','#c9d9ff','#dcf3d3','#bdecdf','#d8edf8','#e5e6ef','#c8cad6','#595771','#43397d']
function commandRow(editor,key){
  const [command,label,name]=commands[key]
  const groupDelete=key==='delete'&&editor.state.selection.node?.type.spec.tableRole==='table'
  const attrs='role="menuitem" data-command="'+key+'"'+(groupDelete||editor.can()[command]()?'':' disabled')+(key.startsWith('delete')?' data-danger':'')
  return row('editor-table-command',label,name,attrs)
}
const branch=(action,label,name)=>row(action,label,name,'role="menuitem" aria-label="'+label+'" aria-haspopup="menu" aria-expanded="false"','›')
export function tableMenuHTML(editor){
  return branch('editor-table-rows','行操作','Rows3')+branch('editor-table-cols','列操作','Columns3')+
    commandRow(editor,'merge')+commandRow(editor,'split')+
    branch('editor-table-cell','单元格对齐','AlignLeft')+branch('editor-cell-fill','单元格填充','PaintBucket')+
    branch('editor-table-header','表头','Table2')+'<hr>'+commandRow(editor,'delete')
}

// TableMap offsets count each merged cell just once. A whole-table node
// selection has no containing row, so handle it separately from a cell range.
function tableInfo(state){
  const table=state.selection.node
  if(table?.type.spec.tableRole==='table'){
    const map=TableMap.get(table)
    return {table,map,tableStart:state.selection.from+1,left:0,top:0,right:map.width,bottom:map.height}
  }
  return isInTable(state)?selectedRect(state):null
}
function groups(info){
  const {table,map}=info
  const all=[...new Set(map.map)]
  const header=p=>table.nodeAt(p)?.type.name==='tableHeader'
  const firstRow=map.cellsInRect({left:0,top:0,right:map.width,bottom:1})
  const firstCol=map.cellsInRect({left:0,top:0,right:1,bottom:map.height})
  const selected=map.cellsInRect(info)
  const rowOn=firstRow.every(header),colOn=firstCol.every(header)
  const selectedState=selected.every(header)?'true':selected.some(header)?'mixed':'false'
  return {firstRow,firstCol,selected,rowOn,colOn,selectedState,headers:all.filter(header)}
}
function checkedRow(action,label,name,attr,checked,radio=false){
  const status=String(checked)
  const attrs=attr+' role="menuitem'+(radio?'radio':'checkbox')+'" aria-checked="'+status+'"'
  const check=status==='false'?'':icon(status==='mixed'?'Minus':'Check',15)
  return row(action,label,name,attrs).replace('</button>',check+'</button>')
}
function headerHTML(info){
  const {rowOn,colOn,selectedState,selected,headers}=groups(info)
  const option=(key,label,name,checked)=>checkedRow('editor-table-command',label,name,'data-command="'+key+'"',checked)
  return option('headerRow','首行作为表头','Rows3',rowOn)+option('headerColumn','首列作为表头','Columns3',colOn)+
    '<hr>'+option('headerSelection',selected.length>1?'选区作为表头':'当前单元格作为表头','Square',selectedState)+
    row('editor-table-command','清除全部表头','Eraser','role="menuitem" data-command="clearHeaders"'+(headers.length?'':' disabled'))
}
function fillHTML(current){
  return '<div class="swatches">'+fills.map(v=>
    '<button type="button" data-act="editor-cell-color" data-value="'+v+'" title="'+v+'" aria-label="填充 '+v+'" role="menuitemradio" aria-checked="'+(current===v)+'" style="--swatch:'+v+'"></button>'
  ).join('')+'</div><div class="custom"><input type="color" id="cell-custom-color" value="'+(validCellColor(current)||fills[0])+'" aria-label="自定义填充色">'+
    '<button type="button" role="menuitem" data-act="editor-cell-color" class="primary">应用颜色</button></div><hr>'+
    row('editor-cell-clear','移除填充','Eraser','role="menuitem"')
}
export function tableBranchHTML(editor,action){
  const info=tableInfo(editor.state)
  if(!info)return ''
  const list=keys=>keys.map(key=>commandRow(editor,key)).join('')
  switch(action){
    case 'editor-table-rows':return list(['rowBefore','rowAfter'])+'<hr>'+list(['deleteRow'])
    case 'editor-table-cols':return list(['colBefore','colAfter'])+'<hr>'+list(['deleteColumn'])
    case 'editor-table-header':return headerHTML(info)
  }
  const cells=info.map.cellsInRect(info).map(p=>info.table.nodeAt(p))
  if(action==='editor-table-cell'){
    return [['left','左对齐','AlignLeft'],['center','居中','AlignCenter'],['right','右对齐','AlignRight']].map(([key,label,name])=>
      checkedRow('editor-cell-align',label,name,'data-align="'+key+'"',cells.every(c=>(c.attrs.align||'left')===key),true)
    ).join('')
  }
  if(action==='editor-cell-fill'){
    const values=new Set(cells.map(c=>c.attrs.background))
    return fillHTML(values.size===1?[...values][0]:null)
  }
  return ''
}

function headerChange(tr,info,key,force){
  const {firstRow,firstCol,selected,rowOn,colOn,selectedState,headers}=groups(info)
  let positions,enable,preserve=[]
  switch(key){
    case 'headerRow':
      positions=firstRow;enable=force??!rowOn
      if(colOn&&firstRow.length>1)preserve=firstCol
      break
    case 'headerColumn':
      positions=firstCol;enable=force??!colOn
      if(rowOn&&firstCol.length>1)preserve=firstRow
      break
    case 'headerSelection':positions=selected;enable=selectedState!=='true';break
    case 'clearHeaders':positions=headers;enable=false;break
    default:return false
  }
  const target=tr.doc.type.schema.nodes[enable?'tableHeader':'tableCell']
  const keep=new Set(enable?[]:preserve)
  for(const offset of positions){
    const old=info.table.nodeAt(offset)
    if(!keep.has(offset)&&old.type!==target)tr.setNodeMarkup(info.tableStart+offset,target,old.attrs,old.marks)
  }
  return true
}
export function insertTableWithHeaders(editor,{rows,cols,withHeaderRow,withHeaderColumn}){
  const chain=editor.chain().focus().insertTable({rows,cols,withHeaderRow})
  if(withHeaderColumn)chain.command(({tr})=>{
    const info=tableInfo(tr)
    return !!info&&headerChange(tr,info,'headerColumn',true)
  })
  return chain.run()
}
export function runTableAction(editor,action,d){
  const key=d.command
  if(action==='editor-table-command'&&Object.hasOwn(commands,key)){
    const command=key==='delete'&&editor.state.selection.node?.type.spec.tableRole==='table'?'deleteSelection':commands[key][0]
    if(!editor.chain().focus()[command]().run())toast('当前单元格不支持这项操作')
    return
  }
  const info=tableInfo(editor.state)
  if(!info)return
  const tr=closeHistory(editor.state.tr)
  if(action==='editor-table-command'){
    if(!headerChange(tr,info,key))return
  }else{
    const align=action==='editor-cell-align'
    const attr=align?'align':'background'
    const value=align?d.align:action==='editor-cell-clear'?null:d.value||$('#cell-custom-color')?.value
    if(align?!['left','center','right'].includes(value):value!==null&&!validCellColor(value))return
    // Don't let an already-matching first/last cell short-circuit a mixed range.
    for(const p of info.map.cellsInRect(info)){
      const cell=info.table.nodeAt(p)
      if(cell.attrs[attr]!==value)tr.setNodeMarkup(info.tableStart+p,null,{...cell.attrs,[attr]:value},cell.marks)
    }
  }
  if(tr.docChanged)editor.view.dispatch(tr)
  editor.view.focus()
}
