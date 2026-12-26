/* SPDX-License-Identifier: GPL-3.0-only */
package io.github.congee55.inkstone.android;
import android.content.*;import android.database.Cursor;import android.net.Uri;
import android.os.SystemClock;import android.provider.DocumentsContract;import android.provider.DocumentsContract.Document;
import android.util.Base64;import org.json.JSONObject;
import java.io.*;import java.security.*;import java.util.*;import java.util.zip.*;
/** One-shot SAF exchange. No persistent grants, no writes to any existing file, no recursive deletion. */
final class MarkdownSaf31 {
 static final int LIMIT=12*1024*1024, FILES=1024;
 static void ck(boolean ok,String msg)throws IOException{if(!ok)throw new ChosenRecovery30.Friendly(msg);}
 static void alive(long until)throws IOException{ck(SystemClock.elapsedRealtime()<until,"目录操作已超时，请检查导出目录后重试。");}
 static boolean safe(String s){
  return s!=null && !s.isEmpty()&&s.length()<=180&&!s.matches("(?s).*[\\p{Cntrl}/\\\\:*?\"<>|].*")&&!s.startsWith(".")&&!s.endsWith(".")&&!s.endsWith(" ")&&
   !Arrays.asList("__proto__","prototype","constructor").contains(s.toLowerCase(Locale.ROOT));
 }
 static Uri doc(Uri p,String id){return DocumentsContract.buildDocumentUriUsingTree(p,id);}
 static Uri fresh(ContentResolver r,Uri p,String name,String type)throws Exception{
  Uri q=DocumentsContract.createDocument(r,p,type,name);ArchiveSaf30.match(p,q,name);return q;
 }
 static Map<String,Uri> children(ContentResolver r,Uri p,long until)throws Exception{
  Map<String,Uri> z=new LinkedHashMap<>();Set<String> folded=new HashSet<>();
  try(Cursor c=r.query(DocumentsContract.buildChildDocumentsUriUsingTree(p,ArchiveSaf30.id(p)),new String[]{Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME,Document.COLUMN_MIME_TYPE},null,null,null)){
   ck(c!=null,"无法读取所选目录。");
   while(c.moveToNext()){alive(until);String name=c.getString(1);ck(safe(name)&&folded.add(name.toLowerCase(Locale.ROOT))&&z.size()<FILES+1,"目录项目过多、重名或文件名不受支持。");Uri u=doc(p,c.getString(0));ArchiveSaf30.match(p,u,name);
    z.put(name+(Document.MIME_TYPE_DIR.equals(c.getString(2))?"/":""),u);}
  }return z;
 }
 static byte[] read(InputStream in,int budget,long until)throws Exception{
  byte[] buf=new byte[32768];ByteArrayOutputStream o=new ByteArrayOutputStream();
  int n;while((n=in.read(buf))!=-1){alive(until);ck(n>0&&n<=budget-o.size(),"Markdown 目录交换限 12 MiB。");o.write(buf,0,n);}return o.toByteArray();
 }
 static boolean filePath(String n){String[] a=n.split("/",-1);
  return a.length==1&&safe(n)&&n.toLowerCase(Locale.ROOT).endsWith(".md")||a.length==2&&"assets".equals(a[0])&&safe(a[1]);}
 static LinkedHashMap<String,byte[]> decode(byte[] bytes,long until)throws Exception{
  ck(bytes!=null&&bytes.length>0&&bytes.length<=LIMIT,"Markdown 目录交换限 12 MiB。");int total=0,md=0;
  LinkedHashMap<String,byte[]> out=new LinkedHashMap<>();Set<String> folded=new HashSet<>();
  try(ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(bytes))){
   ZipEntry e; while((e=zip.getNextEntry())!=null){alive(until);String k=e.getName();ck(!e.isDirectory()&&filePath(k)&&folded.add(k.toLowerCase(Locale.ROOT))&&out.size()<FILES,"不是受支持的 Markdown 交换目录，或包含重复文件名。");
    byte[] b=read(zip,LIMIT-total,until);total+=b.length;out.put(k,b);if(!k.contains("/"))md++;zip.closeEntry();}
  } ck(md>0,"目录中没有可交换的 Markdown 笔记。");return out;
 }
 static Map<String,Uri> files(ContentResolver r,Uri p,long until)throws Exception{
  Map<String,Uri> m=new LinkedHashMap<>();for(Map.Entry<String,Uri> x:children(r,p,until).entrySet()){
   String k=x.getKey();if("assets/".equals(k)){for(Map.Entry<String,Uri> a:children(r,x.getValue(),until).entrySet()){ck(filePath(k+a.getKey())&&m.size()<FILES,"assets 目录结构不受支持。");m.put(k+a.getKey(),a.getValue());}}
   else{ck(filePath(k)&&m.size()<FILES,"请选择只含 Markdown 笔记及 assets 的交换目录。");m.put(k,x.getValue());}
  }return m;
 }
 static JSONObject run(Context c,Uri tree,int flags,byte[] archive,long until)throws Exception{
  alive(until);boolean writing=archive!=null;int needed=Intent.FLAG_GRANT_READ_URI_PERMISSION|(writing?Intent.FLAG_GRANT_WRITE_URI_PERMISSION:0);
  ck(tree!=null&&"content".equals(tree.getScheme())&&ArchiveSaf30.PROVIDER.equals(tree.getAuthority())&&DocumentsContract.isTreeUri(tree)&&(flags&needed)==needed,"请选择本机存储中允许访问的专用文件夹。");
  ContentResolver r=c.getContentResolver();Uri root=doc(tree,DocumentsContract.getTreeDocumentId(tree));
  if(!writing){Map<String,Uri> listing=files(r,root,until);ck(listing.keySet().stream().anyMatch(k->!k.contains("/")),"所选目录未包含 Markdown 笔记。");
   int remaining=LIMIT;ByteArrayOutputStream dst=new ByteArrayOutputStream();try(ZipOutputStream out=new ZipOutputStream(dst)){
    for(Map.Entry<String,Uri> x:listing.entrySet()){try(InputStream in=r.openInputStream(x.getValue())){ck(in!=null,"无法读取所选文件。");byte[] b=read(in,remaining,until);remaining-=b.length;out.putNextEntry(new ZipEntry(x.getKey()));out.write(b);out.closeEntry();}}
   }ck(dst.size()<=LIMIT,"Markdown 交换 ZIP 超过 12 MiB。");return new JSONObject().put("zip",Base64.encodeToString(dst.toByteArray(),Base64.NO_WRAP));
  }
  LinkedHashMap<String,byte[]> entries=decode(archive,until);ck(children(r,root,until).isEmpty(),"请选择一个新的空文件夹。未改动现有文件。");
  String uid=UUID.randomUUID().toString(),pending="Inkstone-Pending-"+uid,done="Inkstone-Markdown-"+uid;Uri stage=fresh(r,root,pending,Document.MIME_TYPE_DIR);boolean published=false;
  try{Uri assets=null;for(Map.Entry<String,byte[]> x:entries.entrySet()){alive(until);String k=x.getKey();boolean asset=k.contains("/");
    if(asset&&assets==null)assets=fresh(r,stage,"assets",Document.MIME_TYPE_DIR);
    Uri u=fresh(r,asset?assets:stage,asset?k.substring(7):k,asset?"application/octet-stream":"text/markdown");
    try(OutputStream o=r.openOutputStream(u,"w")){ck(o!=null,"不能创建新文件。");o.write(x.getValue());o.flush();}
   }
   verify(r,stage,entries,until);alive(until);Map<String,Uri> roots=children(r,root,until);ck(roots.size()==1&&roots.containsKey(pending+"/"),"目标目录已变化。");
   Uri committed=DocumentsContract.renameDocument(r,stage,done);ArchiveSaf30.match(root,committed,done);published=true;
   verify(r,committed,entries,until);return new JSONObject().put("folder",done).put("count",entries.size()).put("verified",true);
  }catch(Exception e){throw new ChosenRecovery30.Friendly(published?"最终目录未通过校验，请先检查 "+done+"，不要将其作为完整导出。":"导出未完成。所选文件夹下的 "+pending+" 为未完成副本；未覆盖原文件。");}
 }
 static void verify(ContentResolver r,Uri root,Map<String,byte[]> expected,long until)throws Exception{
  Map<String,Uri> actual=files(r,root,until);ck(expected.keySet().equals(actual.keySet()),"导出项目不完整。");
  for(Map.Entry<String,byte[]> e:expected.entrySet())try(InputStream in=r.openInputStream(actual.get(e.getKey()))){ck(in!=null&&Arrays.equals(e.getValue(),read(in,e.getValue().length,until)),"导出文件校验失败。");}
 }
}
