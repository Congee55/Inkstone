// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.Context;
import android.os.*;
import android.webkit.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import org.json.*;

// Read the same local IndexedDB origin in a non-networked, bridge-less reader.
// It has no renderer of its own, no filesystem access, and no reusable credentials.
final class ColdSavedNotes {
    private static final String BASE="https://appassets.androidplatform.net/inkstone-cold-reader";
    private static final Handler ui=new Handler(Looper.getMainLooper());
    private static boolean editorEverStarted,lease;
    static synchronized void editorStarting(){editorEverStarted=true;}
    static synchronized boolean cold(){return !editorEverStarted;}
    static synchronized boolean beginPublish(){if(editorEverStarted||lease)return false;lease=true;return true;}
    static synchronized void finishPublish(){lease=false;}
    static void launchEditor(WebView w,String url,java.util.function.BooleanSupplier alive){
        if(!alive.getAsBoolean())return;
        boolean wait; synchronized(ColdSavedNotes.class){wait=lease;}
        if(!wait){w.loadUrl(url);return;}
        // Never block the Android UI thread. A final publish has a native hard deadline.
        ui.postDelayed(()->launchEditor(w,url,alive),50);
    }
    static JSONObject read(Context ctx,JSONObject profile,String device,int cursor)throws Exception{
        if(!cold())return null;
        JSONObject cfg=profile.getJSONObject("config");
        if(!device.equals(profile.getString("device"))||!profile.optBoolean("publishSaved"))return null;
        JSONObject args=new JSONObject().put("local",cfg.getString("Local")).put("scope",profile.getString("scope")).put("vault",cfg.getString("Vault"))
                .put("cursor",Math.max(0,cursor)).put("provider",cfg.getString("Provider")).put("endpoint",cfg.getString("Endpoint"))
                .put("prefix",cfg.opt("Prefix")==null?JSONObject.NULL:cfg.opt("Prefix")).put("device",device);
        String script;try(InputStream in=ctx.getAssets().open("cold-publish-reader.js");ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];for(int n;(n=in.read(buf))!=-1;){if(out.size()+n>32768)throw new IOException();out.write(buf,0,n);}
            script=out.toString("UTF-8");
        }
        final String expr=script+"\n;inkReadSaved("+args+").then(x=>{window.inkColdResult=x},()=>{window.inkColdResult={deferred:true,items:[]}});null";
        CompletableFuture<JSONObject> result=new CompletableFuture<>();WebView[] hold=new WebView[1];
        ui.post(()->{
            try{
                if(!cold()||result.isDone()){result.complete(null);return;}
                WebView w=new WebView(ctx.getApplicationContext());hold[0]=w;
                w.removeJavascriptInterface("searchBoxJavaBridge_");w.removeJavascriptInterface("accessibility");w.removeJavascriptInterface("accessibilityTraversal");
                WebSettings st=w.getSettings();st.setJavaScriptEnabled(true);st.setDomStorageEnabled(true);st.setBlockNetworkLoads(true);st.setAllowFileAccess(false);st.setAllowContentAccess(false);
                w.setWebViewClient(new WebViewClient(){
                    public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
                    public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));}
                    public void onPageFinished(WebView v,String url){
                        if(!BASE.equals(url)||!cold()||result.isDone()){result.complete(null);return;}
                        v.evaluateJavascript(expr,ignored->poll(v,result));
                    }
                });
                w.loadDataWithBaseURL(BASE,"<!doctype html><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; base-uri 'none'; form-action 'none'\"><title>Inkstone</title>","text/html","UTF-8",null);
            }catch(Exception e){result.completeExceptionally(e);}
        });
        try{return result.get(12,TimeUnit.SECONDS);}
        finally{result.cancel(false);ui.post(()->{if(hold[0]!=null){hold[0].destroy();hold[0]=null;}});}
    }
    private static void poll(WebView w,CompletableFuture<JSONObject> future){
        if(future.isDone())return;if(!cold()){future.complete(null);return;}
        w.evaluateJavascript("window.inkColdResult||null",data->{
            if(future.isDone())return;if(data==null||"null".equals(data)){ui.postDelayed(()->poll(w,future),60);return;}
            try{if(data.length()>2*1024*1024)throw new IOException();future.complete(new JSONObject(data));}catch(Exception e){future.completeExceptionally(e);}
        });
    }
}

