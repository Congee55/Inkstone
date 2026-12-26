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
# The editor combines several separately locked source trees. Do not regenerate notices
# solely from the baseline esbuild metadata: that would drop the added math/fonts and sync modules.
notefile=root/'THIRD-PARTY-NOTICES.txt'
notice=notefile.read_text('utf8')
for component in ('KaTeX','qrcode-terminal','github.com/pkg/sftp','golang.org/x/crypto','golang.org/x/oauth2','golang.org/x/sys v0.51.0','Go runtime'):
    if component not in notice: raise RuntimeError('Missing reviewed dependency notice: '+component)
if args.notices_only: raise SystemExit(0)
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
# Public sources only: package the clean, tracked repository, never walk user profiles or local build evidence.
repo=root.parent
tracked=subprocess.check_output(['git','ls-files','-z'],cwd=repo).decode('utf8').split(chr(0))
tracked=[n for n in tracked if n]
if not tracked or len(tracked)!=len(set(tracked)):raise RuntimeError('Missing tracked source tree')
if subprocess.check_output(['git','status','--porcelain','--untracked-files=no'],cwd=repo).strip():
    raise RuntimeError('Commit the audited source before making a source release')
for n in tracked:
    p=repo/n
    if not p.is_file() or p.is_symlink() or not p.resolve().is_relative_to(repo.resolve()):
        raise RuntimeError('Unsafe tracked source input: '+n)
src=[(repo/n,base+'/'+n) for n in sorted(tracked)]
archives.append(pack(base+'-Public-Repository',src))
legacy=Path(os.environ.get('INKSTONE_LEGACY_SOURCE',str(repo/'renderer/inputs/Inkstone-0.2.23-Source.zip')))
if digest(legacy)!='865d2ff034cc417c6b2861289cf08924e42c1e84b805923364f2ff9e5c8eea45':raise RuntimeError('incorrect previous public source input')
archives.append(pack(base+'-Source',src+[(dist/'index.html',base+'/app/dist/index.html'),(legacy,base+'/renderer/inputs/Inkstone-0.2.23-Source.zip')]))
(dist/(base+'-SHA256SUMS.txt')).write_text(''.join(digest(dist/f)+'  '+f+'\n' for f in archives),encoding='utf8')
