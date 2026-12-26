# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import argparse,base64,hashlib,re
ap=argparse.ArgumentParser();ap.add_argument('--root',default='.');r=Path(ap.parse_args().root).resolve()
code=(Path(__file__).with_name('duplicates30.js')).read_text('utf8').strip()
mark='// inkstone-c30-duplicate-notes-v1'
def one(s,a,b):
 if s.count(a)!=1:raise ValueError('unexpected match count '+str(s.count(a))+' '+a[:150])
 return s.replace(a,b,1)
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
def write(p,s):p.write_bytes(s.encode('utf8'))
def text(p):return p.read_bytes().decode('utf8')
hooks={}
for mobile,f in [(False,'windows/dist/index.html'),(True,'android/android-shell/app/src/main/assets/index.html')]:
 p=r/f;doc=text(p)
 if mark in doc:continue
 m=next(m for m in re.finditer(r'<script([^>]*)>(.*?)</script>',doc,re.S) if 'const syncUI27=InkSync27.board(' in m[2])
 old=s=m[2]
 seed,norm=('uae','Sl') if mobile else ('goe','qc')
 # Retain all ordinary note creation IDs; only the initial factory creates canonical identities.
 find='function '+seed+'(){let t=';i=s.index(find);j=s.index('];return{meta:{current:t.id,tabs:[t.id],folders:',i)
 s=s[:j]+s[j:].replace('];return{meta:{current:t.id,tabs:[t.id],folders:','];InkDup30.seed(e);return{meta:{current:t.id,tabs:[t.id],folders:',1)
 s=one(s,find,'InkDup30.reference(()=>{const a='+seed+'().notes;for(const n of a)'+norm+'(n,a);return a});'+find)
 s=one(s,'InkCredentials29.bind(x);','InkCredentials29.bind(x);queueMicrotask(()=>InkDup30.mount(x));')
 if mobile:
  s=one(s,'send:unified=>window.InkstoneNet.request("syncUnified",{unified}),','''trashExamples30:async ids=>{
   const rows=Tr.filter(n=>ids.includes(n.id)).map(n=>({...n,versions:[...(n.versions||[])]}));
   const at=Date.now();for(const n of rows){af(n,{force:true});if(n.historyWarning)throw Error("历史快照未保存，未移动示例。");n.trash=true;n.updated=n.deleted=at}
   const updates=new Map(rows.map(n=>[n.id,n]));if(!rows.length||rows.length!==ids.length||Tr.every(n=>n.trash||updates.has(n.id)))throw Error("笔记已变化，未移动示例。");
   Tr=Tr.map(n=>updates.get(n.id)||n);je.tabs=(je.tabs||[]).filter(id=>!updates.has(id));if(updates.has(je.current)){je.current=Tr.find(n=>!n.trash).id;if(!je.tabs.includes(je.current))je.tabs.push(je.current);hE()}else{ss();Bc();Yu()}
   if(!await gn(...rows))throw Error("本机仍在等待保存，请检查存储空间。")
  },send:unified=>window.InkstoneNet.request("syncUnified",{unified}),''')
  s=one(s,'const {n,files}=await read(s,d.k,d.head)\n   const refs=assets(n)',"""const copyId=await InkDup30.recoveredId(s.cfg.Vault,d.k,d.head.rev);check(s);if(api.notes().some(n=>n.id===copyId)){d.restored=true;report('这一版本已恢复过，保留现有笔记或回收站记录。');return}
   const {n,files}=await read(s,d.k,d.head)
   const refs=assets(n)""")
  s=one(s,"check(s);n.id=crypto.randomUUID();n.title+='（恢复副本）'","check(s);if(api.notes().some(n=>n.id===copyId))fail('恢复副本已存在，未覆盖。');n.id=copyId;n.title+='（恢复副本）'")
 else:
  s=one(s,'window.InkstoneUnified.connect({exportNow27:',"""window.InkstoneUnified.connect({trashExamples30:async ids=>{const at=Date.now(),rows=rn.filter(n=>ids.includes(n.id)).map(n=>({n:{...n,trash:true,deleted:at,updated:at},mode:'trash'}));if(!rows.length||rows.length!==ids.length)throw Error('笔记已变化，未移动示例。');await t.apply({rows,folders:[]})},exportNow27:""")
  s=one(s,'let{n:Se,files:De}=await as(V,ge.k,ge.head),He=f(Se);',"""const copyId=await InkDup30.recoveredId(V.cfg.Vault,ge.k,ge.head.rev);Qn(V);if(M.notes().some(n=>n.id===copyId)){ge.restored=true;We('这一版本已恢复过，保留现有笔记或回收站记录。');return}let{n:Se,files:De}=await as(V,ge.k,ge.head),He=f(Se);""")
  s=one(s,'Qn(V),Se.id=crypto.randomUUID(),Se.title+=',"Qn(V),M.notes().some(n=>n.id===copyId)&&l('恢复副本已存在，未覆盖。'),Se.id=copyId,Se.title+=")
 s=mark+'\n'+code+'\n'+s;assert doc.count(h(old))==1
 hooks[p]=(doc[:m.start(2)]+s+doc[m.end(2):]).replace(h(old),h(s))
for p,s in hooks.items():write(p,s)
# Human-editable source files keep the same behavior; C29 provides the two protected renderer baselines.
src=r/'windows/src';write(src/'duplicate-notes30.js',code+'\nglobalThis.InkDup30=InkDup30;\nexport {InkDup30};\n')
p=src/'seed.js';s=text(p)
if "from './duplicate-notes30.js'" not in s:write(p,"import {InkDup30} from './duplicate-notes30.js'\n"+one(s,'  const meta={current:home.id','  InkDup30.seed(notes)\n  const meta={current:home.id'))
p=src/'main.js';s=text(p)
if 'trashExamples30:' not in s:
 s="import {InkDup30} from './duplicate-notes30.js'\n"+s
 assert 'normalizeNote' in s.split('function ')[0]
 s=one(s,'function enablePairedSync(){','InkDup30.reference(()=>{const {notes}=firstVault();for(const n of notes)normalizeNote(n,notes);return notes})\nfunction enablePairedSync(){')
 s=one(s,'unifiedSync=window.InkstoneUnified.connect({',"""unifiedSync=window.InkstoneUnified.connect({
   trashExamples30:async ids=>{const at=Date.now(),rows=notes.filter(n=>ids.includes(n.id)).map(n=>({n:{...n,trash:true,deleted:at,updated:at},mode:'trash'}));if(!rows.length||rows.length!==ids.length)throw Error('笔记已变化，未移动示例。');await base.apply({rows,folders:[]})},""");write(p,s)
p=r/'sync-adapters/render/unified.js';s=text(p).replace('\r\n','\n')
if 'copyId=await globalThis.InkDup30' not in s:
 s=one(s,'const {n,files}=await read(s,d.k,d.head)\n   const refs=assets(n)',"""const copyId=await globalThis.InkDup30.recoveredId(s.cfg.Vault,d.k,d.head.rev);check(s);if(api.notes().some(n=>n.id===copyId)){d.restored=true;report('这一版本已恢复过，保留现有笔记或回收站记录。');return}
   const {n,files}=await read(s,d.k,d.head)
   const refs=assets(n)""")
 s=one(s,"check(s);n.id=crypto.randomUUID();n.title+='（恢复副本）'","check(s);if(api.notes().some(n=>n.id===copyId))fail('恢复副本已存在，未覆盖。');n.id=copyId;n.title+='（恢复副本）'")
 write(p,s)
print("C30 backup/sync identities: OK")
