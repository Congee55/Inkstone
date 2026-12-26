#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
from pathlib import Path
import sys,re,base64,hashlib
home=Path(__file__).resolve().parent
root=Path(sys.argv[1]) if len(sys.argv)>1 else home.parent
a=root/'android/android-shell/app/src/main';j=a/'java/io/github/congee55/inkstone/android'
def one(s,x,y):
 assert s.count(x)==1,x[:100]
 return s.replace(x,y)
def edit(f,tag,fn):
 s=f.read_text('utf8')
 if tag in s:return
 z=fn(s);assert tag in z;f.write_text(z,encoding='utf8',newline='\n')
def main(s):
 s=one(s,'(req.optBoolean("recovery30")?"recover30:":"portable:")+local),new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(MobileStorage.GRANTS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)', '(req.optBoolean("recovery30")?"recover30:":"portable:")+local),new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags((req.optBoolean("recovery30")?Intent.FLAG_GRANT_READ_URI_PERMISSION:MobileStorage.GRANTS) | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)')
 s=one(s,'submit(id,reply,()->MobileArchiveWorker.action(this,local,mode));break;','''if(mode.startsWith("browseExport30:")){
                  String hash=mode.substring("browseExport30:".length());
                  if(!local.matches("[a-z0-9][a-z0-9_-]{0,79}")||!IncrementalArchive30.sha(hash)){respond(reply,id,false,"无效的恢复点。");break;}
                  Intent pick30=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/zip")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                    .putExtra(Intent.EXTRA_TITLE,"Inkstone-Recovery-"+hash.substring(0,10)+".zip")
                    .putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI,android.provider.DocumentsContract.buildDocumentUri(ArchiveSaf30.PROVIDER,"primary:Download"));
                  launch(new Picker(PICK_EXPORT,id,reply,null,"coldzip30:"+local+":"+hash),pick30);break;
                }
                submit(id,reply,()->MobileArchiveWorker.action(this,local,mode));break;''')
 s=one(s,'Uri uri = data == null ? null : data.getData();\n        int expectedGrant','''Uri uri = data == null ? null : data.getData();
        if(result.code==PICK_EXPORT&&result.category.startsWith("coldzip30:")){
            if(uri==null||!canRead(uri)||!hasGrant(uri,Intent.FLAG_GRANT_WRITE_URI_PERMISSION)){respond(result.reply,result.id,false,"请选择允许读回校验的新文件。");return;}
            String[] bound30=result.category.split(":",-1);if(bound30.length!=3){respond(result.reply,result.id,false,"恢复请求不完整。");return;}
            submit(result.id,result.reply,()->ChosenRecovery30.export(this,bound30[1],bound30[2],uri));return;
        }
        int expectedGrant''')
 s=one(s,'catch (TooLarge e) { runOnUiThread', 'catch (ChosenRecovery30.Friendly e) { runOnUiThread(() -> respond(reply,id,false,e.getMessage())); }\n                catch (TooLarge e) { runOnUiThread')
 return s
edit(j/'MainActivity.java','"coldzip30:"+local+":"+hash',main)
def reader(s):
 s=one(s,'(flags&MobileStorage.GRANTS)!=MobileStorage.GRANTS','(flags&Intent.FLAG_GRANT_READ_URI_PERMISSION)==0')
 s=one(s,'请选择自己可读写的本机备份目录。','请选择允许读取的本机备份目录。')
 s=one(s,'takePersistableUriPermission(tree,MobileStorage.GRANTS)','takePersistableUriPermission(tree,Intent.FLAG_GRANT_READ_URI_PERMISSION)')
 start=s.index('boolean export=parts[0].equals("browseExport30");');end=s.index('String key=parts[1]',start)
 s=s[:start]+'''if(!parts[0].equals("browsePreview30"))throw new IOException("请通过系统另存为选择新的输出文件。");
   '''+s[end:]
 start=s.index('   File tmp=export?');end=s.index('\n  }\n }\n}',start)
 s=s[:start]+'''   return IncrementalArchive30.restore(fs,original,key,date,null);'''+s[end:]
 return s
edit(j/'RecoveryBrowser30.java','请通过系统另存为',reader)
def fix(s):
 s=one(s,'static boolean proof(JSONObject source)', 'static boolean sameHeads(String accepted,String scanned){return IncrementalArchive30.sha(accepted)&&IncrementalArchive30.sha(scanned)&&accepted.equals(scanned);}\n static boolean proof(JSONObject source)')
 s=one(s,'check(Arrays.asList("Op","Local","Vault","Confirm").contains(it.next()));','{String name=it.next();check(Arrays.asList("Op","Local","Vault","Confirm").contains(name)||(op.equals("backup-plan30-ready")&&name.equals("ExpectedBackupHeads30")));}')
 s=one(s,'if(op.equals("backup-plan30-ready")){check(proof(p.getJSONObject("source")));','if(op.equals("backup-plan30-ready")){check(proof(p.getJSONObject("source"))&&sameHeads(q.optString("ExpectedBackupHeads30"),scannedHeads));')
 s=one(s,'policy(q.getJSONObject("BackupPlan30"));if(proof(q))q.put("ExpectedBackupHeads30",scannedHeads);', 'policy(q.getJSONObject("BackupPlan30"));check(proof(q)&&sameHeads(q.optString("ExpectedBackupHeads30"),scannedHeads)); // Never replace the renderer-completed reconcile fence with a later scan.')
 s=one(s,'try{check(proof(q));JSONObject source=', 'try{check(proof(q)&&sameHeads(q.optString("ExpectedBackupHeads30"),scannedHeads));JSONObject source=')
 return s
edit(j/'RemotePlanWorker30.java','static boolean sameHeads(',fix)
f=a/'assets/index.html';s=f.read_text('utf8')
def h(x):return "'sha256-"+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()+"'"
def texts(s):
 s=one(s,'只会另存 ZIP，不会改动当前笔记。','备份目录只读；导出时可另选「下载」等位置，不改当前笔记。')
 s=one(s,"coldMsg.textContent='已另存到该备份目录：'+res.fileName", "coldMsg.textContent='已校验并另存到所选位置：'+res.fileName")
 return s
if '备份目录只读；导出时可另选' not in s:
 arr=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if "coldSummary=el('summary','从已有备份目录恢复')" in m[1]];assert len(arr)==1
 m=arr[0];z=texts(m[1]);s=one(s[:m.start(1)]+z+s[m.end(1):],h(m[1]),h(z))
 for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S):assert s.count(h(m[1]))==1
 f.write_text(s,encoding='utf8',newline='\n')

