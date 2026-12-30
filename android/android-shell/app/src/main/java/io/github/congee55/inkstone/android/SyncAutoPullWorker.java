// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.json.*;

// By default this worker only scans/reads. A separately authorized cold write
// consults durable canonical note data and an independently checked live single parent.
public final class SyncAutoPullWorker extends Worker {
    public SyncAutoPullWorker(@NonNull Context c,@NonNull WorkerParameters p){super(c,p);}
    private static String name(String slot){return "inkstone.durable.pull.v1."+slot;}
    private static android.content.SharedPreferences counts(Context c){return c.getSharedPreferences("inkstone_durable_pull_status_v1",Context.MODE_PRIVATE);}
    static void afterBackground(Context c,String local){
        // This is a normal constrained WorkManager request, not a forced OS job.
        // When still in the same process, the regular in-memory session remains in charge.
        Thread task=new Thread(()->{
            try{String slot=SyncAutoProfile.slot(local);JSONObject profile=SyncAutoProfile.read(c,slot);
                if(profile==null||held(c,slot)||!profile.optBoolean("publishSaved")||counts(c).getBoolean(slot+":attention",false))return;
                String gen=profile.getString("generation");
                Data d=new Data.Builder().putString("slot",slot).putString("gen",gen).build();
                OneTimeWorkRequest work=new OneTimeWorkRequest.Builder(SyncAutoPullWorker.class).setInputData(d).setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).setInitialDelay(25,TimeUnit.SECONDS).setBackoffCriteria(BackoffPolicy.EXPONENTIAL,30,TimeUnit.SECONDS).build();
                WorkManager.getInstance(c).enqueueUniqueWork(name(slot)+".saved",ExistingWorkPolicy.KEEP,work);
            }catch(Exception ignored){}
        },"inkstone-background-safety");task.setDaemon(true);task.start();
    }
    static boolean holdUnknown45(Context c,String slot){synchronized(SyncAutoProfile.class){return counts(c).edit().putBoolean(slot+":hold",true).commit();}}
    static boolean held(Context c,String slot){return counts(c).getBoolean(slot+":hold",false);}
    static boolean available(String provider){return SyncAutoProfile.supported(provider);}
    static JSONObject configure(Context c,JSONObject q)throws Exception{
        String local=q.getString("Local"),slot=SyncAutoProfile.slot(local),op=q.getString("Op");WorkManager w=WorkManager.getInstance(c);
        if(ConnectionControls33.is(op))return ConnectionControls33.change(c,q,slot,counts(c),w,name(slot));
        if(op.equals("persistent-pause")||op.equals("persistent-unpause")){
            if(!q.optBoolean("Confirm"))throw new java.io.IOException("尚未确认。");boolean paused=op.equals("persistent-pause");
            synchronized(SyncAutoProfile.class){if(!counts(c).edit().putBoolean(slot+":hold",paused).commit())throw new java.io.IOException("暂停偏好尚未保存。");}
            return new JSONObject().put("Paused",paused).put("Resumed",!paused);
        }
        if(op.equals("persistent-state")){
            JSONObject out=new JSONObject(),p;try{p=SyncAutoProfile.read(c,slot);}catch(Exception locked){return out.put("Enabled",true).put("Attention",true);}
            out.put("Paused",held(c,slot));if(p==null)return out.put("Enabled",false);
            return out.put("Enabled",true).put("PublishSaved",p.optBoolean("publishSaved")).put("LastPublished",counts(c).getLong(slot+":published",0)).put("ResumeOnOpen",p.optBoolean("resumeOnOpen")&&!counts(c).getBoolean(slot+":noResume33",false)).put("Provider",p.getJSONObject("config").getString("Provider")).put("LastSuccess",counts(c).getLong(slot+":ok",0)).put("Attention",counts(c).getBoolean(slot+":attention",false));
        }
        if(!q.optBoolean("Confirm"))throw new java.io.IOException("需要确认后台预取。");
        if(op.equals("persistent-stop")){
            // Remove the authority first; an in-flight request may return, but may not cache afterwards.
            SyncAutoProfile.erase(c,slot);w.cancelUniqueWork(name(slot));w.cancelUniqueWork(name(slot)+".once");w.cancelUniqueWork(name(slot)+".saved");
            counts(c).edit().remove(slot+":noResume33").remove(slot+":hold").remove(slot+":writeCursor").remove(slot+":published").remove(slot+":ok").remove(slot+":cursor").remove(slot+":attention").apply();
            return new JSONObject().put("Stopped",true);
        }
        if(!op.equals("persistent-start"))throw new java.io.IOException();
        JSONObject token=SyncAutoProfile.save(c,q);String gen=token.getString("Generation");
        if(q.optBoolean("ForegroundOnly")){w.cancelUniqueWork(name(slot));w.cancelUniqueWork(name(slot)+".once");w.cancelUniqueWork(name(slot)+".saved");return new JSONObject().put("Enabled",true).put("ResumeOnOpen",true);}
        Data data=new Data.Builder().putString("slot",slot).putString("gen",gen).build();
        Constraints con=new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        try{
            var periodic=new PeriodicWorkRequest.Builder(SyncAutoPullWorker.class,15,TimeUnit.MINUTES).setInitialDelay(15,TimeUnit.MINUTES).setConstraints(con).setInputData(data).setBackoffCriteria(BackoffPolicy.EXPONENTIAL,30,TimeUnit.SECONDS).build();
            var once=new OneTimeWorkRequest.Builder(SyncAutoPullWorker.class).setInitialDelay(30,TimeUnit.SECONDS).setConstraints(con).setInputData(data).setBackoffCriteria(BackoffPolicy.EXPONENTIAL,30,TimeUnit.SECONDS).build();
            // Called off the UI thread; only report enabled after WorkManager durably accepts the request.
            w.enqueueUniquePeriodicWork(name(slot),ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE,periodic).getResult().get(12,TimeUnit.SECONDS);
            w.enqueueUniqueWork(name(slot)+".once",ExistingWorkPolicy.REPLACE,once).getResult().get(12,TimeUnit.SECONDS);
            counts(c).edit().remove(slot+":writeCursor").remove(slot+":published").remove(slot+":ok").remove(slot+":cursor").remove(slot+":attention").apply();
            return new JSONObject().put("Enabled",true);
        }catch(Exception e){SyncAutoProfile.erase(c,slot);w.cancelUniqueWork(name(slot));w.cancelUniqueWork(name(slot)+".once");throw e;}
    }
// SPDX-License-Identifier: GPL-3.0-only
// Part of SyncAutoPullWorker. Only previously joined notes without attachments
// may publish after death. Never publish from an old JS outbox.
    private Result publishSaved(Context c,String slot,String gen,JSONObject profile,JSONObject heads,String device) throws Exception {
        if(!profile.optBoolean("publishSaved")||!ColdSavedNotes.cold()||isStopped())return null;
        JSONObject batch=ColdSavedNotes.read(c,profile,device,Math.max(0,counts(c).getInt(slot+":writeCursor",0)));
        if(batch==null||batch.optBoolean("deferred")||!ColdSavedNotes.cold())return null;
        JSONObject cfg=profile.getJSONObject("config");JSONArray items=batch.getJSONArray("items");
        for(int i=0;i<items.length();i++){
            if(isStopped()||!ColdSavedNotes.cold()||!SyncAutoProfile.active(c,slot,gen))return null;
            JSONObject entry=items.getJSONObject(i);String id=entry.getString("Item"),base=entry.getString("Base");
            JSONArray versions=heads.optJSONArray(id);if(versions==null||versions.length()!=1)continue;
            JSONObject head=versions.getJSONObject(0);if(!"note".equals(head.optString("kind"))||head.optBoolean("deleted")||!base.equals(head.optString("rev")))continue;
            JSONObject old=UnifiedWorker.run(c,new JSONObject(cfg.toString()).put("Op","read").put("ReadOnly",true).put("Item",id).put("Rev",base),null);
            if(old.has("Error"))return failure(c,slot,gen,old);
            JSONObject oldbody=old.getJSONObject("Body"),note=entry.getJSONObject("Note");JSONArray files=oldbody.optJSONArray("Files");
            if(files!=null&&files.length()>0||!note.getString("id").equals(oldbody.getJSONObject("Note").getString("id")))continue;
            JSONObject publish=new JSONObject(cfg.toString()).put("Op","commit").put("ColdSaved",true).put("Parents",new JSONArray().put(base)).put("Item",id).put("Body",new JSONObject().put("Note",note));
            // Admission order: worker mutex first, then profile binding, then tiny UI-entry gate.
            // Entering the editor (including revoke) either wins first, or waits asynchronously for this single bounded commit.
            JSONObject r;
            synchronized(UnifiedWorker.class){synchronized(SyncAutoProfile.class){
                if(Admission35.yield()||isStopped()||!SyncAutoProfile.active(c,slot,gen)||!SyncLinkPolicy.text(c,cfg.getString("Local"))||!ColdSavedNotes.beginPublish())return null;
                try{r=UnifiedWorker.run(c,publish,null);if(UnifiedJobs.holdUnknown45(c,publish,r)&&r.optBoolean("Paused"))return Result.success();}finally{ColdSavedNotes.finishPublish();}
            }}
            if(r.has("Error")){
                if("attention".equals(r.optString("ErrorKind")))return failure(c,slot,gen,r);
                // Conflict/stale head: other notes are not blocked. Temporary IO errors retry.
                if("temporary".equals(r.optString("ErrorKind")))return Result.retry();
            }else if(!r.optString("Rev").isEmpty()){
                counts(c).edit().putLong(slot+":published",System.currentTimeMillis()).apply();
            }
        }
        synchronized(SyncAutoProfile.class){if(SyncAutoProfile.active(c,slot,gen))counts(c).edit().putInt(slot+":writeCursor",batch.optInt("cursor",0)).apply();}
        return null;
    }


    @NonNull @Override public Result doWork(){
        Context c=getApplicationContext();String slot=getInputData().getString("slot"),gen=getInputData().getString("gen");
        if(slot==null||gen==null)return Result.failure();Admission35.background.set(true);
        try{
            JSONObject p=SyncAutoProfile.read(c,slot);if(p==null||!gen.equals(p.optString("generation"))||isStopped())return Result.success();
            if(held(c,slot)||counts(c).getBoolean(slot+":attention",false))return Result.success();
            if(!SyncLinkPolicy.text(c,p.getJSONObject("config").getString("Local")))return Result.success();
            JSONObject cfg=p.getJSONObject("config"),q=new JSONObject(cfg.toString()).put("ReadOnly",true).put("Op","scan");
            if(Admission35.yield()||Admission35.remaining(cfg)>0)return Result.success();JSONObject reply=UnifiedWorker.run(c,q,null);
            if(reply.has("Error"))return failure(c,slot,gen,reply);
            Admission35.completed(cfg);if(Admission35.yield()||isStopped())return Result.success();JSONObject heads=reply.optJSONObject("Heads");if(heads==null)heads=new JSONObject();
            Result publication=publishSaved(c,slot,gen,p,heads,reply.optString("Device"));if(publication!=null)return publication;
            List<String> items=new ArrayList<>();for(Iterator<String> it=heads.keys();it.hasNext();)items.add(it.next());Collections.sort(items);
            int cursor=Math.max(0,counts(c).getInt(slot+":cursor",0)),start=items.isEmpty()?0:cursor%items.size(),attempted=0,visited=0;
            UnifiedInbox disk=new UnifiedInbox(c,cfg);
            for(;visited<items.size()&&visited<256&&attempted<8;visited++){
                if(Admission35.yield()||isStopped()||!SyncAutoProfile.active(c,slot,gen)||!SyncLinkPolicy.text(c,cfg.getString("Local")))return Result.success();
                String id=items.get((start+visited)%items.size());JSONArray h=heads.optJSONArray(id);
                if(h==null||h.length()!=1)continue;JSONObject head=h.getJSONObject(0);
                if(!"note".equals(head.optString("kind"))||head.optBoolean("deleted"))continue;
                String rev=head.getString("rev"),cacheId=id+"/"+rev;if(disk.peek(cacheId)!=null)continue;
                JSONObject read=new JSONObject(q.toString()).put("Op","read").put("Item",id).put("Rev",rev);
                JSONObject body=UnifiedWorker.run(c,read,null);attempted++;
                if(body.has("Error"))return failure(c,slot,gen,body);
                synchronized(SyncAutoProfile.class){
                    if(isStopped()||!SyncAutoProfile.active(c,slot,gen))return Result.success();
                    disk.put(cacheId,body);
                }
            }
            synchronized(SyncAutoProfile.class){
                if(SyncAutoProfile.active(c,slot,gen))counts(c).edit().putLong(slot+":ok",System.currentTimeMillis()).putInt(slot+":cursor",start+visited).apply();
            }
            return Result.success();
        }catch(InterruptedException e){return Result.success();}catch(Exception e){return getRunAttemptCount()<6?Result.retry():Result.failure();}finally{Admission35.background.remove();}
    }
    private Result failure(Context c,String slot,String gen,JSONObject reply)throws Exception{
        if("attention".equals(reply.optString("ErrorKind"))||reply.optString("Error").contains("已暂停")||reply.optString("Error").contains("拒绝认证")){
            synchronized(SyncAutoProfile.class){if(SyncAutoProfile.active(c,slot,gen))counts(c).edit().putBoolean(slot+":attention",true).apply();}
            return Result.success();
        }
        return getRunAttemptCount()<6?Result.retry():Result.failure();
    }
}

