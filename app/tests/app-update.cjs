// No installation, network or real user profile. Use inert resource fixtures
// for UI and rejection paths; optionally verify actual release ZIPs read-only.
const {zipSync}=require('fflate')
const {readFileSync}=require('node:fs')
const {createHash}=require('node:crypto')
const path=require('node:path')
const assert=require('node:assert/strict')
const current=require('../package.json').version
const next=current.split('.').map((x,i)=>+x+(i===2?1:0)).join('.')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function resourceFixture(version,setup){
 // PE headers, a single, non-executable resource section and RT_VERSION.
 const b=Buffer.alloc(1024),u=(i,v)=>b.writeUInt32LE(v,i),w=(i,v)=>b.writeUInt16LE(v,i)
 const text=(i,s)=>b.write(s,i,'utf16le'),opt=152,section=392,base=512,root=600
 w(0,0x5a4d);u(60,128);u(128,0x4550);w(132,0x8664);w(134,1);w(148,240)
 w(opt,0x20b);w(opt+68,2);u(opt+108,16);u(opt+128,4096);u(opt+132,512)
 u(section+12,4096);u(section+16,512);u(section+20,base)
 for(let i=0;i<3;i++){
  const d=base+24*i
  w(d+14,1);u(d+16,[16,1,2052][i]);u(d+20,24*(i+1)+(i===2?0:0x80000000))
 }
 u(base+72,4096+root-base);u(base+76,208)
 w(root,208);w(root+2,52);text(root+6,'VS_VERSION_INFO\0');u(root+40,0xfeef04bd)
 const [major,minor,patch]=version.split('.').map(Number)
 for(const p of [root+48,root+56]){w(p+2,major);w(p,minor);w(p+6,patch)}
 text(root+92,setup?'砚记 · Windows 安装向导\0':'Inkstone.exe\0')
 return b
}
function fixture(version,setup=true,options={}){
 const name='Inkstone-'+version+'-Windows'+(setup?'-Setup':'')+'-x64.zip'
 const exe=setup?'Inkstone-'+version+'-Setup-x64.exe':'Inkstone.exe'
 const entries={[exe]:options.pe||resourceFixture(version,setup),'使用说明.txt':Buffer.from('帮助'),'docs/测试.md':Buffer.from('文档')}
 if(!setup)for(const key of ['SHA256SUMS.txt','index.html','THIRD-PARTY-NOTICES.txt'])entries[key]=Buffer.from('fixture')
 const buffer=Buffer.from(zipSync({...entries,...options.extra},{level:options.level??6}))
 return {name,mimeType:'application/zip',buffer}
}
const asFile=f=>new File([f.buffer],f.name)
const line=f=>hash(f.buffer)+'  '+f.name+'\n'
const manifest=f=>({name:'Inkstone-'+next+'-SHA256SUMS.txt',mimeType:'text/plain',buffer:Buffer.from('\ufeff'+line(f).replace(/\n/g,'\r\n'))})
;(async()=>{
 const {describeUpdate,verifyUpdate}=await import('./legacy-update-package.mjs')
 const setup=fixture(next),portable=fixture(next,false),same=fixture(current),old=fixture('0.0.1')
 const validate=(f,sha=line(f),type='installed')=>verifyUpdate(asFile(f),sha,current,type)
 assert.equal((await validate(setup)).same,false)
 assert.equal((await validate(same)).same,true)
 assert.equal((await validate(fixture(next,true,{level:0}))).setup,true)
 assert.equal((await validate(portable,line(setup)+line(portable),'portable')).setup,false)
 assert.equal((await validate(setup,hash(setup.buffer).toUpperCase())).sha256,hash(setup.buffer))
 assert.equal(describeUpdate(asFile(fixture('0.2.10')),'0.2.9','installed').version,'0.2.10')
 await assert.rejects(validate(old),/低于/)
 await assert.rejects(validate(portable),/安装版/)
 await assert.rejects(validate(setup,line(setup),'portable'),/便携版/)
 await assert.rejects(validate(setup,line(setup)+line(setup)),/重复/)
 await assert.rejects(validate(setup,line(portable)),/没有/)
 await assert.rejects(validate(setup,'f'.repeat(64)),/不一致/)
 await assert.rejects(validate(setup,'f'.repeat(63)),/64 位/)
 await assert.rejects(validate({...setup,name:'Inkstone-'+next+'-Source.zip'}),/不要选择源码/)
 await assert.rejects(validate({...setup,name:'Inkstone-0.2.65536-Windows-Setup-x64.zip'}),/结构异常/)
 await assert.rejects(validate(fixture(next,true,{pe:resourceFixture(current,true)})),/版本和 ZIP 文件名不一致/)
 await assert.rejects(validate(fixture(next,true,{extra:{'../evil.exe':Buffer.of(1)}})),/结构异常/)
 await assert.rejects(validate(fixture(next,true,{extra:{'other.exe':Buffer.of(1)}})),/结构异常/)
 await assert.rejects(validate(fixture(next,true,{extra:{'docs/测试.MD':Buffer.of(1)}})),/结构异常/)
 await assert.rejects(validate(fixture(next,true,{pe:Buffer.alloc(128)})),/结构异常/)
 const modified={...setup,buffer:Buffer.from(setup.buffer)}
 modified.buffer[30]^=1 // local ZIP header no longer agrees with central entry
 await assert.rejects(validate(modified,line(setup)),/SHA-256 不一致/)
 await assert.rejects(validate(modified),/结构异常/)
 const tooLarge={name:setup.name,size:49*1048576,arrayBuffer(){throw Error('must not read')}}
 await assert.rejects(verifyUpdate(tooLarge,line(setup),current,'installed'),/48 MiB/)
 const bomb={...setup,buffer:Buffer.from(setup.buffer)}
 const cd=bomb.buffer.readUInt32LE(bomb.buffer.length-6)
 for(const [pos,n] of [[22,49*1048576],[cd+24,49*1048576]])bomb.buffer.writeUInt32LE(n,pos)
 await assert.rejects(validate(bomb),/结构异常/)
 for(const pos of [22,cd+24])bomb.buffer.writeUInt32LE(100,pos)
 await assert.rejects(validate(bomb),/结构异常/)
 console.log('PASS offline package checks: versions, edition, SHA-256, ZIP bounds and path rejection, x64 executable version')
 if(process.env.INK_UPDATE_RELEASE){
  const manifestPath=path.resolve(process.env.INK_UPDATE_RELEASE)
  const checks=readFileSync(manifestPath,'utf8')
  const names=[...checks.matchAll(/^([a-f\d]{64})  (Inkstone-[0-9.]+-Windows(-Setup)?-x64\.zip)\r?$/gm)]
  assert.ok(names.length>0)
  for(const [_,sum,name,installer] of names){
   const file=new File([readFileSync(path.join(path.dirname(manifestPath),name))],name)
   const type=installer?'installed':'portable'
   const checked=await verifyUpdate(file,checks,'0.0.1',type)
   assert.equal(checked.sha256,sum)
   assert.equal((await verifyUpdate(file,checks,checked.version,type)).same,true)
   console.log('PASS real archive (no execution):',name,'version',checked.version,'SHA-256',sum)
  }
 }
})().catch(e=>{console.error(e);process.exitCode=1})
