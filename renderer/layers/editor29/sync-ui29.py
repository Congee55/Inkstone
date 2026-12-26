# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import base64,hashlib,re,argparse
home=Path(__file__).resolve().parent
def hashjs(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(src):
 if 'id="ink-sync-ui29"' in src:return src
 anchor='return {board:x=>InkSync28.board(x,board),legacy}'
 ms=[m for m in re.finditer(r'<script([^>]*)>(.*?)</script>',src,re.S) if anchor in m[2]]
 assert len(ms)==1,'unexpected sync renderer';m=ms[0];old=m[2];assert old.count(anchor)==1 and src.count(hashjs(old))==1
 new=(home/'sync-ui29.js').read_text('utf8')+'\n'+old.replace(anchor,'return {board:x=>InkSyncUI29.board(x,y=>InkSync28.board(y,board)),legacy}')
 src=(src[:m.start(2)]+new+src[m.end(2):]).replace(hashjs(old),hashjs(new),1)
 # An older/non-delta desktop bridge must not expose a write path on an explicitly read-only migration route.
 legacy='H=kRe(),q=H&&w!=="gitee"'
 for u in list(re.finditer(r'<script([^>]*)>(.*?)</script>',src,re.S)):
  if legacy not in u[2]:continue
  old=u[2];assert old.count(legacy)==1 and src.count(hashjs(old))==1
  new=old.replace(legacy,'H=kRe()||r==="gitee",q=H&&w!=="gitee"')
  src=(src[:u.start(2)]+new+src[u.end(2):]).replace(hashjs(old),hashjs(new),1);break
 src=src.replace('</head>','<style id="ink-sync-ui29">'+(home/'sync-ui29.css').read_text('utf8')+'</style></head>',1)
 assert patch(src)==src
 for m in re.finditer(r'<script([^>]*)>(.*?)</script>',src,re.S):assert src.count(hashjs(m[2]))==1
 return src
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--root',type=Path,default=home.parent);p.add_argument('--out',type=Path);a=p.parse_args();out=[]
 for name,rel in [('windows','windows/dist/index.html'),('android','android/android-shell/app/src/main/assets/index.html')]:
  f=a.root/rel;data=patch(f.read_bytes().decode('utf8')).encode();out.append((a.out/(name+'.html') if a.out else f,data))
 for f,data in out:f.parent.mkdir(exist_ok=True,parents=True);f.write_bytes(data);print(f.name,hashlib.sha256(data).hexdigest())
