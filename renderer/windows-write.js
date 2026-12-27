// Aggregate local/remote state only. Never include note IDs, paths, titles, endpoints or credentials.
const InkWrite38=(()=>{
 const why={DAV_NO_FOLDER:'远端没有该同步目录',DAV_PARENT:'请求与远端资源状态冲突（409）',DAV_SPACE:'远端空间不足（507）',DAV_LOCKED:'远端资源被锁定（423）',DAV_GATEWAY:'WebDAV 网关未正常返回',DAV_LOGIN:'WebDAV 登录被拒绝',DAV_FORBIDDEN:'WebDAV 拒绝此操作（403）',DAV_LIMIT:'远端限流或繁忙',DAV_TLS:'证书校验失败',DAV_NETWORK:'连接中断或等待超时',DAV_INCOMPLETE:'存在未完成的远端预约；不会抢占',DAV_NO_ATOMIC_MOVE:'服务未证明可安全发布',DAV_METHOD:'服务不支持所需操作',DAV_VERSION:'远端版本标记不可靠',DAV_CONDITIONS:'条件写入校验未通过',DAV_HISTORY:'远端历史与已核实记录不符',DAV_VAULT:'库标识不一致',SYNC_MISSING:'缺少所需远端对象',SYNC_VERIFY:'内容或引用未通过核验',SYNC_REVIEW:'本次更改需要逐条确认',SYNC_UNSUPPORTED:'存储能力或操作不受支持',SYNC_STALE:'远端已变化',LOCAL_CHECKPOINT:'无法保存本机回执'};
 const phases={prepare:'准备请求',check:'核对提交基线',body:'暂存并验证正文对象',originals:'核验附件引用',parts:'暂存并验证附件分块',manifest:'发布并回读设备清单',confirm:'复核笔记库位置',checkpoint:'保存本机回执'};
 const count=n=>Number.isSafeInteger(n)&&n>=0?n:0;
 function plan(s,keys,folders,local,heads){const z={active:0,trash:0,remote:0,history:0,folders:folders.length,fdone:0};for(const k of keys){const n=local.get(k);if(n)z[n.trash?'trash':'active']++;else if(heads[k]?.some(v=>!v.deleted))z.remote++;else z.history++}s.plan38=z}
 function counts(s){const z=s?.plan38;if(!z)return '';return '本轮开始时：本机在用 '+z.active+' 篇'+(z.trash?'，回收站 '+z.trash:'')+(z.remote?'，仅远端 '+z.remote:'')+(z.history?'，删除或历史记录 '+z.history:'')+'；目录 '+z.folders+' 个（单独核对）'}
 function progress(s){const z=s?.plan38;return z?(s.winFolders37?'目录 '+count(z.fdone)+' / '+z.folders:'笔记记录 '+count(s.textDone)+' / '+count(s.textTotal)):''}
 function failure(s,op,e,elapsed){
  if(s?.cfg?.Provider!=='webdav'||!['commit','put','put-batch'].includes(op)||!e?.nativeReply37)return;
  const phase=Object.hasOwn(phases,e.phase38)?e.phase38:'',code=Object.hasOwn(why,e.diag38)?e.diag38:'OTHER';
  s.diag38={op,phase,code,secs:Math.max(0,Math.round(elapsed/1000)),progress:progress(s),counts:counts(s),item:s.winFolders37?'目录':op==='commit'?'笔记记录':'附件'};
  if(code==='DAV_LOGIN'||code==='DAV_FORBIDDEN'||(phase==='prepare'&&code==='SYNC_UNSUPPORTED'))s.rejoin38=true;
  if(!phase||['stale-position','user-paused','session-closed','save-pending','network-policy'].includes(e.kind))return;
  const waiting=phase==='manifest'||phase==='confirm',held=!!e.held38;
  const result=phase==='checkpoint'?'远端版本已核实，但本机回执未保存。':waiting?'本轮未能确认最终发布结果；不要再次手动上传。':phase==='parts'?'分块尚未完全核实，本操作不发布笔记清单。':'本次未发布新的笔记清单。';
  const msg=phases[phase]+'：'+(why[code]||'未取得可验证结果')+'。'+result+(s.rejoin38?' 请先恢复读写权限，再点重试以重新验证连接。':'')+(progress(s)?' '+progress(s)+'。':'');
  return Object.assign(Error(msg),{kind:e.kind||'unconfirmed',roundStop37:true,held38:held,uncertain37:waiting||phase==='checkpoint'||!['temporary','native-busy','sync-timeout'].includes(e.kind),retryAfterMs32:e.retryAfterMs32||0})
 }
 function report(s){const v=s?.diag38;if(!v)return '';return ['Inkstone Windows 0.2.24 · 核对诊断 38','项目：'+v.item,'操作：'+v.op,'阶段：'+(phases[v.phase]||'未取得阶段'),'原因代码：'+v.code,'耗时：'+v.secs+' 秒',v.progress,v.counts].filter(Boolean).join('\n')}
 function view(anchor,s,show){
  let panel=anchor.parentElement?.querySelector('[data-write38]');
  if(!show||!s?.diag38){panel?.remove();return}
  if(!panel){panel=document.createElement('details');panel.dataset.write38='';const label=document.createElement('summary');label.textContent='查看脱敏诊断';const txt=document.createElement('textarea');txt.readOnly=true;txt.rows=5;txt.setAttribute('aria-label','可选中复制的脱敏诊断');panel.append(label,txt);anchor.after(panel)}
  const v=report(s);if(panel.lastChild.value!==v)panel.lastChild.value=v
 }
 let heldScope=null,goAgain=null,surface=null,rerender=()=>{},pending=false;
 function bindHold(held,act){heldScope=held;goAgain=act;rerender()}
 function mountHold(anchor){if(anchor===surface){rerender();return}surface=anchor;
  const note=document.createElement('div'),go=document.createElement('button'),hint=document.createElement('span');go.type='button';go.textContent='继续同步';hint.textContent='此笔记库已暂停自动连接。继续后先核对远端。 ';note.append(hint,go);
  go.onclick=async()=>{if(!heldScope?.()||pending)return;pending=true;go.disabled=true;try{await goAgain()}catch{hint.textContent='未能恢复已保存的连接。请检查连接后重试。 '}finally{pending=false;rerender()}};
  rerender=()=>{const active=!!heldScope?.();if(active){if(note.previousElementSibling!==anchor)anchor.after(note);go.disabled=pending}else if(note.parentElement)note.remove()};rerender()
 }
 return {bindHold,mountHold,plan,counts,progress,failure,report,view}
})();
