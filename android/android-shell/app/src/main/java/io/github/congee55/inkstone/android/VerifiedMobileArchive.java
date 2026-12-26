// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import java.io.*;import java.util.*;import java.util.zip.*;import java.security.MessageDigest;import java.nio.charset.StandardCharsets;import java.time.Instant;import org.json.*;
/** Streams a portable v2 backup to a new private staging file. Never mutates the source. */
final class VerifiedMobileArchive {
 interface Source { JSONObject read(JSONObject q)throws Exception; }
 static final long MAX=256L<<20;
 static String hex(byte[] b){StringBuilder s=new StringBuilder();for(byte x:b)s.append(Character.forDigit((x&255)>>>4,16)).append(Character.forDigit(x&15,16));return s.toString();}
 static MessageDigest hash()throws Exception{return MessageDigest.getInstance("SHA-256");}
 static JSONObject op(String op)throws Exception{return new JSONObject().put("op",op);}
 static String generate(Source source,String vault,File staging)throws Exception{
 if(!vault.matches("[a-z0-9][a-z0-9_-]{0,79}"))throw new IOException("vault");
 JSONObject info=source.read(op("open").put("local",vault));if(info.getInt("notes")<1)throw new IOException("empty");
 LinkedHashMap<String,String> digests=new LinkedHashMap<>();JSONArray entries=new JSONArray();long total=0;int notes=0;
 try(FileOutputStream out=new FileOutputStream(staging);ZipOutputStream z=new ZipOutputStream(new BufferedOutputStream(out))){z.setLevel(1);
 while(true){JSONObject entry=source.read(op("next"));if(entry.optBoolean("done"))break;String name=entry.getString("path");boolean note=name.matches("notes/[a-z0-9][a-z0-9_-]{0,79}\\.json"),asset=name.matches("attachments/[0-9a-f]{64}\\.[a-z0-9]{2,6}");
 if(!note&&!asset&&!name.equals("meta.json")||digests.containsKey(name)||entries.length()>=9999)throw new IOException("entry");
 long size=entry.getLong("size");long max=asset?64L<<20:note?128L<<20:8L<<20;if(size<0||size>max||(total+=size)>MAX)throw new IOException("limit");if(note)notes++;
 MessageDigest h=hash();z.putNextEntry(new ZipEntry(name));for(long off=0;off<size;){JSONObject part=source.read(op("chunk").put("path",name).put("offset",off));byte[] bytes=android.util.Base64.decode(part.getString("b"),android.util.Base64.NO_WRAP);if(bytes.length!=Math.min(size-off,192L<<10))throw new IOException("short read");h.update(bytes);z.write(bytes);off+=bytes.length;}
 z.closeEntry();String sha=hex(h.digest());if(asset&&!name.startsWith("attachments/"+sha+"."))throw new IOException("original content mismatch");digests.put(name,sha);entries.put(new JSONObject().put("path",name).put("bytes",size).put("sha256",sha));
 }
 if(!digests.containsKey("meta.json")||notes!=info.getInt("notes")||!source.read(op("verify")).optBoolean("verified"))throw new IOException("source changed");
 byte[] m=new JSONObject().put("kind","inkstone-archive").put("version",2).put("vaultId",vault).put("history",true).put("createdAt",Instant.now().toString()).put("entries",entries).toString().getBytes(StandardCharsets.UTF_8);
 if(m.length>(24<<20)||total+m.length>MAX)throw new IOException("limit");z.putNextEntry(new ZipEntry("manifest.json"));z.write(m);z.closeEntry();digests.put("manifest.json",hex(hash().digest(m)));z.finish();z.flush();out.getFD().sync();}
 if(staging.length()>MAX)throw new IOException("limit");HashSet<String> check=new HashSet<>();byte[] buf=new byte[65536];try(ZipFile zip=new ZipFile(staging)){Enumeration<? extends ZipEntry> names=zip.entries();while(names.hasMoreElements()){ZipEntry e=names.nextElement();String want=digests.get(e.getName());if(want==null||!check.add(e.getName()))throw new IOException("missing");MessageDigest h=hash();try(InputStream i=zip.getInputStream(e)){for(int n;(n=i.read(buf))!=-1;)h.update(buf,0,n);}if(!want.equals(hex(h.digest())))throw new IOException("backup verification");}}
 if(check.size()!=digests.size()||!source.read(op("verify")).optBoolean("verified"))throw new IOException("changed");try(InputStream i=new FileInputStream(staging)){return stream(i,null);}
 }
 static String stream(InputStream i,OutputStream out)throws Exception{MessageDigest h=hash();byte[] buf=new byte[65536];long total=0;for(int n;(n=i.read(buf))!=-1;){if((total+=n)>MAX)throw new IOException("limit");h.update(buf,0,n);if(out!=null)out.write(buf,0,n);}return hex(h.digest());}
}
