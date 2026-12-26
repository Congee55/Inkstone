# SPDX-License-Identifier: GPL-3.0-only
"""Add a bounded one-shot SAF exchange to the shipped Android renderer and Activity."""
import base64,hashlib,re,sys
from pathlib import Path
root=Path(sys.argv[1]);here=Path(__file__).parent
def once(s,a,b):
 if s.count(a)!=1:raise ValueError('Anchor drift '+a[:120]+': '+str(s.count(a)))
 return s.replace(a,b,1)
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
jaroot=root/'android/android-shell/app/src/main/java/io/github/congee55/inkstone/android'
p=jaroot/'MainActivity.java';s=p.read_bytes().decode()
if 'case "markdownWriteTree31"' not in s:
 s=once(s,'            case "archiveChoose": {','''            case "markdownReadTree31":
            case "markdownWriteTree31": {
                boolean write="markdownWriteTree31".equals(op);
                byte[] zip=null;
                if(write){String b=req.optString("zip","");
                    if(b.isEmpty()||b.length()>4*1024*1024*4){respond(reply,id,false,"Markdown 目录交换限 12 MiB。");break;}
                    try{zip=android.util.Base64.decode(b,android.util.Base64.NO_WRAP);}catch(IllegalArgumentException ex){respond(reply,id,false,"目录内容无效。");break;}
                    if(zip.length==0||zip.length>MarkdownSaf31.LIMIT){respond(reply,id,false,"Markdown 目录交换限 12 MiB。");break;}
                }
                String tag="md31:"+(android.os.SystemClock.elapsedRealtime()+170000);
                launch(new Picker(PICK_STORAGE,id,reply,zip,tag),new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI,android.provider.DocumentsContract.buildDocumentUri(ArchiveSaf30.PROVIDER,"primary:Download"))
                   .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|(write?Intent.FLAG_GRANT_WRITE_URI_PERMISSION:0)));
                break;
            }
            case "archiveChoose": {''')
 s=once(s,'                if(result.category.startsWith("recover30:"))','''                if(result.category.startsWith("md31:"))return MarkdownSaf31.run(this,picked,flags,result.bytes,Long.parseLong(result.category.substring(5)));
                if(result.category.startsWith("recover30:"))''')
 p.write_bytes(s.encode())
(jaroot/'MarkdownSaf31.java').write_bytes((here/'MarkdownSaf31.java').read_text('utf-8-sig').encode())
p=root/'android/android-shell/app/src/main/assets/index.html';s=p.read_bytes().decode()
if 'function hasTreeExchange31()' not in s:
 hashes={}
 def sub(m):
  old=m[2];j=old
  if 'function mue(t,e)' in j:
   j=once(j,'function mue(t,e)',"""function hasTreeExchange31(){return window.InkstoneNet?.available===true}function encodeTree31(bytes){let s='';for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(s)}function mue(t,e)""")
   j=once(j,'+(typeof window.showDirectoryPicker=="function"?tl("write-dir"', '+(hasTreeExchange31()||typeof window.showDirectoryPicker=="function"?tl("write-dir"')
   j=once(j,'if(typeof window.showDirectoryPicker!=="function"){const hint=', 'if(typeof window.showDirectoryPicker!=="function"&&!hasTreeExchange31()){const hint=')
   j=once(j,'md31.after(hint)}}let o=I=>fe(I,i)',"""md31.after(hint)}else if(hasTreeExchange31()){const hint=document.createElement('p');hint.className='subtle';hint.textContent='系统目录交换限 12 MiB、1024 个文件。导出请选择本机新建的空目录；导入请选择含 Markdown 和 assets 的专用目录。';md31.after(hint)}}let o=I=>fe(I,i)""")
   j=once(j,'if(I==="read-dir")return g("directory");',"""if(I==="read-dir"&&hasTreeExchange31()){const local=e.meta().vaultId;l("正在选择 Markdown 目录…");const read=await window.InkstoneNet.request("markdownReadTree31");if(!read)return l("已取消选择，未导入。");if(!i.isConnected||e.meta().vaultId!==local)throw Error("笔记库或页面已切换，未导入。");if(typeof read.zip!=="string"||read.zip.length>16*1024*1024)throw Error("目录读取结果无效。");const buf=Uint8Array.from(atob(read.zip),v=>v.charCodeAt(0));return await m("markdown",[new File([buf],"Markdown.zip")])}if(I==="read-dir")return g("directory");""")
   j=once(j,'let C=I==="write-dir"?await window.showDirectoryPicker', 'let native31=I==="write-dir"&&hasTreeExchange31(),local31=e.meta().vaultId,serial31=e.meta().serial,C=I==="write-dir"&&!native31?await window.showDirectoryPicker')
   j=once(j,'if(!C)return io("Inkstone-Markdown-"',"""if(native31){const items=Object.values(B);if(items.length>1024||items.reduce((n,v)=>n+v.byteLength,0)>12*1024*1024)throw Error("系统目录交换限 12 MiB、1024 个文件。");if(!i.isConnected||e.meta().vaultId!==local31||e.meta().serial!==serial31)throw Error("导出期间笔记库或内容已变化，未写入。");const zip=_ce(B);if(zip.byteLength>12*1024*1024)throw Error("目录数据超过 12 MiB。");l("请选择新的空文件夹；写入后将逐文件校验…");const r=await window.InkstoneNet.request("markdownWriteTree31",{zip:encodeTree31(zip)});if(r==null)return l("已取消导出，未写入。");if(r.verified!==true||r.count!==items.length||!/^Inkstone-Markdown-[a-f0-9-]{36}$/.test(r.folder))throw Error("未收到完整导出确认，请检查目标目录。");return l("已校验 "+r.count+" 个文件："+r.folder)}if(!C)return io("Inkstone-Markdown-" """.rstrip())
  if "const operations=new Set(['getInstalledUpdateInfo'" in j:
   j=once(j,"const operations=new Set(['getInstalledUpdateInfo'","const operations=new Set(['markdownReadTree31','markdownWriteTree31','getInstalledUpdateInfo'")
   j=once(j,"['syncPickTree','storageChoose','archiveChoose'].includes(op)","['markdownReadTree31','markdownWriteTree31','syncPickTree','storageChoose','archiveChoose'].includes(op)")
  if j!=old:hashes[h(old)]=h(j)
  return m[1]+j+m[3]
 s=re.sub(r'(<script\b[^>]*>)([\s\S]*?)(</script>)',sub,s)
 assert len(hashes)==2
 for a,b in hashes.items():s=once(s,a,b)
 p.write_bytes(s.encode());print('Android SAF renderer',hashlib.sha256(p.read_bytes()).hexdigest())

