"""Version the reviewed desktop payload; do not change the mobile renderer or weaken CSP."""
import base64,hashlib,re
def render(page,version):
 if version != "0.2.25": raise ValueError("unexpected product version")
 s=page.read_bytes().decode("utf8")
 if hashlib.sha256(s.encode()).hexdigest()!="3f8d9f81e47398197c2ec3556b349bb81102a9dd2561175a139e3b204a9d3103":raise ValueError("unexpected C42 renderer")
 m,=re.finditer(r"(<script\b[^>]*>)([\s\S]*?)</script>",s)
 j=m[2]
 if j.count("0.2.24")!=3 or j.count('var Xk="0.2.24"')!=1:raise ValueError("unexpected desktop version anchor")
 v=j.replace("0.2.24",version)
 pin=lambda script:"'sha256-"+base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()+"'"
 if s.count(pin(j))!=1:raise ValueError("CSP pin missing")
 page.write_bytes((s[:m.start(2)]+v+s[m.end(2):]).replace(pin(j),pin(v)).encode())
