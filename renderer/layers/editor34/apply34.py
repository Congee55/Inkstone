# SPDX-License-Identifier: GPL-3.0-only
"""Apply the C34 presentation layer to the exact shipped C33 assets; refresh CSP. No toolchain/network access."""
import hashlib,base64,re,sys
from pathlib import Path
root=Path(__file__).resolve().parents[1]
def once(s,a,b):
    if s.count(a)!=1:raise RuntimeError(('unexpected C33 anchor',s.count(a),a[:75]))
    return s.replace(a,b)
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
lib=(root/'editor34/panel.js').read_text('utf-8').rstrip()
css=(root/'editor34/panel.css').read_text('utf-8').rstrip()
assets={'windows/dist/index.html':'6cf5ff51bffe5ba2b41ffd9f41a7c0341924b090e692a53d267625e65e06d0b5',
        'android/android-shell/app/src/main/assets/index.html':'e1547dd8e7ffffbfe29ec265c613757b30b35d2b8a75f5dd9ea6fe0217e45061'}
for path,orig in assets.items():
    dest=root/path
    doc=dest.read_bytes().decode()
    if 'id="ink-panel34"' in doc:
        assert lib in doc and css in doc and 'const draw34=panel34(' in doc, 'C34 assets out of date; start from exact C33 HTML'
        continue
    assert hashlib.sha256(doc.encode()).hexdigest()==orig, 'apply to exact C33 renderer only'
    a=next(m for m in re.finditer(r'<script[^>]*>(.*?)</script>',doc,re.S) if 'function controls33(x)' in m[1])
    old=s=a[1];s=once(s,'function controls33(x){',lib+'\nfunction controls33(x){')
    s=once(s,"conn.append(ids);let idsKey='',pending=null", "conn.append(ids);const draw34=panel34(x,{conn,group,menu,more,edit,leave,section,bg,rs,note,ids});let idsOwner=null,idsKey='',pending=null")
    s=once(s,'if(key===idsKey)return;idsKey=key;', 'if(s===idsOwner&&key===idsKey)return;idsOwner=s;idsKey=key;')
    s=once(s,'section.hidden=!live;meta(s);','section.hidden=!live;draw34(s);meta(s);')
    if 'android/' in path:
        s=once(s,'mobileUI31:{bg:background,start:resumeToggle', 'mobileUI31:{bg:background,bgInfo:backgroundInfo,cold:coldPublish,destination:transfer,start:resumeToggle')
    doc=doc[:a.start(1)]+s+doc[a.end(1):]
    doc=once(doc,digest(old),digest(s))
    doc=doc.replace('</head>','<style id="ink-panel34">'+css+'</style>\n</head>',1)
    dest.write_bytes(doc.encode())
    print('C34',path,hashlib.sha256(doc.encode()).hexdigest())

