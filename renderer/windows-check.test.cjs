// SPDX-License-Identifier: GPL-3.0-only
// Exercise the source module used by the hashed Windows page (no simulated success UI).
const assert=require('node:assert/strict'),{readFileSync}=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const mod=vm.runInNewContext(readFileSync(path.join(__dirname,'windows-check.js'),'utf8')+';InkWinCheck',{setTimeout,clearTimeout});
async function failure(s,op,meta){
 const original=Object.assign(Error('test '+op),meta);
 const action=mod.wrap(async()=>{throw original},()=>{});
 try{await action(s,op);assert.fail('unexpected success')}catch(e){assert.notEqual(e.code,'ERR_ASSERTION');mod.failed(s,e);return e}
}
(async()=>{
 const s={textTotal:18,textDone:12,full31:true};
 for(let i=1;i<=3;i++){
 const e=await failure(s,'read',{kind:'temporary',retryAfterMs32:83000});
 assert.equal(e.roundStop37,true);assert.equal(e.retryAfterMs32,83000);
 assert.equal(s.full31,false);assert.equal(s.winRetry37,i);assert.equal(!!s.paused,i===3);
 assert.match(s.problem31,/12 \/ 18/);
 }
 assert.equal(mod.count(s),'已处理正文 12 / 18');
 for(const op of ['commit','put','put-batch']){
 for(const failureType of [{kind:'temporary'},{kind:'sync-timeout'},{nativeReply37:true}]){
 const w={};const e=await failure(w,op,failureType);
 assert.equal(e.uncertain37,true);assert.equal(w.paused,true);assert.match(w.problem31,/写入结果尚未确认/);
 }
 const w={};await failure(w,op,{kind:'native-busy'});assert.equal(!!w.paused,false)
 }
 const a={};assert.equal((await failure(a,'read',{kind:'attention'})).stopItem37,true);
 assert.equal((await failure(a,'commit',{kind:'stale-position'})).roundStop37,undefined);
 assert.equal((await failure({userHold:true},'get',{kind:'temporary'})).roundStop37,undefined);
 assert.equal((await failure({},'backup',{kind:'sync-timeout'})).roundStop37,undefined);
 const base={id:'synthetic',title:'text',folder:'',tags:[],created:1,updated:1,star:false,doc:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'keep'}]}]}};
 const local=structuredClone(base);local.doc.content[0].attrs={blockId:'b-c3a20bf4cdf25f60'};
 assert.equal(mod.generatedIDsOnly(local,base),true);assert.equal(mod.generatedIDsOnly(base,local),false);
 const changed=(fn)=>{const n=structuredClone(local);fn(n);assert.equal(mod.generatedIDsOnly(n,base),false)};
 changed(x=>x.doc.content[0].content[0].text='edited');changed(x=>x.doc.content[0].attrs.align='right');
 changed(x=>x.doc.content[0].content[0].marks=[{type:'strong'}]);changed(x=>x.doc.content[0].attrs.blockId='b-journal-day-2026-12-27');
 changed(x=>x.tags=['changed']);changed(x=>x.doc.content.push({type:'paragraph'}));changed(x=>x.updated++);
 changed(x=>x.lineage35=[{id:'another'}]);changed(x=>x.doc.content[0].content.push({type:'attachment',attrs:{assetId:'file'}}));
 const remoteID=structuredClone(local);remoteID.doc.content[0].attrs.blockId='b-0000000000000000';
 assert.equal(mod.generatedIDsOnly(local,remoteID),false);assert.equal(mod.generatedIDsOnly(local,local),false);
 console.log('PASS: read stop and retry limits, 12/18, rate limit hint, uncertain writes, native busy, integrity, conflict, pause and backup isolation');
})().catch(e=>{console.error(e);process.exitCode=1});
