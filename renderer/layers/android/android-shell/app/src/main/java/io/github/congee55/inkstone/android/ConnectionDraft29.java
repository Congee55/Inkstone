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
final class ConnectionDraft29 {
    private static final String ALIAS="Inkstone.ConnectionForm.29";
    private static final int MAX=1024*1024;
    private static String digest(String s)throws Exception{
        byte[] d=MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        return android.util.Base64.encodeToString(d,android.util.Base64.NO_WRAP|android.util.Base64.URL_SAFE|android.util.Base64.NO_PADDING);
    }
    static String slot(String local)throws Exception{
        if(local.isEmpty()||local.length()>128||!local.matches("[A-Za-z0-9_-]+"))throw new IOException("笔记库标识无效。");
        return digest("inkstone/connection-form/v1/"+local);
    }
    private static AtomicFile file(Context c,String slot)throws Exception{
        if(!slot.matches("[A-Za-z0-9_-]{43}"))throw new IOException();
        File dir=new File(c.getNoBackupFilesDir(),"connection-drafts-v1");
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
    private static byte[] aad(String slot){return ("inkstone/connection-form/1/"+slot).getBytes(StandardCharsets.UTF_8);}
    static final List<String> ROUTE=Arrays.asList("Provider","Local","Vault","Endpoint","Region","Prefix");
    static final List<String> PRIVATE=Arrays.asList("User","Password","Token","Key","Certificate","SFTPKey");
    static boolean supported(String p){return Arrays.asList("webdav","s3","hub","sftp","github","gitea","forgejo").contains(p);}
    static JSONObject apply(Context c,JSONObject q,boolean fg)throws Exception {
      String op=q.getString("Op");if(!op.startsWith("draft-")&&!q.has("DraftHandle"))return null;
      String local=q.getString("Local"),slot=slot(local);if(q.has("ResumeHandle")||op.startsWith("draft-")&&!fg)throw new IOException("请在前台核对已记住的连接。");
      if(op.equals("draft-forget")){if(!q.optBoolean("Confirm"))throw new IOException();AtomicFile f=file(c,slot);f.delete();if(f.getBaseFile().exists()||new File(f.getBaseFile()+".bak").exists())throw new IOException();return new JSONObject().put("Stopped",true);}
      if(op.equals("draft-save")){
       if(!q.optBoolean("Confirm")||q.has("Target")||!supported(q.getString("Provider"))||q.optString("Endpoint").isEmpty()||q.optString("Vault").isEmpty())throw new IOException();
       JSONObject cfg=new JSONObject();for(String k:ROUTE)cfg.put(k,q.optString(k));for(String k:PRIVATE)cfg.put(k,q.optString(k));cfg.put("DraftHandle",UUID.randomUUID().toString());byte[] raw=cfg.toString().getBytes(StandardCharsets.UTF_8);if(raw.length>192*1024)throw new IOException();
       Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key(true));cipher.updateAAD(aad(slot));byte[] iv=cipher.getIV(),sealed=cipher.doFinal(raw);Arrays.fill(raw,(byte)0);if(iv.length!=12)throw new IOException();AtomicFile f=file(c,slot);FileOutputStream out=f.startWrite();try{out.write(iv);out.write(sealed);f.finishWrite(out);}catch(Throwable e){f.failWrite(out);throw e;}return new JSONObject().put("Enabled",true);
      }
      AtomicFile f=file(c,slot);byte[] all;try(FileInputStream in=f.openRead();ByteArrayOutputStream bytes=new ByteArrayOutputStream()){byte[] tmp=new byte[8192];for(int n;(n=in.read(tmp))!=-1;){if(bytes.size()+n>MAX)throw new IOException();bytes.write(tmp,0,n);}all=bytes.toByteArray();}catch(FileNotFoundException e){if((op.equals("draft-info")||op.equals("draft-display33")))return new JSONObject();throw e;}
      if(all.length<28)throw new IOException();Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,all,0,12));cipher.updateAAD(aad(slot));byte[] raw=cipher.doFinal(all,12,all.length-12);
      JSONObject cfg;try{cfg=new JSONObject(new String(raw,StandardCharsets.UTF_8));}finally{Arrays.fill(raw,(byte)0);}if(!local.equals(cfg.getString("Local"))||!supported(cfg.getString("Provider")))throw new IOException();
      if((op.equals("draft-info")||op.equals("draft-display33"))){JSONObject publicPart=new JSONObject();for(String k:ROUTE)publicPart.put(k,cfg.getString(k));if(op.equals("draft-display33")&&Arrays.asList("webdav","sftp").contains(cfg.optString("Provider")))publicPart.put("User",cfg.optString("User"));publicPart.put("DraftHandle",cfg.getString("DraftHandle"));return new JSONObject().put("Enabled",true).put("Config",publicPart);}
      if(op.startsWith("draft-")||!Arrays.asList("index-preview32","create","join","scan","read","get","has","put","commit","put-batch","watch","hint-stage","publish-hint","persistent-start","background-queue","background-invalidate","background-start","background-stop","background-status","grants","issue","reissue","revoke","backup").contains(op)||!q.optString("DraftHandle").equals(cfg.getString("DraftHandle")))throw new IOException("连接已更改，请重新核对凭据。");
      for(String k:ROUTE)if(!q.optString(k).equals(cfg.optString(k)))throw new IOException("连接已更改，请重新核对凭据。");for(String k:PRIVATE){if(!q.optString(k).isEmpty())throw new IOException();q.put(k,cfg.optString(k));}q.remove("DraftHandle");return null;
    }
}
