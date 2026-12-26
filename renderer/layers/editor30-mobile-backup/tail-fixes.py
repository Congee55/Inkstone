#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Idempotent supplement for already assembled C30 Android renderers. Keeps all other modules and CSP hashes."""
from pathlib import Path
import sys,hashlib,base64,re
home=Path(__file__).resolve().parent;root=Path(sys.argv[1]) if len(sys.argv)>1 else home.parent
f=root/'android/android-shell/app/src/main/assets/index.html'
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def once(s,x,y):
 assert s.count(x)==1,x[:60]
 return s.replace(x,y)
def remap(s,needle,func):
 ms=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if needle in m[1]]
 assert len(ms)==1,needle
 m=ms[0];n=func(m[1]);return once(s[:m.start(1)]+n+s[m.end(1):],h(m[1]),h(n))
def update(s):
 if "prefix='inkstone.backup30.saved-identities:'" not in s:
  start=s.index(" window.addEventListener('inkstone-archive-persisted30',e=>");end=s.index(" window.addEventListener('online',resume);",start)
  s=s[:start]+(home/'outbox30.js').read_text('utf8')+s[end:]
  s=once(s,'started=true;resume();','started=true;resume();timer(50);')
 return s
def extra(s):
 if 'archiveLong30' in s:return s
 return once(s,"op==='getAiSettings'?5000:", "/* archiveLong30 */(op==='archiveAction'&&/^(preview|export):/.test(payload.mode||'')||op==='syncUnified'&&payload.unified?.Op==='backup-plan30-run')?1810000:op==='getAiSettings'?5000:")
s=f.read_text('utf8');z=remap(s,"Object.defineProperty(window,'InkLocalBackup30'",update);z=remap(z,"op==='getAiSettings'?5000:",extra)
for m in re.finditer(r'<script[^>]*>(.*?)</script>',z,re.S):assert z.count(h(m[1]))==1
f.write_text(z,encoding='utf8',newline='\n')

