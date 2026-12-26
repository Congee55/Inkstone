# SPDX-License-Identifier: GPL-3.0-only
"""Batch trash must propagate the same local journal promise as a single-note decision."""
import re,sys,hashlib,base64
from pathlib import Path
r=Path(sys.argv[1] if len(sys.argv)>1 else '.')
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
for n,a,b in [('windows/dist/index.html','if(!N())return!1;s(b)},{danger:!0})','if(!N())return!1;return s(b)},{danger:!0})'),('android/android-shell/app/src/main/assets/index.html','if(!M())return!1;s(Q)},{danger:!0})','if(!M())return!1;return s(Q)},{danger:!0})')]:
 p=r/n;html=p.read_text('utf8');z=next(m for m in re.finditer(r'<script[^>]*>(.*?)</script>',html,re.S) if 'const InkLocal32=' in m[1]);o=z[1]
 s=o
 if b not in s:assert s.count(a)==1;s=s.replace(a,b)
 old,new=(("kind!=='temporary'&&errors>=4","!['temporary','sync-timeout','native-busy'].includes(kind)&&errors>=4") if 'android/' in n else ('De!=="temporary"&&L>=4','!["temporary","sync-timeout","native-busy"].includes(De)&&L>=4'))
 if new not in s:assert s.count(old)==1;s=s.replace(old,new)
 if s!=o:
  assert html.count(h(o))==1;p.write_bytes(((html[:z.start(1)]+s+html[z.end(1):]).replace(h(o),h(s))).encode())
