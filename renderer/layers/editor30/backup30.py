# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import re,hashlib,base64,argparse
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
base=Path(__file__).resolve().parent
def gen(p,m):
 d=p.read_text('utf8');a=next(t for t in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'const syncUI27=' in t[1]);s=old=a[1]
 if 'const InkBackup30=' in s:return
 def rep(x,y):
  nonlocal s
  assert s.count(x)==1,(m,x,s.count(x));s=s.replace(x,y)
 rep('/^ink-[0-9]{8}-[0-9]{6}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/','/^(?:inc-[0-9a-f]{64}|ink-[0-9]{8}-[0-9]{6}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/')
 if m:
  rep("busy=true;plan.running=true;clearTimeout(timer)","if(!InkBackup30.ready(api,s,scheduleSeries,schedule))return;busy=true;plan.running=true;clearTimeout(timer)")
  rep("Item:'generation',Target:plan.dest","Item:'incremental30',Target:plan.dest")
  rep('plan.completed++;plan.errors=0', 'InkBackup30.wrote(s,r);if(!r.Backup30?.Unchanged)plan.completed++;plan.errors=0')
  rep("if(++plan.errors>=3||/授权|已暂停|密钥/.test(s.seriesStatus))cancelSeries(s,s.seriesStatus+' 定期备份已停止。')\n    else scheduleSeries(s,Math.min(plan.interval,300000))",
      "plan.errors++;scheduleSeries(s,InkBackup30.failed(s))")
  rep("clearTimeout(s.series.timer)\n  s.series=null","InkBackup30.unbind(s);clearTimeout(s.series.timer)\n  s.series=null")
  rep("if(session?.series){clearTimeout(session.series.timer);","if(session?.series){InkBackup30.unbind(session);clearTimeout(session.series.timer);")
  rep("s.seriesStatus='已安排定期备份，等待空闲。'","InkBackup30.bind(api,s,scheduleSeries,schedule);s.seriesStatus='已启用本次会话的增量备份，先核对改动。'")
  rep("busy=true\n  const was=s.paused;s.paused=true","if(op==='backup')await InkBackup30.manual(api,s,schedule,()=>s===session&&!busy);if(busy||session!==s)fail('同步状态已改变，请重试。');busy=true\n  const was=s.paused;s.paused=true")
  rep("await call(s,op,{Target:target,Confirm:true})","await call(s,op,{Target:target,Confirm:true,...(op==='backup'?{Item:'incremental30',ExpectedBackupHeads30:s.manualBackupHeads30}:{})});if(op==='backup'&&r.Generation){await recordGeneration(s.cfg.Local,s.cfg.Vault,target,r.Generation)}")
  rep("rows=await store(await backupCatalogKey(local,v,d));","rows=await InkBackup30.catalog(api,d,v,local,await store(await backupCatalogKey(local,v,d)));")
 else:
  rep('K=!0,Se.running=!0,clearTimeout(R)','if(!InkBackup30.ready(M,V,Qs,Ht))return;K=!0,Se.running=!0,clearTimeout(R)')
  rep('Item:"generation",Target:Se.dest','Item:"incremental30",Target:Se.dest')
  rep('Se.completed++,Se.errors=0','InkBackup30.wrote(V,De),De.Backup30?.Unchanged||Se.completed++,Se.errors=0')
  i=s.index('++Se.errors>=3||');j=s.index('}finally{Se.running=!1',i)
  s=s[:i]+'Se.errors++,Qs(V,InkBackup30.failed(V))'+s[j:]
  rep('clearTimeout(V.series.timer),V.series=null','InkBackup30.unbind(V),clearTimeout(V.series.timer),V.series=null')
  rep('clearTimeout(T.series.timer),T.series=null','InkBackup30.unbind(T),clearTimeout(T.series.timer),T.series=null')
  rep('interval:E(Zi.value,Date.now())},me.seriesStatus=', 'interval:E(Zi.value,Date.now())},InkBackup30.bind(M,me,Qs,Ht),me.seriesStatus=')
  rep(',K=!0;let He=V.paused;V.paused=!0;try{De&&await un(V)', ';if(ge==="backup")await InkBackup30.manual(M,V,Ht,()=>V===T&&!K);if(K||V!==T)l("同步状态已改变，请重试。");K=!0;let He=V.paused;V.paused=!0;try{De&&await un(V)')
  rep('let tt=await Dr(V,ge,{Target:Se,Confirm:!0});De&&','let tt=await Dr(V,ge,{Target:Se,Confirm:!0,...(ge==="backup"?{Item:"incremental30",ExpectedBackupHeads30:V.manualBackupHeads30}:{})});if(ge==="backup"&&tt.Generation)await y(V.cfg.Local,V.cfg.Vault,Se,tt.Generation);De&&')
  rep('ft=await p(await C(ut,Me,me));','ft=await InkBackup30.catalog(M,me,Me,ut,await p(await C(ut,Me,me)));')

 if m:
  rep("const s=session,owner28=backup28,mark28=owner28?.stamp(),dest=target();","const s=session;if(s?.series?.sealed30&&op==='backup'){await InkBackup30.force(api,s,scheduleSeries,schedule,()=>session);return}const owner28=backup28,mark28=owner28?.stamp(),dest=target();")
  rep("const kept=retainedBackups(Array.isArray(rows)?rows:[],Date.now());saved.","const kept=InkBackup30.includeTips(rows,retainedBackups(Array.isArray(rows)?rows:[],Date.now()));saved.")
  rep("const r=await call(s,'backup',{Item:'incremental30',Target:plan.dest,Confirm:true})","const r=await InkBackup30.run(api,s,call)")
  rep("await recordGeneration(s.cfg.Local,s.cfg.Vault,plan.dest,r.Generation)","(plan.sealed30&&!plan.dest.Endpoint?plan.completed+(r.Backup30?.Unchanged?0:1):await recordGeneration(s.cfg.Local,s.cfg.Vault,plan.dest,r.Generation))")
  rep("InkCredentials29.confirmed(api,s);", "InkCredentials29.confirmed(api,s);void InkBackup30.recover(api,s,scheduleSeries,schedule,()=>session);")
  rep("()=>cancelSeries(session)","()=>InkBackup30.stopPlan(api,session,cancelSeries)")
  rep("if(!window.confirm('从现在起创建独立备份到 '","if(!window.confirm('在本机加密记住独立备份计划，以后自动补备。停止定期备份会撤销这项授权。备份至：'")
  rep("plan.running=false;busy=false", "if(plan===s.series&&InkBackup30.message(s))s.seriesStatus+=' '+InkBackup30.message(s);plan.running=false;busy=false")
  rep("details.append(el('small','已核验以上 '","details.append(el('small',a.VerifiedAt30?'全部历史原件已逐一回读校验 · '+new Date(a.VerifiedAt30).toLocaleString():'已核验以上 '")
 else:
  rep('let ut=T,owner28=backup28,mark28=owner28?.stamp(),ft=Ba();','let ut=T;if(ut?.series?.sealed30&&me==="backup"){await InkBackup30.force(M,ut,Qs,Ht,()=>T);return}let owner28=backup28,mark28=owner28?.stamp(),ft=Ba();')
  rep('let Kt=B(Array.isArray(ft)?ft:[],Date.now());ec.','let Kt=InkBackup30.includeTips(ft,B(Array.isArray(ft)?ft:[],Date.now()));ec.')
  rep('let De=await Dr(V,"backup",{Item:"incremental30",Target:Se.dest,Confirm:!0})','let De=await InkBackup30.run(M,V,Dr)')
  rep('He=await y(V.cfg.Local,V.cfg.Vault,Se.dest,De.Generation)','He=Se.sealed30&&!Se.dest.Endpoint?Se.completed+(De.Backup30?.Unchanged?0:1):await y(V.cfg.Local,V.cfg.Vault,Se.dest,De.Generation)')
  rep('InkCredentials29.confirmed(M,V),','InkCredentials29.confirmed(M,V),InkBackup30.recover(M,V,Qs,Ht,()=>T),')
  rep('()=>$i(T))','()=>InkBackup30.stopPlan(M,T,$i))')
  rep(r'window.confirm("\u4ECE\u73B0\u5728',r'window.confirm("在本机加密记住独立备份计划，以后自动补备。停止定期备份会撤销这项授权。\u4ECE\u73B0\u5728')
  rep('Se.running=!1,K=!1,T===V', 'Se===V.series&&InkBackup30.message(V)&&(V.seriesStatus+=" "+InkBackup30.message(V)),Se.running=!1,K=!1,T===V')
  rep(r'rc.append(Ke("small","\u5DF2\u6838\u9A8C\u4EE5\u4E0A ',r'rc.append(Ke("small",Tt.VerifiedAt30?"全部历史原件已逐一回读校验 · "+new Date(Tt.VerifiedAt30).toLocaleString():"\u5DF2\u6838\u9A8C\u4EE5\u4E0A ')
 s=(base/'backup30.js').read_text('utf8')+'\n'+s
 assert d.count(digest(old))==1
 p.write_bytes((d[:a.start(1)]+s+d[a.end(1):]).replace(digest(old),digest(s)).encode())
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--root',type=Path,default=base.parent);parser.add_argument('--renderer-only',action='store_true');args=parser.parse_args()
 if not args.renderer_only:
  from backup_backend30 import apply
  apply(args.root)
 for f,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:gen(args.root/f,m)
