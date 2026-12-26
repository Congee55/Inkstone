// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.Context;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

final class UnifiedWorker {
    private static boolean isGit(String p){return p.equals("github")||p.equals("gitea")||p.equals("forgejo");}
    private static volatile java.util.concurrent.ConcurrentHashMap<String,Ticket> sessionTickets=new java.util.concurrent.ConcurrentHashMap<>();
    static void clearTickets(){sessionTickets=new java.util.concurrent.ConcurrentHashMap<>();}
    private static final class Ticket {
        final String provider,local,namespace,access;
        final long until;
        Ticket(JSONObject q,String value,long seconds)throws Exception{
            until=android.os.SystemClock.elapsedRealtime()+Math.min(3600,Math.max(0,seconds))*1000;
            provider=q.getString("Provider");local=q.getString("Local");namespace=q.getString("Endpoint");access=value;
        }
    }
    private static boolean cloud(String p){return p.equals("dropbox")||p.equals("onedrive")||p.equals("googledrive");}
    interface PlayCredential { JSONObject request(Context c,String account)throws Exception; }
    private static volatile PlayCredential playCredential;
    static void registerPlayCredential(PlayCredential host){playCredential=host;}
    static synchronized JSONObject googleTicket(JSONObject q,String access)throws Exception{return googleTicket(null,q,access,null);}
    static synchronized JSONObject googleTicket(Context c,JSONObject q,String access,String account)throws Exception{
        var tickets=sessionTickets;
        tickets.values().removeIf(v->android.os.SystemClock.elapsedRealtime()>=v.until);
        if(!"googledrive".equals(q.getString("Provider"))||tickets.size()>=8)throw new IOException();
        boolean durable=c!=null&&q.optBoolean("OfflineConsent")&&CloudDeviceGrant.validAccount(account);
        String handle=durable?CloudDeviceGrant.create():java.util.UUID.randomUUID().toString();
        if(durable){
            String local=q.getString("Local");
            CloudDeviceGrant.save(c,local,handle,new JSONObject().put("Local",local).put("Provider","googledrive")
                .put("Namespace",q.getString("Endpoint")).put("Method","play-services").put("Account",account));
        }
        tickets.put(handle,new Ticket(q,access,3000));
        return new JSONObject().put("Access",handle).put("OfflineEnabled",durable);
    }
    static synchronized JSONObject run(Context context, JSONObject request,android.net.Uri chosen) throws Exception {
        // Token handles in the caller are stable; native bearer substitution is for this invocation only.
        if(Admission35.yield())throw new InterruptedException();request=new JSONObject(request.toString());
        if("forget-hub-device".equals(request.optString("Op"))){
            if(!request.optBoolean("Confirm")||request.has("Target")||request.has("Rollback")||request.has("ResumeHandle"))throw new IOException();
            HubDeviceGrant.clearLocal(context,request.getString("Local"));return new JSONObject().put("Stopped",true);
        }
        if("forget-cloud-device".equals(request.optString("Op"))){
            if(!request.optBoolean("Confirm")||request.has("Target")||request.has("Rollback")||request.has("ResumeHandle"))throw new IOException();
            CloudDeviceGrant.clearLocal(context,request.getString("Local"));String l=request.getString("Local");
            sessionTickets.entrySet().removeIf(x->x.getValue().local.equals(l)&&CloudDeviceGrant.matches(x.getKey()));
            return new JSONObject().put("Stopped",true);
        }
        String provider=request.getString("Provider");
        if("pair-nearby".equals(request.optString("Op"))){
            if(!"webdav".equals(provider)||request.has("Target")||request.has("Rollback")||request.optJSONObject("Pair")==null)throw new IOException("不支持的发现请求。");
            return new JSONObject().put("Pair",new JSONObject().put("Nearby",NearbyPresence.find(context)));
        }
        SyncTree tree=null;
        if(provider.equals("saf") && request.optBoolean("ReadOnly") && chosen!=null && request.getString("Endpoint").equals(chosen.toString()))
            tree=new SyncTree(context.getContentResolver(),chosen);
        else if (!provider.equals("webdav") && !provider.equals("s3") && !provider.equals("peer") && !provider.equals("sftp") && !provider.equals("hub") && !isGit(provider) && !cloud(provider))
            throw new IOException("此通道暂不支持手机端写入。");
        if("saf-capability".equals(request.optString("Op"))){if(tree==null)throw new IOException("请重新选择目录。");return tree.capability();}
        JSONObject target=request.optJSONObject("Target");
        if (target!=null && (target.has("Target") || target.has("Rollback") || !(java.util.Arrays.asList("webdav","s3","sftp","hub").contains(target.getString("Provider"))||isGit(target.getString("Provider"))||cloud(target.getString("Provider")))))
            throw new IOException("请选择手机支持的远端存储。");
        File bin = new File(context.getApplicationInfo().nativeLibraryDir,"libinkworker.so");
        File root = new File(context.getNoBackupFilesDir(),"unified-sync");
        JSONObject pairing=request.optJSONObject("Pair");
        if("pair-claim".equals(request.optString("Op")) && pairing!=null && pairing.optBoolean("AcceptEnrollment")){
            if(!provider.equals("webdav")||target!=null||request.has("Rollback"))throw new IOException("配对目标无效。");
            JSONObject env=invokeMode(bin,root,request,null,null,"device-pair-claim-v1"), reply=env.optJSONObject("Reply"), grant=env.optJSONObject("Grant");
            if(reply==null)return new JSONObject().put("Error","请重新核对设备。");
            if(grant==null)return reply;
            String local=request.getString("Local");JSONObject info=reply.getJSONObject("Pair"),cfg=info.getJSONObject("Config");
            if(!HubDeviceGrant.bound(grant,local,cfg)||!cfg.getString("Phone").equals(grant.optString("Phone"))||!info.getString("Phone").equals(cfg.getString("Phone")))throw new IOException("设备授权范围不一致。");
            String h=HubDeviceGrant.create();HubDeviceGrant.save(context,local,h,grant);info.put("DeviceHandle",h);return reply;
        }
        for(JSONObject dest:new JSONObject[]{request,target}){
            if(dest==null||!HubDeviceGrant.matches(dest.optString("Password")))continue;
            // A paired credential must not initialize or migrate another repository.
            if(dest!=request || request.has("Rollback") || !provider.equals("hub") || "create".equals(request.optString("Op")))
                return new JSONObject().put("Error","此授权只可用于配对的笔记库。").put("ErrorKind","attention");
            String l=request.getString("Local");JSONObject g=HubDeviceGrant.read(context,l,dest.optString("Password"));
            if(!HubDeviceGrant.bound(g,l,dest))return new JSONObject().put("Error","设备授权已失效或不属于此库，请重新配对。").put("ErrorKind","attention");
            dest.put("Password",g.getString("Secret"));
        }
        boolean login="authorize".equals(request.optString("Op"));
        var tickets=sessionTickets;
        tickets.values().removeIf(v->android.os.SystemClock.elapsedRealtime()>=v.until);
        if(login){
            if(!cloud(provider)||target!=null||tickets.size()>=8)throw new IOException();
        }else for(JSONObject dest:new JSONObject[]{request,target}){
            if(dest==null||!cloud(dest.getString("Provider")))continue;
            String handle=dest.optString("Token");
            if(CloudDeviceGrant.matches(handle)){
                String local=request.getString("Local");
                JSONObject grant=CloudDeviceGrant.read(context,local,handle);
                if(grant==null||!CloudDeviceGrant.bound(grant,local,dest))return cloudAttention();
                if("logout".equals(request.optString("Op"))){CloudDeviceGrant.remove(context,local,handle);tickets.remove(handle);return new JSONObject().put("Stopped",true);}
                Ticket cache=tickets.get(handle);
                if(cache==null){
                    if(tickets.size()>=8)return new JSONObject().put("Error","请先断开未使用的网盘连接。");
                    if("googledrive".equals(dest.optString("Provider"))){
                        PlayCredential host=playCredential;if(host==null)return cloudAttention();
                        JSONObject result=host.request(context.getApplicationContext(),grant.getString("Account"));
                        if(result.has("Error"))return cloudProblem(result);
                        String access=result.optString("Access");if(access.isEmpty()||access.length()>16384)return cloudAttention();
                        JSONObject binding=new JSONObject(dest.toString()).put("Local",local);
                        cache=new Ticket(binding,access,3000);tickets.put(handle,cache);dest.put("Token",access);continue;
                    }
                    JSONObject env=invokeMode(bin,root,grant,null,null,"device-renew-v1");
                    JSONObject result=env.getJSONObject("Reply");
                    if(env.optBoolean("Revoked")){CloudDeviceGrant.remove(context,local,handle);tickets.remove(handle);return cloudAttention();}
                    if(result.has("Error"))return cloudProblem(result);
                    JSONObject next=env.getJSONObject("Grant");
                    if(!CloudDeviceGrant.bound(next,local,dest)||!next.getString("ClientID").equals(grant.getString("ClientID")))return cloudAttention();
                    if(!next.getString("Refresh").equals(grant.getString("Refresh")))CloudDeviceGrant.save(context,local,handle,next);
                    if(result.optLong("Lifetime")<=0||result.optString("Access").isEmpty())return cloudAttention();
                    JSONObject binding=new JSONObject(dest.toString()).put("Local",local);
                    cache=new Ticket(binding,result.getString("Access"),result.getLong("Lifetime"));tickets.put(handle,cache);
                }
                dest.put("Token",cache.access);continue;
            }
            Ticket ticket=tickets.get(handle);
            if(ticket==null&&"logout".equals(request.optString("Op")))return new JSONObject();
            if(ticket==null||!ticket.local.equals(request.getString("Local"))||!ticket.namespace.equals(dest.getString("Endpoint"))||!ticket.provider.equals(dest.getString("Provider")))return new JSONObject().put("Error","网盘授权失效，已暂停。请重新登录。");
            if("logout".equals(request.optString("Op"))){tickets.remove(handle);return new JSONObject();}
            dest.put("Token",ticket.access);
        }
        boolean durableLogin=login&&request.optBoolean("OfflineConsent")&&(provider.equals("onedrive")||provider.equals("dropbox"));
        JSONObject reply;
        if(durableLogin){
            JSONObject env=invokeMode(bin,root,request,null,context,"device-consent-v1");
            JSONObject publicResult=env.optJSONObject("Reply");
            if(publicResult==null||publicResult.has("Error"))return cloudProblem(publicResult);
            if(publicResult.optLong("Lifetime")<=0||publicResult.optString("Access").isEmpty())return cloudAttention();
            JSONObject grant=env.optJSONObject("Grant");String local=request.getString("Local");
            boolean persistent=grant!=null&&CloudDeviceGrant.bound(grant,local,request)&&grant.getString("ClientID").equals(request.getString("User"));
            String handle=persistent?CloudDeviceGrant.create():java.util.UUID.randomUUID().toString();
            if(persistent)CloudDeviceGrant.save(context,local,handle,grant);
            tickets.put(handle,new Ticket(request,publicResult.getString("Access"),publicResult.getLong("Lifetime")));
            return new JSONObject().put("Access",handle).put("OfflineEnabled",persistent);
        }
        reply=invoke(bin,root,request,tree,login?context:null);
        if(login&&reply.has("Access")){
            String handle=java.util.UUID.randomUUID().toString();
            tickets.put(handle,new Ticket(request,reply.getString("Access"),reply.optLong("Lifetime",3600)));
            reply.remove("Lifetime");reply.put("Access",handle);
        }
        return reply;
    }
    private static JSONObject cloudAttention() throws Exception {return new JSONObject().put("Error","本机网盘授权已失效，请重新登录。").put("ErrorKind","attention");}
    private static JSONObject cloudProblem(JSONObject r)throws Exception{
        String kind=r==null?"attention":r.optString("ErrorKind");
        return "temporary".equals(kind)?new JSONObject().put("Error","网盘续期暂未完成，请检查网络后重试。").put("ErrorKind","temporary"):cloudAttention();
    }
    static synchronized JSONObject invoke(File bin,File root,JSONObject request) throws Exception {
        return invoke(bin,root,request,null,null);
    }
    static synchronized JSONObject invoke(File bin,File root,JSONObject request,SyncTree tree,Context browser) throws Exception {
        return invokeMode(bin,root,request,tree,browser,"");
    }
    private static JSONObject invokeMode(File bin,File root,JSONObject request,SyncTree tree,Context browser,String mode) throws Exception {
        byte[] data=request.toString().getBytes(StandardCharsets.UTF_8);
        if(data.length>20*1024*1024)throw new IOException("同步请求过大。");
        if(mode.isEmpty()&&tree==null&&browser==null&&WarmPipe35.supports(request))return WarmPipe35.call(bin,root,request,data);
        WarmPipe35.clear();
        ProcessBuilder builder=mode.isEmpty()?new ProcessBuilder(bin.getAbsolutePath(),root.getAbsolutePath()):
            new ProcessBuilder(bin.getAbsolutePath(),root.getAbsolutePath(),mode);
        builder.environment().clear();
        builder.environment().put("TMPDIR",root.getAbsolutePath());
        builder.environment().put("TEMP",root.getAbsolutePath());
        builder.environment().put("TMP",root.getAbsolutePath());
        builder.environment().put("GOMEMLIMIT","96MiB");
        Process worker=builder.start();
        java.util.concurrent.ScheduledExecutorService cut=null;
        if("commit".equals(request.optString("Op"))&&request.optBoolean("ColdSaved")){
            cut=java.util.concurrent.Executors.newSingleThreadScheduledExecutor();
            cut.schedule(worker::destroyForcibly,7,TimeUnit.SECONDS);
        }
        try{
            if(browser!=null){
                try(OutputStream out=worker.getOutputStream();
                    BufferedReader in=new BufferedReader(new InputStreamReader(worker.getInputStream(),StandardCharsets.UTF_8))){
                    out.write(data);out.write(10);out.flush();
                    JSONObject greeting=new JSONObject(in.readLine());
                    if(!greeting.has("Browser"))return greeting;
                    android.net.Uri uri=android.net.Uri.parse(greeting.getString("Browser"));
                    if(!"https".equals(uri.getScheme())||!("www.dropbox.com".equals(uri.getHost())||"login.microsoftonline.com".equals(uri.getHost())))throw new IOException();
                    browser.startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,uri).addCategory(android.content.Intent.CATEGORY_BROWSABLE));
                    return new JSONObject(in.readLine());
                }
            }
            if(tree!=null){
                try(OutputStream out=worker.getOutputStream();
                    BufferedReader in=new BufferedReader(new InputStreamReader(worker.getInputStream(),StandardCharsets.UTF_8))){
                    out.write(data);out.write(10);out.flush();
                    for(String line;(line=in.readLine())!=null;){
                        JSONObject result=new JSONObject(line);
                        if(!result.has("SAF"))return result;
                        out.write(tree.handle(result.getString("SAF")).toString().getBytes(StandardCharsets.UTF_8));
                        out.write(10);out.flush();
                    }
                    throw new IOException("读取目录未完成。");
                }
            }
            try(OutputStream out=worker.getOutputStream()){out.write(data);}
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
            try(InputStream in=worker.getInputStream()){
                byte[] buf=new byte[32768];
                for(int n;(n=in.read(buf))!=-1;){
                    if(bytes.size()+n>20*1024*1024)throw new IOException("同步响应过大。");
                    bytes.write(buf,0,n);
                }
            }
            if(!worker.waitFor(5,TimeUnit.SECONDS)||worker.exitValue()!=0)
                throw new IOException("同步进程未完成。");
            return new JSONObject(bytes.toString("UTF-8"));
        }finally{java.util.Arrays.fill(data,(byte)0);if(cut!=null)cut.shutdownNow();worker.destroyForcibly();}
    }
}