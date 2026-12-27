"""Layer after the verified desktop HF2 build; never writes an Android output."""
import re,base64,hashlib
def render(page,src):
 s=page.read_bytes().decode();changes=[]
 def once(t,a,b):
  if t.count(a)!=1:raise ValueError('write audit anchor changed: '+a[:70])
  return t.replace(a,b)
 def sha(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
 def js(m):
  v=m[2]
  if 'const InkWinCheck=' not in v:return m[0]
  q=once(v,'const InkWinCheck=',src.read_text('utf8').strip()+'\nconst InkWinCheck=')
  q=once(q,'throw He.nativeReply37=true,He.previewSafe','throw He.phase38=De?.WritePhase38,He.diag38=De?.Diagnostic,He.held38=De?.Paused===true,He.nativeReply37=true,He.previewSafe')
  q=once(q,'if(s.userHold)throw e;','if(s.userHold)throw e;const precise=InkWrite38.failure(s,op,e,Date.now()-x.at);if(precise)throw precise;')
  q=once(q,'if(!e?.roundStop37)return;', 'if(!e?.roundStop37)return;if(e.held38)s.userHold=true;')
  q=once(q,"s.problem31=e.message+(s.paused?","s.problem31=e.message+(e.held38?' 自动任务已暂停并已记住；点继续同步后先核对远端。':s.paused?")
  q=once(q,'V.textTotal=bt.length,V.textDone=0','InkWrite38.plan(V,bt,Mt,Ue,Le),V.textTotal=bt.length,V.textDone=0')
  q=once(q,'InkAsync31.worked(V,mt,true)}catch','InkAsync31.worked(V,mt,true),V.plan38.fdone++,InkWinCheck.progress(V,()=>{if(K&&T===V)Mr()})}catch')
  q=once(q,"InkWinCheck.count(sess)||'正在核对变更'","InkWrite38.progress(sess)||'正在核对变更'")
  q=once(q,"else if(isErr)desc=at||'本机笔记已保留';","else if(isErr)desc=InkWrite38.counts(sess)||at||'本机笔记已保留';")
  q=once(q,"checking?(InkWinCheck.detail(sess)||'正在核对本地与远端…')","checking?(InkWinCheck.detail(sess)||InkWrite38.counts(sess)||'正在核对本地与远端…')")
  q=once(q,"set(count,checking&&!items?", "InkWrite38.view(count,sess,isErr&&!checking);set(count,(checking||isErr)&&!items?")
  q=once(q,'V.winRetry37=0,controller31.fresh(V)','V.diag38=null,V.winRetry37=0,controller31.fresh(V)')
  q=once(q,'V.cloudScan33=true,V.cloudMedia33=false,V.partTotal=0','V.plan38=null,V.cloudScan33=true,V.cloudMedia33=false,V.partTotal=0')
  q=once(q,"if(s.closed31){if(!await recoverOnce())return;h=await readHeads()}","if(s.closed31||s.rejoin38){if(!await recoverOnce())return;s.rejoin38=false;h=await readHeads()}")
  q=once(q,"makeRow('正文核对')","makeRow('笔记记录核对')")
  q=once(q,"return {label,desc,checking:checking&&!err", "if(checking&&currentPass&&s?.plan38)desc=[desc,InkWrite38.counts(s)].filter(Boolean).join(' · ');return {label,desc,checking:checking&&!err")
  q=once(q,'function pe(){(!T||T.cfg.Local!==M.vault())','function pe(){InkWrite38.bindHold(()=>!T&&G&&k===M.vault(),()=>ae(false));(!T||T.cfg.Local!==M.vault())')
  q=once(q,'paintTakeover(); c33.paint();paintMobile();','InkWrite38.mountHold(state);paintTakeover(); c33.paint();paintMobile();')
  changes.append((sha(v),sha(q)));return m[1]+q+'</script>'
 s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',js,s,flags=re.S);assert len(changes)==1;s=once(s,*changes[0]);page.write_bytes(s.encode())
