// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import java.io.*;import java.nio.charset.StandardCharsets;import java.security.MessageDigest;import java.util.*;import java.util.zip.*;import org.json.*;
/** Append-only independent backup; authoritative source is saved IndexedDB, never editor drafts. */
final class IncrementalArchive30 {
 static final String DB="backup_objects",SETS="snapshots",KIND="inkstone-local-objects-v1";
 static final int MAX_MAN=32<<20,MAX_ENTRIES=100000;
 interface Store{
  long size(String area,String key)throws Exception; // -1 only for confirmed absence
  InputStream open(String area,String key)throws Exception;
  void putFresh(String area,String key,File file,String verifiedSha)throws Exception;
 }
 interface Guard{void check()throws Exception;}
 static final class Built{String state,manifest;int added,notes,originals;long bytes;byte[] manifestBytes,metaObject;String metaHash;}
 static String digest(byte[] b)throws Exception{return VerifiedMobileArchive.hex(VerifiedMobileArchive.hash().digest(b));}
 static void ok(boolean x,String why)throws IOException{if(!x)throw new IOException(why);}
 static boolean sha(String x){return x!=null&&x.matches("[a-f0-9]{64}");}
 static int kind(String p)throws IOException{if("meta.json".equals(p))return 0;if(p.matches("notes/[a-z0-9][a-z0-9_-]{0,79}\\.json"))return 1;if(p.matches("attachments/[a-f0-9]{64}\\.[a-z0-9]{2,6}"))return 2;throw new IOException("entry");}
 static long limit(int kind){return kind==0?8L<<20:kind==1?128L<<20:64L<<20;}
 static void feed(MessageDigest h,String x){h.update(x.getBytes(StandardCharsets.UTF_8));h.update((byte)0);}
 static String verify(InputStream in,long n,OutputStream out)throws Exception{MessageDigest h=VerifiedMobileArchive.hash();byte[] b=new byte[65536];long seen=0;for(int i;(i=in.read(b))!=-1;){ok((seen+=i)<=n,"provider length");h.update(b,0,i);if(out!=null)out.write(b,0,i);}ok(seen==n,"short read");return VerifiedMobileArchive.hex(h.digest());}
 static Built build(VerifiedMobileArchive.Source source,String vault,File cache,Store store,Guard guard)throws Exception{
  guard.check();JSONObject head=source.read(VerifiedMobileArchive.op("open").put("local",vault));ok(head.getInt("notes")>0,"empty");
  Built out=new Built();TreeMap<String,JSONObject> entries=new TreeMap<>();String semantic=null;
  while(true){guard.check();JSONObject e=source.read(VerifiedMobileArchive.op("next"));if(e.optBoolean("done"))break;
   String path=e.getString("path"),sum=e.getString("sha256");int k=kind(path);long n=e.getLong("size");
   ok(!entries.containsKey(path)&&entries.size()<MAX_ENTRIES&&sha(sum)&&n>=0&&n<=limit(k)&&(out.bytes+=n)<=8L<<30,"limit");
   if(k==0){semantic=e.getString("semantic");ok(sha(semantic),"archive-meta");}
   if(k==1)out.notes++;if(k==2){out.originals++;ok(path.startsWith("attachments/"+sum+"."),"original content mismatch");}
   long prior=store.size(DB,sum);if(prior!=-1){ok(prior==n,"provider readback");}
   else{
    File t=File.createTempFile("ink-obj30-",".tmp",cache);try{
     MessageDigest h=VerifiedMobileArchive.hash();try(FileOutputStream f=new FileOutputStream(t)){
      for(long off=0;off<n;){guard.check();byte[] b=android.util.Base64.decode(source.read(VerifiedMobileArchive.op("chunk").put("offset",off).put("path",path)).getString("b"),android.util.Base64.NO_WRAP);
       ok(b.length==Math.min(n-off,192L<<10),"short read");f.write(b);h.update(b);off+=b.length;}f.getFD().sync();}
     ok(sum.equals(VerifiedMobileArchive.hex(h.digest())),"source changed");if(k==0){out.metaHash=sum;out.metaObject=java.nio.file.Files.readAllBytes(t.toPath());}else store.putFresh(DB,sum,t,sum);out.added++;
    }finally{t.delete();}
   }
   entries.put(path,new JSONObject().put("path",path).put("bytes",n).put("sha256",sum));
  }
  ok(semantic!=null&&out.notes==head.getInt("notes")&&source.read(VerifiedMobileArchive.op("verify")).optBoolean("verified"),"source changed");guard.check();
  MessageDigest h=VerifiedMobileArchive.hash();feed(h,KIND);feed(h,vault);JSONArray rows=new JSONArray();
  for(Map.Entry<String,JSONObject> e:entries.entrySet()){feed(h,e.getKey());feed(h,"meta.json".equals(e.getKey())?semantic:e.getValue().getString("sha256"));rows.put(e.getValue());}
  out.state=VerifiedMobileArchive.hex(h.digest());out.manifestBytes=new JSONObject().put("kind",KIND).put("version",1).put("vaultId",vault).put("vault_hash",out.state).put("entries",rows).toString().getBytes(StandardCharsets.UTF_8);ok(out.manifestBytes.length<=MAX_MAN,"limit");out.manifest=digest(out.manifestBytes);return out;
 }
 static void publish(File cache,Store fs,Built b)throws Exception{
  if(b.metaObject!=null&&fs.size(DB,b.metaHash)==-1){File meta=File.createTempFile("ink-meta30-",".tmp",cache);try{try(FileOutputStream out=new FileOutputStream(meta)){out.write(b.metaObject);out.getFD().sync();}fs.putFresh(DB,b.metaHash,meta,b.metaHash);}finally{meta.delete();}}
  String key=b.manifest+".json";long prior=fs.size(SETS,key);
  if(prior!=-1){ok(prior==b.manifestBytes.length,"provider readback");try(InputStream in=fs.open(SETS,key)){ok(b.manifest.equals(verify(in,prior,null)),"provider readback");}return;}
  File t=File.createTempFile("ink-set30-",".tmp",cache);try{try(FileOutputStream f=new FileOutputStream(t)){f.write(b.manifestBytes);f.getFD().sync();}fs.putFresh(SETS,key,t,b.manifest);}finally{t.delete();}
 }
 static JSONObject readManifest(Store fs,String vault,String hash)throws Exception{ok(sha(hash),"entry");String key=hash+".json";long n=fs.size(SETS,key);ok(n>0&&n<=MAX_MAN,"missing manifest");ByteArrayOutputStream b=new ByteArrayOutputStream();try(InputStream in=fs.open(SETS,key)){ok(hash.equals(verify(in,n,b)),"backup verification");}JSONObject m=new JSONObject(b.toString("UTF-8"));ok(KIND.equals(m.getString("kind"))&&m.getInt("version")==1&&(vault==null?m.getString("vaultId").matches("[a-z0-9][a-z0-9_-]{0,79}"):vault.equals(m.getString("vaultId")))&&sha(m.getString("vault_hash")),"scope");return m;}
 /** Preview also rechecks every referenced object's digest; a damaged store never yields a successful recovery. */
 static JSONObject restore(Store fs,String vault,String hash,String date,File zip)throws Exception{
  JSONObject m=readManifest(fs,vault,hash);JSONArray rows=m.getJSONArray("entries");int notes=0,assets=0;long total=0;Set<String> paths=new HashSet<>();ok(rows.length()<=MAX_ENTRIES,"limit");
  FileOutputStream f=zip==null?null:new FileOutputStream(zip);try(ZipOutputStream z=f==null?null:new ZipOutputStream(new BufferedOutputStream(f))){
   if(z!=null)z.setLevel(1);for(int i=0;i<rows.length();i++){JSONObject e=rows.getJSONObject(i);String p=e.getString("path"),s=e.getString("sha256");long n=e.getLong("bytes");int k=kind(p);
    ok(paths.add(p)&&sha(s)&&n>=0&&n<=limit(k)&&(total+=n)<=8L<<30&&fs.size(DB,s)==n,"backup verification");if(k==1)notes++;if(k==2){ok(p.startsWith("attachments/"+s+"."),"original content mismatch");assets++;}
    if(z!=null){z.putNextEntry(new ZipEntry(p));}try(InputStream in=fs.open(DB,s)){ok(s.equals(verify(in,n,z)),"backup verification");}if(z!=null)z.closeEntry();
   }ok(paths.contains("meta.json")&&notes>0,"archive-meta");
   if(z!=null){byte[] mb=new JSONObject().put("kind","inkstone-archive").put("version",2).put("vaultId",vault).put("history",true).put("createdAt",date).put("entries",rows).toString().getBytes(StandardCharsets.UTF_8);ok(total+mb.length<=(8L<<30)+MAX_MAN,"limit");z.putNextEntry(new ZipEntry("manifest.json"));z.write(mb);z.closeEntry();z.finish();z.flush();f.getFD().sync();}
  }return new JSONObject().put("notes",notes).put("originals",assets).put("bytes",total).put("history",true).put("date",date);
 }
}
