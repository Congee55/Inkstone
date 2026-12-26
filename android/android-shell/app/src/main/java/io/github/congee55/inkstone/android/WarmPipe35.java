// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.*;
import android.util.Base64;
import org.json.*;

// One root-bound worker, only for verified native dispatch. Request framing is
// serialized by UnifiedWorker; the idle alarm never interrupts an admitted write.
final class WarmPipe35 {
 static final ScheduledThreadPoolExecutor clock=new ScheduledThreadPoolExecutor(2,r->{Thread t=new Thread(r,"ink35-worker-clock");t.setDaemon(true);return t;});
 static {clock.setRemoveOnCancelPolicy(true);}
 static Process child;static DataInputStream input;static OutputStream output;static String binding="";static ScheduledFuture<?> idle;static long generation;
 static boolean supports(JSONObject q){return !q.has("Target")&&!q.has("Rollback")&&!q.has("BackupID")&&!q.optBoolean("ColdSaved")&&Arrays.asList("webdav","s3").contains(q.optString("Provider"))&&Arrays.asList("read","scan","commit","get","has","put","put-batch").contains(q.optString("Op"));}
 static String key(File root,JSONObject q)throws Exception{JSONArray v=new JSONArray();v.put(root.getCanonicalPath());for(String k:new String[]{"Local","Vault","Provider","Endpoint","Prefix","User","Password","Token","Certificate","Region","Key","ReadOnly"})v.put(q.optString(k));return Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(v.toString().getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);}
 static void clear(){if(idle!=null)idle.cancel(false);generation++;if(child!=null)child.destroyForcibly();child=null;input=null;output=null;binding="";}
 static byte[] frame(DataInputStream in)throws Exception{int n=in.readInt();if(n<=0||n>20*1024*1024)throw new IOException("同步响应长度无效。");byte[] b=new byte[n];in.readFully(b);return b;}
 static JSONObject call(File bin,File root,JSONObject request,byte[] data)throws Exception{
  final Process p;final long seq;final String k=key(root,request);
  if(!k.equals(binding)||child==null||!child.isAlive()){clear();ProcessBuilder pb=new ProcessBuilder(bin.getAbsolutePath(),root.getAbsolutePath(),"sync-pipe35");pb.environment().clear();for(String v:new String[]{"TMPDIR","TEMP","TMP"})pb.environment().put(v,root.getAbsolutePath());pb.environment().put("GOMEMLIMIT","96MiB");child=pb.start();input=new DataInputStream(new BufferedInputStream(child.getInputStream()));output=child.getOutputStream();binding=k;}
  p=child;seq=++generation;if(idle!=null)idle.cancel(false);
  // Go's context deadline is authoritative. The watchdog only reaps a hung
  // process. Unknown publication outcomes must be verified, not replayed.
  ScheduledFuture<?> watchdog=clock.schedule(p::destroyForcibly,130,TimeUnit.SECONDS);
  try{output.write(data);output.write(10);output.flush();JSONObject result=new JSONObject(new String(frame(input),StandardCharsets.UTF_8));if(result.has("Error")){clear();}else{idle=clock.schedule(()->{synchronized(UnifiedWorker.class){if(child==p&&generation==seq)clear();}},75,TimeUnit.SECONDS);}return result;}
  catch(Exception lost){clear();throw new IOException("同步结果待重新核对。");}
  finally{watchdog.cancel(false);Arrays.fill(data,(byte)0);}
 }
}
