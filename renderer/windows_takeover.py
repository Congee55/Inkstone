"""Apply the Windows-only UI to the verified baseline. Recompute only the changed CSP hash."""
from pathlib import Path
import base64,hashlib,re

def render(page, source):
    script=source.read_text('utf8').strip()
    anchor=" run.classList.add('c31-check');"
    redraw=" c33.paint();paintMobile();displayCapabilities();"
    def sha(s):
        return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
    s=page.read_bytes().decode()
    assert s.count(anchor)==1 and s.count(redraw)==1
    hits=[]
    def patch(m):
        old=m[2]
        if anchor not in old:return m[0]
        assert redraw in old
        new=old.replace(anchor,script+'\n'+anchor).replace(redraw,' paintTakeover();'+redraw)
        hits.append((sha(old),sha(new)))
        return m[1]+new+'</script>'
    s=re.sub(r'(<script\b[^>]*>)(.*?)</script>',patch,s,flags=re.S)
    assert len(hits)==1 and s.count(hits[0][0])==1
    page.write_bytes(s.replace(*hits[0]).encode())
