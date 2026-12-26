// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.*;import android.database.Cursor;import android.net.Uri;import android.provider.DocumentsContract;import android.provider.DocumentsContract.Document;import java.io.*;import java.util.*;
/** Access only two private directories below the user-selected, app-created external-storage SAF generation. */
final class ArchiveSaf30 implements IncrementalArchive30.Store{
 final ContentResolver r;final Uri root;final SharedPreferences hints;
 static final String PROVIDER="com.android.externalstorage.documents";
 static final String[] F={Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME,Document.COLUMN_SIZE,Document.COLUMN_LAST_MODIFIED,Document.COLUMN_MIME_TYPE};
 static class Entry {Uri uri;String name,mime;long bytes,modified;}
 final Map<String,Uri> dirs=new HashMap<>();final Map<String,Map<String,Entry>> files=new HashMap<>();
 ArchiveSaf30(Context c,Uri root,boolean create)throws Exception{
  this.r=c.getContentResolver();this.root=root;String rid=DocumentsContract.getDocumentId(root);
  IncrementalArchive30.ok(PROVIDER.equals(root.getAuthority())&&"content".equals(root.getScheme())&&rid.matches(".*(?:/|:)Inkstone-Backups-[a-f0-9-]{36}"),"scope");
  this.hints=c.getSharedPreferences("ink-verified-backup30-"+IncrementalArchive30.digest(root.toString().getBytes("UTF-8")),0);
  Map<String,Entry> listing=list(root);for(String area:new String[]{IncrementalArchive30.DB,IncrementalArchive30.SETS}){
   Entry x=listing.get(area);Uri dir;if(x!=null){IncrementalArchive30.ok(Document.MIME_TYPE_DIR.equals(x.mime),"scope");dir=x.uri;}else{if(!create)throw new IOException("missing manifest");dir=newDoc(root,Document.MIME_TYPE_DIR,area);}
   dirs.put(area,dir);files.put(area,list(dir));
  }
 }
 static String id(Uri u){return DocumentsContract.getDocumentId(u);}
 static String child(Uri p,String name){return id(p)+(id(p).endsWith(":")?"":"/")+name;}
 static void match(Uri p,Uri c,String name)throws IOException{IncrementalArchive30.ok(c!=null&&Objects.equals(c.getAuthority(),p.getAuthority())&&child(p,name).equals(id(c)),"provider rename");}
 Uri newDoc(Uri parent,String type,String name)throws Exception{Uri out=DocumentsContract.createDocument(r,parent,type,name);match(parent,out,name);return out;}
 Map<String,Entry> list(Uri parent)throws Exception{
  Map<String,Entry> m=new HashMap<>();Uri q=DocumentsContract.buildChildDocumentsUriUsingTree(parent,id(parent));
  try(Cursor c=r.query(q,F,null,null,null)){if(c==null)throw new IOException("directory authorization");while(c.moveToNext()){
   String name=c.getString(1);if(name==null||name.contains("/")||name.contains("\\")||name.equals(".")||name.equals(".."))throw new IOException("scope");
   Entry e=new Entry();e.name=name;e.uri=DocumentsContract.buildDocumentUriUsingTree(parent,c.getString(0));match(parent,e.uri,name);
   e.bytes=c.isNull(2)?-2:c.getLong(2);e.modified=c.isNull(3)?0:c.getLong(3);e.mime=c.getString(4);if(m.put(name,e)!=null||m.size()>250000)throw new IOException("scope");
  }}return m;
 }
 public long size(String area,String key)throws Exception{
  Entry e=files.get(area).get(key);if(e==null)return -1;IncrementalArchive30.ok(!Document.MIME_TYPE_DIR.equals(e.mime)&&e.bytes>=0,"provider length");
  if(IncrementalArchive30.DB.equals(area)){
   String stamp=e.modified+":"+e.bytes;if(e.modified<=0||!stamp.equals(hints.getString(key,""))){
    try(InputStream in=open(area,key)){IncrementalArchive30.ok(key.equals(IncrementalArchive30.verify(in,e.bytes,null)),"provider readback");}
    if(e.modified>0)hints.edit().putString(key,stamp).apply();
   }
  }return e.bytes;
 }
 public InputStream open(String area,String key)throws Exception{Entry e=files.get(area).get(key);if(e==null)throw new IOException("missing original");InputStream in=r.openInputStream(e.uri);if(in==null)throw new IOException("missing original");return in;}
 public void putFresh(String area,String key,File f,String sha)throws Exception{
  Map<String,Entry> bucket=files.get(area);if(bucket.containsKey(key))throw new IOException("duplicate object");
  Uri uri=write(dirs.get(area),key,f,sha);Entry e=new Entry();e.uri=uri;e.bytes=f.length();e.mime="application/octet-stream";e.name=key;
  try(Cursor cur=r.query(uri,F,null,null,null)){if(cur==null||!cur.moveToFirst()||cur.isNull(2)||cur.getLong(2)!=f.length())throw new IOException("provider readback");e.modified=cur.isNull(3)?0:cur.getLong(3);}
  bucket.put(key,e);if(IncrementalArchive30.DB.equals(area)&&e.modified>0)hints.edit().putString(key,e.modified+":"+e.bytes).apply();
 }
 Uri write(Uri parent,String name,File f,String sha)throws Exception{
  String pending="Inkstone-Pending-"+UUID.randomUUID()+".part";Uri doc=newDoc(parent,"application/octet-stream",pending);
  try(InputStream src=new FileInputStream(f);OutputStream dst=r.openOutputStream(doc,"w")){
   IncrementalArchive30.ok(dst!=null&&sha.equals(IncrementalArchive30.verify(src,f.length(),dst)),"partial");dst.flush();}
  try(InputStream reread=r.openInputStream(doc)){IncrementalArchive30.ok(reread!=null&&sha.equals(IncrementalArchive30.verify(reread,f.length(),null)),"provider readback");}
  // App owns this generation. Never replace or delete an existing named document.
  Uri renamed=DocumentsContract.renameDocument(r,doc,name);match(parent,renamed,name);
  try(InputStream committed=r.openInputStream(renamed)){IncrementalArchive30.ok(committed!=null&&sha.equals(IncrementalArchive30.verify(committed,f.length(),null)),"published readback");}return renamed;
 }
}
