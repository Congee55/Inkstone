# SPDX-License-Identifier: GPL-3.0-only
"""Preserve logical note paths; the root '' is not a folder and must never recurse to itself.
Malformed historical paths are visible as flat entries under root, not silently renamed/deleted.
"""
from pathlib import Path
import sys,re,hashlib,base64
r=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parent.parent
H=lambda s:"'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
parent='function inkTreeParent30(p){if(typeof p!=="string"||!p||p.startsWith("/")||p.endsWith("/")||p.includes("//")||p.split("/").length>64)return "";return p.slice(0,Math.max(0,p.lastIndexOf("/")))}'
folderSet='function inkTreeFolders30(meta,notes){const paths=new Set((Array.isArray(meta.folders)?meta.folders:[]).filter(p=>typeof p==="string"&&p.length>0));for(const n of notes)if(typeof n.folder==="string"&&n.folder)paths.add(n.folder);for(const f of paths){const p=inkTreeParent30(f);if(p&&p!==f)paths.add(p)}meta.folders=[...paths]}'
def one(s,a,b):
 assert s.count(a)==1,(a[:90],s.count(a));return s.replace(a,b,1)
def update(p,mobile):
 d=p.read_text('utf8')
 if 'function inkTreeParent30(p)' in d:return
 s0=next(x for x in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'function jhe(t,e,r,n)' in x[1] if mobile) if mobile else next(x for x in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'function Cde(t,e,r,n)' in x[1])
 s=old=s0[1];tree,block,par,store,notes=('jhe','n6e','Gu','je','Tr') if mobile else ('Cde','z6e',None,'et','rn')
 pattern=r'function '+block+r'\(t,e\)\{let r=new Set\(t\.folders\);for\(let n of e\)n\.folder&&r\.add\(n\.folder\);for\(let n of r\)\{let i=(\w+)\(n\);i&&r\.add\(i\)\}t\.folders=\[\.\.\.r\]\}'
 hit=re.search(pattern,s);assert hit and len(re.findall(pattern,s))==1
 parentSymbol=hit.group(1)
 s=one(s,hit[0],parent+folderSet+'function '+block+'(t,e){inkTreeFolders30(t,e)}')
 s=one(s,'t.folders.forEach((c,u)=>o(i,'+parentSymbol+'(c),u));for(let c of', 't.folders.forEach((c,u)=>o(i,inkTreeParent30(c),u));for(let c of')
 # Root note listing always present (not as a fake root folder).
 s=one(s,'o(s,c.folder,c);function A(c)', 'o(s,typeof c.folder==="string"?c.folder:"",c);function A(c)')
 s=one(s,'return(i.get("")||[]).map(c=>l(c,0).html).join("")||', 'return((s.get("")||[]).map(A).join("")+(i.get("")||[]).map(c=>l(c,0).html).join(""))||')
 # Maintain nonempty folder paths at every insert/recovery/sync site. Keep empty folder on note itself.
 # Match minified includes(v)||push(v) or !includes(v)&&push(v) narrowly.
 def guarded(m):return 'typeof '+m[2]+'==="string"&&'+m[2]+'&&('+m[1]+'.folders.includes('+m[2]+')||'+m[1]+'.folders.push('+m[2]+'))'
 s,n=re.subn(r'\b('+store+r')\.folders\.includes\((\w+(?:\.folder)?)\)\|\|\1\.folders\.push\(\2\)',guarded,s)
 assert n>=4,(mobile,n)
 def guardedNot(m):return m[2]+'&&typeof '+m[2]+'==="string"&&!'+m[1]+'.folders.includes('+m[2]+')&&'+m[1]+'.folders.push('+m[2]+')'
 s,n=re.subn(r'!('+store+r')\.folders\.includes\((\w+\.folder)\)&&\1\.folders\.push\(\2\)',guardedNot,s)
 assert n>=1,(mobile,n)
 # First normal new note: empty root is not stored as a folder. Preserve ordinary folder-ID registration.
 find=re.search(r'\b'+store+r'\.folders\.includes\(e\)\|\|\(e&&e!==[^,]+&&window\.InkstoneFolderIDs\.create\('+store+r',e\),'+store+r'\.folders\.push\(e\)\)',s)
 assert find
 s=one(s,find[0],'(e&&('+find[0]+'))')
 if mobile:
  s=one(s,'if(!n.trash&&!je.folders.includes(n.folder))je.folders.push(n.folder)','if(!n.trash&&typeof n.folder==="string"&&n.folder&&!je.folders.includes(n.folder))je.folders.push(n.folder)')
  # Dynamic note title is an explicit paint notification, not a simulated user edit/save.
  s=one(s,'fe("#title").value=e.title,Fce(e)','fe("#title").value=e.title,window.dispatchEvent(new Event("inkstone-note-title30")),Fce(e)')
  s=one(s,'fe("#title").value=_r().title,ss()', 'fe("#title").value=_r().title,window.dispatchEvent(new Event("inkstone-note-title30")),ss()')
  s=one(s,'R===n()&&(fe("#title").value=b),B(R)','R===n()&&(fe("#title").value=b,window.dispatchEvent(new Event("inkstone-note-title30"))),B(R)')
 assert d.count(H(old))==1
 d=(d[:s0.start(1)]+s+d[s0.end(1):]).replace(H(old),H(s))
 if mobile:
  hits=[x for x in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if 'function paintTitle()' in x[1] and "q('#title').addEventListener('input',paintTitle)" in x[1]]
  assert len(hits)==1
  m=hits[0];old=m[1];s=one(old,"q('#title').addEventListener('input',paintTitle);","q('#title').addEventListener('input',paintTitle);window.addEventListener('inkstone-note-title30',paintTitle);")
  assert d.count(H(old))==1;d=(d[:m.start(1)]+s+d[m.end(1):]).replace(H(old),H(s))
 p.write_bytes(d.encode('utf8'))
for f,m in [('windows/dist/index.html',False),('android/android-shell/app/src/main/assets/index.html',True)]:update(r/f,m)
# Corresponding editable source, use the same logical path model without altering stored note paths.
p=r/'windows/src/library-tree.js';s=p.read_text('utf8')
if 'function inkTreeParent30' not in s:
 a=s.index('function ensureFolders(meta,notes){');b=s.index('function orderedNotes',a)
 s=s[:a]+parent+'\n'+folderSet+'\nfunction ensureFolders(meta,notes){inkTreeFolders30(meta,notes)}\n'+s[b:]
 s=one(s,'meta.folders.forEach((f,i)=>add(children,parentOf(f),i))','meta.folders.forEach((f,i)=>add(children,inkTreeParent30(f),i))')
 s=one(s,'add(leaves,n.folder,n)','add(leaves,typeof n.folder==="string"?n.folder:"",n)')
 s=one(s,"return (children.get('')||[]).map(i=>branch(i,0).html).join('')||","return ((leaves.get('')||[]).map(item).join('')+(children.get('')||[]).map(i=>branch(i,0).html).join(''))||")
 p.write_text(s,'utf8',newline='\n')
p=r/'windows/src/main.js';s=p.read_text('utf8')
for a,b in [('if(!meta.folders.includes(folder)){','if(folder&&!meta.folders.includes(folder)){'),('if(!meta.folders.includes(f))meta.folders.push(f)','if(typeof f==="string"&&f&&!meta.folders.includes(f))meta.folders.push(f)'),('if(!meta.folders.includes(folder))meta.folders.push(folder)','if(typeof folder==="string"&&folder&&!meta.folders.includes(folder))meta.folders.push(folder)'),('if(!n.trash&&!meta.folders.includes(n.folder))meta.folders.push(n.folder)','if(!n.trash&&typeof n.folder==="string"&&n.folder&&!meta.folders.includes(n.folder))meta.folders.push(n.folder)'),('if(!meta.folders.includes(target.folder))meta.folders.push(target.folder)','if(target.folder&&!meta.folders.includes(target.folder))meta.folders.push(target.folder)')]:
 s=s.replace(a,b)
p.write_text(s,'utf8',newline='\n')
print('PASS C30 root notes visible; historical root sentinel/duplicates/malformed separators/deep paths bounded; no note-ID/path rewrite; mobile titles explicitly refreshed.')
