# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import hashlib,base64,sys,re
base=Path(__file__).resolve().parent
root=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else base.parent
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def mod(s,mini):
 if 'const InkConflict31=' in s:return s
 module=(base/'conflict31.js').read_text('utf8').strip()+';\n'
 if not mini:
  a=s.index(' function flatBlock(b)');b=s.index(' async function compareNote',a);s=s[:a]+' '+module+s[b:]
  a=s.index('  hideCompare();const dialog=');b=s.index(' async function mergeDivergence',a)
  s=s[:a]+"""  hideCompare();const dialog=el('dialog'),c=comparison={dialog}
  await InkConflict31.mount({dialog,note,heads,singleHead:s.currentHeads?.[w.k]?.length===1,readOnly:s.cfg.ReadOnly,mobile:!!api.mobilePolicy,read:h=>read(s,w.k,h),alive:()=>comparison===c,valid:()=>session===s,close:hideCompare,
   can:()=>session!==s||s.userHold||!warnings.some(v=>v.compare?.token===identity)?'版本或会话已变化，请关闭后重新核对。':'',
   submit:out=>{if(!globalThis.InkAsync31?.enqueue)throw Error('操作管理器未就绪，请重新打开连接。');return InkAsync31.enqueue(s,w.k,{...out,token:identity},'处理冲突',paint,()=>{if(busy)again=true;else void round()})}})
 }
"""+s[b:]
  x='  if(!ids.length&&!plan.extra.trim())return true'
  assert s.count(x)==1;s=s.replace(x,"  const allowed31=new Set(InkConflict31.rows(blocks,n.doc.content||[]).filter(v=>v.diff).map(v=>v.i));if(ids.some(i=>!allowed31.has(i)))fail('不能追加相同或空白段落，请重新比较。')\n"+x)
 else:
  a=s.index('function xe(V){if(!V||typeof V!="object")return"";');b=s.index('async function Bt(V,ge){',a);s=s[:a]+module+s[b:]
  a=s.index('Ha();let Le=Ke("dialog");Le.className="ink-unified-compare"');b=s.index('async function Ar(V,ge,Se,De,He,tt)',a)
  s=s[:a]+"""Ha();const dialog=Ke('dialog'),cmp=Ca={dialog};await InkConflict31.mount({dialog,note:He,heads:De,singleHead:V.currentHeads?.[ge.k]?.length===1,readOnly:V.cfg.ReadOnly,mobile:!!M.mobilePolicy,read:h=>as(V,ge.k,h),alive:()=>Ca===cmp,valid:()=>T===V,close:Ha,
  can:()=>T!==V||V.userHold||!te.some(z=>z.compare?.token===pt)?'版本或会话已变化，请关闭后重新核对。':'',
  submit:out=>{if(!globalThis.InkAsync31?.enqueue)throw Error('操作管理器未就绪，请重新打开连接。');return InkAsync31.enqueue(V,ge.k,{...out,token:pt},'处理冲突',Mr,()=>{if(K)J=true;else void oi()})}})}"""+s[b:]
  x='Et=pt.indices;if((Et.length>qe.length';assert s.count(x)==1;s=s.replace(x,"Et=pt.indices;const allowed31=new Set(InkConflict31.rows(qe,De.doc.content||[]).filter(v=>v.diff).map(v=>v.i));if(Et.some(i=>!allowed31.has(i)))l('不能追加相同或空白段落，请重新比较。');if((Et.length>qe.length")
 return s
def patch(p,mini=False):
 d=p.read_text('utf8')
 if 'const InkConflict31=' in d:return
 if p.suffix=='.js':new=mod(d,mini)
 else:
  a=next(t for t in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'const syncUI27=' in t[1]);s=mod(a[1],mini);assert d.count(digest(a[1]))==1;new=(d[:a.start(1)]+s+d[a.end(1):]).replace(digest(a[1]),digest(s));new=new.replace('</head>', '<style id="ink-conflict31-style">'+(base/'conflict31.css').read_text('utf8')+'</style></head>',1)
 p.write_bytes(new.encode())
for p,m in [('windows/dist/index.html',True),('android/android-shell/app/src/main/assets/index.html',False),('sync-adapters/render/unified.js',False)]:patch(root/p,m)

