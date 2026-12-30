const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const mod=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'editor40.js'),'utf8')+';InkEditor40');
test('whole row permutation retains immutable cells and refuses spans and no-ops',()=>{
 const row=(id,...spans)=>{const cells=spans.map(rowspan=>({attrs:{rowspan,colwidth:[110],fill:'#cccccc'}}));return {id,childCount:cells.length,child:i=>cells[i]}};
 const rows=[row('A',1,1),row('B',2,1),row('C',1),row('D',1,1)],table={childCount:4,child:i=>rows[i]};
 const plan=mod.movePlan(table,0,4);assert.deepEqual([...plan],rows.slice(1).concat(rows[0]));assert.equal(plan[3],rows[0]);assert.equal(mod.movePlan(table,0,2),null);assert.equal(mod.movePlan(table,1,4),null);assert.equal(mod.movePlan(table,2,0),null);assert.equal(mod.movePlan(table,0,1),null);
});
test('render and parse use narrow independent CSS enums',()=>{
 const k=mod.attr('cellVAlign',mod.vertical,'verticalAlign','data-cell-valign');assert.equal(k.default,null);assert.equal(k.renderHTML({cellVAlign:'middle'}).style,'vertical-align:middle');assert.equal(Object.keys(k.renderHTML({cellVAlign:'center'})).length,0);assert.equal(k.parseHTML({getAttribute:()=>null,style:{verticalAlign:'bottom'}}),'bottom');
});
test('ambiguous coordinates on an internal single-block text drag reject block insertion',()=>{
 const view={dragging:{},state:{selection:{empty:false,$from:{sameParent:()=>true,parent:{inlineContent:true}},$to:{}},doc:{resolve:p=>({pos:p,parent:{inlineContent:p===17}})}},posAtCoords:()=>({pos:13})};
 assert.equal(mod.inlinePos(view,{clientX:0,clientY:0}),null);view.posAtCoords=()=>({pos:17});assert.equal(mod.inlinePos(view,{clientX:0,clientY:0}),17);view.dragging=null;assert.equal(mod.inlinePos(view,{}),undefined)
});
