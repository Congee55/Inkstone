"""Keep historical renderer pins immutable while updating the current UI/version CSP."""
import re,hashlib,base64
def version(page,v):
 assert v=='0.2.26'
 s=page.read_bytes().decode()
 assert hashlib.sha256(s.encode()).hexdigest()=='160670f3a4e4eaf95fa30e282f708be369d2419e9b52ae4aad90d6e6533f67d8'
 m,=re.finditer(r'(<script\b[^>]*>)([\s\S]*?)</script>',s)
 j=m[2];assert j.count('var Xk="0.2.25"')==1
 updated=j.replace('0.2.25',v)
 pin=lambda x:"'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
 assert s.count(pin(j))==1
 page.write_bytes((s[:m.start(2)]+updated+s[m.end(2):]).replace(pin(j),pin(updated)).encode())
