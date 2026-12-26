// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.*;import android.net.Uri;import android.os.*;import android.provider.DocumentsContract;import android.system.*;import java.io.*;import java.util.*;import org.json.*;
/** Read-only source. The ZIP is first fully verified in app-private scratch, then written to one explicitly chosen NEW local document. */
final class ChosenRecovery30 {
 static final String DOWNLOADS="com.android.providers.downloads.documents";
 static final class Friendly extends IOException{Friendly(String s){super(s);}}
 static void ok(boolean b,String s)throws IOException{if(!b)throw new Friendly(s);}
 static boolean insideId(String root,String doc){return doc.equals(root)||doc.startsWith(root+"/");}
 static boolean localFile(String authority){return ArchiveSaf30.PROVIDER.equals(authority)||DOWNLOADS.equals(authority);}
 static boolean allowedPath(String source,String path){
  if(path==null||!path.startsWith("/")||path.contains(" (deleted)")||path.indexOf('\0')>=0)return false;
  String folder=source.substring(Math.max(source.lastIndexOf('/'),source.lastIndexOf(':'))+1);
  if(!folder.matches("Inkstone-Backups-[a-f0-9-]{36}"))return false;
  for(String part:path.split("/"))if(part.equalsIgnoreCase(folder)||part.equals(".."))return false;
  return true;
 }
 static JSONObject export(Context c,String l,String hash,Uri dest)throws Exception{
  MobileArchiveWorker.id(l);ok(IncrementalArchive30.sha(hash),"恢复点无效");String selected=c.getSharedPreferences(RecoveryBrowser30.TABLE,0).getString(l,"");
  ok(!selected.isEmpty()&&dest!=null&&"content".equals(dest.getScheme())&&localFile(dest.getAuthority())&&DocumentsContract.isDocumentUri(c,dest),"请选择本机存储中的一个新 ZIP，不支持云盘或虚拟文件。");
  Uri src=Uri.parse(selected);String srcId=DocumentsContract.getDocumentId(src);
  if(ArchiveSaf30.PROVIDER.equals(dest.getAuthority()))ok(!insideId(srcId,DocumentsContract.getDocumentId(dest)),"请选择备份目录外的位置。");
  synchronized(MobileArchiveWorker.RUN){ArchiveSaf30 fs=new ArchiveSaf30(c,src,false);
   JSONObject m=IncrementalArchive30.readManifest(fs,null,hash);String original=m.getString("vaultId");MobileArchiveWorker.id(original);
   ArchiveSaf30.Entry row=fs.files.get(IncrementalArchive30.SETS).get(hash+".json");
   File tmp=File.createTempFile("ink-export-detached30-",".zip",c.getCacheDir());
   try{
    JSONObject facts=IncrementalArchive30.restore(fs,original,hash,java.time.Instant.ofEpochMilli(Math.max(0,row.modified)).toString(),tmp);
    String expected;try(InputStream t=new FileInputStream(tmp)){expected=IncrementalArchive30.verify(t,tmp.length(),null);}
    if(!selected.equals(c.getSharedPreferences(RecoveryBrowser30.TABLE,0).getString(l,"")))throw new IOException("备份来源已改变，请重新选择。");
    ContentResolver cr=c.getContentResolver();
    // "rw", not "w"/"rwt": check the descriptor without truncating any pre-existing contents.
    try(ParcelFileDescriptor pfd=cr.openFileDescriptor(dest,"rw")){
     ok(pfd!=null,"无法打开输出文件");FileDescriptor fd=pfd.getFileDescriptor();StructStat stat=Os.fstat(fd);
     ok(OsConstants.S_ISREG(stat.st_mode)&&stat.st_size==0&&stat.st_nlink==1,"为保护现有内容，请选择一个新的空 ZIP 文件。");
     String actual=Os.readlink("/proc/self/fd/"+pfd.getFd());ok(allowedPath(srcId,actual),"请选择备份目录外的本机文件。");
     // Use the same descriptor that was checked above. No re-open between scope check and writing.
     try(InputStream in=new FileInputStream(tmp);ParcelFileDescriptor clone=ParcelFileDescriptor.dup(fd);OutputStream out=new ParcelFileDescriptor.AutoCloseOutputStream(clone)){
      ok(expected.equals(IncrementalArchive30.verify(in,tmp.length(),out)),"恢复副本写入未完成");out.flush();Os.fsync(fd);
      // Verify exactly the same regular, initially empty descriptor before allowing it to close.
      // dup shares the seek pointer with fd; after all writes and fsync, rewind and read the original destination.
      ok(Os.lseek(fd,0,OsConstants.SEEK_SET)==0,"输出文件不可回读。");
      try(InputStream same=new ParcelFileDescriptor.AutoCloseInputStream(ParcelFileDescriptor.dup(fd))){ok(expected.equals(IncrementalArchive30.verify(same,tmp.length(),null)),"同一文件描述符回读校验失败。");}
     }catch(Exception failure){
      // This descriptor was a confirmed empty user-selected file. Do not leave an apparently usable partial ZIP on handled I/O errors.
      try{Os.ftruncate(fd,0);Os.fsync(fd);}catch(Exception ignored){}throw failure;
     }
    }
    try(ParcelFileDescriptor rd=cr.openFileDescriptor(dest,"r")){ok(rd!=null,"未能读回输出副本");StructStat now=Os.fstat(rd.getFileDescriptor());
     // Android providers may reopen through a FUSE/mounted alias with different synthetic device/inode/size metadata.
     // No write occurs through this read-only handle. Verify its path/type, then require exact expected bytes, length and EOF.
     ok(OsConstants.S_ISREG(now.st_mode)&&allowedPath(srcId,Os.readlink("/proc/self/fd/"+rd.getFd())),"输出文件与所选本机位置不一致。");
     try(InputStream in=new ParcelFileDescriptor.AutoCloseInputStream(ParcelFileDescriptor.dup(rd.getFileDescriptor()))){ok(expected.equals(IncrementalArchive30.verify(in,tmp.length(),null)),"导出的 ZIP 回读校验失败。");}
    }
    String displayed="所选 ZIP";try(android.database.Cursor cur=cr.query(dest,new String[]{android.provider.OpenableColumns.DISPLAY_NAME},null,null,null)){
     if(cur!=null&&cur.moveToFirst()&&!cur.isNull(0)){String n=cur.getString(0);if(n.length()<=140&&!n.contains("/")&&!n.contains("\\")&&!n.matches(".*[\\p{Cntrl}].*"))displayed=n;}}
    return facts.put("fileName",displayed).put("verifiedOutput",true);
   }finally{tmp.delete();}
  }
 }
}
