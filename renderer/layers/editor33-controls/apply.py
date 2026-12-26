# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import re,base64,hashlib,sys
r=Path(sys.argv[1]).resolve();h=Path(__file__).parent
def H(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def one(s,a,b):
 if s.count(a)!=1:raise ValueError((a[:80],s.count(a)))
 return s.replace(a,b)
for os,p in [('win','windows/dist/index.html'),('and','android/android-shell/app/src/main/assets/index.html')]:
 f=r/p;doc=f.read_bytes().decode();d=os=='win'
 if 'id="controls33style"' in doc:continue
 m=next(m for m in re.finditer(r'<script[^>]*>(.*?)</script>',doc,re.S) if 'const InkConnected31=' in m[1]);old=s=m[1]
 s=one(s,'const InkConnected31=(()=>{',(h/'controls.js').read_text('utf8')+'\nconst InkConnected31=(()=>{')
 s=one(s," function freeRun(s,sess)", " const c33=controls33(x); x.durable28?.classList.add('c33-dev-durable');\n function freeRun(s,sess)")
 s=one(s,'paintMobile();displayCapabilities();if(capMeta','c33.paint();paintMobile();displayCapabilities();if(capMeta')
 s=one(s,'disposed=true;clearSlow();mo.disconnect();','disposed=true;c33.dispose();clearSlow();mo.disconnect();')
 M,T,Y,V,HLD,TOG,FP,A,B,L,UN,RE,D,DICT,SR,PA,ST,CL,TI,TMR,CK,SE,FLAG,ERR,HL,STORE,GR,TR,HLINK=('M','T','Y','Xl','ae','Ei','sp','U9','N9','l','un','If','mA','Di||WA','M9','Mr','ta','Zl','T','R','jt','Dr','G','x','k','p','Y','Y','Y') if d else ('api','session','view','durableEntry','holdSync','toggle','refreshDurable','background','resumeToggle','fail','disable','revokeNow','dismiss','peer||live','durableToggle','paint','stop','clearFields','session','timer','checkedLocal','call','rememberedHold','holdError','holdLocal','store','view','view','view')
 # The only caller of this closure is trusted Controls33 DOM. Do not keep credential copies in JS UI state.
 busy33='K' if d else 'busy'
 wait33=f"const until=performance.now()+45000;while({busy33}&&s==={T}&&performance.now()<until)await new Promise(done=>setTimeout(done,90));if(s!=={T}||{busy33})throw Error('上一轮写入尚未收到回执，未清除配置。请保持暂停，稍后重新核对。');"
 raw=f"""controls33:{{bg:{TOG},refresh:{FP},hold:async want=>{{const s={T};await {HLD}(want);if(want&&s){{{wait33}}}}},state:()=>{Y}?.durableState,
 bgAllowed:s=>['hub','s3','webdav','github','gitea','forgejo','sftp','onedrive','googledrive','dropbox'].includes(s.cfg.Provider),
 resumeAllowed:s=>!s.lanOnly&&['folder','hub','s3','webdav','github','gitea','forgejo','sftp','onedrive','googledrive','dropbox'].includes(s.cfg.Provider),
 detach:async(s,erase)=>{{
 if(!s||s!=={T}||s.cfg.Local!=={M}.vault()||s.disconnecting)throw Error('同步会话已改变。');
 const priorHold=!!s.userHold,priorPause=!!s.paused;s.disconnecting=true;s.userHold=true;s.paused=true;clearTimeout({TMR});
 let detached=false;try{{
 await {UN}(s);{wait33}if(s.grant)await {RE}();if({DICT})await {D}();if(s!=={T}||s.cfg.Local!=={M}.vault())throw Error('笔记库已切换。');
 const q={{}};for(const k of ['Local','Vault','Endpoint','Prefix','Provider','Region'])q[k]=s.cfg[k]||'';
 const rr=await {M}.send({{...q,Op:erase?'persistent-erase33':'persistent-detach33',Confirm:true}});if(!rr?.Stopped||rr.Error)throw Error(rr?.Error||'设备尚未确认断开。');
 detached=true;await {STORE}(s.scope+':user-hold',null);
 {FLAG}=false;{ERR}=false;{HL}='';{CK}=s.cfg.Local;
 if(s!=={T}||s.cfg.Local!=={M}.vault())throw Error('笔记库已切换。');{CL}();{Y}.destination=false;{ST}();return rr
 }}catch(err){{if(!detached){{if({busy33}){{s.userHold=true;s.paused=true;await {STORE}(s.scope+':user-hold',true)}}else{{s.userHold=priorHold;s.paused=priorPause}}}}else if(s==={T}){{{ST}()}}throw err}}
 finally{{s.disconnecting=false;if(s==={T}){PA}()}}
 }}}},"""
 prefix='c30:{bg:U9,' if d else 'mobileUI31:{bg:background,'
 s=one(s,prefix,raw+prefix)
 # Retire the old destructive handler entirely; only the scoped confirmation dialog calls detach.
 if d:
  i=s.index('ri=Le(ce,"\\u505C\\u6B62\\u5E76\\u65AD\\u5F00",');j=s.index(',H9=Le(ce,',i)
  s=s[:i]+'ri=Le(ce,"已由连接菜单接管",()=>{})'+s[j:]
 else:
  i=s.index("const end=button(actions,'停止并断开',");j=s.index('  const transfer=button',i)
  s=s[:i]+"const end=button(actions,'已由连接菜单接管',()=>{})\n"+s[j:]
 # Mark precise old controls rather than hiding unrelated preference functions.
 s=one(s,'const c33=controls33(x);',"""const oc33=x.c30||x.mobileUI31;for(const b33 of [oc33?.bg,oc33?.start])if(b33)b33.dataset.c33Retired='';if(x.c30?.stop)x.c30.stop.dataset.c33Retired='';if(x.info)x.info.dataset.c33Retired='';const c33=controls33(x);""")
 # Handling user-specified pause must also gate native batched puts.
 doc=one(doc,H(old),H(s));doc=one(doc,old,s);doc=doc.replace('</head>','<style id="controls33style">'+(h/'style.css').read_text('utf8')+'</style>\n</head>',1);f.write_bytes(doc.encode())