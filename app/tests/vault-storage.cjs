const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const esbuild=require('esbuild');
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'inkstone-vault-qa-'));
const htmlPath=path.join(fixture,'index.html');
const source="import {openVault,persist,pending} from './src/storage.js'; window.t={openVault,persist,pending};";
let disk=null, writes=[], fail=false;
const models=new Map();
async function suite(){
 esbuild.buildSync({stdin:{contents:source,resolveDir:root,sourcefile:'fixture.js'},outfile:path.join(fixture,'fixture.js'),format:'iife',bundle:true});
 fs.writeFileSync(htmlPath,'<!doctype html><script src="./fixture.js"></script>');
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
 try{
   const ctx=await b.newContext(),p=await ctx.newPage();
   const evalOpen=()=>p.evaluate(()=>t.openVault());
   const uri=pathToFileURL(htmlPath).href;
   const persist=title=>p.evaluate(async title=>{
      const saved=[];
      const meta=window.meta,ObjectNote={id:'first',title,doc:{type:'doc',content:[{type:'paragraph'}]}}
      const result=await t.persist(meta,[ObjectNote],(s)=>saved.push(s));
      return {saved,result,pending:t.pending()};
   },title);
   await p.goto(uri);
   assert.deepEqual(await evalOpen(),{meta:undefined,notes:[]});
   await p.evaluate(()=>window.meta={settings:{theme:'light'}});
   assert.deepEqual(await persist('原始 0.1 中文笔记'),{saved:['pending','saved'],result:true,pending:false});
   await ctx.exposeBinding('nodeIndex',()=>({meta:disk,ids:[...models.keys()]}));
   await ctx.exposeBinding('nodeRead',(_,id)=>models.get(id));
   await ctx.exposeBinding('nodeWrite',(_,req)=>{
     writes.push(req);
     if(fail)throw Error('模拟磁盘拒绝');
     disk=req.meta;
     for(const n of req.notes)models.set(n.id,n);
   });
   await ctx.addInitScript(()=>{
      window.inkVaultIndex=()=>nodeIndex();
      window.inkVaultRead=id=>nodeRead(id);
      window.inkVaultWrite=p=>nodeWrite(p);
   });
   await p.reload();
   const first=await evalOpen();
   assert.equal(first.notes[0].title,'原始 0.1 中文笔记');
   assert.equal(writes.length,1);
   assert.equal(writes[0].meta.serial,1);
   assert.equal(models.get('first').title,first.notes[0].title);
   await p.evaluate(m=>window.meta=m,first.meta);
   fail=true;
   assert.deepEqual(await persist('磁盘拒绝以后缓存保留'),{saved:['pending','failed'],result:false,pending:true});
   assert.equal(disk.serial,1);
   fail=false;
   await p.reload();
   const restore=await evalOpen();
   assert.equal(restore.notes[0].title,'磁盘拒绝以后缓存保留');
   assert.equal(disk.serial,2);
   assert.equal(models.get('first').title,restore.notes[0].title);
   await p.evaluate(m=>window.meta=m,restore.meta);
   assert.deepEqual(await persist('新已保存记录'),{saved:['pending','saved'],result:true,pending:false});
   assert.equal(disk.serial,3);
   await p.reload();
   assert.equal((await evalOpen()).notes[0].title,'新已保存记录');
   console.log('PASS: desktop bridge mock upgrade, no false saved status, cache recovery, native reload');
 } finally{await b.close()}
}
suite().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(fixture,{force:true,recursive:true}));
