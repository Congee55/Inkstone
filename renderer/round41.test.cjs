const test=require('node:test'),assert=require('assert/strict'),fs=require('fs'),vm=require('vm'),p=require('path');
const read=n=>fs.readFileSync(p.join(__dirname,n),'utf8');
test('NodeView construction + destruction never reads editor.view and removes listeners',()=>{const listeners=[],frame={addEventListener(n,f,o){listeners.push(o.signal)},classList:{remove(){}},get isConnected(){return false}};
 const ed={get view(){throw Error('unmounted')},get state(){throw Error('unmounted')}};
 const f=vm.runInNewContext('('+read('image41.js')+')',{AbortController,clearTimeout});const end=f(ed,frame,()=>{throw Error('not mounted')},()=>{});assert(listeners.length>6);end();assert(listeners.every(x=>x.aborted));end()});
test('UI head comparisons include all keys and revisions; same-object mutation, reorder and multi-head',()=>{const ctx={st:{},Map,s:{quiet33:true}};vm.runInNewContext('const info=()=>st;'+read('pulse41.js')+';this.visit=h=>{heads(s,h);return st.changed}',ctx);
 const h={b:[{ID:'b'}],a:[{rev:'z'},{rev:'a'}],c:[]};assert(ctx.visit(h));assert(!ctx.visit({a:[{rev:'a'},{rev:'z'}],b:h.b,c:[]}));h.b[0].ID='c';assert(ctx.visit(h));assert(!ctx.visit(h));delete h.c;assert(ctx.visit(h));h.d=[];assert(ctx.visit(h))});
