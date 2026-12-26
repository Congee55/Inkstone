// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.*;import android.net.*;import androidx.work.*;import java.io.*;import java.nio.charset.StandardCharsets;import java.time.*;import java.util.*;import java.util.concurrent.TimeUnit;import org.json.*;
/** Separate, revocable fixed destination grant, never a general capability to choose a route. */
public final class RemotePlanWorker30 extends Worker {
 static final String STORE="ink-remote-backup-plan30";
 static final List<String> ROUTE=Arrays.asList("Provider","Endpoint","Prefix","Region","User","Key","Certificate","SFTPKey","Password","Token");
 static String scannedFingerprint="",scannedHeads="",scannedLocal="",scannedVault="";static long scannedUntil=0;
 // A one-time, foreground-only arm minted by the exact explicit ready acknowledgement.
 static String manualLocal30="",manualGeneration30="",manualHeads30="";static long manualUntil30=0;
 static boolean manualWindow30(long now,long until,String local,String generation,String heads,String armedLocal,String armedGeneration,String armedHeads){return until>0&&now<=until&&!local.isEmpty()&&!generation.isEmpty()&&IncrementalArchive30.sha(heads)&&local.equals(armedLocal)&&generation.equals(armedGeneration)&&heads.equals(armedHeads);}
 static void clearManual30(){manualLocal30="";manualGeneration30="";manualHeads30="";manualUntil30=0;}
 static void armManual30(String l,JSONObject p)throws Exception{manualLocal30=l;manualGeneration30=p.getString("generation");manualHeads30=p.getString("heads");manualUntil30=android.os.SystemClock.elapsedRealtime()+30000;}
 static boolean takeManual30(String l,JSONObject p)throws Exception{
  boolean armed=manualWindow30(android.os.SystemClock.elapsedRealtime(),manualUntil30,l,p.optString("generation"),p.optString("heads"),manualLocal30,manualGeneration30,manualHeads30);
  clearManual30();return armed&&p.optBoolean("enabled",true)&&!p.optBoolean("review")&&proof(p.getJSONObject("source"))&&sameHeads(p.optString("heads"),scannedHeads);
 }
 static boolean backoff30(long now,long until){return until>now&&now>=0;}
 static long retryAfter30(long now,int failures){return now+Math.min(900000L,15000L*(1L<<Math.min(6,Math.max(0,failures-1))));}
 public RemotePlanWorker30(Context c,WorkerParameters p){super(c,p);}
 static void check(boolean x)throws IOException{if(!x)throw new IOException("独立备份授权或同步状态已改变，请回到前台重新核对。");}
 static JSONObject cfg(JSONObject q,boolean source)throws Exception{JSONObject c=new JSONObject();if(source){c.put("Local",q.getString("Local"));c.put("Vault",q.getString("Vault"));}
  for(String k:ROUTE)c.put(k,q.optString(k));return c;}
 static boolean routesEqual(JSONObject x,JSONObject y,boolean source){if(source&&(!x.optString("Local").equals(y.optString("Local"))||!x.optString("Vault").equals(y.optString("Vault"))))return false;for(String k:ROUTE)if(!x.optString(k).equals(y.optString(k)))return false;return true;}
 static String finger(JSONObject q)throws Exception{return IncrementalArchive30.digest(cfg(q,true).toString().getBytes(StandardCharsets.UTF_8));}
 static void forget(){clearManual30();scannedUntil=0;scannedFingerprint="";scannedHeads="";scannedVault="";scannedLocal="";}
 static boolean scope(JSONObject q){String p=q.optString("Provider");
  if(q.optBoolean("ReadOnly")||q.optBoolean("LocalLink")||!SyncAutoProfile.supported(p))return false;
  if(Arrays.asList("onedrive","googledrive","dropbox").contains(p))return CloudDeviceGrant.matches(q.optString("Token"));
  return true;
 }
 static boolean sameHeads(String accepted,String scanned){return IncrementalArchive30.sha(accepted)&&IncrementalArchive30.sha(scanned)&&accepted.equals(scanned);}
 static boolean proof(JSONObject source)throws Exception{return android.os.SystemClock.elapsedRealtime()<=scannedUntil&&scannedLocal.equals(source.optString("Local"))&&scannedVault.equals(source.optString("Vault"))&&scannedFingerprint.equals(finger(source))&&IncrementalArchive30.sha(scannedHeads);}
 static JSONObject policy(JSONObject in)throws Exception{
  check(in!=null&&in.length()==3&&Arrays.asList("1","24","168","month").contains(in.getString("Unit"))&&in.get("Rotate") instanceof Boolean&&Arrays.asList(3,7,30).contains(in.getInt("Limit")));
  return new JSONObject().put("Unit",in.getString("Unit")).put("Rotate",in.getBoolean("Rotate")).put("Limit",in.getInt("Limit"));}
 static boolean validReceipt(JSONObject r){JSONObject b=r.optJSONObject("Backup30");String id=r.optString("Generation");return !r.has("Error")&&b!=null&&id.matches("inc-[0-9a-f]{64}")&&id.equals(b.optString("ID"))&&b.optLong("At")>0&&b.opt("Unchanged") instanceof Boolean;}
 static JSONObject publicState(JSONObject plan)throws Exception{
  if(plan==null)return new JSONObject().put("Enabled",false);
  JSONObject v=new JSONObject(plan.getJSONObject("policy").toString());return v.put("PlanID",plan.getString("generation")).put("Provider",plan.getJSONObject("target").getString("Provider")).put("Enabled",plan.optBoolean("enabled",true)).put("LastAt",plan.optLong("last")).put("Completed",plan.optInt("completed")).put("Failures",plan.optInt("failures")).put("NeedsReview",plan.optBoolean("review"));
 }
 static String jobName(String l)throws Exception{return "inkstone.fixed-remote30."+SyncAutoProfile.slot(l);}
 static void schedule(Context c,String l,String gen)throws Exception{
  Data d=new Data.Builder().putString("l",l).putString("g",gen).build();Constraints constraints=new Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED).setRequiresBatteryNotLow(true).setRequiresStorageNotLow(true).build();
  MobileArchiveWorker.durable(WorkManager.getInstance(c).enqueueUniquePeriodicWork(jobName(l),ExistingPeriodicWorkPolicy.UPDATE,new PeriodicWorkRequest.Builder(RemotePlanWorker30.class,15,TimeUnit.MINUTES).setInputData(d).setConstraints(constraints).build()));
 }
 static boolean unmetered(Context c){try{ConnectivityManager m=c.getSystemService(ConnectivityManager.class);NetworkCapabilities n=m.getNetworkCapabilities(m.getActiveNetwork());return !m.isActiveNetworkMetered()&&n!=null&&n.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)&&!n.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);}catch(Exception ignored){return false;}}
 static long next(long t,String unit){try{return "month".equals(unit)?Instant.ofEpochMilli(t).atZone(ZoneOffset.UTC).plusMonths(1).toInstant().toEpochMilli():Math.addExact(t,Long.parseLong(unit)*3600000L);}catch(Exception e){return Long.MAX_VALUE;}}
 static JSONObject response(JSONObject p)throws Exception{return new JSONObject().put("BackupPlan30",publicState(p));}
 static boolean sameVault(JSONObject p,String v){return p!=null&&v.equals(p.optJSONObject("source").optString("Vault"));}
 // Called by UnifiedJobs.dispatch under its lock, after optional draft expansion. No arbitrary renderer input reaches a stored run.
 static JSONObject dispatch(Context c,JSONObject q,boolean fg)throws Exception{
  String op=q.getString("Op");if(!op.startsWith("backup-plan30-"))return null;String l=q.getString("Local"),v=q.getString("Vault");MobileArchiveWorker.id(l);
  check(UUID.fromString(v).toString().equals(v));for(Iterator<String> it=q.keys();it.hasNext();){String name=it.next();check(Arrays.asList("Op","Local","Vault","Confirm").contains(name)||(op.equals("backup-plan30-ready")&&name.equals("ExpectedBackupHeads30")));}
  if(!op.equals("backup-plan30-state"))check(fg&&q.optBoolean("Confirm"));
  JSONObject p=SealedPlan30.read(c,l);if(!sameVault(p,v)){
   if(op.equals("backup-plan30-state"))return response(null);throw new IOException("此库没有登记独立备份计划");}
  if(op.equals("backup-plan30-state"))return response(p);
  if(op.equals("backup-plan30-stop")){clearManual30();SealedPlan30.clear(c,l);MobileArchiveWorker.durable(WorkManager.getInstance(c).cancelUniqueWork(jobName(l)));return response(null).put("Stopped",true);}
  if(op.equals("backup-plan30-ready")){clearManual30();check(p.optBoolean("enabled",true)&&proof(p.getJSONObject("source"))&&sameHeads(q.optString("ExpectedBackupHeads30"),scannedHeads));p.put("heads",scannedHeads).put("review",false);SealedPlan30.save(c,l,p);armManual30(l,p);return response(p);}
  if(op.equals("backup-plan30-run-now")){check(takeManual30(l,p));return execute(c,l,p,true);}
  check(op.equals("backup-plan30-run"));clearManual30();return execute(c,l,p,false);
 }
 static void before(JSONObject q,boolean fg)throws Exception{
  if(!q.has("BackupPlan30"))return;
  check(fg&&q.optBoolean("Confirm")&&"backup".equals(q.optString("Op"))&&"incremental30".equals(q.optString("Item"))&&!q.has("Rollback")&&!q.has("ResumeHandle")&&!q.optBoolean("ReadOnly")&&q.optJSONObject("Target")!=null&&"s3".equals(q.getJSONObject("Target").optString("Provider"))&&scope(q));
  policy(q.getJSONObject("BackupPlan30"));check(proof(q)&&sameHeads(q.optString("ExpectedBackupHeads30"),scannedHeads)); // Never replace the renderer-completed reconcile fence with a later scan.
 }
 static void observed(Context c,JSONObject q,JSONObject r,boolean fg)throws Exception{
  if(!fg||r.has("Error"))return;String op=q.optString("Op");
  if((op.equals("join")||op.equals("create"))&&!q.optBoolean("ReadOnly")&&r.optJSONObject("Capability")!=null&&r.getJSONObject("Capability").optBoolean("ConditionalWrites")){
   String l=q.getString("Local");JSONObject existing=SealedPlan30.read(c,l);
   if(existing!=null&&!routesEqual(q,existing.getJSONObject("source"),true)){SealedPlan30.clear(c,l);MobileArchiveWorker.durable(WorkManager.getInstance(c).cancelUniqueWork(jobName(l)));}forget();return;
  }
  if(op.equals("rotate")||op.equals("replicate")){String l=q.getString("Local");if(SealedPlan30.read(c,l)!=null){SealedPlan30.clear(c,l);MobileArchiveWorker.durable(WorkManager.getInstance(c).cancelUniqueWork(jobName(l)));}forget();return;}
  if(op.equals("scan")&&!q.has("Target")&&scope(q)&&IncrementalArchive30.sha(r.optString("BackupHeads30"))){scannedLocal=q.getString("Local");scannedVault=q.getString("Vault");scannedFingerprint=finger(q);scannedHeads=r.getString("BackupHeads30");scannedUntil=android.os.SystemClock.elapsedRealtime()+120000;return;}
  if(!op.equals("backup")||!q.has("BackupPlan30")||!validReceipt(r))return;
  boolean saved=false;String l=q.getString("Local");
  try{check(proof(q)&&sameHeads(q.optString("ExpectedBackupHeads30"),scannedHeads));JSONObject source=cfg(q,true),target=cfg(q.getJSONObject("Target"),false),pol=policy(q.getJSONObject("BackupPlan30"));check("s3".equals(target.getString("Provider"))&&!target.getString("Endpoint").isEmpty());
   check(SealedPlan30.read(c,l)==null);JSONObject bk=r.getJSONObject("Backup30");String g=UUID.randomUUID().toString();
   JSONObject plan=new JSONObject().put("v",1).put("generation",g).put("source",source).put("target",target).put("policy",pol).put("heads",scannedHeads).put("last",bk.getLong("At")).put("checked",System.currentTimeMillis()).put("enabled",true).put("completed",bk.getBoolean("Unchanged")?0:1);
   SealedPlan30.save(c,l,plan);saved=true;schedule(c,l,g);r.put("BackupPlan30",publicState(plan));
  }catch(Exception failure){if(saved)SealedPlan30.clear(c,l);r.put("BackupPlan30",publicState(null));} // The one-time verified snapshot still succeeded.
 }
 static JSONObject execute(Context c,String l,JSONObject plan,boolean explicitNow)throws Exception{
  if(!plan.optBoolean("enabled",true))return response(plan);JSONObject source=plan.getJSONObject("source"),pol=plan.getJSONObject("policy");String slot=SyncAutoProfile.slot(l);
  check(scope(source)&&!SyncAutoPullWorker.held(c,slot)&&!c.getSharedPreferences("inkstone_durable_pull_status_v1",0).getBoolean(slot+":attention",false));
  JSONObject persisted=SyncAutoProfile.read(c,slot);if(persisted!=null)check(routesEqual(source,persisted.getJSONObject("config"),true));
  if(!unmetered(c))return response(plan).put("Deferred30","unmetered");
  long now=System.currentTimeMillis(),was=plan.optLong("checked",plan.optLong("last"));if(backoff30(now,plan.optLong("retryAfter30")))return response(plan).put("Deferred30","backoff");if(!explicitNow&&now>=was&&now<next(was,pol.getString("Unit")))return response(plan).put("Deferred30","not-due");
  String expected=plan.getString("heads");check(IncrementalArchive30.sha(expected));
  JSONObject probe=UnifiedWorker.run(c,new JSONObject(source.toString()).put("Op","scan"),null);
  if(probe.has("Error")||!expected.equals(probe.optString("BackupHeads30"))){plan.put("review",true);SealedPlan30.save(c,l,plan);return response(plan).put("Deferred30","reconcile");}
  JSONObject out=UnifiedWorker.run(c,new JSONObject(source.toString()).put("Op","backup").put("Item","incremental30").put("Target",plan.getJSONObject("target")).put("ExpectedBackupHeads30",expected).put("Confirm",true),null);
  if(!validReceipt(out)){int fails=Math.min(1000,1+plan.optInt("failures"));plan.put("failures",fails).put("retryAfter30",retryAfter30(now,fails));SealedPlan30.save(c,l,plan);return response(plan).put("Error","远端备份未核验，将保留原恢复点并重试。");}
  JSONObject b=out.getJSONObject("Backup30");int done=plan.optInt("completed")+(b.getBoolean("Unchanged")?0:1);
  plan.put("completed",done).put("last",b.getLong("At")).put("checked",now).put("failures",0).put("retryAfter30",0).put("review",false);
  if(!pol.getBoolean("Rotate")&&done>=pol.getInt("Limit"))plan.put("enabled",false);SealedPlan30.save(c,l,plan);
  return response(plan).put("Generation",out.getString("Generation")).put("Backup30",b);
 }
 @Override public Result doWork(){synchronized(UnifiedJobs.class){String l=getInputData().getString("l"),g=getInputData().getString("g");
  try{MobileArchiveWorker.id(l);JSONObject p=SealedPlan30.read(getApplicationContext(),l);if(p==null||!Objects.equals(g,p.optString("generation"))||isStopped()||!p.optBoolean("enabled",true))return Result.success();
   JSONObject r=execute(getApplicationContext(),l,p,false);return r.has("Error")&&getRunAttemptCount()<3?Result.retry():Result.success();
  }catch(Exception e){return getRunAttemptCount()<3?Result.retry():Result.failure();}
 }}
}
