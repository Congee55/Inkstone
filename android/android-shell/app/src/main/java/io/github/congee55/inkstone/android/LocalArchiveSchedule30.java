// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.*;import android.net.Uri;import androidx.work.*;import java.io.*;import java.time.*;import java.util.*;import java.util.concurrent.TimeUnit;import org.json.*;
import static io.github.congee55.inkstone.android.MobileArchiveWorker.*;
final class LocalArchiveSchedule30 {
 static final long HOUR=3600000L,DAY=24*HOUR,IDLE=30000L;
 static long period(SharedPreferences p,String l){String v=p.getString(key(l,"period"),"hourly");return "monthly".equals(v)?30*DAY:"weekly".equals(v)?7*DAY:"enable".equals(v)?DAY:HOUR;}
 static JSONObject dirty(SharedPreferences p,String l)throws Exception{return new JSONObject(p.getString(key(l,"dirty30"),"{}"));}
 static long waitMs(long now,long first,long last,long idle,long cadence){if(first==0)return 0;long wait=Math.max(0,Math.min(cadence,last+cadence-now));return Math.max(wait,Math.max(0,Math.min(IDLE,idle+IDLE-now)));}
 static long first(JSONObject ids)throws Exception{long first=Long.MAX_VALUE;for(Iterator<String> it=ids.keys();it.hasNext();)first=Math.min(first,ids.getJSONArray(it.next()).getLong(0));return first==Long.MAX_VALUE?0:first;}
 static boolean warn(long now,long first,int failures,long cadence){return failures>=3||(first>0&&now-first>=cadence);}
 static String pendingStatus30(boolean on,int pending,int failures,String fallback){return on&&pending>0&&failures==0?"已有保存改动待备份，等待系统调度。":fallback;}
 static JSONObject state(SharedPreferences p,String l,JSONObject r)throws Exception{
  JSONObject d=dirty(p,l);long f=first(d),covered=p.getLong(key(l,"covered30"),0),cad=period(p,l);int fails=p.getInt(key(l,"failed30"),0);boolean on=p.getBoolean(key(l,"enabled"),false);
  String msg=pendingStatus30(on,d.length(),fails,p.getString(key(l,"status"),"尚未选择独立目录。"));
  return r.put("status",msg).put("local",l).put("target","local").put("coveredAt",covered).put("pendingCount",d.length()-(d.has("_meta")?1:0)).put("metadataPending",d.has("_meta")).put("firstDirtyAt",f).put("failures",fails).put("warning",on&&warn(System.currentTimeMillis(),f,fails,cad)).put("periodMs",cad).put("message",msg);
 }
 static void installPlan(Context c,String l,String g)throws Exception{
  Constraints os=new Constraints.Builder().setRequiresStorageNotLow(true).setRequiresBatteryNotLow(true).setRequiredNetworkType(NetworkType.UNMETERED).build();
  PeriodicWorkRequest w=new PeriodicWorkRequest.Builder(MobileArchiveWorker.class,15,TimeUnit.MINUTES).setConstraints(os).setInputData(data(l,g)).build();
  MobileArchiveWorker.durable(WorkManager.getInstance(c).enqueueUniquePeriodicWork(name(l,"daily"),ExistingPeriodicWorkPolicy.UPDATE,w));
 }
 static void once(Context c,String l,String g,long wait,int slot)throws Exception{
  Data in=new Data.Builder().putString("local",l).putString("gen",g).putInt("wake30",slot).build();
  OneTimeWorkRequest w=new OneTimeWorkRequest.Builder(MobileArchiveWorker.class).setInitialDelay(Math.max(0,wait),TimeUnit.MILLISECONDS).setConstraints(new Constraints.Builder().setRequiresStorageNotLow(true).build()).setInputData(in).build();
  MobileArchiveWorker.durable(WorkManager.getInstance(c).enqueueUniqueWork(name(l,"event30-"+slot),ExistingWorkPolicy.KEEP,w));
 }
 static void stop(Context c,String l)throws Exception{for(int i=0;i<2;i++)MobileArchiveWorker.durable(WorkManager.getInstance(c).cancelUniqueWork(name(l,"event30-"+i)));}
 static void onEvent(Context c,String l,String mode)throws Exception{synchronized(LOCK){
  SharedPreferences p=pref(c);String g=p.getString(key(l,"gen"),"");if(g.isEmpty()||!p.getBoolean(key(l,"enabled"),false))return;
  long now=System.currentTimeMillis();if(!g.equals(p.getString(key(l,"planner30"),""))){installPlan(c,l,g);if(!p.edit().putString(key(l,"planner30"),g).commit())throw new IOException("receipt");}
  JSONObject d=dirty(p,l);String suffix=mode.startsWith("saved30:")?mode.substring(8):null;
  if(suffix!=null){
   if(suffix.length()>8192)throw new IOException("scope");String[] ids=suffix.split(",");long seq=p.getLong(key(l,"seq30"),0)+1;
   for(String id:ids){if(!"_meta".equals(id))id(id);JSONArray was=d.optJSONArray(id);d.put(id,new JSONArray().put(was==null?now:was.getLong(0)).put(seq));}
   if(d.length()>100001)throw new IOException("limit");
   if(!p.edit().putString(key(l,"dirty30"),d.toString()).putLong(key(l,"seq30"),seq).putLong(key(l,"edit30"),now).putString(key(l,"status"),pendingStatus30(true,d.length(),p.getInt(key(l,"failed30"),0),p.getString(key(l,"status"),"已有保存改动待备份，等待系统调度。"))).commit())throw new IOException("receipt");
  }
  long last=p.getLong(key(l,"covered30"),0);if(suffix==null&&d.length()==0&&last>0&&now>=last&&now-last<period(p,l))return;
  once(c,l,g,waitMs(now,first(d),last,p.getLong(key(l,"edit30"),0),period(p,l)),0);
 }}
 static JSONObject inspect(Context c,String l,String mode)throws Exception{
  boolean export=mode.startsWith("export:");String[] sel30=mode.substring(export?7:8).split(":");int i=Integer.parseInt(sel30[0]);SharedPreferences p=pref(c);
  JSONObject row;String g,folder;
  synchronized(LOCK){row=new JSONArray(p.getString(key(l,"receipts"),"[]")).getJSONObject(i);if(sel30.length==2&&!sel30[1].equals(row.optString("manifest30",row.optString("sha"))))throw new IOException("恢复点已改变，请重新选择");if(!row.has("manifest30")){if(export)throw new IOException("旧恢复点已是 ZIP");return null;}
   g=p.getString(key(l,"gen"),"");folder=p.getString(key(l,"folder"),"");}
  synchronized(RUN){ArchiveSaf30 fs=new ArchiveSaf30(c,Uri.parse(folder),false);File tmp=export?File.createTempFile("ink-recovery30-",".zip",c.getCacheDir()):null;
   try{JSONObject result=IncrementalArchive30.restore(fs,l,row.getString("manifest30"),row.optString("instant",row.getString("date")),tmp).put("incremental",true);
    synchronized(LOCK){IncrementalArchive30.ok(g.equals(p.getString(key(l,"gen"),"")),"scope");if(tmp!=null){
     String name="Inkstone-Recovery-"+row.getString("date")+"-"+UUID.randomUUID()+".zip",s;
     try(InputStream in=new FileInputStream(tmp)){s=IncrementalArchive30.verify(in,tmp.length(),null);}fs.write(fs.root,name,tmp,s);result.put("fileName",name);
    }}return result;
   }finally{if(tmp!=null)tmp.delete();}
  }
 }
 static List<String> cleanKeys(){return Arrays.asList("dirty30","covered30","edit30","seq30","failed30","lastState30","planner30","lastDay","originals30","previousManifest30");}
 static ListenableWorker.Result run(MobileArchiveWorker w){synchronized(RUN){
  Context c=w.getApplicationContext();SharedPreferences p=pref(c);String l=w.getInputData().getString("local"),g=w.getInputData().getString("gen"),nonce=w.getInputData().getString("once");
  try{id(l);if(g==null||!w.valid(p,l,g,nonce))return ListenableWorker.Result.success();
   final String folder;final long frontier;long started=System.currentTimeMillis();
   synchronized(LOCK){folder=p.getString(key(l,"folder"),"");frontier=p.getLong(key(l,"seq30"),0);JSONObject d=dirty(p,l);
    int slot=w.getInputData().getInt("wake30",-1);if(nonce==null&&slot!=-1){
     long wait=waitMs(started,first(d),p.getLong(key(l,"covered30"),0),p.getLong(key(l,"edit30"),0),period(p,l));
     if(wait>500){once(c,l,g,wait,1-slot);return ListenableWorker.Result.success();}
    }else if(nonce==null){long last=p.getLong(key(l,"covered30"),0);if(last!=0&&started>=last&&started-last<period(p,l))return ListenableWorker.Result.success();}
   }
   ArchiveSaf30 fs=new ArchiveSaf30(c,Uri.parse(folder),true);IncrementalArchive30.Built b;
   IncrementalArchive30.Guard guard=()->{if(!w.valid(p,l,g,nonce))throw new IOException("cancelled");};
   try(ColdArchiveSource src=new ColdArchiveSource(c)){b=IncrementalArchive30.build(src,l,c.getCacheDir(),fs,guard);guard.check();
    synchronized(LOCK){guard.check();String prev=p.getString(key(l,"lastState30"),"");boolean same=b.state.equals(prev);
      if(same){String mh=p.getString(key(l,"previousManifest30"),"");JSONObject m=IncrementalArchive30.readManifest(fs,l,mh);IncrementalArchive30.ok(prev.equals(m.getString("vault_hash")),"backup verification");JSONArray old=m.getJSONArray("entries");for(int z=0;z<old.length();z++){JSONObject e=old.getJSONObject(z);IncrementalArchive30.ok(fs.size(IncrementalArchive30.DB,e.getString("sha256"))==e.getLong("bytes"),"missing original");}}
      else{IncrementalArchive30.publish(c.getCacheDir(),fs,b);}
      guard.check();JSONArray rows=new JSONArray(p.getString(key(l,"receipts"),"[]"));String day=LocalDate.now(ZoneOffset.UTC).toString();long now=System.currentTimeMillis();
      if(!same){rows.put(new JSONObject().put("date",day).put("instant",Instant.ofEpochMilli(now).toString()).put("manifest30",b.manifest).put("state30",b.state));
       List<LocalDate> dates=new ArrayList<>();for(int i=0;i<rows.length();i++)dates.add(LocalDate.parse(rows.getJSONObject(i).getString("date")));
       Set<Integer> keep=ArchiveCalendar.retain(dates,LocalDate.parse(day));JSONArray k=new JSONArray();
       for(int i=0;i<rows.length();i++)if(keep.contains(i)||i>=rows.length()-12)k.put(rows.get(i));rows=k;
      }
      JSONObject current=dirty(p,l),remaining=new JSONObject();for(Iterator<String> it=current.keys();it.hasNext();){String id=it.next();JSONArray v=current.getJSONArray(id);if(v.getLong(1)>frontier)remaining.put(id,v);}
      SharedPreferences.Editor ed=p.edit().putString(key(l,"receipts"),rows.toString()).putString(key(l,"dirty30"),remaining.toString()).putLong(key(l,"covered30"),now).putInt(key(l,"failed30"),0)
       .putString(key(l,"lastState30"),b.state).putString(key(l,"lastDay"),day).putString(key(l,"status"),remaining.length()>0?"已备份到本机；另有新改动待补备。":same?"已最新 · 内容未变，未重复创建快照。":"已最新 · 增量快照已核验。");
      if(!same)ed.putString(key(l,"previousManifest30"),b.manifest);if(nonce!=null)ed.remove(key(l,"once"));if(!ed.commit())throw new IOException("receipt");
      if(remaining.length()>0&&p.getBoolean(key(l,"enabled"),false))once(c,l,g,period(p,l),1);
    }
   }return ListenableWorker.Result.success();
  }catch(Exception err){try{synchronized(LOCK){if(g!=null&&w.valid(p,l,g,nonce)){int n=p.getInt(key(l,"failed30"),0);
    p.edit().putInt(key(l,"failed30"),Math.min(1000,n+1)).putString(key(l,"status"),"本次未备份："+reason(err)+"。已核验的恢复点保留。").commit();}}}catch(Exception ignored){}
    return w.getRunAttemptCount()<3?ListenableWorker.Result.retry():ListenableWorker.Result.failure();}
 }}
}
