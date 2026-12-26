// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.app.Activity;
import android.content.Intent;
import com.google.android.gms.auth.api.identity.*;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.api.Scope;
import java.io.IOException;
import java.util.Collections;
import java.util.concurrent.*;
import org.json.JSONObject;

// The Android OAuth client is identified by the installed package and signing
// certificate. No embedded web page or loopback callback is used for Google.
final class DriveAuthorization {
    private int nextCode=206;
    private static final String SCOPE="https://www.googleapis.com/auth/drive.appdata";
    private volatile CompletableFuture<GoogleToken> pending;
    private static final class GoogleToken {final String value,account; GoogleToken(String v,String a){value=v;account=a;}}
    @SuppressWarnings("deprecation") // Installed version's optional account metadata; if absent do not persist authority.
    private static GoogleToken granted(AuthorizationResult r){
        if(r==null||r.hasResolution()||!r.getGrantedScopes().contains(SCOPE))return null;String access=r.getAccessToken();
        if(access==null||access.isEmpty()||access.length()>16384)return null;
        android.accounts.Account a=null;try{var g=r.toGoogleSignInAccount();if(g!=null)a=g.getAccount();}catch(RuntimeException ignored){}
        String name=a!=null&&"com.google".equals(a.type)&&CloudDeviceGrant.validAccount(a.name)?a.name:null;
        return new GoogleToken(access,name);
    }
    /** Only silently return a token for the expressly selected on-device account and original scope.
     * Never launch account chooser / pending intents from WorkManager or a background service. */
    static JSONObject silent(android.content.Context context,String name)throws Exception{
        JSONObject attention=new JSONObject().put("Error","请在前台重新授权。").put("ErrorKind","attention");
        if(!CloudDeviceGrant.validAccount(name)||GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)!=ConnectionResult.SUCCESS)return attention;
        AuthorizationRequest req=AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(SCOPE))).setAccount(new android.accounts.Account(name,"com.google")).build();
        try{
            AuthorizationResult reply=com.google.android.gms.tasks.Tasks.await(Identity.getAuthorizationClient(context).authorize(req),25,TimeUnit.SECONDS);
            GoogleToken token=granted(reply);if(token==null||!name.equals(token.account))return attention;
            return new JSONObject().put("Access",token.value);
        }catch(InterruptedException e){Thread.currentThread().interrupt();throw e;}
        catch(ExecutionException e){Throwable cause=e.getCause();if(cause instanceof com.google.android.gms.common.api.ApiException){
            int status=((com.google.android.gms.common.api.ApiException)cause).getStatusCode();
            if(status!=com.google.android.gms.common.api.CommonStatusCodes.NETWORK_ERROR&&status!=com.google.android.gms.common.api.CommonStatusCodes.TIMEOUT)return attention;
        }}
        catch(TimeoutException e){}
        return new JSONObject().put("Error","暂时无法连接，请稍后重试。").put("ErrorKind","temporary");
    }
    private volatile int awaitingResult;

    JSONObject request(Activity app,JSONObject q)throws Exception{
        if(!q.optBoolean("Confirm")||q.has("Target")||q.has("Pair")||
            !q.optString("Endpoint").matches("[a-z][a-z0-9-]{2,47}")||q.optString("Local").isEmpty())
            throw new IOException();
        if(GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(app)!=ConnectionResult.SUCCESS)
            return new JSONObject().put("Error","当前设备无法使用 Google Play 服务，未能登录。");
        if(pending!=null||awaitingResult!=0||nextCode>65000)throw new IOException();
        CompletableFuture<GoogleToken> f=new CompletableFuture<>();
        pending=f;
        try{
            AuthorizationRequest request=AuthorizationRequest.builder()
                .setRequestedScopes(Collections.singletonList(new Scope(SCOPE))).build();
            Identity.getAuthorizationClient(app).authorize(request)
                .addOnFailureListener(e->f.complete(null))
                .addOnSuccessListener(r->{
                    if(pending!=f||f.isDone()||app.isDestroyed()||app.isFinishing())return;
                    try{
                        if(!r.hasResolution()){complete(f,r);return;}
                        if(!app.hasWindowFocus()||r.getPendingIntent()==null){f.complete(null);return;}
                        awaitingResult=nextCode++;
                        app.startIntentSenderForResult(r.getPendingIntent().getIntentSender(),awaitingResult,null,0,0,0);
                    }catch(Exception ex){awaitingResult=0;f.complete(null);}
                });
            GoogleToken access=f.get(105,TimeUnit.SECONDS);
            if(access!=null&&!app.isDestroyed()&&!app.isFinishing())return UnifiedWorker.googleTicket(app,q,access.value,access.account);
        }catch(TimeoutException ignored){}
        finally{pending=null;awaitingResult=0;f.cancel(false);}
        return new JSONObject().put("Error","Google Drive 授权未完成。请核对应用注册和账号权限。");
    }
    private static void complete(CompletableFuture<GoogleToken> f,AuthorizationResult r){
        f.complete(granted(r));
    }
    void result(Activity app,int requestCode,int code,Intent data){
        if(requestCode!=awaitingResult||awaitingResult==0)return;
        awaitingResult=0;
        CompletableFuture<GoogleToken> f=pending;
        if(f==null)return;
        try{
            if(code==Activity.RESULT_OK&&data!=null){
                complete(f,Identity.getAuthorizationClient(app).getAuthorizationResultFromIntent(data));return;
            }
        }catch(Exception ignored){}
        f.complete(null);
    }
    void clear(){CompletableFuture<GoogleToken> f=pending;if(f!=null)f.complete(null);}
}
