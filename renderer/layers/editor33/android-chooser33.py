# SPDX-License-Identifier: GPL-3.0-only
"""Use the same accessible provider list on Android; its old native <select> cannot render aligned SVG/check cells."""
from pathlib import Path
import base64,hashlib,re
p=Path(__file__).resolve().parents[1]/'android/android-shell/app/src/main/assets/index.html';h=p.read_bytes().decode()
a="const picker=desktop?chooser(select):null;fields(settings)";b="const picker=chooser(select);fields(settings)"
if a not in h:assert h.count(b)==1
else:
 assert h.count(a)==1 and b not in h
 m=next(m for m in re.finditer(r'<script[^>]*>(.*?)</script>',h,re.S) if a in m[1]);old=m[1];new=old.replace(a,b)
 key=lambda s:"'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
 assert h.count(key(old))==1
 p.write_bytes((h[:m.start(1)]+new+h[m.end(1):]).replace(key(old),key(new)).encode())
