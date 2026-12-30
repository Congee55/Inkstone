#!/usr/bin/env python3
"""Rebuild both offline editors from editable sources and locked upstream inputs. Does not sign or publish."""
from pathlib import Path,PurePosixPath
import argparse,sys,hashlib,shutil,subprocess,os,tempfile,zipfile,json,gzip
d=Path(__file__).resolve().parent;repo=d.parent
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def require(b,n):
 if not b:raise ValueError(n)
def cp(a,b):
 b.parent.mkdir(exist_ok=True,parents=True);shutil.copyfile(a,b)
def stage(a,b):
 shutil.copytree(a,b,dirs_exist_ok=True,ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
def run(args,cwd):
 subprocess.run(args,cwd=cwd,check=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1','PYTHONNOUSERSITE':'1','PYTHONUTF8':'1'})
def safe(n):
 p=PurePosixPath(n);return not p.is_absolute() and '..' not in p.parts and ':' not in n and '\\' not in n
p=argparse.ArgumentParser();p.add_argument('--legacy-source',type=Path,default=Path(os.environ.get('INKSTONE_LEGACY_SOURCE',str(d/'inputs/Inkstone-0.2.23-Source.zip'))),help='Exact public Inkstone-0.2.23-Source.zip; see README.');p.add_argument('--offline',action='store_true');p.add_argument('--mobile-out',type=Path);args=p.parse_args();legacy=args.legacy_source.resolve()
require(legacy.is_file(),'Set INKSTONE_LEGACY_SOURCE to Inkstone-0.2.23-Source.zip (download from the v0.2.23 GitHub Release).');require(digest(legacy)=='865d2ff034cc417c6b2861289cf08924e42c1e84b805923364f2ff9e5c8eea45','unexpected legacy source hash')
npm=shutil.which('npm.cmd' if os.name=='nt' else 'npm');require(npm,'npm required')
ci=[npm,'ci','--ignore-scripts','--no-audit','--no-fund']+(['--offline'] if args.offline else [])
# Temporary roots isolate old source-level transforms; no renderer generator changes current app sources.
with tempfile.TemporaryDirectory(prefix='inkstone-render-') as tmp:
 t=Path(tmp);old=t/'old';base=t/'base';work=t/'work'
 with zipfile.ZipFile(legacy) as z:
  pref='Inkstone-0.2.23/'
  for m in z.infolist():
   if not m.filename.startswith(pref) or m.is_dir():continue
   n=m.filename[len(pref):]
   if not(n.startswith('src/') or n in ['package.json','package-lock.json','scripts/about-wish.mjs','scripts/build.mjs']):continue
   require(safe(n),'invalid legacy member');out=old/n;out.parent.mkdir(exist_ok=True,parents=True);out.write_bytes(z.read(m))
  wanted=hashlib.sha256(z.read(pref+'dist/index.html')).hexdigest()
 run(ci,old);run([npm,'run','build'],old);require(digest(old/'dist/index.html')==wanted,'editable legacy source does not match original mobile seed')
 for n,(src,h) in json.loads((d/'base-files.json').read_text('utf8')).items():
  require(safe(n) and safe(src),'invalid source path');q=(repo/src).resolve();require(q.is_relative_to(repo) and digest(q)==h,'changed baseline input: '+src);cp(q,base/n)
 A='android/android-shell/app/src/main/assets/index.html';W='windows/dist/index.html';U='sync-adapters/render/unified.js';docs=[A,W]
 run(ci,base/'windows');run([npm,'run','build'],base/'windows');(base/A).parent.mkdir(parents=True,exist_ok=True)
 run([sys.executable,'-X','utf8','android/frontend/build.py',str(legacy),A],base)
 stage(d/'layers',work)
 for n,name,h in [(A,'android',None),(W,'windows','09015189117765a0eb66692d231b9d6eae7428d13f126c8d537e7c0ce7a27cc9')]:
  if h:require(digest(base/n)==h,'C26 editable desktop source mismatch')
  cp(base/n,work/n);(work/f'editor27/base-{name}.html.gz').write_bytes(gzip.compress((base/n).read_bytes(),mtime=0))
 for prog in ['editor27/build.py','editor27/sync27.py','editor28/build.py','editor28/sync28.py','editor33/replay33.py','editor34/apply34.py']:
  run([sys.executable,'-X','utf8',prog],work)
 prior=t/'before35'
 for n in docs+[U]:cp(work/n,prior/n)
 run([sys.executable,'-X','utf8','editor35/render35.py',str(prior)],work)
 prior=t/'before36'
 for n in docs+[U]+['editor35/identity.js','editor35/diary.js','editor35/mobile.css','editor35/mobile.js']:cp(work/n,prior/n)
 stage(d/'c35-sources',prior)
 run([sys.executable,'-X','utf8','editor36/render36.py',str(prior)],work)
 expected={W:'caaf26b5e25e784f80b6e11dad16df7dc4ac0c1ff38a7bd6f23d7949de02df1a',A:'705bc242b5616beda4a127c60a9434503478de72fa971b7e19b194b29cf452c4',U:'c382fe160bc60b41b24f75123af1346891617c5e9a892b326b30c6a69ea86f71'}
 for n,h in expected.items():require(digest(work/n)==h,'final product mismatch: '+n);print(h,n,flush=True)
 # Final outputs appear only after both source trees, both endpoints and their embedded CSP were generated.
 from windows_takeover import render
 render(work/W,d/'windows-takeover.js')
 require(digest(work/W)=='2564ccab16f11cf0a220dca99c701b9e95183689f39bc2c7aaf7b6cc09267801','Windows hotfix product mismatch')
 from windows_check import render as render_check
 render_check(work/W,d/'windows-check.js')
 require(digest(work/W)=='7a69252c5a5b1f7857d0c15f40ee92183e59edee0a90b423ccea51790da0ccd6','desktop check product mismatch')
 from windows_write import render as write38
 write38(work/W,d/'windows-write.js')
 require(digest(work/W)=='a61bb1785e748ece4ddda8f852fded5448c8762e9b012e26c45722140aba77a2','write audit product mismatch')
 from round39 import render as apply39
 for path,m,h in [(W,False,'3addf060aa21242d6c3c43f548e93b3ddbcbb4f415f026889b567c4d28c218b5'),(A,True,'5d626b8a36830987076ae7cd4589187daec418697c2e2fedd34de9707e64d16a')]:
  apply39(work/path,m);require(digest(work/path)==h,'shared round39 product mismatch: '+path)
 from round40 import render as apply40
 for path,m,h in [(W,False,'2d752c42eacb763db582c64e4709e966ab5942ef22e8fa26e26e7468c487a77e'),(A,True,'a7a2a3053258f2043d8bcfd7dfc859dd1b584bf509acac5e7e4184d803a09024')]:
  apply40(work/path,m);require(digest(work/path)==h,'shared round40 product mismatch: '+path)
 from round41 import render as apply41
 for path,m,h in [(W,False,'65e1b136b525932d3ae1333cd66add7ea2e6382ec92003e89757b77f4e65558a'),(A,True,'7866b4a8d72df584701d89bcd52c76c7ca81e7ad564bf094f04909a4ca9deb7a')]:
  apply41(work/path,m);require(digest(work/path)==h,'shared round41 product mismatch: '+path)
 from round42 import render as apply42
 for path,m,h in [(W,False,'3f8d9f81e47398197c2ec3556b349bb81102a9dd2561175a139e3b204a9d3103'),(A,True,'d953be42aa8157a51c08b43f6a3e2998190501c867e8682baacec6d9795f7cee')]:
  apply42(work/path,m);require(digest(work/path)==h,'shared round42 product mismatch: '+path)
 from version43 import render as version43
 version43(work/W,'0.2.25')
 require(digest(work/W)=='56a7c05b8b4d42d8b673254c02c53d4509207c4fc5be6f1c1c520b0abc8e6d55','desktop release version/CSP mismatch')
 from round44 import render as review44
 for path,m,h in [(W,False,'36ab05415a1a6cef909ae5e21e1574234223f168c29009f3144ea1de52973f34'),(A,True,'1c35ea73549ec7a70aefb644951072fab17abbb2941b65029dc856ef5767b752')]:
  review44(work/path,m);require(digest(work/path)==h,'review44 product mismatch: '+path)
 from round45 import render as review45
 for path,m,h in [(W,False,'160670f3a4e4eaf95fa30e282f708be369d2419e9b52ae4aad90d6e6533f67d8'),(A,True,'1d46e2a604f79f13ba2cd1cd0c413a5c003d55121a73dd7d90c51df828d7f9fa')]:
  review45(work/path,m);require(digest(work/path)==h,'review45 product mismatch: '+path)
 from release46 import version as version46
 version46(work/W,json.loads((repo/'app/package.json').read_bytes())['version'])
 print('Release desktop',digest(work/W),'Android',digest(work/A),flush=True)
 cp(work/W,repo/'app/dist/index.html');cp(base/'windows/dist/npm-bundled.json',repo/'app/dist/npm-bundled.json')
 if args.mobile_out:cp(work/A,args.mobile_out)

