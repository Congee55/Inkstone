// Offline preflight only. No paths, extraction to disk, transport or process
// launch. Only inspect scripts/release.py's ZIP32 layout *after* the external
// digest matches. This does not authenticate the distributor.
const MiB=1024*1024, maxZip=48*MiB
const executableLimit=48*MiB
export const maxChecks=16*1024
class PackageError extends Error{}
const malformed=()=>{throw new PackageError('更新包结构异常或不完整。请使用未经改名或重新压缩的原始 Windows x64 发布包。')}
const requireOK=ok=>{if(!ok)malformed()}
const versionParts=v=>{
 const fields=v.split('.')
 if(fields.length!==3||fields.some(x=>!/^(0|[1-9]\d{0,4})$/.test(x)||+x>65535))malformed()
 return fields.map(Number)
}
export function describeUpdate(file,current,edition){
 const match=/^Inkstone-(\d{1,5}\.\d{1,5}\.\d{1,5})-Windows(-Setup)?-x64\.zip$/.exec(file.name)
 if(!match)throw Error('请选择砚记 Windows x64 原始 ZIP，不要选择源码、笔记备份或解压后的 EXE。')
 if(!Number.isSafeInteger(file.size)||file.size<22||file.size>maxZip)throw Error('更新包大小异常。仅支持不超过 48 MiB 的发布 ZIP。')
 const version=match[1],setup=!!match[2],old=versionParts(current),next=versionParts(version)
 const order=next.map((value,i)=>value-old[i]).find(Boolean)||0
 if(order<0)throw Error('所选版本 '+version+' 低于当前版本 '+current+'，不建议降级。')
 if(edition==='installed'&&!setup)throw Error('当前是安装版。请选 Windows-Setup-x64.zip，不能用便携版覆盖原安装。')
 if(edition==='portable'&&setup)throw Error('当前是便携版。请选 Windows-x64.zip；Setup 会另行安装，不能原位更新便携版。')
 return {version,setup,same:order===0,program:setup?'Inkstone-'+version+'-Setup-x64.exe':'Inkstone.exe'}
}
function expectedSHA(text,name){
 if(typeof text!=='string'||text.length>maxChecks)throw Error('校验清单过大或格式不正确。')
 const plain=text.trim()
 if(/^[a-f\d]{64}$/i.test(plain))return plain.toLowerCase()
 let found=''
 for(const line of plain.split(/\r?\n/)){
  if(!line.trim())continue
  const item=/^([a-fA-F\d]{64})[ \t]+\*?(Inkstone-[a-zA-Z0-9.-]+\.zip)[ \t]*$/.exec(line)
  if(!item)throw Error('请提供 64 位 SHA-256 或发布 ZIP 的独立校验清单，不要使用包内清单。')
  if(item[2]!==name)continue
  if(found)throw Error('清单中有重复的同名记录，请重新核对来源。')
  found=item[1].toLowerCase()
 }
 if(!found)throw Error('清单中没有这个文件的 SHA-256。请检查版本和安装类型。')
 return found
}
function numbers(bytes){
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
 return [i=>d.getUint16(i,true),i=>d.getUint32(i,true)]
}
// The release writer emits sequential, closed entries, no extras, comments,
// data descriptors, encryption or links. Cross-check the central and local
// records; never use an archive path as a filesystem path.
function programEntry(zip,{program,setup}){
 const [u16,u32]=numbers(zip), end=zip.length-22
 const count=u16(end+10),start=u32(end+16)
 requireOK(u32(end)===0x06054b50&&!u32(end+4)&&!u16(end+20)&&u16(end+8)===count&&
  count>0&&count<=512&&start+u32(end+12)===end)
 const required=new Set([program,'使用说明.txt',...(setup?[]:['index.html','SHA256SUMS.txt','THIRD-PARTY-NOTICES.txt'])])
 const seen=new Set(),decode=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
 let central=start,local=0,total=0,exe
 for(let i=0;i<count;i++){
  const n=u16(central+28),size=u32(central+20),length=u32(central+24)
  const type=u16(central+10),flags=u16(central+8),begin=local+30+n,mode=u16(central+40)&0xf000
  total+=length
  requireOK(u32(central)===0x02014b50&&n>0&&n<=512&&central+46+n<=end&&
   !(flags&~0x806)&&(type===8||type===0&&size===length)&&(!mode||mode===0x8000)&&
   !u32(central+30)&&!u16(central+34)&&u32(central+42)===local&&
   u32(local)===0x04034b50&&u16(local+6)===flags&&u16(local+8)===type&&
   u32(local+14)===u32(central+16)&&u32(local+18)===size&&u32(local+22)===length&&
   u32(local+26)===n&&size>0&&length>0&&begin+size<=start&&total<=96*MiB)
  const name=decode.decode(zip.subarray(central+46,central+46+n)),key=name.toLowerCase()
  requireOK(name===decode.decode(zip.subarray(local+30,begin))&&!seen.has(key)&&
   (required.delete(name)||/^docs\/[\p{L}\p{N}_-][\p{L}\p{N}_. -]*\.md$/u.test(name)))
  seen.add(key)
  if(name===program){
   requireOK(length<=executableLimit)
   exe={data:zip.subarray(begin,begin+size),length,type}
  }
  local=begin+size
  central+=46+n
 }
 requireOK(local===start&&central===end&&!required.size&&exe)
 return exe
}
// Inspect a single, bounded PE in memory. Stop at the declared size even
// when the compressed data lies. Other payloads are not decompressed.
async function readProgram({data,length,type}){
 if(type===0)return data
 let stream
 try{stream=new DecompressionStream('deflate-raw')}
 catch{throw new PackageError('当前浏览器或 WebView2 不支持校验此 ZIP，请先更新运行时。')}
 const out=new Uint8Array(length)
 const reader=new Blob([data]).stream().pipeThrough(stream).getReader()
 let used=0
 try{
  for(;;){
   const {value,done}=await reader.read()
   if(done)break
   requireOK(used+value.length<=length)
   out.set(value,used);used+=value.length
  }
 }finally{await reader.cancel().catch(()=>{})}
 requireOK(used===length)
 return out
}
// Follow the PE32+ RT_VERSION tree, not an arbitrary matching string: the
// portable EXE also embeds a WebView2 loader with its own version resource.
function checkProgram(bytes,{version,setup}){
 const [u16,u32]=numbers(bytes),pe=u32(60),opt=pe+24
 requireOK(u16(0)===0x5a4d&&u32(pe)===0x4550&&u16(pe+4)===0x8664&&
  u16(opt)===0x20b&&u16(opt+68)===2&&u16(pe+20)>=136&&u32(opt+108)>=3)
 const rva=u32(opt+128),size=u32(opt+132),sections=u16(pe+6)
 requireOK(sections>0&&sections<=96&&rva&&size>16&&size<=8*MiB)
 let root
 for(let i=0;i<sections;i++){
  const pos=opt+u16(pe+20)+40*i,delta=rva-u32(pos+12)
  if(delta>=0&&delta+size<=u32(pos+16)){root=u32(pos+20)+delta;break}
 }
 requireOK(root>0&&root+size<=bytes.length)
 const offset=(rel,n)=>{requireOK(rel>=0&&rel+n<=size);return root+rel}
 function entries(dir){
  const base=offset(dir,16),count=u16(base+12)+u16(base+14)
  requireOK(count>0&&count<=256)
  return Array.from({length:count},(_,i)=>{
   const e=offset(dir+16+8*i,8)
   return {id:u32(e),address:u32(e+4)&0x7fffffff,directory:!!(u32(e+4)&0x80000000)}
  })
 }
 const versions=entries(0).filter(e=>e.id===16)
 requireOK(versions.length===1&&versions[0].directory)
 const names=entries(versions[0].address)
 requireOK(names.length===1&&names[0].directory)
 const languages=entries(names[0].address)
 requireOK(languages.length<=8)
 const wide=new TextDecoder('utf-16le')
 for(const e of languages){
  requireOK(!e.directory)
  const desc=offset(e.address,16),length=u32(desc+4),pos=offset(u32(desc)-rva,length)
  requireOK(length>=92&&length<=65535&&u16(pos)<=length&&u16(pos)>=92&&u16(pos+2)===52&&
   wide.decode(bytes.subarray(pos+6,pos+38))==='VS_VERSION_INFO\0'&&u32(pos+40)===0xfeef04bd)
  const label=wide.decode(bytes.subarray(pos+92,pos+u16(pos)))
  requireOK(label.includes(setup?'砚记 · Windows 安装向导\0':'Inkstone.exe\0'))
  for(const index of [pos+48,pos+56]){
   const actual=[u16(index+2),u16(index),u16(index+6),u16(index+4)].join('.')
   if(actual!==version+'.0')throw new PackageError('程序内的版本和 ZIP 文件名不一致，请重新获取原始发布包。')
  }
 }
}
export async function verifyUpdate(file,expected,current,edition){
 const info=describeUpdate(file,current,edition),trusted=expectedSHA(expected,file.name)
 let zip
 try{zip=new Uint8Array(await file.arrayBuffer())}catch{throw Error('读取文件失败。请重新选择未被改动的 ZIP。')}
 requireOK(zip.length===file.size)
 if(!globalThis.crypto?.subtle)throw Error('当前环境无法计算 SHA-256。请改用砚记桌面版。')
 const sha=await crypto.subtle.digest('SHA-256',zip)
 const actual=Array.from(new Uint8Array(sha),v=>v.toString(16).padStart(2,'0')).join('')
 if(actual!==trusted)throw Error('SHA-256 不一致，请勿运行。请核对清单或重新获取更新包。')
 try{checkProgram(await readProgram(programEntry(zip,info)),info)}
 catch(e){if(e instanceof PackageError)throw e;malformed()}
 return {...info,sha256:actual}
}
