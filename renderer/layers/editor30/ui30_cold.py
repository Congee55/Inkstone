# SPDX-License-Identifier: GPL-3.0-only
"""Add only the desktop cold-discovery UI to the generated renderer; never change native bindings, Android or CSP policy."""
import argparse,base64,hashlib,re
from pathlib import Path
D=lambda x:base64.b64encode(hashlib.sha256(x.encode('utf8')).digest()).decode('ascii')
PT=r'(<script\b[^>]*>)([\s\S]*?)(</script>)'
ANCHOR='if(supplied)backup.prepend(local);histMsg.remove();'
def patch(root):
 f=root/'windows/dist/index.html';data=f.read_bytes().decode('utf8');here=Path(__file__).resolve().parent
 js=(here/'ui30_cold.js').read_text('utf8').strip();css=(here/'ui30_cold.css').read_text('utf8').strip();style='<style id="ink-cold-ui30">'+css+'</style>'
 scripts=list(re.finditer(PT,data))
 hits=[m for m in scripts if 'const InkSyncUI29=' in m[2] and 'function board(x)' in m[2]]
 if len(hits)!=1:raise ValueError('missing unambiguous desktop sync settings renderer')
 m=hits[0];src=m[2]
 if 'const InkColdRestoreUI30=' in src:
  if js not in src or style not in data or 'desktop&&InkColdRestoreUI30.mount(local,api);histMsg.remove();' not in src:raise ValueError('different cold UI already applied; start with a clean renderer')
  if data.count("'sha256-"+D(src)+"'")!=1:raise ValueError('bad existing renderer CSP')
  return
 if src.count(ANCHOR)!=1 or src.count('const InkSyncUI29=')!=1:raise ValueError('cold restore hook no longer unique')
 s=src.replace('const InkSyncUI29=',js+'\nconst InkSyncUI29=',1).replace(ANCHOR,'if(supplied)backup.prepend(local);desktop&&InkColdRestoreUI30.mount(local,api);histMsg.remove();',1)
 old="'sha256-"+D(src)+"'";new="'sha256-"+D(s)+"'"
 if data.count(old)!=1:raise ValueError('previous CSP mismatch')
 data=(data[:m.start(2)]+s+data[m.end(2):]).replace(old,new,1)
 head=data.index('</head>');assert head<data.index('<body');data=data[:head]+style+'\n'+data[head:];f.write_bytes(data.encode('utf8'))
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--root',required=True,type=Path);args=a.parse_args();patch(args.root);print('Verified desktop cold-recovery UI plus script CSP',hashlib.sha256((args.root/'windows/dist/index.html').read_bytes()).hexdigest())
