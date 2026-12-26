// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;

// Isolated and purpose-bound: no Android backups, logs, WebView storage or WorkManager data contain a credential.
final class SyncAutoProfile {
    private static final String ALIAS="Inkstone.BackgroundPull.Profile.AES256.v1";
    private static final int MAX=1024*1024;
    private static String digest(String s)throws Exception{
        byte[] d=MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        return android.util.Base64.encodeToString(d,android.util.Base64.NO_WRAP|android.util.Base64.URL_SAFE|android.util.Base64.NO_PADDING);
    }
    static String slot(String local)throws Exception{
        if(local.isEmpty()||local.length()>128||!local.matches("[A-Za-z0-9_-]+"))throw new IOException("笔记库标识无效。");
        return digest("inkstone/automatic-pull/v1/"+local);
    }
    private static AtomicFile file(Context c,String slot)throws Exception{
        if(!slot.matches("[A-Za-z0-9_-]{43}"))throw new IOException();
        File dir=new File(c.getNoBackupFilesDir(),"background-pull-profiles-v1");
        if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException();
        return new AtomicFile(new File(dir,slot+".sealed"));
    }
    private static SecretKey key(boolean generate)throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(ks.containsAlias(ALIAS))return (SecretKey)ks.getKey(ALIAS,null);
        if(!generate)throw new IOException("本机授权已失效。");
        KeyGenerator g=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT).setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    private static byte[] aad(String slot){return ("inkstone/automatic-pull/1/"+slot).getBytes(StandardCharsets.UTF_8);}
    static boolean supported(String p){return Arrays.asList("webdav","s3","hub","sftp","github","gitea","forgejo","onedrive","dropbox","googledrive").contains(p);}
    static synchronized JSONObject save(Context c,JSONObject q)throws Exception{
        if((Arrays.asList("onedrive","dropbox","googledrive").contains(q.optString("Provider"))&&!CloudDeviceGrant.matches(q.optString("Token")))||!supported(q.getString("Provider"))||q.optBoolean("ReadOnly")||q.optBoolean("LocalLink")||q.has("Target")||!q.optBoolean("Confirm"))throw new IOException("仅能为已确认的专用连接启用。");
        String slot=slot(q.getString("Local"));JSONObject cfg=new JSONObject();
        for(String k:new String[]{"Provider","Local","Vault","Endpoint","Prefix","Region","Certificate","User","Password","Token","SFTPKey","Key"})if(q.has(k))cfg.put(k,q.getString(k));
        if(!UUID.fromString(cfg.getString("Vault")).toString().equals(cfg.getString("Vault")))throw new IOException();
        String generation=UUID.randomUUID().toString();
        JSONObject profile=new JSONObject().put("v",1).put("generation",generation).put("foregroundOnly",q.optBoolean("ForegroundOnly")).put("resumeOnOpen",q.optBoolean("ResumeOnOpen")).put("config",cfg);
        if(q.optBoolean("PublishSaved")){
            String scope=q.getString("Scope"),device=q.getString("Device");
            if(!q.optBoolean("ResumeOnOpen")||!scope.matches("[a-f0-9]{64}")||!UUID.fromString(device).toString().equals(device))throw new IOException();
            profile.put("publishSaved",true).put("scope",scope).put("device",device);
        }
        byte[] raw=profile.toString().getBytes(StandardCharsets.UTF_8);if(raw.length>MAX-40)throw new IOException();
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key(true));cipher.updateAAD(aad(slot));
        byte[] iv=cipher.getIV(),sealed=cipher.doFinal(raw);Arrays.fill(raw,(byte)0);
        if(iv.length!=12)throw new IOException();
        AtomicFile f=file(c,slot);FileOutputStream out=f.startWrite();try{out.write(iv);out.write(sealed);f.finishWrite(out);}catch(Throwable e){f.failWrite(out);throw e;}
        return new JSONObject().put("Slot",slot).put("Generation",generation);
    }
    static synchronized JSONObject read(Context c,String slot)throws Exception{
        AtomicFile f=file(c,slot);
        if(f.getBaseFile().length()>MAX)throw new IOException();byte[] all;try(FileInputStream in=f.openRead();ByteArrayOutputStream bytes=new ByteArrayOutputStream()){byte[] tmp=new byte[8192];for(int n;(n=in.read(tmp))!=-1;){if(bytes.size()+n>MAX)throw new IOException();bytes.write(tmp,0,n);}all=bytes.toByteArray();}catch(FileNotFoundException e){return null;}
        if(all.length<28||all.length>MAX)throw new IOException();Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,all,0,12));cipher.updateAAD(aad(slot));byte[] raw=cipher.doFinal(all,12,all.length-12);
        JSONObject p;try{p=new JSONObject(new String(raw,StandardCharsets.UTF_8));}finally{Arrays.fill(raw,(byte)0);}
        JSONObject cfg=p.getJSONObject("config");if(p.getInt("v")!=1||!slot(cfg.getString("Local")).equals(slot)||!supported(cfg.getString("Provider"))||(Arrays.asList("onedrive","dropbox","googledrive").contains(cfg.optString("Provider"))&&!CloudDeviceGrant.matches(cfg.optString("Token"))))throw new IOException();
        return p;
    }
    static synchronized void erase(Context c,String slot)throws Exception{AtomicFile f=file(c,slot);f.delete();if(f.getBaseFile().exists()||new File(f.getBaseFile().getPath()+".bak").exists())throw new IOException("未能清除本机后台凭据。");}
    static synchronized boolean active(Context c,String slot,String gen)throws Exception{JSONObject p=read(c,slot);return p!=null&&!p.optBoolean("foregroundOnly")&&!c.getSharedPreferences("inkstone_durable_pull_status_v1",Context.MODE_PRIVATE).getBoolean(slot+":hold",false)&&gen.equals(p.optString("generation"));}
}

