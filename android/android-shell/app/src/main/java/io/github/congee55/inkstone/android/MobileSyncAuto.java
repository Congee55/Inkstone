// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/** Explicit local profile. Existing pull authorization never silently grants write permission. */
final class MobileSyncAuto {
    private static final String LABEL="inkstone.mobile.sync.foreground.read.v1";
    private final SharedPreferences prefs;
    MobileSyncAuto(Context c){prefs=c.getApplicationContext().getSharedPreferences("mobile-sync-foreground-v1",Context.MODE_PRIVATE);}
    private static MobileSyncV4.SafeError error(String s){return new MobileSyncV4.SafeError(s);}
    synchronized Object handle(String op,JSONObject q)throws Exception {
        switch(op){
            case "syncAutoGet":return state();
            case "syncAutoSet":return set(q);
            case "syncAutoClear":
                if(!prefs.edit().clear().commit())throw error("未能关闭自动拉取设置。");
                return state();
            case "syncAutoPull":return run(q,false);
            case "syncAutoPush":return run(q,true);
            default:throw error("此同步操作不可用。");
        }
    }
    private JSONObject state()throws Exception{
        return new JSONObject().put("enabled",prefs.contains("payload")).put("profile",prefs.getString("profile",""))
            .put("provider",prefs.getString("provider","")).put("remoteVault",prefs.getString("remoteVault",""))
            .put("localVault",prefs.getString("localVault","")).put("writable",prefs.getBoolean("writable",false));
    }
    private JSONObject set(JSONObject q)throws Exception{
        String local=q.optString("localVault"), remote=q.optString("vaultId");
        if(!q.optBoolean("acknowledged")||!MobileSyncV4.id(local)||!MobileSyncV4.id(remote)||!q.optString("stamp").matches("[0-9a-f]{64}"))
            throw error("请明确开启自动拉取，并先检测同一同步目标。");
        String provider=q.optString("provider"), endpoint=q.optString("endpoint");
        String base=MobileSyncV4.objectBase(endpoint,"s3".equals(provider)).toASCIIString();
        String profile=MobileSyncV4.sha(aad(local,remote,provider,base));
        String bound=q.optString("boundProfile");
        if(!bound.isEmpty()&&!profile.equals(bound))
            throw error("该手机笔记库已有同步目标。请恢复原目标，或另建独立笔记库，避免把未同步笔记上传到其他位置。");
        JSONObject cfg=new JSONObject();
        for(String field:new String[]{"provider","endpoint","region","vaultId","key","secret","session"})cfg.put(field,q.optString(field));
        JSONObject status=MobileSyncV4.run(cfg); // Require real authenticated read before persisting profile.
        if(status.getInt("total")>2000)throw error("远端库超过 2,000 篇，暂不支持前台自动拉取。");
        if(!q.optString("stamp").equals(status.optString("stamp")))
            throw error("远端清单在确认前已改变，请重新检测。");
        boolean writable=q.opt("bidirectional") instanceof Boolean && q.optBoolean("bidirectional");
        if(writable)MobileSyncV4.checkWritable(cfg);
        byte[] plain=cfg.toString().getBytes(StandardCharsets.UTF_8);
        try{
            Cipher enc=Cipher.getInstance("AES/GCM/NoPadding");
            enc.init(Cipher.ENCRYPT_MODE,key(true));enc.updateAAD(aad(profile,local,remote,provider,base));
            byte[] ct=enc.doFinal(plain);
            if(!prefs.edit().clear().putString("profile",profile).putString("localVault",local).putString("remoteVault",remote)
                    .putString("provider",provider).putBoolean("writable",writable).putString("base",base).putString("iv",Base64.getEncoder().encodeToString(enc.getIV()))
                    .putString("payload",Base64.getEncoder().encodeToString(ct)).commit())
                throw error("自动拉取配置未能保存。");
        }finally{Arrays.fill(plain,(byte)0);}
        return state();
    }
    private JSONObject run(JSONObject q,boolean push)throws Exception{
        JSONObject s=state();
        String profile=s.getString("profile"),local=s.getString("localVault"),remote=s.getString("remoteVault"),
            provider=s.getString("provider"),base=prefs.getString("base","");
        if(!s.getBoolean("enabled")||!profile.equals(q.optString("profile"))||!local.equals(q.optString("localVault")))
            throw error("自动拉取设置或本机笔记库已改变，已停止。");
        if(push&&!s.getBoolean("writable"))throw error("此同步目标尚未授权双向写入，未上传。");
        JSONObject cfg;
        try{
            Cipher dec=Cipher.getInstance("AES/GCM/NoPadding");
            dec.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.getDecoder().decode(prefs.getString("iv",""))));
            dec.updateAAD(aad(profile,local,remote,provider,base));
            byte[] plain=dec.doFinal(Base64.getDecoder().decode(prefs.getString("payload","")));
            try{cfg=MobileSyncV4.parse(plain);}finally{Arrays.fill(plain,(byte)0);}
        }catch(Exception e){throw error("本机无法解锁保存的同步凭据，请重新检测并开启。");}
        if(push)return MobileSyncV4.push(cfg,q,true).put("profile",profile);
        cfg.put("autoExpectedStamp",q.optString("expectedStamp")).put("onePerBatch",true);
        return MobileSyncV4.runAuto(cfg,q.optJSONObject("known")).put("profile",profile);
    }
    private static byte[] aad(String... parts){return String.join("\n",parts).getBytes(StandardCharsets.UTF_8);}
    private static SecretKey key(boolean create)throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(store.containsAlias(LABEL))return (SecretKey)store.getKey(LABEL,null);
        if(!create)throw error("本机同步密钥不存在。");
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(LABEL,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
}

