# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import re,base64,hashlib,sys
def label(s):
 return """
const $m=controller31.model();if(SESSION&&!SESSION.cfg.ReadOnly&&!SESSION.userHold&&!HOLD&&!SESSION.risk32&& !$m.risk){
 if($m.localSaving)return '等待本机保存';
 if(SESSION.backoff32?.attempt>=3||$m.tries32>=3)return '同步待重试';
 if(!$m.error&&($m.queued32||SESSION.queued32||SESSION.backoff32?.attempt>0||$m.tries32>0)){
  if(navigator.onLine===false&&SESSION.cfg.Provider!=='folder')return '已离线保存';return '已保存到本机 · 待同步';
 }
}""".replace('SESSION',s).replace('HOLD','(x||fe)' if s=='V' else '(holdPending||holdError)')
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def apply(p):
 d=p.read_bytes().decode()
 for m in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S):
  s=m[1]
  if 'const InkSession31=' not in s:continue
  if '/* INK_CLOUD32 */' in s:return
  old=s
  if 'windows/dist/' in p.as_posix():a="ee=()=>{let V=T;";b=a+label('V')
  else:a="const statusFor=()=>{\n  const s=session;";b=a+label('s')
  if s.count(a)!=1:raise ValueError('Cloud entry must match exactly')
  s=s.replace(a,b+"/* INK_CLOUD32 */")
  assert d.count(digest(old))==1
  p.write_bytes((d[:m.start(1)]+s+d[m.end(1):]).replace(digest(old),digest(s)).encode());return
 raise ValueError("No controller entry")
if __name__=='__main__':
 r=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parent.parent
 for n in ['windows/dist/index.html','android/android-shell/app/src/main/assets/index.html']:apply(r/n)
