"""Windows-only sync repair. Match the pinned desktop build exactly, leave mobile and integrity checks alone."""
from pathlib import Path
import base64,hashlib,re

def render(page,source):
 s=page.read_bytes().decode();chunk=source.read_text('utf8').strip();changed=[]
 def once(t,a,b,n=1):
  if t.count(a)!=n:raise ValueError('desktop repair anchor changed: '+a[:65])
  return t.replace(a,b)
 def sha(t):return "'sha256-"+base64.b64encode(hashlib.sha256(t.encode()).digest()).decode()+"'"
 def patch(m):
  old=m[2]
  if 'const positions35=new Map(bt.map' not in old:return m[0]
  t=once(old,'const InkRead35=(()=>{',chunk+'\nconst InkRead35=(()=>{')
  t=once(t,'const positions35=new Map(bt.map((k,i)=>[k,i]));InkRead35.start(V);for(let mt of InkDirectory32.order(V,bt)){InkRead35.fill(V,bt,positions35.get(mt),Le,Ue,()=>T===V&&!document.hidden,readBody35);','for(let mt of InkDirectory32.order(V,bt)){')
  t=once(t,'let Dr=async(V,ge,Se={})=>{','let Dr=InkWinCheck.wrap(async(V,ge,Se={})=>{')
  t=once(t,'InkBackupReconcileRequest30.committed(V);return De};async function Ls(','InkBackupReconcileRequest30.committed(V);return De},()=>Mr());async function Ls(')
  # Preserve native busy as a typed failure at the renderer boundary.
  a=t.index("if(!r?.ok)throw Error(r?.error||");b=t.index(';return r.unified',a)
  t=t[:a]+t[a:b].replace('throw Error(', 'throw Object.assign(Error(')+",{kind:r?.errorKind||''})"+t[b:]
  t=once(t,'V.textTotal=Et.length,V.textDone=0','V.textTotal=bt.length,V.textDone=0,V.winFolders37=false')
  t=once(t,'for(let mt of Mt){if(T!==V||V.paused)return;try{await fo','V.winFolders37=Mt.length>0;for(let mt of Mt){if(T!==V||V.paused)return;try{await fo')
  t=once(t,'InkAsync31.worked(V,mt,true),V.textDone++}catch(Gt)','InkAsync31.worked(V,mt,true)}catch(Gt)')
  t=once(t,'finally{K=!1,InkRead35.stop(V);','finally{V.winFolders37=false;K=!1,InkRead35.stop(V);')
  t=once(t,'V.textDone++}catch(Gt)','V.textDone++,InkWinCheck.progress(V,()=>{if(T===V&&K)Mr()})}catch(Gt)')
  t=once(t,'V.paused||InkSession31.closed(Gt)||InkSession31.stale(Gt)||/已暂停|库标识/.test(Se)','Gt?.roundStop37||Gt?.stopItem37||V.paused||InkSession31.closed(Gt)||InkSession31.stale(Gt)||/已暂停|库标识/.test(Se)',2)
  t=once(t,'controller31.problem(V,tt);He(tt),Se=tt.message','controller31.problem(V,tt);InkWinCheck.failed(V,tt);He(tt),Se=tt.message')
  t=once(t,'controller31.fresh(V),V.full31=false','V.winRetry37=0,controller31.fresh(V),V.full31=false')
  t=once(t,"?'正在核对正文变更':'正在核对设备清单'","?(InkWinCheck.detail(s)||'正在核对正文变更'):(InkWinCheck.detail(s)||'正在核对设备清单')")
  t=once(t,"set(slow,'核对耗时较长，仍在后台进行。你可以继续编辑笔记。')","set(slow,InkWinCheck.detail(sess)||'本轮尚未完成，已核对的项目不会因此删除。可暂停后再核对。')")
  t=once(t,"ge.paused=!0,clearTimeout(R),await p(ge.scope+':user-hold',true),Mr()","ge.paused=!0,clearTimeout(R),Mr(),await p(ge.scope+':user-hold',true)")
  t=once(t,'throw He.previewSafe=De?.PreviewSafe','throw He.nativeReply37=true,He.previewSafe=De?.PreviewSafe')
  t=once(t,"set(count,items===null?'尚未核对':items+' 项待处理')","set(count,checking&&!items?'待处理数尚未确定':items===null?'尚未核对':items+' 项待处理')")
  t=once(t,"else if(checking)desc=['正在核对变更',at]","else if(checking)desc=[InkWinCheck.count(sess)||'正在核对变更',at]")
  t=once(t,"checking?'正在核对本地与远端…'","checking?(InkWinCheck.detail(sess)||'正在核对本地与远端…')")
  # Anchor inside cf32's single verified non-deleted head branch. No remote
  # write, no weakened hash comparison, no shortcuts for files or forks.
  t=once(t,'if(raw!==best.hash)await applyLocal(s,k,best.n,best.files,local,best.h.rev,extras);', '''if(raw!==best.hash&&!row?.pending?.length&&!best.files.length&&!assets(now).size&&InkWinCheck.generatedIDsOnly(now,best.n)){
      check(s,local);await remember(s,k,{...row,...extras,hash:raw,id:now.id,title:now.title,folder:now.folder,files:best.files})
     }else if(raw!==best.hash)await applyLocal(s,k,best.n,best.files,local,best.h.rev,extras);''')
  changed.append((sha(old),sha(t)));return m[1]+t+'</script>'
 s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',patch,s,flags=re.S)
 assert len(changed)==1
 s=once(s,*changed[0]);page.write_bytes(s.encode())
