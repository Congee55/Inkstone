"""Layer after pinned R43. Both clients share one policy and decision queue, not just labels."""
from pathlib import Path
import re,hashlib,base64
here=Path(__file__).parent
def render(page,m):
 s=page.read_bytes().decode();pins=[]
 def patch(mat):
  old=j=mat[2]
  if 'const InkEditor40=' not in j:return mat[0]
  def sub(a,b):
   nonlocal j
   if j.count(a)!=1:raise ValueError(('mobile' if m else 'windows')+' '+str(j.count(a))+' '+a[:100])
   j=j.replace(a,b)
  sub('const rows=await InkLocal32.list(s);s.c32q','const rows=await InkLocal32.list(s);s.reviewRows44=rows;s.c32q')
  sub('const InkRecords39=',(here/'review44.js').read_text('utf8')+';\nconst InkRecords39=')
  sub('function check(s,k,token){const t=tickets','function check(s,k,token){const approved=InkReview44.accepted(s,k,token);if(approved)return approved;const t=tickets')
  sub('function row(s,w,p,b,a){if(!s)return;', 'function row(s,w,p,b,a){if(!s)return;InkReview44.row(s,w,b);')
  # Capture an immutable local decision in strict IndexedDB before scheduling a batched fresh scan.
  if m:
   sub('void InkAsync31.enqueue(owner,w.k,a,a.text,paint,()=>{if(session!==owner)return;if(busy)again=true;else void round()},w)','void InkReview44.enqueue(owner,w.k,a,a.text,paint,()=>{if(session!==owner)return;if(busy)again=true;else schedule(160)},w)')
   sub('function cloudPaint(){','function cloudPaint(){InkReview44.setup(()=>api.vault(),store,()=>{if(session&&!session.paused)schedule(120)});')
   sub('InkHold39.mount(state);','InkReview44.draw(state);InkHold39.mount(state);')
   sub('s.rows=next\n }','s.rows=next;InkReview44.record(s,k,row)\n }')
   sub('if(InkLocal32.gate(s,Heads,local,s.rows))', 'await InkReview44.plan(s,Heads,local,folders,api,store,(n,r)=>assets(inflate(project(n),r)));if(InkLocal32.gate(s,Heads,local,s.rows))')
   sub('const done32=await cf32.before(s,k,local,heads);', 'const diverge44=s.rows[k]?.rev&&heads.length===1&&s.rows[k].rev!==heads[0].rev&&(heads[0].deleted||!local||local.trash);const done32=diverge44&&!s.c32material?.has(k)&&!s.c32q?.has(k)?null:await cf32.before(s,k,local,heads);')
   sub("if(!s.cfg.ReadOnly&&local&&!local.trash&&row?.deleted",'''if(local&&!local.trash&&row?.rev&&!row.deleted&&heads.length===1&&head.deleted){
   const safe=head.parents?.length===1&&head.parents[0]===row.rev&&hash===row.hash&&!row.pending?.length;
   if(safe&&(action==='toTrash44'||InkReview44.can(s,k,heads,row))&&!s.cfg.ReadOnly){await receive(s,k,head,local);return true}
   if(action!=='local'){ask(safe?'远端已删除，等待移入本机回收站':'删除与本机版本不一致，双方已保留',s.cfg.ReadOnly?[]:[...(safe?[['移入本机回收站','toTrash44']]:[]),['保留本机并恢复对端','local']]);return true}
  }
  if(!s.cfg.ReadOnly&&local&&!local.trash&&row?.deleted''')
   sub("if((action!=='delete'&&!(local?.trash&&heads.length===1&&head.rev===row.rev))||s.cfg.ReadOnly)", "const auto44=action!=='delete'&&local?.trash&&local.id===row.id&&local.deleted>0&&InkReview44.can(s,k,heads,row)&&head.rev===row.rev;if((action!=='delete'&&!auto44)||s.cfg.ReadOnly)")
   sub("Item:k,Delete:true,Confirm:true,Parents:[row.rev]", "Item:k,Delete:true,Confirm:true,Parents:[row.rev],...(auto44?{ReviewMode44:'trash'}:{})")
   sub("}else if(!changed){\n   if(row.pending", "}else if(!changed){\n   InkReview44.seen(s,k,row,heads.length===1&&head.rev===row.rev);if(row.pending")
   sub('const removal=row?.deleted',"""const missing44=(row?.files||[]).filter(f=>!refs.has(f.ID)),auto44=!action&&InkReview44.refOK(s,k,row,heads,missing44);
  if(auto44)action='replace';const removal=row?.deleted""")
   sub('Item:k,Body:{Note:n,Files:files},Parents:parents,Confirm:!!action', "Item:k,Body:{Note:n,Files:files},Parents:parents,Confirm:!!action,...(auto44?{ReviewMode44:'refs'}:{})")
   sub('const action=InkAsync31.check(s,k,token)','let action=InkAsync31.check(s,k,token)')
   sub("if(action==='folderDelete'){await publish(true);return}", """if(!action&&InkReview44.can(s,k,heads,row)&&head.rev===row.rev&&InkReview44.group(s,api.folderRegistry(),name,k,await folderKey(s.cfg.Vault,name)))action='folderDelete';
  if(action==='folderDelete'){if(!InkReview44.folderSafe(s,k,name,heads,api.folderRegistry(),api,warnings)){if(InkReview44.z(s).req.has(k))InkReview44.z(s).stale.add(k);ask('正在保护尚未核清的内容；未移除',[['取消移除文件夹','folderCancel']]);return}await publish(true);return}""")
   sub("Kind:'folder',Delete:gone,Body:", "Kind:'folder',Delete:gone,...(gone?{ReviewMode44:'folder',ReviewHeads44:await InkReview44.basis(s,digest)}:{}),Body:")
   sub("if(action==='folderAccept'){", "if(!action&&!occupied()&&row?.name===name&&head.parents?.length===1&&head.parents[0]===row.rev&&InkReview44.can(s,k,heads,row))action='folderAccept';if(action==='folderAccept'){")
   sub('if(!complete)more=true;InkAsync31.worked(s,k,complete)', 'if(!complete){more=true;InkReview44.z(s).incomplete=true}InkAsync31.worked(s,k,complete)')
   sub("if(session!==s)return;problem(e);error=e.message||'本轮尚未完成。';", "if(session!==s)return;InkReview44.z(s).incomplete=true;if(InkReview44.refused(s,k,e,warn))continue;problem(e);error=e.message||'本轮尚未完成。';")
   sub("catch(e){if(session!==s)return;problem(e);error=e.message||'文件夹核对失败。';", "catch(e){if(session!==s)return;InkReview44.z(s).incomplete=true;if(InkReview44.refused(s,k,e,warn))continue;problem(e);error=e.message||'文件夹核对失败。';")
   sub('InkRead35.stop(s);busy=false;', 'await InkReview44.end(s,session===s,warnings);InkRead35.stop(s);busy=false;')
  else:
   sub('void InkAsync31.enqueue(Et,rt.k,Mt,Mt.text,Mr,()=>{if(T!==Et)return;if(K)J=true;else void oi()},rt)', 'void InkReview44.enqueue(Et,rt.k,Mt,Mt.text,Mr,()=>{if(T!==Et)return;if(K)J=true;else Ht(160)},rt)')
   sub('function pe(){InkWrite38.bindHold','function pe(){InkReview44.setup(()=>M.vault(),p,()=>{if(T&&!T.paused)Ht(120)});InkWrite38.bindHold')
   sub('InkWrite38.mountHold(state);','InkReview44.draw(state);InkWrite38.mountHold(state);')
   sub('await p(V.scope,De),V.rows=De}function Qn','await p(V.scope,De),V.rows=De,InkReview44.record(V,ge,Se)}function Qn')
   sub('if(InkLocal32.gate(V,Le,Ue,V.rows))','await InkReview44.plan(V,Le,Ue,qe,M,p,(n,r)=>f(g(c(n),r)));if(InkLocal32.gate(V,Le,Ue,V.rows))')
   sub('const done32=await cf32.before(V,ge,Se,De);','const diverge44=V.rows[ge]?.rev&&De.length===1&&V.rows[ge].rev!==De[0].rev&&(De[0].deleted||!Se||Se.trash);const done32=diverge44&&!V.c32material?.has(ge)&&!V.c32q?.has(ge)?null:await cf32.before(V,ge,Se,De);')
   sub('if(!V.cfg.ReadOnly&&Se&&!Se.trash&&He?.deleted',"""if(Se&&!Se.trash&&He?.rev&&!He.deleted&&De.length===1&&tt.deleted){
    const safe=tt.parents?.length===1&&tt.parents[0]===He.rev&&qe===He.hash&&!He.pending?.length;
    if(safe&&(rt==='toTrash44'||InkReview44.can(V,ge,De,He))&&!V.cfg.ReadOnly){await Ui(V,ge,tt,Se);return true}
    if(rt!=='local'){bt(safe?'远端已删除，等待移入本机回收站':'删除与本机版本不一致，双方已保留',V.cfg.ReadOnly?[]:[...(safe?[['移入本机回收站','toTrash44']]:[]),['保留本机并恢复对端','local']]);return true}
   }if(!V.cfg.ReadOnly&&Se&&!Se.trash&&He?.deleted""")
   sub('if((rt!=="delete"&&!(Se?.trash&&De.length===1&&tt.rev===He.rev))||V.cfg.ReadOnly)','const auto44=rt!=="delete"&&Se?.trash&&Se.id===He.id&&Se.deleted>0&&InkReview44.can(V,ge,De,He)&&tt.rev===He.rev;if((rt!=="delete"&&!auto44)||V.cfg.ReadOnly)')
   sub('Item:ge,Delete:!0,Confirm:!0,Parents:[He.rev]', 'Item:ge,Delete:!0,Confirm:!0,Parents:[He.rev],...(auto44?{ReviewMode44:"trash"}:{})')
   sub('if(!Mt)return He.pending?.length?', 'if(!Mt)InkReview44.seen(V,ge,He,De.length===1&&tt.rev===He.rev);if(!Mt)return He.pending?.length?')
   sub('let Br=f(Ue);if((He?.deleted',"""let Br=f(Ue);const missing44=(He?.files||[]).filter(f=>!Br.has(f.ID)),auto44=!rt&&InkReview44.refOK(V,ge,He,De,missing44);if(auto44)rt='replace';if((He?.deleted""")
   sub('Item:ge,Body:{Note:Ue,Files:Gt},Parents:Yt,Confirm:!!rt','Item:ge,Body:{Note:Ue,Files:Gt},Parents:Yt,Confirm:!!rt,...(auto44?{ReviewMode44:"refs"}:{})')
   sub('if(bt==="folderDelete"){await Gt(!0);return}',"""if(!bt&&InkReview44.can(V,ge,De,He)&&tt.rev===He.rev&&InkReview44.group(V,M.folderRegistry(),qe,ge,await ho(V.cfg.Vault,qe)))bt='folderDelete';
   if(bt==="folderDelete"){if(!InkReview44.folderSafe(V,ge,qe,De,M.folderRegistry(),M,te)){if(InkReview44.z(V).req.has(ge))InkReview44.z(V).stale.add(ge);Mt('正在保护尚未核清的内容；未移除',[['取消移除文件夹','folderCancel']]);return}await Gt(!0);return}""")
   sub('Kind:"folder",Delete:Nt,Body:', 'Kind:"folder",Delete:Nt,...(Nt?{ReviewMode44:"folder",ReviewHeads44:await InkReview44.basis(V)}:{}),Body:')
   sub('if(bt==="folderAccept"){',"""if(!bt&&!mt()&&He?.name===qe&&tt.parents?.length===1&&tt.parents[0]===He.rev&&InkReview44.can(V,ge,De,He))bt='folderAccept';if(bt==="folderAccept"){""")
   sub('complete31||(ge=!0),InkAsync31.worked(V,mt,complete31)','complete31||(ge=!0,InkReview44.z(V).incomplete=true),InkAsync31.worked(V,mt,complete31)')
   target='catch(Gt){if(T!==V)return;if(He(Gt),controller31.problem(V,Gt)'
   if j.count(target)!=2:raise ValueError('item catches')
   j=j.replace(target,'catch(Gt){if(T!==V)return;InkReview44.z(V).incomplete=true;if(InkReview44.refused(V,mt,Gt,It))continue;if(He(Gt),controller31.problem(V,Gt)')
   sub('finally{V.winFolders37=false;K=!1','finally{await InkReview44.end(V,T===V,te);V.winFolders37=false;K=!1')
   # Retry transient reads/busy on the normal bounded backoff. An unknown manifest write
   # still stops, including persistent native holds. Never equate policy or auth with busy.
   sub('if(e.uncertain37||s.winRetry37>=3)s.paused=true;',"""if(e.uncertain37||e.held38||s.userHold||s.winRetry37>=3&&!['temporary','native-busy','sync-timeout'].includes(e.kind))s.paused=true;""")
   sub("if(s.userHold)throw e;const precise=", "if(s.userHold||e?.kind==='item-review44')throw e;const precise=")
  # Controller manual refresh catch used to turn a safe read timeout into a global stop,
  # even after a verified connection. Only auto-retry classified read failures when already connected.
  sub("if(e?.kind!=='save-pending'&&!s.localSaving32){s.paused=true;a.report(s.problem31)}", """if(e?.kind!=='save-pending'&&!s.localSaving32){const recheck=s.firstConfirmed&&!s.userHold&&!s.risk32&&!s.closed31&&!s.stale31&&!s.rejoin38&&!e?.uncertain37&&['temporary','native-busy','sync-timeout'].includes(e?.kind);s.paused=!recheck;a.report(s.problem31+(recheck?' 将自动重试。':''));if(recheck){s.retryAt28=Math.max(s.retryAt28||0,Date.now()+Math.max(1000,e.retryAfterMs32||0));a.retry44(s)}}""")
  if m:
   sub('busy:()=>busy,count:()=>InkAsync31.rows', "busy:()=>busy,retry44:s=>{if(session===s&&!s.paused)schedule(1100,'retry')},count:()=>InkAsync31.rows")
  else:
   sub('busy:()=>K,count:()=>InkAsync31.rows', "busy:()=>K,retry44:s=>{if(T===s&&!s.paused)Ht(1100,'retry')},count:()=>InkAsync31.rows")
  if m:
   sub("const diverge44=s.rows[k]?.rev&&heads.length===1&&s.rows[k].rev!==heads[0].rev&&(heads[0].deleted||!local||local.trash);","const diverge44=s.rows[k]?.rev&&heads.length===1&&s.rows[k].rev!==heads[0].rev&&(heads[0].deleted||!local||local.trash||s.rows[k]?.files?.length);")
   sub("if(local&&!local.trash&&row?.rev&&!row.deleted&&heads.length===1&&head.deleted){", """const peer44=await InkReview44.peer(s,k,local,heads,row,hash,action,h=>read(s,k,h),h=>receive(s,k,h,local),(Ref,Size)=>call(s,'has',{Ref,...(api.mobilePolicy?{MobileOriginalSize:Size}:{})}),ask,()=>check(s,local));if(peer44===true)return true;if(peer44==='conflict')action='both';
  if(local&&!local.trash&&row?.rev&&!row.deleted&&heads.length===1&&head.deleted){""")
   sub("if(heads.length>1||(!row&&head)||(!isGone", "if(peer44==='conflict'||!isGone&&head?.deleted&&action==='local'||heads.length>1||(!row&&head)||(!isGone")
  else:
   sub("const diverge44=V.rows[ge]?.rev&&De.length===1&&V.rows[ge].rev!==De[0].rev&&(De[0].deleted||!Se||Se.trash);","const diverge44=V.rows[ge]?.rev&&De.length===1&&V.rows[ge].rev!==De[0].rev&&(De[0].deleted||!Se||Se.trash||V.rows[ge]?.files?.length);")
   sub("if(Se&&!Se.trash&&He?.rev&&!He.deleted&&De.length===1&&tt.deleted){", """const peer44=await InkReview44.peer(V,ge,Se,De,He,qe,rt,h=>as(V,ge,h),h=>Ui(V,ge,h,Se),(Ref,Size)=>Dr(V,'has',{Ref}),bt,()=>Qn(V,Se));if(peer44===true)return true;if(peer44==='conflict')rt='both';if(Se&&!Se.trash&&He?.rev&&!He.deleted&&De.length===1&&tt.deleted){""")
   sub("if(De.length>1||!He&&tt||!pt&&He?.rev&&Mt&&_t", "if(peer44==='conflict'||!pt&&tt?.deleted&&rt==='local'||De.length>1||!He&&tt||!pt&&He?.rev&&Mt&&_t")
  if m:
   sub("const diverge44=s.rows[k]?.rev&&heads.length===1&&s.rows[k].rev!==heads[0].rev&&(heads[0].deleted||!local||local.trash||s.rows[k]?.files?.length);","const cached44=local&&!local.trash&&s.rows[k]?.files?.length&&heads.length===1&&!heads[0].deleted&&s.rows[k].rev!==heads[0].rev?await read(s,k,heads[0]):null;const diverge44=s.rows[k]?.rev&&heads.length===1&&s.rows[k].rev!==heads[0].rev&&(heads[0].deleted||!local||local.trash||cached44&&s.rows[k].files.some(f=>!cached44.files.some(p=>p.ID===f.ID)));")
   sub('row,hash,action,h=>read(s,k,h),h=>receive(s,k,h,local)', 'row,hash,action,h=>cached44&&h.rev===heads[0].rev?cached44:read(s,k,h),h=>receive(s,k,h,local)')
   sub("const parents=['both','local'].includes(action)?heads.map(h=>h.rev):row?.rev?[row.rev]:[]", """if(auto44&&!InkReview44.refOK(s,k,row,heads,missing44)){ask('等待确认移除原件引用',[['确认本次更改','replace'],['撤销本机更改','restore']]);return true}const parents=['both','local'].includes(action)?heads.map(h=>h.rev):row?.rev?[row.rev]:[]""")
  else:
   sub("const diverge44=V.rows[ge]?.rev&&De.length===1&&V.rows[ge].rev!==De[0].rev&&(De[0].deleted||!Se||Se.trash||V.rows[ge]?.files?.length);","const cached44=Se&&!Se.trash&&V.rows[ge]?.files?.length&&De.length===1&&!De[0].deleted&&V.rows[ge].rev!==De[0].rev?await as(V,ge,De[0]):null;const diverge44=V.rows[ge]?.rev&&De.length===1&&V.rows[ge].rev!==De[0].rev&&(De[0].deleted||!Se||Se.trash||cached44&&V.rows[ge].files.some(f=>!cached44.files.some(p=>p.ID===f.ID)));")
   sub('He,qe,rt,h=>as(V,ge,h),h=>Ui(V,ge,h,Se)','He,qe,rt,h=>cached44&&h.rev===De[0].rev?cached44:as(V,ge,h),h=>Ui(V,ge,h,Se)')
   sub('Qn(V,Se);let Yt=["both","local"].includes(rt)', """Qn(V,Se);if(auto44&&!InkReview44.refOK(V,ge,He,De,missing44)){bt('等待确认移除原件引用',[['确认本次更改','replace'],['撤销本机更改','restore']]);return true}let Yt=["both","local"].includes(rt)""")
  if not m:
   # A completed foreground round may still be updating the native discovery index.
   # Foreground metadata reads wait for that same authenticated job (or briefly recheck
   # an explicitly rejected busy READ). Never resend a commit/PUT with an unknown receipt.
   sub("V.indexDue35=false,void Dr(V,\"index-flush35\").catch(()=>{})", """V.indexDue35=false,V.indexJob44=Dr(V,"index-flush35").catch(()=>{}).finally(()=>{V.indexJob44=null})""")
   sub("try{return await fn(s,op,...args)}catch(e){","""try{
    if(['scan','read','get','has'].includes(op)){
     if(s.indexJob44)await s.indexJob44;
     for(const delay of [0,90,220,440]){if(delay){if(s.userHold||s.paused||s.closed31||s.disconnecting||s.leaving)throw Object.assign(Error('本机任务状态已改变。'),{kind:'native-busy'});await new Promise(r=>setTimeout(r,delay))}
      try{return await fn(s,op,...args)}catch(e){if(e?.kind!=='native-busy'||e?.nativeReply37!==true||delay===440)throw e}
     }
    }return await fn(s,op,...args)
   }catch(e){""")
  if m:
   sub('await InkReview44.end(s,session===s,warnings);InkRead35.stop(s);busy=false;', 'await InkReview44.end(s,session===s,warnings);if(!error&&session===s&&InkReview44.drain(s))more=true;InkRead35.stop(s);busy=false;')
  else:
   sub('await InkReview44.end(V,T===V,te);V.winFolders37=false;K=!1','await InkReview44.end(V,T===V,te);if(!Se&&T===V&&InkReview44.drain(V))ge=true;V.winFolders37=false;K=!1')
  if m:
   sub("warnings=[];s.budget=3","InkReview44.holdRows(s,warnings);warnings=[];s.budget=3")
   sub("list.replaceChildren();const state31=controller31.model();","const state31=controller31.model();")
   sub("for(const w of InkAsync31.rows(owner,warnings)){", "const list44=InkReview44.listUI(list,owner,InkAsync31.rows(owner,warnings),busy);for(const w of list44.rows){if(list44.reuse(w))continue;")
   sub("list.append(p)\n  }\n }\n function mount(root)", "list44.add(w,p)\n  }list44.done()\n }\n function mount(root)")
  else:
   sub("})(),te=[],V.budget=3;", "})(),InkReview44.holdRows(V,te),te=[],V.budget=3;")
   sub("const state31=controller31.model();V.replaceChildren(),Se.disabled=", "const state31=controller31.model();Se.disabled=")
   sub("let Et=T;for(let rt of InkAsync31.rows(Et,te)){", "let Et=T;const list44=InkReview44.listUI(V,Et,InkAsync31.rows(Et,te),K);for(let rt of list44.rows){if(list44.reuse(rt))continue;")
   sub("bt.append(_t)}V.append(bt)}}function Xe(V)", "bt.append(_t)}list44.add(rt,bt)}list44.done()}function Xe(V)")
  pins.append((old,j));return mat[1]+j+'</script>'
 s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',patch,s,flags=re.S);assert len(pins)==1
 pin=lambda a:"'sha256-"+base64.b64encode(hashlib.sha256(a.encode()).digest()).decode()+"'"
 a,b=pins[0];assert s.count(pin(a))==1;s=s.replace(pin(a),pin(b))
 s=s.replace('</head>','<style>.ink-review44{display:grid;gap:.3em;margin:.45em 0;color:inherit}.ink-review44 label{display:flex;gap:.5em;align-items:center}.ink-review44 input[type=checkbox]{width:auto;min-width:1em}.ink-review44 small{color:inherit;opacity:.82}</style></head>',1)
 page.write_bytes(s.encode())
