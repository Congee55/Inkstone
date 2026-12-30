const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,n),'utf8');
function clock(){const ctx={clock:0,Set,t:{}};return vm.runInNewContext('const ts=()=>clock,info=()=>t;'+read('schedule42.js')+';({t,at:(n,ids)=>{clock=n;save({},ids);return t.save}})',ctx)}
test('first durable save, regular burst and deadline are bounded independently of network eligibility',()=>{const c=clock();assert.equal(c.at(100,['p']),210);c.t.save=0;assert.equal(c.at(540,['p']),1080);assert.equal(c.at(980,['q']),1520);assert.equal(c.at(1420,['p']),1960);assert.equal(c.at(1860,['q']),2040);assert.equal(c.at(1980,['q']),2040);assert.deepEqual([...c.t.dirty],['p','q']);c.t.save=0;assert.equal(c.at(5000,['new']),5110)});
test('a repeated ID at the 64-note hint limit is not a 65th item; a new or malformed ID still forces complete checking',()=>{const c=clock(),items=Array.from({length:64},(_,i)=>'n'+i);c.at(150,items);c.at(200,['n0','n63']);assert.equal(c.t.dirty.size,64);c.at(240,['n64']);assert.equal(c.t.dirty,false);for(const x of [null,[],[{}],[''],['a'.repeat(201)]]){const s=clock();s.at(1,['p']);s.at(2,x);assert.equal(s.t.dirty,false);s.at(4,['valid']);assert.equal(s.t.dirty,false)}});

test('detached exports resolve inheritance without changing explicit alignment, tables or invalid preferences',()=>{
 const apply=vm.runInNewContext(read('export42.js')+';inkExport42');
 const stub=(align='',isolated=false)=>({style:{textAlign:align},closest:()=>isolated});
 const a=stub(),b=stub('right'),c=stub('',true),wrapped=stub('justify');
 const frag={querySelectorAll:()=>[a,b,c,wrapped]};assert.equal(apply(frag,'justify'),frag);
 assert.deepEqual([a.style.textAlign,b.style.textAlign,c.style.textAlign],['justify','right','']);assert.equal(a.style.textAlignLast,'start');assert.equal(wrapped.style.whiteSpace,'pre-wrap');
 const n=stub();apply({querySelectorAll:()=>[n]},'garbage');assert.equal(n.style.textAlign,'')
});
