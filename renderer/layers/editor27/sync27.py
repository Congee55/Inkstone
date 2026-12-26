"""Patch the pinned Inkstone C26/C27 renderers, after editor27/build.py. Hash-pinned CSP is preserved. python editor27/sync27.py [--test-dir path]"""
from pathlib import Path
import re,hashlib,base64,gzip,sys,argparse
here=Path(__file__).resolve().parent;root=here.parent
def data(p):return p.read_text(encoding="utf-8-sig")
def sha(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(doc,mobile):
 if 'id="ink-sync27-style"' in doc:return doc
 def alter(script,types):
  s=script
  def edit(a,b):
   nonlocal s
   if s.count(a)!=1:raise ValueError(f'patch context {s.count(a)} not 1: '+a[:100])
   s=s.replace(a,b,1)
  if types=='Mmain':
   # Preserve the true Android backup importer; mount legacy incremental controls only on explicit migration mode.
   a=s.index('r==="legacy-import"&&(m=');b=s.index('),r===',a)+1
   edit(s[a:b],'''r==="legacy-import"&&(m='<div id="s27-migration"></div>')''')
   edit('r==="sync"&&t.sync(fe("#sync-settings-panel",c))','r==="legacy-import"&&InkSync27.legacy(fe("#s27-migration",c),(node,mode)=>window.InkstoneMobileSync.render(node,mode),true),r==="sync"&&t.sync(fe("#sync-settings-panel",c))')
   # The shared engine is unminified and packaged inside the Android signed main script.
   edit("backupPane.insertBefore(settings,backupWork)","void 0")
   edit("if(session&&!view.destination){clearFields();view.destination=true}","")
   edit("if(settings.parentNode!==syncPane){syncPane.insertBefore(settings,identity)}","")
   edit("if(qrCard)qrCard.hidden=!!s;backupWork.hidden=!s}","if(qrCard)qrCard.hidden=!!s;backupWork.hidden=!s;syncUI27?.sync(active)}")
   edit("  chooseDash(0)", '''   const syncUI27=InkSync27.board({box,sync:syncPane,backup:backupPane,hist:historyPane,settings,dash:dashboard,top:topState,info:identity,actions,run,end,qr:qrCard,pairing,connect:connectButtons,target:targetButtons,work:backupWork,panels,backActions:backupActions,backMsg:backupMessage,histMsg:historyMsg,select:provider,primary:connectButtons.querySelector("button"),active:()=>active,session:()=>session,api,choose:chooseDash,clean:clearFields,desktop:false,scan,message,endpoint,pick,prefix,region,token,user,pass:password,vault,key,cert:certificate});chooseDash(0)'''.replace('   const','   const'))
   edit('cleanup:()=>{releaseMigration(session);resetPem();forget();if(peer||live)void dismiss()}','cleanup:()=>{syncUI27.dispose();releaseMigration(session);resetPem();forget();if(peer||live)void dismiss()}')
  if types=='Mtail':
   edit("function render(box) {\n    if(!box||box.dataset.mobileSyncV4", "function render(box,route27='') {\n    if(!box||box.dataset.mobileSyncV4")
   a=s.index("    const layout=h('div');layout.className='ink-mobile-sync-layout ink-mobile-sync';",s.index("function render(box,route27='')"))
   s=s[:a]+"""    if(route27!=='legacy'){const layout=h('div');layout.className='ink-mobile-sync-layout';box.replaceChildren(layout);window.InkstoneSyncCore?.unified?.mount(layout);return true;}\n"""+s[a:]
   a=s.index("    const legacy=h('details'),legacyHead=h('summary','旧版连接与定期上传')")
   b=s.index("    if(!hasBridge)",a)
   s=s[:a]+"    window.InkstoneForegroundSync?.mount({card:layout,verified:()=>detection,readConfig});\n"+s[b:]
  if types=='W':
   # Split routes before building the legacy form: opening any new sync tab performs no legacy API call.
   edit('if(!["","git","gitee"].includes(r)||!e)return;Hu?.dispose();','if(!["","git","gitee","legacy"].includes(r)||!e)return;Hu?.dispose();')
   edit('let A=!r&&window.inkSync.schedule;if(e.innerHTML=', 'if(!r){t.unifiedSync?.mount(e);return}if(r==="legacy")r="";let A=!r&&window.inkSync.schedule;if(e.innerHTML=')
   a=s.index("let B=document.createElement(\"details\"),E=document.createElement(\"summary\");E.textContent=",s.index('let A=!r&&window.inkSync.schedule;'))
   b=s.index('}let l=e.querySelector',a)
   s=s[:a]+"/* legacy fields live only in the migration route */"+s[b:]
   edit('(r==="sync"||r==="legacy-import"||r==="local-versions")&&t.sync(de("#sync-settings-panel",c),r==="legacy-import"?"gitee":r==="local-versions"?"git":"")','r==="legacy-import"?InkSync27.legacy(de("#sync-settings-panel",c),(node,mode)=>t.sync(node,mode),false):(r==="sync"||r==="local-versions")&&t.sync(de("#sync-settings-panel",c),r==="local-versions"?"git":"")')
   edit('window.InkstoneUnified.connect({supported:()=>!!window.inkSync?.unified,', '''window.InkstoneUnified.connect({exportNow27:async()=>{await YI();const v=et.vaultId,r=await IV("export",{history:true});if(r&&v===et.vaultId)Fue(et.localNamespace||v,r.path);return r},supported:()=>!!window.inkSync?.unified,''')
   edit('eg(),zu.insertBefore(De,Xd),T&&!Y.destination&&(Zl(),Y.destination=!0),Y&&Mr()','eg(),Y&&Mr()')
   edit('De.parentNode!==Lc&&Lc.insertBefore(De,pt),Wu.hidden=!1','Wu.hidden=!1')
   edit('$u&&($u.hidden=!!me),Xd.hidden=!me}', '$u&&($u.hidden=!!me),Xd.hidden=!me,syncUI27?.sync(Xw)}')
   edit('tg(0),V.prepend(ge),Y={renderDash:dC', '''const syncUI27=InkSync27.board({box:ge,sync:Lc,backup:zu,hist:zd,settings:De,dash:Pa,top:op,info:pt,actions:ce,run:Ww,end:ri,qr:$u,pairing:Xr,connect:Jo,target:Hs,work:Xd,panels:Ef,backActions:lp,backMsg:gC,histMsg:zw,select:qe,primary:Jo.querySelector("button"),active:()=>Xw,session:()=>T,api:M,choose:tg,clean:Zl,desktop:true,winExport:M.exportNow27,message:tt,endpoint:Et,pick:rt,prefix:Mt,region:_t,token:Br,user:mt,pass:Gt,vault:Yt,key:Pn,cert:bt});tg(0),V.prepend(ge),Y={renderDash:dC''')
   edit('cleanup:()=>{po(T),kn(),ki(),(Di||WA)&&mA()}','cleanup:()=>{syncUI27.dispose(),po(T),kn(),ki(),(Di||WA)&&mA()}')
  if types!='Mtail':s=data(here/'sync27.js')+'\n;'+s
  return s
 matches=list(re.finditer(r'<script([^>]*)>(.*?)</script>',doc,re.S));assert len(matches)==(2 if mobile else 1)
 for m in reversed(matches):
  old=m[2];new=alter(old,'Mtail' if m[1] else 'Mmain' if mobile else 'W')
  if doc.count(sha(old))!=1:raise ValueError('CSP source integrity mismatch')
  doc=(doc[:m.start(2)]+new+doc[m.end(2):]).replace(sha(old),sha(new),1)
 css=data(here/'sync27.css')
 return doc.replace('</head>','<style id="ink-sync27-style">'+css+'</style></head>',1)
def main():
 p=argparse.ArgumentParser();p.add_argument('--test-dir',type=Path);p.add_argument('--base',action='store_true');a=p.parse_args()
 for mobile in [False,True]:
  name='android' if mobile else 'windows';f=root/('android/android-shell/app/src/main/assets/index.html' if mobile else 'windows/dist/index.html')
  if a.base and not a.test_dir:raise ValueError('C26 fixtures can only be written to a test directory')
  doc=gzip.decompress((here/('base-'+name+'.html.gz')).read_bytes()).decode() if a.base else f.read_bytes().decode('utf-8')
  new=patch(doc,mobile);assert patch(new,mobile)==new
  for m in re.finditer(r'<script([^>]*)>(.*?)</script>',new,re.S):assert new.count(sha(m[2]))==1
  if a.test_dir:a.test_dir.mkdir(exist_ok=True,parents=True);f=a.test_dir/(name+'.html')
  f.write_bytes(new.encode('utf-8'));print(name,len(new),hashlib.sha256(new.encode()).hexdigest())
if __name__=='__main__':main()


