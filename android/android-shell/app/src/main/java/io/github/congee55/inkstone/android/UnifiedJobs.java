// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.app.job.*;
import android.content.*;
import android.net.Uri;
import java.io.*;
import java.util.*;

import java.nio.charset.StandardCharsets;
import org.json.*;

// Only the current, explicitly approved session can own work. Credentials and
// prefetched plaintext stay in process memory. JobScheduler never receives them.
public final class UnifiedJobs extends JobService {
    private static final int JOB=73104;
    private static volatile State session;
    private static volatile boolean foreground=true;
    // A sealed inbox entry is never itself proof of present authorization. A fresh
    // authenticated foreground scan must have just selected this exact head.
    private static volatile VerifiedScan foregroundProof;
    private static final class VerifiedScan {
        final long until=android.os.SystemClock.elapsedRealtime()+30000;
        final String binding; final Set<String> heads=new HashSet<>();
        VerifiedScan(JSONObject q,JSONObject found)throws Exception {
            binding=fingerprint(q);
            if(found==null)return;
            for(Iterator<String> it=found.keys();it.hasNext()&&heads.size()<1024;){
                String id=it.next();JSONArray list=found.optJSONArray(id);
                if(list==null||list.length()!=1)continue;
                JSONObject h=list.optJSONObject(0);if(h!=null&&"note".equals(h.optString("kind"))&&!h.optBoolean("deleted")&&!h.optString("rev").isEmpty())heads.add(id+"/"+h.getString("rev"));
            }
        }
        static String fingerprint(JSONObject q)throws Exception{
            JSONArray v=new JSONArray();for(String k:new String[]{"Local","Provider","Endpoint","Vault","Prefix","User","Region","Key","Certificate","SFTPKey","Password","Token","ReadOnly"})v.put(q.optString(k));
            return android.util.Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(v.toString().getBytes(StandardCharsets.UTF_8)),android.util.Base64.NO_WRAP);
        }
        boolean permits(JSONObject q,String key)throws Exception{
            return android.os.SystemClock.elapsedRealtime()<until&&binding.equals(fingerprint(q))&&heads.remove(key);
        }
    }
    private static final class State {
        final JSONObject cfg;
        final UnifiedInbox disk;
        final Set<String> inbox=new LinkedHashSet<>();
        volatile JSONArray saves=new JSONArray();
        volatile JSONObject known=new JSONObject();
        volatile int cycles,commits,hits,errors;
        volatile boolean paused;
        int version;
        final String tag;
        final boolean lanOnly;
        State(Context c,JSONObject q)throws Exception{
            lanOnly=q.optBoolean("LocalLink");
            if(lanOnly&&!localHub(q))throw new IOException();
            disk=new UnifiedInbox(c,q);
            tag=q.getString("JobID");
            if(!UUID.fromString(tag).toString().equals(tag))throw new IOException();
            cfg=new JSONObject(q.toString());cfg.remove("JobID");cfg.remove("LocalLink");
            cfg.remove("Op");cfg.remove("Confirm");cfg.remove("Known");cfg.remove("Saves");
        }
        boolean matches(JSONObject q){
            for(String k:new String[]{"Local","Vault","Endpoint","Provider","Prefix","Region","User","Key","Password","Token","Certificate","SFTPKey","ReadOnly"})
                if(!cfg.optString(k).equals(q.optString(k)))return false;
            return true;
        }
        synchronized void cache(String key,JSONObject reply)throws Exception{
            if(disk.put(key,reply))inbox.add(key);
        }
        synchronized int pending(){return inbox.size();}
        synchronized JSONObject take(String key){
            JSONObject result=disk.take(key);inbox.remove(key);
            if(result!=null)hits++;
            return result;
        }
    }
    private static String resumeHandle="",resumeSlot="",resumeGeneration="",resumedJob="";
    private static void forgetResume(){resumeHandle="";resumeSlot="";resumeGeneration="";}
    private static boolean resumeOp(String op){return Arrays.asList("index-flush35","index-preview32","join","hint-stage","scan","read","get","put","put-batch","has","commit","watch","background-start","background-stop","background-status","background-queue","background-invalidate").contains(op);}
    private static JSONObject openResume(Context c,JSONObject q)throws Exception{
        forgetResume();
        if(!foreground||q.has("Target")||q.has("ResumeHandle"))throw new IOException();
        String slot=SyncAutoProfile.slot(q.getString("Local"));JSONObject profile=SyncAutoProfile.read(c,slot);
        if(SyncAutoPullWorker.held(c,slot))return new JSONObject().put("Enabled",false).put("Paused",true);
        if(c.getSharedPreferences("inkstone_durable_pull_status_v1",Context.MODE_PRIVATE).getBoolean(slot+":noResume33",false)||profile==null||!profile.optBoolean("resumeOnOpen")||c.getSharedPreferences("inkstone_durable_pull_status_v1",Context.MODE_PRIVATE).getBoolean(slot+":attention",false))return new JSONObject().put("Enabled",false);
        JSONObject cfg=profile.getJSONObject("config"),safe=new JSONObject();
        for(String k:new String[]{"Provider","Local","Vault","Endpoint","Prefix","Region"})if(cfg.has(k))safe.put(k,cfg.getString(k));
        resumeSlot=slot;resumeGeneration=profile.getString("generation");resumeHandle=UUID.randomUUID().toString();
        return new JSONObject().put("Enabled",true).put("Config",safe.put("ResumeHandle",resumeHandle));
    }
    private static JSONObject resolveResume(Context c,JSONObject q)throws Exception{
        if(!resumeOp(q.getString("Op"))||q.has("Target")||!q.optString("ResumeHandle").equals(resumeHandle)||resumeHandle.isEmpty()||!resumeSlot.equals(SyncAutoProfile.slot(q.getString("Local"))))throw new IOException("重新连接已失效，请在同步设置中核对连接。");
        JSONObject profile=SyncAutoProfile.read(c,resumeSlot);
        if(profile==null||!resumeGeneration.equals(profile.optString("generation"))||!profile.optBoolean("resumeOnOpen"))throw new IOException("自动重连授权已撤销。");
        JSONObject cfg=profile.getJSONObject("config"),next=new JSONObject(q.toString());
        for(String k:new String[]{"Provider","Local","Vault","Endpoint","Prefix","Region"})if(!cfg.optString(k).equals(q.optString(k)))throw new IOException("重新连接的目标已更改。");
        for(String k:new String[]{"User","Password","Token","Key","Certificate","SFTPKey"}){if(!q.optString(k).isEmpty())throw new IOException();if(cfg.has(k))next.put(k,cfg.get(k));}
        next.remove("ResumeHandle");return next;
    }
    private static boolean localHub(JSONObject q){
        Uri u=Uri.parse(q.optString("Endpoint"));
        String host=u.getHost();
        if(!"hub".equals(q.optString("Provider"))||!"https".equals(u.getScheme())||
           !q.optString("Prefix").isEmpty()||q.optString("Region").isEmpty()||
           host==null||!host.matches("[0-9]{1,3}([.][0-9]{1,3}){3}"))return false;
        try{
            java.net.InetAddress ip=java.net.InetAddress.getByName(host);
            return ip.isSiteLocalAddress()&&host.equals(ip.getHostAddress());
        }catch(Exception ignored){return false;}
    }
    private boolean onLocalLink(){
        android.net.ConnectivityManager cm=getSystemService(android.net.ConnectivityManager.class);
        android.net.NetworkCapabilities n=cm.getNetworkCapabilities(cm.getActiveNetwork());
        return n!=null&&!n.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR)&&
            (n.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)||
             n.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET));
    }
    private static JobScheduler scheduler(Context c){return c.getSystemService(JobScheduler.class);}
    private static void schedule(Context c,long delay){
        State s=session;
        if(s==null||s.paused||foreground)return;
        JobInfo.Builder task=new JobInfo.Builder(JOB,new ComponentName(c,UnifiedJobs.class)).setMinimumLatency(delay);
        // A local TLS tunnel has no Android Network object. Remote hosts still need connectivity.
        String host=Uri.parse(s.cfg.optString("Endpoint")).getHost();
        if(!s.lanOnly&&!"127.0.0.1".equals(host)&&!"[::1]".equals(host)&&!"::1".equals(host))
            task.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
        else task.setOverrideDeadline(delay+15000);
        scheduler(c).schedule(task.build());
    }
    // Lifecycle callbacks run on the WebView/UI thread. Change authority in
    // memory immediately; never wait there for an in-flight provider CAS.
    private static final java.util.concurrent.ExecutorService life35=java.util.concurrent.Executors.newSingleThreadExecutor(r->{Thread t=new Thread(r,"ink35-lifecycle");t.setDaemon(true);return t;});
    private static final java.util.concurrent.atomic.AtomicLong vis35=new java.util.concurrent.atomic.AtomicLong();
    private static volatile java.util.concurrent.Future<?> reset35;
    static void readyHost35(android.app.Activity host)throws Exception{
        java.util.concurrent.Future<?> f=reset35;if(f!=null)f.get(15,java.util.concurrent.TimeUnit.SECONDS);
        if(host.isDestroyed()||host.isFinishing())throw new IOException("编辑器已关闭，请重新打开。");
    }
    static void visibility(Context c,boolean active){
        final long epoch=vis35.incrementAndGet();Admission35.visible=active;foreground=active;
        final State s=session;final String local=s==null?"":s.cfg.optString("Local");final Context app=c.getApplicationContext();
        if(!active){foregroundProof=null;RemotePlanWorker30.forget();}
        life35.execute(()->{if(epoch!=vis35.get())return;
            if(active)scheduler(app).cancel(JOB);else {if(!local.isEmpty())SyncAutoPullWorker.afterBackground(app,local);schedule(app,6000);}
        });
    }
    static void destroyHost35(Context c){
        // Revoke the ephemeral session synchronously, never the independent persistent grant.
        vis35.incrementAndGet();Admission35.visible=false;foreground=false;session=null;foregroundProof=null;RemotePlanWorker30.forget();
        Context app=c.getApplicationContext();reset35=life35.submit(()->{destroyed(app);UnifiedWorker.clearTickets();});
    }
    static void clear(Context c){
        session=null;foregroundProof=null;scheduler(c).cancel(JOB);
    }
    static synchronized void destroyed(Context c){c29Verified="";c29Until=0;RemotePlanWorker30.forget();clear(c);forgetResume();}
    static boolean local33(State s,JSONObject q){return s.cfg.optString("Local").equals(q.optString("Local"));}

    // Mirror the foreground Windows safety hold. Only a user action may clear it.
    static boolean holdUnknown45(Context c,JSONObject q,JSONObject r)throws Exception{
        if(!"commit".equals(q.optString("Op"))||!"webdav".equals(q.optString("Provider"))||q.optBoolean("ReadOnly")||!q.optString("BackupID").isEmpty()||!q.optString("ReviewID").isEmpty()||q.has("Pair")||q.has("Target")||q.has("Rollback")||!r.has("Error")||"stale-position".equals(r.optString("ErrorKind")))return false;
        if(!Arrays.asList("manifest","confirm","checkpoint").contains(r.optString("WritePhase38")))return false;
        boolean held=SyncAutoPullWorker.holdUnknown45(c,SyncAutoProfile.slot(q.getString("Local")));
        r.put("Paused",held).put("ErrorKind","attention").put("Error",held?"未能确认远端写入，自动同步已暂停。":"未能确认远端写入；无法保存暂停状态，请先核对远端。");return true;
    }
    static boolean enabled(){return session!=null;}
    private static String c29Verified="";private static long c29Until=0;
    static synchronized JSONObject dispatch(Context c,JSONObject q,Uri uri)throws Exception{
        String op=q.getString("Op");
        JSONObject fixedPlan=RemotePlanWorker30.dispatch(c,q,foreground);if(fixedPlan!=null)return fixedPlan;
        JSONObject draft29=ConnectionDraft29.apply(c,q,foreground);if(draft29!=null)return draft29;
        if(op.equals("resume-on-open"))return openResume(c,q);
        boolean fromResume=q.has("ResumeHandle");
        if(op.equals("resume-close")){
            if(q.optString("ResumeHandle").equals(resumeHandle)&&!resumeHandle.isEmpty()&&resumeSlot.equals(SyncAutoProfile.slot(q.getString("Local")))){if(session!=null&&resumedJob.equals(session.tag))clear(c);forgetResume();foregroundProof=null;}
            return new JSONObject().put("Stopped",true);
        }
        if(q.has("ResumeHandle")){
 if(!q.optString("ResumeHandle").equals(resumeHandle)||resumeHandle.isEmpty())
  return new JSONObject().put("Error","同步会话已超时关闭，请重新连接").put("ErrorKind","session-closed");
 q=resolveResume(c,q);
 }
        if(Arrays.asList("index-flush35","index-preview32","join","create","persistent-start","hint-stage","scan","read","get","has","put","put-batch","background-start","background-queue","commit","watch").contains(op)&&SyncAutoPullWorker.held(c,SyncAutoProfile.slot(q.getString("Local"))))return new JSONObject().put("Error","手动暂停中，请先继续同步。").put("ErrorKind","user-paused");
        if(Arrays.asList("index-flush35","index-preview32","hint-stage","scan","read","get","has","put","put-batch","commit","watch").contains(op)&&!SyncLinkPolicy.permit(c,q))
            return new JSONObject().put("Error","已按本机移动数据策略等待合适的网络。").put("ErrorKind","network-policy");
        // A join using the short-lived grant verifies the very same already enrolled connection.
        // Only a *fresh* manual join/create replaces an earlier grant. This branch must not
        // be attached to a per-request network filter.
        if(!fromResume&&(op.equals("join")||op.equals("create"))){forgetResume();c29Verified="";}
        State s=session;
        if(!op.equals("read")&&!op.equals("scan")&&!op.startsWith("background-status")&&!op.equals("persistent-state"))foregroundProof=null;
        if(op.startsWith("persistent-")){
            if(!foreground)throw new IOException("请在设置页确认。");
            boolean form29=q.optBoolean("ForegroundOnly")&&q.optBoolean("ResumeOnOpen")&&!q.optBoolean("PublishSaved")&&!q.optBoolean("ReadOnly")&&c29Until>android.os.SystemClock.elapsedRealtime()&&c29Verified.equals(VerifiedScan.fingerprint(q));if("persistent-start".equals(op)&&!form29&&(s==null||s.paused||s.lanOnly||!s.matches(q)||!s.tag.equals(q.optString("JobID"))))throw new IOException("请先启用此连接的会话后台同步。");
            JSONObject answer=SyncAutoPullWorker.configure(c,q);if(op.equals("persistent-detach33")||op.equals("persistent-erase33")){if(session!=null&&local33(session,q))clear(c);forgetResume();foregroundProof=null;c29Verified="";c29Until=0;}if(op.equals("persistent-stop")||op.equals("persistent-start")){if(session!=null&&resumedJob.equals(session.tag))clear(c);forgetResume();foregroundProof=null;}return answer;
        }
        if(Arrays.asList("create","join","rotate","replicate").contains(op)){
            JSONObject persisted=SyncAutoProfile.read(c,SyncAutoProfile.slot(q.getString("Local")));
            if(persisted!=null){
                JSONObject src=persisted.getJSONObject("config");
                for(String k:new String[]{"Provider","Local","Vault","Endpoint","Prefix","Region","User","Certificate","Password","Token","SFTPKey","Key"})
                    if(op.equals("rotate")||op.equals("replicate")||!src.optString(k).equals(q.optString(k)))throw new IOException("更换同步连接前，请先关闭并清除后台预取。");
            }
        }
        switch(op){
            case "background-start":
                if(!foreground||!q.optBoolean("Confirm")||q.optBoolean("ReadOnly")||q.has("Target")||
                    !Arrays.asList("hub","webdav","s3","gitea","forgejo","github","sftp","onedrive","googledrive","dropbox").contains(q.getString("Provider")))
                    throw new IOException();
                clear(c);
                State next=new State(c,q);
                next.known=q.getJSONObject("Known");
                session=next;resumedJob=fromResume?next.tag:"";
                if(!foreground){clear(c);throw new IOException();}
                return new JSONObject();
            case "background-stop":
                if(s!=null){
                    if(!s.tag.equals(q.optString("JobID"))||!s.matches(q))throw new IOException();
                    clear(c);
                }
                return new JSONObject().put("Stopped",true);
            case "background-invalidate":
                if(s==null||!s.tag.equals(q.optString("JobID"))||!s.matches(q))throw new IOException();
                if(q.getInt("Version")>s.version){s.version=q.getInt("Version");s.saves=new JSONArray();}
                return new JSONObject();
            case "background-queue":
                if(s==null||!s.tag.equals(q.optString("JobID"))||!s.matches(q)||s.paused)throw new IOException();
                if(q.getInt("Version")<=s.version)return new JSONObject();
                s.version=q.getInt("Version");s.saves=new JSONArray();
                if(!foreground)return new JSONObject();
                JSONArray saves=q.getJSONArray("Saves");
                if(saves.length()>64||saves.toString().length()>2*1024*1024)throw new IOException();
                s.known=q.getJSONObject("Known");s.saves=saves;
                return new JSONObject();
            case "background-status":
                if(s==null||!s.tag.equals(q.optString("JobID"))||!s.matches(q))return new JSONObject().put("Enabled",false);
                return new JSONObject().put("Enabled",true).put("Cycles",s.cycles).put("Commits",s.commits)
                    .put("Pending",s.pending()).put("Hits",s.hits).put("Paused",s.paused);
        }
        if(s!=null&&(op.equals("join")||op.equals("create"))&&!s.matches(q))clear(c);
        VerifiedScan proof=foregroundProof;
        if(op.equals("read")&&foreground&&proof!=null&&SyncAutoProfile.supported(q.optString("Provider"))&&(s==null||!s.paused)){
            String key=q.getString("Item")+"/"+q.getString("Rev");
            if(proof.permits(q,key)){
                JSONObject r=(s!=null&&s.matches(q))?s.take(key):new UnifiedInbox(c,q).take(key);
                if(r!=null)return r.put("FromVerifiedInbox",true);
            }
        }
        if(op.equals("scan")){foregroundProof=null;
         if(q.optBoolean("AutoCheck35")&&foreground){long wait=Admission35.remaining(q);if(wait>0)return new JSONObject().put("CooldownWait35",wait);}
        }
        JSONObject result;
        RemotePlanWorker30.before(q,foreground);try{result=UnifiedWorker.run(c,q,uri);}catch(Exception e){foregroundProof=null;throw e;}
        if(!fromResume&&foreground&&(op.equals("join")||op.equals("create"))&&!q.optBoolean("ReadOnly")&&!result.has("Error")&&result.optJSONObject("Capability")!=null&&result.getJSONObject("Capability").optBoolean("ConditionalWrites")){c29Verified=VerifiedScan.fingerprint(q);c29Until=android.os.SystemClock.elapsedRealtime()+3600000;}
        if(op.equals("scan")&&!result.has("Error"))Admission35.completed(q);RemotePlanWorker30.observed(c,q,result,foreground);
        if(holdUnknown45(c,q,result)&&s!=null&&s.matches(q))s.paused=true;
        if(result.has("Error"))foregroundProof=null;
        else if(op.equals("scan")&&foreground&&SyncAutoProfile.supported(q.optString("Provider")))foregroundProof=new VerifiedScan(q,result.optJSONObject("Heads"));
        if(s!=null&&s.matches(q)&&result.optString("Error").contains("已暂停"))s.paused=true;
        return result;
    }
    private volatile Thread running;
    private boolean valid(State s){return session==s&&!s.paused&&!foreground&&Thread.currentThread()==running;}
    private JSONObject job(State s,String op,JSONObject fields)throws Exception{
        JSONObject q=new JSONObject(s.cfg.toString()).put("Op",op);
        for(Iterator<String> it=fields.keys();it.hasNext();){
            String name=it.next();q.put(name,fields.get(name));
        }
        synchronized(UnifiedJobs.class){
            if(!valid(s)||s.lanOnly&&!onLocalLink()||!SyncLinkPolicy.text(this,s.cfg.getString("Local")))throw new InterruptedException();
            JSONObject result=UnifiedWorker.run(this,q,null);
            if(holdUnknown45(this,q,result)){s.paused=true;throw new IOException();}
            if(result.has("Error")){
                if("temporary".equals(result.optString("ErrorKind")))throw new NetworkRetry();
                if("attention".equals(result.optString("ErrorKind"))||result.optString("Error").contains("已暂停"))s.paused=true;
                throw new IOException();
            }
            return result;
        }
    }
    private static final class NetworkRetry extends IOException{}
    private void cycle(State s)throws Exception{
        if(SyncAutoPullWorker.held(this,SyncAutoProfile.slot(s.cfg.getString("Local")))||!SyncLinkPolicy.text(this,s.cfg.getString("Local")))return;
        JSONObject all=job(s,"scan",new JSONObject()).optJSONObject("Heads");
        if(all==null)all=new JSONObject();Admission35.completed(s.cfg);
        JSONArray saves=s.saves;
        int budget=12;
        for(int i=0;i<saves.length()&&valid(s)&&budget>0;i++){
            JSONObject save=saves.getJSONObject(i);
            String id=save.getString("Item"),rev=save.getString("Base");
            JSONArray heads=all.optJSONArray(id);
            if(!rev.equals(s.known.optString(id))||rev.isEmpty()||heads==null||heads.length()!=1)continue;
            JSONObject head=heads.getJSONObject(0);
            if(!"note".equals(head.optString("kind"))||head.optBoolean("deleted")||!rev.equals(head.optString("rev")))continue;
            JSONObject body=save.getJSONObject("Body");
            if(body.has("Files")||body.getJSONObject("Note").optBoolean("trash"))continue;
            // Never infer a deletion or remove an attachment in a background job.
            JSONObject old=job(s,"read",new JSONObject().put("Item",id).put("Rev",rev)).getJSONObject("Body");
            if(old.optJSONArray("Files")!=null&&old.getJSONArray("Files").length()!=0)continue;
            if(!old.getJSONObject("Note").getString("id").equals(body.getJSONObject("Note").getString("id")))continue;
            synchronized(UnifiedJobs.class){
            if(s.saves!=saves)break;
            job(s,"commit",new JSONObject().put("Item",id).put("Parents",new JSONArray().put(rev)).put("Body",body));
            s.commits++;budget--;
            }
        }
        for(Iterator<String> it=all.keys();it.hasNext()&&valid(s)&&budget>0;){
            String id=it.next();
            JSONArray heads=all.getJSONArray(id);
            if(heads.length()!=1)continue;
            JSONObject head=heads.getJSONObject(0);
            String rev=head.getString("rev"),key=id+"/"+rev;
            if(!"note".equals(head.optString("kind"))||head.optBoolean("deleted")||rev.equals(s.known.optString(id)))continue;
            synchronized(s){if(s.inbox.contains(key)&&s.disk.peek(key)!=null)continue;}
            s.cache(key,job(s,"read",new JSONObject().put("Item",id).put("Rev",rev)));budget--;
        }
        s.cycles++;s.errors=0;
    }
    @Override public boolean onStartJob(JobParameters args){
        State s=session;
        if(s==null||foreground||s.paused)return false;
        Thread worker=new Thread(()->{
            try{Admission35.background.set(true);if(Admission35.remaining(s.cfg)==0&&(!s.lanOnly||onLocalLink()))cycle(s);}
            catch(InterruptedException ignored){}
            catch(NetworkRetry err){s.errors=Math.min(9,s.errors+1);}
            catch(Exception err){if(++s.errors>=4)s.paused=true;}
            Admission35.background.remove();Thread current=Thread.currentThread();
            getMainExecutorCompat(()->{
                if(running!=current)return;
                running=null;
                jobFinished(args,false);
                if(session==s&&!s.paused)schedule(this,s.errors>0?Math.min(1800000L,30000L<<Math.min(s.errors,6)):60000L);
            });
        },"inkstone-background");
        running=worker;worker.start();
        return true;
    }
    private void getMainExecutorCompat(Runnable r){new android.os.Handler(android.os.Looper.getMainLooper()).post(r);}
    @Override public boolean onStopJob(JobParameters args){running=null;State s=session;return !foreground&&s!=null&&!s.paused;}
}
