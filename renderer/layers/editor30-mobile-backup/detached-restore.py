#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import sys,re,base64,hashlib
home=Path(__file__).resolve().parent
root=Path(sys.argv[1]) if len(sys.argv)>1 else home.parent
a=root/'android/android-shell/app/src/main';j=a/'java/io/github/congee55/inkstone/android'
def one(s,x,y):
 assert s.count(x)==1,x[:80]
 return s.replace(x,y)
def apply(f,tag,pairs):
 s=f.read_text('utf8')
 if tag in s:return
 for first,after in pairs:s=one(s,first,after)
 assert tag in s;f.write_text(s,encoding='utf8',newline='\n')
apply(j/'MainActivity.java','RecoveryBrowser30.choose(this',[
 ('new Picker(PICK_STORAGE,id,reply,null,"portable:"+local)','new Picker(PICK_STORAGE,id,reply,null,(req.optBoolean("recovery30")?"recover30:":"portable:")+local)'),
 ('if(result.category.startsWith("portable:"))','if(result.category.startsWith("recover30:"))return RecoveryBrowser30.choose(this,result.category.substring(10),picked,flags);\n                if(result.category.startsWith("portable:"))')])
apply(j/'MobileArchiveWorker.java','RecoveryBrowser30.act(ctx',[
 ('if(mode!=null&&mode.matches("(?:preview|export):[0-9]{1,3}"))','if(mode!=null&&mode.startsWith("browse"))return RecoveryBrowser30.act(ctx,l,mode);if(mode!=null&&mode.matches("(?:preview|export):[0-9]{1,3}(?::[0-9a-f]{64})?"))'),
 ('int index=Integer.parseInt(mode.substring(8));JSONObject row;', 'String[] sel=mode.substring(8).split(":");int index=Integer.parseInt(sel[0]);JSONObject row;'),
 ('row=rows.getJSONObject(index);generation=', 'row=rows.getJSONObject(index);if(sel.length==2&&!sel[1].equals(row.optString("sha")))throw new IOException("恢复点已改变，请重新选择");generation='),
 ('JSONArray dates=new JSONArray();for(int i=0;i<receipts.length();i++)dates.put(receipts.getJSONObject(i).getString("date"));','JSONArray dates=new JSONArray(),ids=new JSONArray();for(int i=0;i<receipts.length();i++){JSONObject r=receipts.getJSONObject(i);dates.put(r.optString("instant",r.getString("date")));ids.put(r.optString("manifest30",r.optString("sha")));}'),
 ('new JSONObject().put("dates",dates)','new JSONObject().put("dates",dates).put("ids30",ids)')])
apply(j/'LocalArchiveSchedule30.java','sel30',[
 ('int i=Integer.parseInt(mode.substring(export?7:8));','String[] sel30=mode.substring(export?7:8).split(":");int i=Integer.parseInt(sel30[0]);'),
 ('getJSONObject(i);if(!row.has("manifest30"))','getJSONObject(i);if(sel30.length==2&&!sel30[1].equals(row.optString("manifest30",row.optString("sha"))))throw new IOException("恢复点已改变，请重新选择");if(!row.has("manifest30"))'),
 ('ok(prev.equals(m.getString("vault_hash")),"backup verification");','ok(prev.equals(m.getString("vault_hash")),"backup verification");JSONArray old=m.getJSONArray("entries");for(int z=0;z<old.length();z++){JSONObject e=old.getJSONObject(z);IncrementalArchive30.ok(fs.size(IncrementalArchive30.DB,e.getString("sha256"))==e.getLong("bytes"),"missing original");}')])
apply(j/'IncrementalArchive30.java','vault==null?',[
 ('&&vault.equals(m.getString("vaultId"))','&&(vault==null?m.getString("vaultId").matches("[a-z0-9][a-z0-9_-]{0,79}"):vault.equals(m.getString("vaultId")))')])
f=a/'assets/index.html';s=f.read_text('utf8')
def h(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
def remap(s,needle,ed):
 ms=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if needle in m[1]];assert len(ms)==1,needle
 m=ms[0];new=ed(m[1]);return one(s[:m.start(1)]+new+s[m.end(1):],h(m[1]),h(new))
if 'const coldVerifiedDummy30' not in s and 'const coldSummary=' not in s and "coldSummary=el('summary','从已有备份目录恢复')" not in s:
 def ui(x):
  x=one(x,"refreshLocalBackup=()=>act('status');",(home/'browser-restore30.js').read_text('utf8')+"\n refreshLocalBackup=()=>act('status');")
  x=one(x,"new Option(r.dates[i],String(i))","new Option(r.dates[i].includes('T')?new Date(r.dates[i]).toLocaleString():r.dates[i],String(i)+(r.ids30?.[i]?':'+r.ids30[i]:''))")
  return x
 s=remap(s,"refreshLocalBackup=()=>act('status');",ui)
 s=remap(s,'/* archiveLong30 */',lambda x:one(x,'/^(preview|export):/','/^(preview|export|browsePreview30|browseExport30):/'))
 for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S):assert s.count(h(m[1]))==1
 f.write_text(s,encoding='utf8',newline='\n')

