// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.*;import android.net.Uri;import android.provider.DocumentsContract;import java.io.*;import java.time.*;import java.util.*;import org.json.*;
/** Standalone recovery after reinstall: rely on user-granted tree and content hashes, never old private receipts. */
final class RecoveryBrowser30{
 static final String TABLE="inkstone-independent-recovery30";
 static JSONObject choose(Context c,String l,Uri tree,int flags)throws Exception {
  MobileArchiveWorker.id(l);if(tree==null||!ArchiveSaf30.PROVIDER.equals(tree.getAuthority())||!DocumentsContract.isTreeUri(tree)||(flags&Intent.FLAG_GRANT_READ_URI_PERMISSION)==0)throw new IOException("请选择允许读取的本机备份目录。");
  String id=DocumentsContract.getTreeDocumentId(tree);Uri root=DocumentsContract.buildDocumentUriUsingTree(tree,id);
  if(!id.matches(".*(?:/|:)Inkstone-Backups-[a-f0-9-]{36}"))throw new IOException("请选择 Inkstone-Backups- 开头的子目录，而不是它的上级目录。");
  ArchiveSaf30 fs=new ArchiveSaf30(c,root,false);JSONObject page=page(fs,0);if(page.getInt("total")==0)throw new IOException("此目录没有完整增量清单；旧 ZIP 请从本机导入。");
  c.getContentResolver().takePersistableUriPermission(tree,Intent.FLAG_GRANT_READ_URI_PERMISSION);
  if(!c.getSharedPreferences(TABLE,0).edit().putString(l,root.toString()).commit())throw new IOException("未能保存此恢复目录。");
  return page;
 }
 static JSONObject page(ArchiveSaf30 fs,int offset)throws Exception{
  ArrayList<ArchiveSaf30.Entry> entries=new ArrayList<>();for(ArchiveSaf30.Entry e:fs.files.get(IncrementalArchive30.SETS).values())if(e.name.matches("[a-f0-9]{64}\\.json")&&e.bytes>0&&e.bytes<=IncrementalArchive30.MAX_MAN)entries.add(e);
  entries.sort(Comparator.comparingLong((ArchiveSaf30.Entry e)->e.modified).reversed().thenComparing(e->e.name));if(offset<0||offset>entries.size())throw new IOException("页码无效");
  JSONArray rows=new JSONArray();for(int i=offset;i<Math.min(entries.size(),offset+40);i++){ArchiveSaf30.Entry e=entries.get(i);rows.put(new JSONObject().put("id",e.name.substring(0,64)).put("modified",e.modified));}
  return new JSONObject().put("items",rows).put("total",entries.size()).put("offset",offset);
 }
 static JSONObject act(Context c,String l,String mode)throws Exception{
  MobileArchiveWorker.id(l);String path=c.getSharedPreferences(TABLE,0).getString(l,"");if(path.isEmpty())throw new IOException("请先通过系统选择已有的增量备份目录。");
  synchronized(MobileArchiveWorker.RUN){
   ArchiveSaf30 fs=new ArchiveSaf30(c,Uri.parse(path),false);String[] parts=mode.split(":",2);if(parts.length!=2)throw new IOException("恢复请求无效");
   if(parts[0].equals("browsePage30"))return page(fs,Integer.parseInt(parts[1]));if(!parts[0].equals("browsePreview30"))throw new IOException("请通过系统另存为选择新的输出文件。");
   String key=parts[1];if(!IncrementalArchive30.sha(key))throw new IOException("恢复点无效");
   JSONObject m=IncrementalArchive30.readManifest(fs,null,key);String original=m.getString("vaultId");MobileArchiveWorker.id(original);
   ArchiveSaf30.Entry ent=fs.files.get(IncrementalArchive30.SETS).get(key+".json");String date=Instant.ofEpochMilli(Math.max(0,ent.modified)).toString();
   return IncrementalArchive30.restore(fs,original,key,date,null);
  }
 }
}
