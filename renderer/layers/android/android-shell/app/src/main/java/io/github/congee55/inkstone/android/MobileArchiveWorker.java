// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.*;import android.net.Uri;import android.provider.DocumentsContract;import androidx.work.*;import java.io.*;import java.time.*;import java.time.temporal.IsoFields;import java.util.*;import java.util.concurrent.TimeUnit;import org.json.*;
/** Only writes new generation documents in the private subdirectory created for this vault. */
public final class MobileArchiveWorker extends Worker {
 static final String TABLE="inkstone-mobile-archive-v1";static final Object LOCK=new Object(),RUN=new Object();
 public MobileArchiveWorker(Context c,WorkerParameters p){super(c,p);}
 static SharedPreferences pref(Context c){return c.getSharedPreferences(TABLE,Context.MODE_PRIVATE);}
 static void id(String local)throws IOException{if(local==null||!local.matches("[a-z0-9][a-z0-9_-]{0,79}"))throw new IOException("库编号无效");}
 static String key(String local,String suffix){return local+":"+suffix;}
 static Data data(String l,String gen){return new Data.Builder().putString("local",l).putString("gen",gen).build();}
 static String name(String l,String mode){return "inkstone.portable-backup."+l+"."+mode;}
 static boolean sameFolder(Uri x,Uri y){if(x==null||y==null||!Objects.equals(x.getAuthority(),y.getAuthority()))return false;try{String a=DocumentsContract.getTreeDocumentId(x),b=DocumentsContract.getTreeDocumentId(y);return a.equals(b)||a.startsWith(b+"/")||b.startsWith(a+"/");}catch(Exception e){return true;}}
 static void choose(Context ctx,String local,Uri tree,Uri sync,int flags)throws Exception{
 id(local);if(tree==null||!"content".equals(tree.getScheme())||!DocumentsContract.isTreeUri(tree)||(flags&MobileStorage.GRANTS)!=MobileStorage.GRANTS||sameFolder(tree,sync))throw new IOException("请选用与同步位置分开的备份目录");
 String authority=tree.getAuthority();if(!"com.android.externalstorage.documents".equals(authority))throw new IOException("请使用系统文件选择器中的设备存储或外置存储；未验证的云目录不会写入。");ContentResolver r=ctx.getContentResolver();Uri parent=DocumentsContract.buildDocumentUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree));r.takePersistableUriPermission(tree,MobileStorage.GRANTS);
 synchronized(LOCK){SharedPreferences p=pref(ctx);if(p.getBoolean(key(local,"enabled"),false))throw new IOException("请先停止当前备份计划");String gen=UUID.randomUUID().toString();Uri child=DocumentsContract.createDocument(r,parent,DocumentsContract.Document.MIME_TYPE_DIR,"Inkstone-Backups-"+gen);
 if(child==null||!authority.equals(child.getAuthority())||!DocumentsContract.getDocumentId(child).equals(DocumentsContract.getDocumentId(parent)+(DocumentsContract.getDocumentId(parent).endsWith(":")?"":"/")+"Inkstone-Backups-"+gen))throw new IOException("未能建立独立目录");
 SharedPreferences.Editor reset=p.edit();for(String k:LocalArchiveSchedule30.cleanKeys())reset.remove(key(local,k));if(!reset.putString(key(local,"tree"),tree.toString()).putString(key(local,"folder"),child.toString()).putString(key(local,"gen"),gen).putString(key(local,"receipts"),"[]").putString(key(local,"status"),"目录就绪，尚未开启定期备份。").commit())throw new IOException("无法登记目录");}}
 static String displayFolder31(SharedPreferences p,String local){try{Uri f=Uri.parse(p.getString(key(local,"folder"),""));if(!"com.android.externalstorage.documents".equals(f.getAuthority()))return "";String doc=DocumentsContract.getDocumentId(f),v=doc.substring(doc.indexOf(':')+1);if(v.isEmpty())return "";return v.length()>130?"…"+v.substring(v.length()-129):v;}catch(RuntimeException e){return "";}}
 static JSONObject preview(Context ctx,String l,String mode)throws Exception{
 id(l);String[] sel=mode.substring(8).split(":");int index=Integer.parseInt(sel[0]);JSONObject row;String generation;SharedPreferences p=pref(ctx);
 synchronized(LOCK){JSONArray rows=new JSONArray(p.getString(key(l,"receipts"),"[]"));if(index<0||index>=rows.length())throw new IOException("恢复点不存在");row=rows.getJSONObject(index);if(sel.length==2&&!sel[1].equals(row.optString("sha")))throw new IOException("恢复点已改变，请重新选择");generation=p.getString(key(l,"gen"),"");}
 Uri uri=Uri.parse(row.getString("uri"));if(!"com.android.externalstorage.documents".equals(uri.getAuthority()))throw new IOException("目录身份不符");File tmp=File.createTempFile("verified-archive-preview-",".tmp",ctx.getCacheDir());
 try{
 try(InputStream in=ctx.getContentResolver().openInputStream(uri);FileOutputStream out=new FileOutputStream(tmp)){if(in==null||!row.getString("sha").equals(VerifiedMobileArchive.stream(in,out)))throw new IOException("备份已改变");}
 try(java.util.zip.ZipFile zip=new java.util.zip.ZipFile(tmp)){java.util.zip.ZipEntry e=zip.getEntry("manifest.json");if(e==null||e.getSize()>24L<<20||e.getSize()<0)throw new IOException("缺少清单");
 try(InputStream in=zip.getInputStream(e);ByteArrayOutputStream b=new ByteArrayOutputStream()){byte[] buf=new byte[8192];for(int n;(n=in.read(buf))!=-1;){if(b.size()+n>e.getSize())throw new IOException("清单长度无效");b.write(buf,0,n);}
 JSONObject m=new JSONObject(b.toString("UTF-8"));if(!l.equals(m.getString("vaultId"))||m.getInt("version")!=2||!"inkstone-archive".equals(m.getString("kind")))throw new IOException("库编号不符");
 int notes=0,originals=0;JSONArray entries=m.getJSONArray("entries");for(int n=0;n<entries.length();n++){String path=entries.getJSONObject(n).getString("path");if(path.startsWith("notes/"))notes++;else if(path.startsWith("attachments/"))originals++;}
 synchronized(LOCK){if(!generation.equals(p.getString(key(l,"gen"),"")))throw new IOException("目录已变更");}
 return new JSONObject().put("date",row.getString("date")).put("notes",notes).put("originals",originals).put("history",m.getBoolean("history")).put("bytes",tmp.length());}}}finally{tmp.delete();}}
 static void durable(androidx.work.Operation op)throws Exception{
  // Queries are immediate; mutation calls always originate on a background executor. Do not acknowledge an enqueue/cancel before WorkManager commits it.
  if(android.os.Looper.myLooper()==android.os.Looper.getMainLooper())throw new IOException("请在后台保存备份计划");
  op.getResult().get(12,TimeUnit.SECONDS);
 }
 static JSONObject action(Context ctx,String l,String mode)throws Exception{id(l);if(mode!=null&&mode.startsWith("browse"))return RecoveryBrowser30.act(ctx,l,mode);if(mode!=null&&mode.matches("(?:preview|export):[0-9]{1,3}(?::[0-9a-f]{64})?")){JSONObject v=LocalArchiveSchedule30.inspect(ctx,l,mode);if(v!=null)return v;return preview(ctx,l,mode);}
 if("resume30".equals(mode)||mode!=null&&mode.startsWith("saved30:")){LocalArchiveSchedule30.onEvent(ctx,l,mode);mode="status";}
 synchronized(LOCK){SharedPreferences p=pref(ctx);String gen=p.getString(key(l,"gen"),"");WorkManager wm=WorkManager.getInstance(ctx);
 if("hourly".equals(mode)||"enable".equals(mode)||"weekly".equals(mode)||"monthly".equals(mode)||"now".equals(mode)){if(gen.isEmpty())throw new IOException("请先选择独立备份目录");if(!"now".equals(mode)){if(!p.edit().putString(key(l,"period"),mode).putString(key(l,"status"),"备份计划已开启，等待系统调度。").putBoolean(key(l,"enabled"),true).commit())throw new IOException("无法保存开关");try{LocalArchiveSchedule30.installPlan(ctx,l,gen);LocalArchiveSchedule30.once(ctx,l,gen,0,0);if(!p.edit().putString(key(l,"planner30"),gen).commit())throw new IOException("receipt");}catch(Exception e){p.edit().putBoolean(key(l,"enabled"),false).putString(key(l,"status"),"未确认系统备份计划。").commit();throw e;}}
 else{String nonce=UUID.randomUUID().toString();if(!p.edit().putString(key(l,"once"),nonce).putString(key(l,"status"),"备份任务已排队。").commit())throw new IOException("未能登记本次备份");Data in=new Data.Builder().putString("local",l).putString("gen",gen).putString("once",nonce).build();try{durable(wm.enqueueUniqueWork(name(l,"once"),ExistingWorkPolicy.REPLACE,new OneTimeWorkRequest.Builder(MobileArchiveWorker.class).setInputData(in).build()));}catch(Exception e){p.edit().remove(key(l,"once")).putString(key(l,"status"),"未确认本次备份已排队。").commit();throw e;}}}
 else if("disable".equals(mode)){if(!p.edit().putBoolean(key(l,"enabled"),false).remove(key(l,"once")).putString(key(l,"status"),"备份已停止，已核验的归档保留。").commit())throw new IOException("无法保存开关");durable(wm.cancelUniqueWork(name(l,"daily")));durable(wm.cancelUniqueWork(name(l,"once")));LocalArchiveSchedule30.stop(ctx,l);}
 else if(!"status".equals(mode))throw new IOException("unknown action");
 JSONArray receipts=new JSONArray(p.getString(key(l,"receipts"),"[]"));JSONArray dates=new JSONArray(),ids=new JSONArray();for(int i=0;i<receipts.length();i++){JSONObject r=receipts.getJSONObject(i);dates.put(r.optString("instant",r.getString("date")));ids.put(r.optString("manifest30",r.optString("sha")));}return LocalArchiveSchedule30.state(p,l,new JSONObject().put("dates",dates).put("directoryLabel",displayFolder31(p,l)).put("ids30",ids).put("ready",!gen.isEmpty()).put("enabled",p.getBoolean(key(l,"enabled"),false)).put("period",p.getString(key(l,"period"),"hourly")).put("count",receipts.length()).put("status",p.getString(key(l,"status"),"尚未选择独立目录。")));}}
 boolean valid(SharedPreferences p,String l,String gen,String one){return !isStopped()&&gen.equals(p.getString(key(l,"gen"),""))&&(one==null?p.getBoolean(key(l,"enabled"),false):one.equals(p.getString(key(l,"once"),"")));}
 static String reason(Throwable x){for(int j=0;x!=null&&j<5;j++,x=x.getCause()){
 String m=String.valueOf(x.getMessage());
 switch(m){case "archive-meta":return "库目录或当前笔记记录尚不完整";case "archive-note":case "invalid":case "revision":return "有笔记结构无法完整导出";case "archive-resource":case "original pending":case "missing original":return "原件缺失或尚未下载";case "source changed":case "busy":case "changed":return "遇到正在保存的编辑，稍后会重试";case "scope":return "当前打开的库不是此计划授权的库";case "reader did not load":return "本机编辑器读取组件暂不可用";case "new file":return "备份目录未创建新的独立文件";case "provider rename":return "所选存储未返回预期的正式文件名";case "published readback":case "provider readback":case "partial":case "backup verification":return "目录回读校验未通过";case "limit":return "备份超过本机可恢复的容量";}if(x instanceof SecurityException)return "目录授权已失效";}return "请检查目录、可用空间和本机笔记状态";}
 @Override public Result doWork(){return LocalArchiveSchedule30.run(this);}
}
