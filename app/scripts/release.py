"""Package a built app without copying any browser profile, test vault or dependencies."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import zipfile
import struct
from installer.build import setup_filename

root=Path(__file__).resolve().parent.parent
dist=root/'dist'
version=json.loads((root/'package.json').read_text('utf-8'))['version']
parser=argparse.ArgumentParser()
parser.add_argument('--notices-only',action='store_true')
parser.add_argument('--require-installer',action='store_true')
args=parser.parse_args()
notices={}
def add(name,path):
    text=Path(path).read_text(encoding='utf-8',errors='replace').strip()
    notices.setdefault(text,[]).append(name)
bundled=set(json.loads((dist/'npm-bundled.json').read_text('utf-8')))
for key,pkg in json.loads((root/'package-lock.json').read_text(encoding='utf-8'))['packages'].items():
    if key not in bundled: continue
    directory=root/key
    if not directory.exists():continue
    for license in sorted(directory.iterdir()):
        if license.name.lower().split('.')[0]=='license':
            add(key.removeprefix('node_modules/')+' '+pkg['version'],license)
            break
    else: raise RuntimeError('Missing license: '+key)
def goenv(k):return Path(subprocess.check_output(['go','env',k],text=True).strip())
add('GitHub Primer Octicons, mark-github-16.svg (https://github.com/primer/octicons/blob/main/icons/mark-github-16.svg)',root/'src/about-github-license.txt')
add('Go runtime',goenv('GOROOT')/'LICENSE')
modules=goenv('GOMODCACHE')
def module_info(pkg):
    raw=subprocess.check_output(['go','list','-m','-json',pkg],cwd=root,text=True)
    data=json.loads(raw)
    replacement=data.get('Replace')
    if replacement:
        pinned=root/'third_party'/'go-webview2'
        if pkg!='github.com/jchv/go-webview2' or Path(replacement.get('Dir','')).resolve()!=pinned.resolve():
            raise RuntimeError('Unexpected module replacement: '+pkg)
        return pkg+' (local source-only MIT/ISC fork; see third_party/go-webview2/00-PROVENANCE.md)',pinned
    if not data.get('Dir'):
        raise RuntimeError('Missing module: '+pkg)
    return data['Path']+' '+data['Version'],Path(data['Dir'])
env={**os.environ,'GOOS':'windows','GOARCH':'amd64','CGO_ENABLED':'0'}
names=subprocess.check_output(['go','list','-buildvcs=false','-deps','-f','{{if and .Module (not .Module.Main)}}{{.Module.Path}}{{end}}','.'],cwd=root,env=env,text=True)
for pkg in sorted(set(names.split())):
    name,directory=module_info(pkg)
    license_files=sorted(f for f in directory.iterdir() if f.is_file() and f.name.upper().startswith(('LICENSE','LICENCE','COPYING','NOTICE')))
    if not license_files:
        raise RuntimeError('Missing license: '+pkg)
    for f in license_files:
        add(name+' ('+f.name+')',f)
    if pkg=='github.com/jchv/go-webview2':add('Wails pure Go WebView2 loader (ISC)',directory/'webviewloader/LICENSE-ISC')
for pkg,number in (('github.com/tc-hib/go-winres','v0.3.3'),('github.com/tc-hib/winres','v0.2.1')):
    directory=modules/(pkg+'@'+number)
    add(pkg+' '+number+' (build tool)',directory/'LICENSE')
notefile=root/'THIRD-PARTY-NOTICES.txt'
notefile.write_text('\n\n'.join('\n'.join(names)+'\n'+'='*64+'\n'+text for text,names in notices.items())+'\n',encoding='utf-8')
if args.notices_only:
    raise SystemExit(0)
exe=(dist/'Inkstone.exe').read_bytes()
web=(dist/'index.html').read_bytes()
offset=struct.unpack_from('<I',exe,0x3c)[0]
assert exe[:2]==b'MZ' and exe[offset:offset+4]==b'PE\0\0'
assert struct.unpack_from('<H',exe,offset+4)[0]==0x8664
assert struct.unpack_from('<H',exe,offset+24+68)[0]==2
assert web in exe
info=subprocess.check_output(['go','version','-m',str(dist/'Inkstone.exe')],cwd=root,text=True)
assert 'CGO_ENABLED=0' in info and 'GOOS=windows' in info and 'GOARCH=amd64' in info
assert 'github.com/jchv/go-winloader' not in info and './third_party/go-webview2' in info
assert b'CreateWebViewEnvironmentWithOptionsInternal' in exe
assert b'WebView2Loader.dll' not in exe and b'WebView2Loader.dll'.decode().encode('utf-16le') not in exe
assert b'__INKSTONE_DONATION_IMAGE__' not in web and b'__INKSTONE_WISH_PAGE__' not in web
gift=root/'src/about-donation.png'
if gift.is_file():
    gift_bytes=gift.read_bytes()
    assert hashlib.sha256(gift_bytes).hexdigest()=='ee7851267ab13b3d5b3dfdc6421bc92dc53ef57d01ecc1207abc47d3a0133bfd'
    assert b'data:image/png;base64,'+base64.b64encode(gift_bytes) in web
moon=(root/'src/about-moonlight.html').read_bytes()
avatar=(root/'src/about-avatar.js').read_bytes()
assert hashlib.sha256(moon).hexdigest()=='8a7c426cba46155179ec97037fb53ba4ee0ed097124cbd160319b890baf33c8a'
assert hashlib.sha256(avatar).hexdigest()=='41cbf5bb9d000185f6a12bd659f025eea43d6a4b120251be9c850751e4609874'
assert b'__WISH_HASHES__' not in web and b'allow-scripts' in web and b"frame-src 'none'" in web
datamark=avatar.split(b'data:image/webp;base64,',1)[1].split(b'"',1)[0]
assert b'data:image/webp;base64,'+datamark in web
print('PASS pure Go loader without SDK fallback; verified local About images and sandbox')
assert (version+'.0').encode('utf-8') in exe
assert 'Inkstone.exe'.encode('utf-16le') in exe
print('PASS PE32+ Windows x64 GUI, complete offline renderer embedded')
digest=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
checksums=''.join(digest(dist/f)+'  '+f+'\n' for f in ['Inkstone.exe','index.html'])
(dist/'SHA256SUMS.txt').write_text(checksums,encoding='utf-8')
print(checksums,end='')
def pack(name,files):
    out=dist/(name+'.zip')
    staged=out.with_suffix('.zip.tmp')
    try:
        with zipfile.ZipFile(staged,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
            for f,target in files:
                data=f.read_bytes()
                if f.suffix=='.txt' and f.name=='使用说明.txt':
                    data=f.read_text(encoding='utf-8-sig').replace('\n','\r\n').encode('utf-8-sig')
                member=zipfile.ZipInfo(target,date_time=(2025,1,1,0,0,0))
                member.external_attr=(f.stat().st_mode & 0xffff)<<16
                z.writestr(member,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
        with zipfile.ZipFile(staged) as z: assert z.testzip() is None
        staged.replace(out)
    finally:
        staged.unlink(missing_ok=True)
    print(digest(out),out.name,out.stat().st_size)
    return out.name
base='Inkstone-'+version
win=[(dist/f,f) for f in ('Inkstone.exe','index.html','SHA256SUMS.txt')]
licensefile=root/'LICENSE'
win.extend([(root/'使用说明.txt','使用说明.txt'),(notefile,notefile.name),(licensefile,'LICENSE')])
win.extend((f,'docs/'+f.relative_to(root/'docs').as_posix()) for f in sorted((root/'docs').rglob('*.md')))
archives=[]
installer=dist/setup_filename(version)
if args.require_installer:
    subprocess.run([sys.executable,str(root/'scripts/installer/build.py')],cwd=root,check=True)
if args.require_installer:
    stub=installer.read_bytes()
    header=struct.unpack_from('<I',stub,0x3c)[0]
    assert stub[:2]==b'MZ' and stub[header:header+4]==b'PE\0\0' and struct.unpack_from('<H',stub,header+4)[0]==0x8664
    setup_docs=[(root/'使用说明.txt','使用说明.txt'),(licensefile,'LICENSE'),(notefile,notefile.name)]
    setup_docs.extend((f,'docs/'+f.relative_to(root/'docs').as_posix()) for f in sorted((root/'docs').glob(f'*{version}*.md')))
    archives.append(installer.name)
    archives.append(pack(base+'-Windows-Setup-x64',[(installer,installer.name)]+setup_docs))
archives.append(pack(base+'-Windows-x64',win))
sources=[root/f for f in ('.gitignore','README.md','LICENSE','使用说明.txt','THIRD-PARTY-NOTICES.txt','package.json','package-lock.json','go.mod','go.sum','dist/index.html')]
sources.extend(sorted(root.glob('*.go')))
# A deployed share service can have account-specific config and credentials
# beside the example. Ship only the known, inert Worker source and templates.
worker_files={
    'scripts/share-worker/worker.mjs', 'scripts/share-worker/schema.sql',
    'scripts/share-worker/wrangler.toml.example',
}
def safe_source(f):
    rel=f.relative_to(root).as_posix()
    if rel.startswith('scripts/share-worker/'):
        return rel in worker_files
    if f.suffix.lower() in ('.dll','.exe','.syso','.pdb','.obj','.lib'):
        return False
    return f.is_file() and not f.is_symlink() and '__pycache__' not in f.parts and f.suffix not in ('.tmp','.pyc')

for folder in ('src','scripts','shell','tests','docs','cmd','third_party'):
    if not (root/folder).is_dir(): continue
    sources.extend(sorted(f for f in (root/folder).rglob('*') if f.is_file() and not f.is_symlink() and safe_source(f)))
archives.append(pack(base+'-Source',[(f,base+'/'+f.relative_to(root).as_posix()) for f in sources]))
(dist/(base+'-SHA256SUMS.txt')).write_text(''.join(digest(dist/f)+'  '+f+'\n' for f in archives),encoding='utf-8')
