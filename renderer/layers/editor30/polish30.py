# Desktop-only visual finish; idempotent on final UI30 renderer.
import argparse,re,hashlib,base64
from pathlib import Path
def patch(root):
 f=root/'windows/dist/index.html';d=f.read_bytes().decode();css=Path(__file__).with_suffix('.css').read_text('utf8').strip()
 if '<style id="ink-ui30-polish">' in d:
  if css not in d:raise ValueError('different polish applied')
  return
 if '<style id="ink-ui30">' not in d:raise ValueError('main C30 UI overlay required')
 # Finish after the original late styles; these are trusted static stylesheet rules only.
 d=d.replace('</head>','<style id="ink-ui30-polish">'+css+'</style>\n</head>',1)
 f.write_bytes(d.encode());print('UI polish',hashlib.sha256(f.read_bytes()).hexdigest())
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);patch(p.parse_args().root)
