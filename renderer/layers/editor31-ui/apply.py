# SPDX-License-Identifier: GPL-3.0-only
"""Attach presentation only, after the C31 controller has supplied board arguments."""
from pathlib import Path
import re,sys,hashlib,base64
def sri(src):return "'sha256-"+base64.b64encode(hashlib.sha256(src.encode()).digest()).decode()+"'"
def apply(path):
 s=path.read_bytes().decode('utf8');d=Path(__file__).resolve().parent
 css=(d/'connected31.css').read_text('utf8').strip();js=(d/'connected31.js').read_text('utf8').strip();tag='<style id="ink-connected31">'+css+'</style>'
 if '<style id="ink-connected31">' in s:
  if tag not in s or js not in s:raise ValueError('Different C31 presentation already present')
  return
 block,= [m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if 'const InkFinalUI30=' in m[1]]
 old=block[1];entry,=re.findall(r'board:(x=>InkFinalUI30\.board\([^\n]*?\))\s*,legacy\}',old)
 canonical='v=>'+entry[3:].replace('board(x,','board(v,',1)
 new=old.replace('const InkFinalUI30=',js+'\nconst InkFinalUI30=',1).replace('board:'+entry+',legacy}', 'board:x=>InkConnected31.board(x,'+canonical+'),legacy}',1)
 if 'android-shell' in str(path):
  key="durable28:durableEntry,providers28:providerNames"
  assert new.count(key)==1,"Missing mobile settings renderer"
  new=new.replace(key,"mobileUI31:{bg:background,start:resumeToggle,stop:durableToggle,refreshState:refreshDurable,getState:()=>view?.durableEntry===durableEntry?view.durableState:null},"+key,1)
 assert old!=new and 'board:x=>InkConnected31.board(x,' in new and s.count(sri(old))==1
 result=(s[:block.start(1)]+new+s[block.end(1):]).replace(sri(old),sri(new),1).replace('</head>',tag+'\n</head>',1)
 path.write_bytes(result.encode());print(path,hashlib.sha256(path.read_bytes()).hexdigest())
if __name__=='__main__':
 root=Path(sys.argv[1] if len(sys.argv)>1 else '.').resolve()
 for f in ['windows/dist/index.html','android/android-shell/app/src/main/assets/index.html']:apply(root/f)
