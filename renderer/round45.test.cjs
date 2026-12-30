const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'review45.js'),'utf8');
function load(store=new Map(),fail=false){const inputs=[],events={},v=vm.runInNewContext(source+';InkView45',{document:{querySelectorAll:()=>inputs},window:{addEventListener:(n,c)=>events[n]=c},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>{if(fail)throw Error('unavailable');store.set(k,v)}}});return {v,events,inputs}}
test('all selection and partial bounds, independent of editor length and hit position',()=>{
 const {v}=load();for(let size=3;size<=128;size++){const d={content:{size}};
 for(const p of [undefined,0,1,size-1,size])assert.ok(v.keepSelection({from:0,to:size,empty:false},d,p));
 for(let p=0;p<=size;p++)assert.equal(v.keepSelection({from:1,to:size-1,empty:false,$cursor:null},d,p),p>=1&&p<=size-1);
 assert.equal(v.keepSelection({empty:true},d,1),false)}
});
test('global display updates all live views, never touches documents; new process and quota failure',()=>{
 const store=new Map(),{v}=load(store),views=[[],[]],detach=views.map(a=>v.bind(x=>a.push(x)));
 assert.equal(v.change(true),true);assert.deepEqual(views,[[false,true],[false,true]]);assert.equal(load(store).v.on(),true);
 detach[0]();assert.equal(v.change(false),true);assert.deepEqual(views,[[false,true],[false,true,false]]);
 const bad=load(store,true).v;assert.equal(bad.change(true),false);assert.equal(bad.on(),false);assert.equal(store.size,1)
});
test('actual Windows page places proof and controls outside the heading and uses a display-only action',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../app/dist/index.html'),'utf8');
 const wrap=/case"editor-code-wrap":(.*?);break;/.exec(html)?.[1];assert.match(wrap,/InkView45.change/);assert.doesNotMatch(wrap,/setNodeMarkup|codeBlock|dispatch|attrs/);
 for(const v of ["InkWrite38.view(review,sess","InkReview44.draw(device)","hide(refresh,checking||saving||!proof)","核对中",">=15000","ink-switch-input45"])assert.ok(html.includes(v),v);
 assert.ok(!html.includes('待处理数尚未确定'));assert.ok(!html.includes("kicker=node('span','c31-kicker','当前服务')"))
});

test('waiting copy at 0/14999/15000 ms uses the exact shipped desktop function',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../app/dist/index.html'),'utf8');
 const start=html.indexOf("function detail(s){const q=s&&live.get(s);if(q?.op==='commit')");
 assert.notEqual(start,-1);const end=html.indexOf(' function wrap(fn,paint)',start);
 const sess={},live=new Map([[sess,{op:'commit',at:100}]]),clock={now:()=>100};
 const detail=vm.runInNewContext(html.slice(start,end)+';detail',{live,Date:clock});
 for(const [ms,hint] of [[0,false],[14999,false],[15000,true],[16000,true]]){
  clock.now=()=>100+ms;const msg=detail(sess);assert.ok(msg.startsWith('正在等待远端确认写入，请稍候…'));assert.equal(msg.includes('无需再次上传'),hint)
 }
});
