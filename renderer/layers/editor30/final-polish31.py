# SPDX-License-Identifier: GPL-3.0-only
import argparse,hashlib,re,base64
from pathlib import Path
def H(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def patch(root,which):
 p=root/('windows/dist/index.html' if which=='windows' else 'android/android-shell/app/src/main/assets/index.html')
 s=p.read_bytes().decode('utf8');base=Path(__file__).resolve().parent;js=(base/'final-polish31.js').read_text('utf8').strip();css=(base/('final-polish31-'+which+'.css')).read_text('utf8').strip();style='<style id="ink-final-polish30">'+css+'</style>'
 if '<style id="ink-final-polish30">' in s:
  if js not in s or style not in s:raise ValueError('already different final polish')
  return
 matches=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if 'const InkSyncUI29=' in m[1]]
 assert len(matches)==1;m=matches[0];old=m[1];entry='x=>InkUI30.board(x,z=>InkSyncUI29.board(z,y=>InkSync28.board(y,board)))' if which=='windows' else 'x=>InkSyncUI29.board(x,y=>InkSync28.board(y,board))'
 assert old.count(entry)==1 and old.count('const InkSyncUI29=')==1 and s.count(H(old))==1
 a=old.replace('const InkSyncUI29=',js+'\nconst InkSyncUI29=',1).replace(entry,'x=>InkFinalUI30.board(x,'+entry.replace('x=>','v=>',1).replace('board(x,','board(v,',1)+')',1)
 s=(s[:m.start(1)]+a+s[m.end(1):]).replace(H(old),H(a),1).replace('</head>',style+'\n</head>',1)
 p.write_bytes(s.encode());print(which,hashlib.sha256(p.read_bytes()).hexdigest())
if __name__=='__main__':
 ap=argparse.ArgumentParser();ap.add_argument('--root',type=Path,required=True);ap.add_argument('--platform',choices=['windows','android','both'],default='both');a=ap.parse_args()
 for k in (['windows','android'] if a.platform=='both' else [a.platform]):patch(a.root,k)
