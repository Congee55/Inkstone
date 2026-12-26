from pathlib import Path
import subprocess,sys
r=Path(__file__).resolve().parents[1]
def layer(path,*args):subprocess.run([sys.executable,'-X','utf8',path,*args],cwd=r,check=True)
layer('editor32-local/prepare32.py')
layer('editor33-schedule/apply.py','.')
layer('editor33-pairing/apply.py','.')
layer('editor33-controls/apply.py','.')
layer('editor33-cloud/apply.py','.')
layer('editor33/finish33.py')

layer('editor33/android-chooser33.py')
