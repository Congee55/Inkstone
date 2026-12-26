# SPDX-License-Identifier: GPL-3.0-only
"""Rebuild both standalone assets and their inline CSP from an exact C35 tree."""
from pathlib import Path as P
import re,sys,base64,hashlib
R=P(__file__).resolve().parents[1]; D=R/'editor36'; B=P(sys.argv[1]).resolve()
def rd(p):return p.read_text('utf8')
def put(p,s):p.write_bytes(s.encode('utf8'))
def one(s,a,b):
 assert s.count(a)==1,(a[:90],s.count(a));return s.replace(a,b)
def cut(s,a,b,rep):
 i=s.index(a);j=s.index(b,i);return s[:i]+rep+s[j:]
def stripmod(s,a,b):return s[s.index(a):s.index(b,s.index(a))]
M='editor32-conflict/merge.js';E='editor32-conflict/engine.js'
merge=rd(B/M);merge=cut(merge,' function content(n){',' return {merge,candidates,content}',rd(D/'semantic.inc')+'\n')
merge=one(merge,'{merge,candidates,content}','{merge,candidates,content,cloneNode}')
put(R/M,merge)
U='sync-adapters/render/unified.js';u=rd(B/U)
begin='function makeConflict32(A){';end='return {before,start,visible,decide,redraw,lineage:'
q=u.index(begin);e=u.index('\n}',u.index(end,q))+2;oldengine=u[q:e];engine=one(oldengine,'const row=s.rows[k];if(!local&&!row','const row=s.rows[k];\n'+rd(D/'equivalent.inc')+'\n  if(!local&&!row')
# Check again after awaits that read/materialize state (including an overlapping user edit).
engine=one(engine,'if(await hash(inflate(project(local),row))!==hsh)await applyLocal','const original=await hash(inflate(project(local),row));check(s,local);if(original!==hsh)await applyLocal')
engine=one(engine,"if(oldBox?.isConnected&&oldBox._token===identity)","if(oldBox?.isConnected&&oldBox._token===identity)")
put(R/E,'// SPDX-License-Identifier: GPL-3.0-only\n'+engine+'\n')
I='editor35/identity.js';identity=rd(B/I)
identity=cut(identity,' let cached;',' function freshDoc',' const make=block;\n')
identity=identity.replace('blockId:id,...attrs(id)','blockId:id').replace('return {make,attrs,freshDoc}','return {make,freshDoc}')
put(R/I,identity)
F='editor35/diary.js';diary=rd(B/F)
diary=cut(diary,' function sig(b)',' // FNV',""" function sig(b){return b?canonical(b):''}
 function sem(b){return b?canonical(InkMerge32.cloneNode(b,true)):''}
""")
diary=one(diary,' function combine(',rd(D/'align.inc')+'\n function combine(')
diary=one(diary,'vs=branches.map(v=>rows(v.blocks)),bm=','raw=branches.map(v=>rows(v.blocks)),vs=asDiary&&!base.length?alignEmpty(raw):raw,bm=')
diary=one(diary,'const basis=b||{...vs[0]',"""vs=vs.map(n=>({...n,doc:InkMerge32.cloneNode(n.doc)}));if(b)b={...b,doc:InkMerge32.cloneNode(b.doc)};
  const basis=b||{...vs[0]""")
diary=cut(diary,'    const s=sem(v),rec=','   if(choices.size<2)',"""    const s=sem(v),rec={v};const old=choices.get(s);if(!old||cmp(sig(v),sig(old.v))<0)choices.set(s,rec)}
""")
diary=diary.replace('[s,{v,who,time}]','[s,{v}]').replace("blockId:id,variant35:k,source35:who||v.attrs?.originDeviceId||'未知设备',sourceTime35:time","blockId:id")
diary=cut(diary,'  const tie=(a,b)=>','  const heap=',"""  // v7 time is encoded big-endian; same millisecond uses the full stable ID.
  const time=k=>/^b-[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab]/.test(k)?parseInt(k.slice(2,15).replace('-',''),16):0;
  const tie=(a,b)=>time(a)-time(b)||cmp(a,b);
""")
diary=cut(diary,'  // A third device','\n }\n // Invalid historical',"""  // Normalize the order of previously split siblings only when their exact
  // machine-issued ID matches this base and their full semantic body. Never
  // remove a node by text, and keep independently typed repeated blocks.
  const memberships=new Map, positions=new Map;
  for(const [k,values] of result)if(values.length>1||bm.has(k)){
   for(const v of values)memberships.set(v,k)
  }
  const roots=[...new Set(memberships.values())];
  if(roots.length*out.length<=1000000){for(const v of out){
   const id=v.attrs?.blockId;if(!id?.startsWith('b-v35-'))continue;
   const candidates=roots.filter(k=>id==='b-v35-'+short(k+'|'+sem(v)));if(candidates.length===1)memberships.set(v,candidates[0])
  }}
  for(let i=0;i<out.length;i++){const g=memberships.get(out[i]);if(!g)continue;const q=positions.get(g)||[];q.push(i);positions.set(g,q)}
  for(const ix of positions.values())if(ix.length>1){const v=ix.map(i=>out[i]).sort((x,y)=>cmp(sem(x),sem(y))||cmp(x.attrs?.blockId||'',y.attrs?.blockId||''));ix.forEach((idx,i)=>out[idx]=v[i])}
  return out""")
diary=one(diary,"if(!asDiary&&!(empty(b)&&[...choices.values()].every(x=>x.v&&!empty(x.v))))return null;","if(!asDiary&&!(b&&[...choices.values()].every(x=>x.v&&x.v.type===b.type)&&maps.every(m=>m.has(k))))return null;")
put(R/F,diary)
A='android/android-shell/app/src/main/assets/index.html';W='windows/dist/index.html'
mobile=rd(B/'editor35/mobile.js');newmobile=mobile[:mobile.index('function migration35')].rstrip()+'\n';put(R/'editor35/mobile.js',newmobile)
css=rd(B/'editor35/mobile.css');newcss=re.sub(r'@media\(max-width:640px\)\{.*?\}\}\n','',css)
def prune(m):
 selectors=m[1].split(',');ok=[s for s in selectors if 'ink-migration35' not in s]
 return ','.join(ok)+'{'+m[2]+'}' if ok else ''
newcss=re.sub(r'([^{}]+)\{([^{}]*)\}',prune,newcss);put(R/'editor35/mobile.css',newcss)
newcss+='\n.s28-backup .s27-target-form{display:grid!important;grid-template-columns:minmax(0,1fr)!important;max-width:100%;min-width:0}.s28-backup .s27-target-form>*,.s28-backup .s28-bfields{grid-column:1/-1!important;box-sizing:border-box;min-width:0;width:100%}.s28-backup .s28-bfields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr));gap:10px}.s28-backup .s28-bfields label{min-width:0}.s28-backup input,.s28-backup select{box-sizing:border-box;min-width:0;max-width:100%}.s28-backup [hidden]{display:none!important}\n'
def patch(s,m):
 if begin in s:
  s=one(s,oldengine,engine)
  s=merge[merge.index('const InkMerge32='):].strip()+';\n'+one(s,rd(B/M)[rd(B/M).index('const InkMerge32='):].strip(),'')
  s=one(s,rd(B/F).strip(),diary.strip())
  s=s.replace('doc:structuredClone(doc),created,updated,schemaVersion:2','doc:InkMerge32.cloneNode(doc),created,updated,schemaVersion:2').replace('doc:structuredClone(X),created:te,updated:J,schemaVersion:2','doc:InkMerge32.cloneNode(X),created:te,updated:J,schemaVersion:2')
  s=re.sub(r"^ const dest=x\.desktop&&.*\n",'',s,flags=re.M)
  s=re.sub(r"^ const dest=conn\.querySelector.*\n if\(dest\)\{.*\n",'',s,flags=re.M)
  if m:
   s=one(s,mobile.strip(),newmobile.strip())
   s=cut(s,"  const transfer=button(actions,"," targetButtons.append(el('p'",'')
   s=s.replace('if(!view.destination)view.drawer35?.restore();','').replace('view={drawer35,','view={').replace('drawer35.restore();panel33.dispose();','panel33.dispose();')
   s=one(s,"  view.transfer.hidden=!session||!!session.cfg.ResumeHandle||session.cfg.Provider==='peer'\n",'')
   s=one(s,'destination:transfer,','');s=one(s,'targetButtons,transfer,revoke','targetButtons,revoke')
  else:
   s=cut(s,',H9=Le(ce,"\\u72EC\\u7ACB\\u5907\\u4EFD\\u4E0E\\u8FC1\\u79FB"',';Hs.append(Ke("p"','')
   s=one(s,'Y.transfer.hidden=!T||!!T.cfg.ResumeHandle||T.cfg.Provider==="peer",','');s=one(s,'transfer:H9,','');s=s.replace('destination:H9,','')
 if 'name:"inkIdentity"' in s:
  s=one(s,rd(B/I).strip(),identity.strip())
  s=one(s,'if(!s.attrs.createdAt){Object.assign(s.attrs,InkIdentity35.attrs(o))}','')
  s=one(s,'Object.assign(n.attrs,InkIdentity35.attrs(n.attrs.blockId)),','')
  s=one(s,'for(const [k,v] of Object.entries(InkIdentity35.attrs(s)))t.setNodeAttribute(i,k,v);','')
  s,n=re.subn(r'(attributes:\{blockId:\{default:null,rendered:!1,keepOnSplit:!1\}),createdAt:\{.*?sourceTime35:\{default:null,rendered:!1,keepOnSplit:!1\}',r'\1',s,count=1);assert n==1
  # Remove only known nonstandard stored attrs during editor normalization.
  s=one(s,'s.attrs={...s.attrs};let o=s.attrs.blockId','s.attrs={...s.attrs};for(const k of ["createdAt","updatedAt","originDeviceId","deviceId","updated","revision","variant35","source35","sourceTime35"])delete s.attrs[k];let o=s.attrs.blockId')
 return s
def digest(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
for path in (A,W):
 src=rd(B/path);pairs=[]
 def repl(m):
  old=m[2];new=patch(old,path==A);pairs.append((old,new));return m[1]+new+'</script>'
 src=re.sub(r'(<script\b[^>]*>)(.*?)</script>',repl,src,flags=re.S)
 for a,b in pairs:
  if a!=b:src=one(src,digest(a),digest(b))
 src=re.sub(r'<style id="ink35">.*?</style>',lambda m:'<style id="ink36">'+(newcss if path==A else newcss[newcss.index('.s28-backup'):])+'</style>',src,flags=re.S)
 assert 'data-version-source' not in src and '独立备份与迁移' not in src
 put(R/path,src)
s=re.search(r'<script>(.*?)</script>',rd(R/A),re.S)[1];mark="Object.defineProperty(window,'InkstoneUnified',{value:Object.freeze({connect})})\n})()"
put(R/U,s[:s.index(mark)+len(mark)]+'\n')
