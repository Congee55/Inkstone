# SPDX-License-Identifier: GPL-3.0-only
"""Replay on C31-built renderers; no writes outside the specified project."""
from pathlib import Path
import base64,sys,hashlib,re,shutil
here=Path(__file__).resolve().parent
r=Path(sys.argv[1]).resolve()
def once(s,x,y):
 n=s.count(x)
 if n!=1:raise RuntimeError('history32 anchor count '+str(n)+' '+x[:100])
 return s.replace(x,y,1)
def modify(p,fn):
 raw=p.read_bytes();s=raw.decode('utf8');n=fn(s)
 if n!=s:p.write_bytes(n.encode())
def native(p,frm,to):
 modify(p,lambda s:s if to in s else once(s,frm,to))
native(r/'windows/sync_remote.go','type inkSyncCommit struct {','type inkSyncCommit struct {\n\tHistory32 *history32Diff '+chr(96)+'json:"gitDiff32,omitempty"'+chr(96))
native(r/'windows/sync_delta.go','log, e := g.repo.list()\n\t\t\tout.Commits = log.Commits','rows, e := g.history32(ctx, disk.data.Vault, q.Commit)\n\t\t\tout.Commits = rows')
shutil.copyfile(here/'git_history32.go',r/'windows/git_history32.go')
js=(here/'history32.js').read_text('utf8').strip()
css=(here/'history32.css').read_text('utf8').strip()
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(s,mobile):
 if '<style id="gh32-layout">' in s:return s
 replaced={}
 def rewrite(m):
  j=m[2];old=j
  if mobile and 'function ink31HistoryOwner(' in j:
   j=once(j,'function ink31HistoryOwner(',js[js.index('function summary32'): ]+'\nfunction ink31HistoryOwner(')
   j=once(j,'target.append(d);wFe(i,e,false)','target.append(d);wFe(i,e,false);summary32(i,tg)')
  if not mobile and 'function U30policy(' in j:
   j=once(j,'function U30policy(',js+'\nfunction U30policy(')
   j=once(j,'p=h6e(i,e,which==="backup"),b=i.querySelector','p=h6e(i,e,which==="backup"),g32=which==="history"&&summary32(i,N0),b=i.querySelector')
   j=once(j,r'<button type="button" class="neutral" data-settings-page="sync">\u8FD4\u56DE\u540C\u6B65\u4E0E\u5907\u4EFD</button>','<header class="gh32-nav"><button type="button" data-gh32-back data-settings-page="sync">← 返回版本历史</button><h4 id="gh32-title">本机 Git 版本历史</h4></header>')
   j=once(j,'function C(B="",E="info",y=!1){let w=r||(["git","gitee"]','let gh32Loaded=false,gh32Detail=null;if(r==="git"){Ve.commits=[];Ve.repo="";Ve.legacyGit=false;Ve.review=null;l.setAttribute("aria-labelledby","gh32-title")}function C(B="",E="info",y=!1){let w=r||(["git","gitee"]')
   j=once(j,'let h=u.dataset.settingsPage||u.dataset.settingsCat;', 'let h=u.dataset.settingsPage||u.dataset.settingsCat;if(u.hasAttribute("data-gh32-back"))u.closest("dialog").dataset.git32Return="1";')
   j=once(j,'tg(0),V.prepend(ge),Y={renderDash:dC','tg(V.closest("dialog")?.dataset.git32Return==="1"?2:0),V.closest("dialog")&&delete V.closest("dialog").dataset.git32Return,V.prepend(ge),Y={renderDash:dC')
   j=once(j,'dispose(){clearTimeout(i),i=null,s?.dispose()}};if(Hu=o','dispose(){if(r==="git"){Ve.review=null;Ve.commits=[];Ve.repo=""}clearTimeout(i),i=null,s?.dispose()}};if(Hu=o')
   start=j.index('l.innerHTML=\x60<h4 id="ink-sync-manual-title">')
   a=j.index('${w==="git"?\x60',start)
   b=j.index('\x60:\x60<form id="sync-connection"',a)
   prefix=j[start+len('l.innerHTML=\x60'):a].rstrip()
   j=j[:start]+'l.innerHTML=\x60${w==="git"?"":\x60'+prefix+'\x60}\\n${w==="git"?gitPanel32(Ve.commits,gh32Loaded,gh32Detail,Be)'+j[b+1:]
   j=once(j,'ne("#git-save",()=>L(async()=>{let x=','ne("#git-save",()=>L(async()=>{gh32Detail=null;let x=')
   j=once(j,'return Ve.commits=pe.commits||[],Ve.repo=pe.path','return gh32Loaded=true,Ve.commits=pe.commits||[],Ve.repo=pe.path')
   j=once(j,'return Ve.legacyGit=!1,Ve.commits=x.commits||[],Ve.repo=x.path','return gh32Loaded=true,gh32Detail=null,Ve.legacyGit=!1,Ve.commits=x.commits||[],Ve.repo=x.path')
   j=once(j,'e.querySelectorAll("[data-git-commit]").forEach','e.querySelectorAll("[data-gh32-diff]").forEach(btn=>btn.onclick=()=>L(async()=>{const got=await O("log",{commit:btn.dataset.gh32Diff}),v=got.commits?.[0];if(!v||v.id!==btn.dataset.gh32Diff||!v.gitDiff32)throw Error("此版本的差异不可读取。");Ve.review=null;gh32Detail=v;return "已读取提交差异，当前库未修改。"},"正在读取提交差异…")),e.querySelectorAll("[data-git-commit]").forEach')
   j=once(j,'if(q&&!Ve.legacyGit)return G(x.dataset.gitCommit);','gh32Detail=null;if(q&&!Ve.legacyGit)return G(x.dataset.gitCommit);')
   j=once(j,'}C(),h(!0),s.refresh()}async function RRe','}C(),h(!0),s.refresh();if(r==="git"){l.addEventListener("click",ev=>{const b=ev.target.closest("button");if(!b||b.disabled||Ve.busy)return;const text=b.id==="git-log"?"刷新中…":b.id==="git-save"?"创建中…":b.hasAttribute("data-gh32-diff")?"读取中…":b.hasAttribute("data-git-commit")?"预览中…":null;if(text){b.classList.add("gh32-wait");b.textContent=text;b.setAttribute("aria-busy","true")}},true);queueMicrotask(()=>{if(e.isConnected&&!Ve.busy)l.querySelector("#git-log")?.onclick?.()})}}async function RRe')
  if j!=old:replaced[h(old)]=h(j)
  return m[1]+j+m[3]
 s=re.sub(r'(<script\b[^>]*>)([\s\S]*?)(</script>)',rewrite,s)
 assert len(replaced)==1,(mobile,len(replaced))
 for a,b in replaced.items():s=once(s,a,b)
 return s.replace('</head>','<style id="gh32-layout">'+css+'</style>\n</head>',1)
for path,mobile in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:modify(r/path,lambda s:patch(s,mobile))

