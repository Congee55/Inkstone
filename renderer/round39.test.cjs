const vm=require('node:vm'),fs=require('node:fs'),test=require('node:test'),assert=require('node:assert/strict'),p=require('node:path');
const text=n=>fs.readFileSync(p.join(__dirname,n),'utf8');
const records=vm.runInNewContext(text('records39.js')+';InkRecords39');
const head=(rev,deleted=false)=>({rev,deleted,kind:'note'});
test('recycle lane keeps only meaningful deletes and never reads recycled documents',()=>{
 const s={rows:{gone:{rev:'a'},done:{rev:'b',deleted:true},changed:{rev:'x',deleted:true},restored:{rev:'b',deleted:true},missing:{rev:'x'},fork:{rev:'p'}}};const trash={trash:true,get doc(){throw Error('recycled payload must not be inspected')}};
 const n=new Map([['never',trash],['gone',trash],['done',trash],['changed',trash],['fork',trash],['restored',{trash:false}],['active',{trash:false}]]);
 const h={gone:[head('a')],done:[head('b',true)],orphan:[head('b',true)],changed:[head('z',true)],restored:[head('b',true)],fork:[head('p',true),head('q')],remote:[head('q')]};
 const work=records.schedule(s,['never','gone','done','changed','orphan','restored','missing','fork','active','remote'],['f'],n,h);
 assert.deepEqual([...work],['gone','changed','restored','missing','fork','active','remote']);assert.equal(s.records39.notes,2);assert.equal(s.records39.deletions,5);
 records.done(s,'gone');assert.equal(s.textDone,0);assert.equal(s.records39.ddone,1);records.done(s,'active');assert.equal(s.textDone,1);
 s.c32material=new Map([['done',{}]]);assert.notEqual(records.classify(s,'done',trash,h.done),'skip');
});
function setup(mod={},state={}){const calls=[],routes=[],c={choice:0,remember:{checked:true},busy:false,status:{},work:f=>f()};
 const scope={Local:'a',Vault:'v',Endpoint:'https://local.invalid/test',Provider:'webdav'};
 const api={vault:()=>scope.Local,send:async r=>{calls.push(r);return r.Op==='persistent-state'?state:{Enabled:true}}};
 const s={cfg:{...scope},capability:{ConditionalWrites:true},...mod},planned=new WeakMap([[api,{local:'a',route:scope,owner:c}]]);
 const enroll=vm.runInNewContext(text('session39.js')+';enroll39',{planned,equal:(a,b)=>Object.keys(scope).every(k=>a[k]===b[k]),InkRoutes33:{write:r=>routes.push(r)}});
 return {calls,routes,c,api,s,go:()=>enroll(api,s,s.cfg,()=>true)}
}
test('verified connect enrolls before first scan, without granting background publish',async()=>{
 const x=setup();await x.go();await x.go();assert.deepEqual(x.calls.map(r=>r.Op),['persistent-state','persistent-start']);const a=x.calls[1];assert.equal(a.ForegroundOnly,true);assert.equal(a.ResumeOnOpen,true);assert.equal(a.PublishSaved,undefined);assert.equal(x.routes.length,1);
});
test('never override manual, pause, revoked/unsupported, readonly, failed, opt out or changed scope',async()=>{
 for(const st of [{Enabled:true,ResumeOnOpen:false},{Enabled:true,PublishSaved:true},{Attention:true},{Paused:true},{Error:'storage'}]){const x=setup({},st);await x.go();assert.equal(x.calls.length,1)}
 for(const mod of [{userHold:true},{downgraded:true},{cfg:{ReadOnly:true}},{cfg:{ResumeHandle:'r'}},{capability:{ConditionalWrites:false}}]){const x=setup(mod);await x.go();assert.equal(x.calls.length,0)}
 for(const action of [x=>x.c.remember.checked=false,x=>x.s.cfg.Vault='other',x=>x.c.busy=true]){const x=setup();action(x);await x.go();assert.equal(x.calls.length,0)}
});
