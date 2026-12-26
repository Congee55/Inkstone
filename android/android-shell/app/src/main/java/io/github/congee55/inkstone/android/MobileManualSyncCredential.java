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

/** One explicitly saved manual sync credential, never returned to the renderer. */
final class MobileManualSyncCredential {
    private static final String ALIAS="inkstone-mobile-manual-sync-v1";
    private final SharedPreferences prefs;
    MobileManualSyncCredential(Context context) {
        prefs=context.getApplicationContext().getSharedPreferences(ALIAS,Context.MODE_PRIVATE);
    }
    private static final String[] FIELDS={"provider","endpoint","region","vaultId"};
    private static JSONObject scope(JSONObject q) throws Exception {
        String provider=q.optString("provider");
        if(!"s3".equals(provider)&&!"webdav".equals(provider)) throw error("同步方式无效。");
        String endpoint=MobileSyncV4.objectBase(q.optString("endpoint"),"s3".equals(provider)).toASCIIString();
        String region=q.optString("region").trim(),vault=q.optString("vaultId").trim();
        if(region.length()>100||(!vault.isEmpty()&&!MobileSyncV4.id(vault)))throw error("同步区域或笔记库编号无效。");
        return new JSONObject().put("provider",provider).put("endpoint",endpoint)
            .put("region","s3".equals(provider)?region:"").put("vaultId",vault);
    }
    private static MobileSyncV4.SafeError error(String message){return new MobileSyncV4.SafeError(message);}
    private static byte[] aad(JSONObject scope) throws Exception{
        return new JSONObject().put("type",ALIAS).put("scope",scope).toString().getBytes(StandardCharsets.UTF_8);
    }
    synchronized Object handle(String op, JSONObject q) throws Exception {
        if ("syncCredentialState".equals(op))
            return new JSONObject(prefs.getString("scope","{}")).put("saved",prefs.contains("ciphertext"));
        if ("syncCredentialErase".equals(op)) {
            KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
            if(store.containsAlias(ALIAS))store.deleteEntry(ALIAS);
            if(!prefs.edit().clear().commit())throw error("同步密钥已无法读取，但清除记录失败。");
            return true;
        }
        if(!"syncCredentialSave".equals(op)||!Boolean.TRUE.equals(q.opt("confirmed")))
            throw error("请明确确认记住同步凭据。");
        JSONObject binding=scope(q);
        new MobileSyncV4.Reader(q); // Validate protocol-specific credentials without sending a request.
        String key=q.optString("key"),secret=q.optString("secret"),session=q.optString("session");
        boolean s3="s3".equals(binding.optString("provider"));
        if(key.length()>1024||secret.length()>1024||session.length()>8192||key.isEmpty()&&secret.isEmpty()
            ||s3&&(key.trim().isEmpty()||secret.trim().isEmpty())||!s3&&!session.isEmpty())
            throw error("请填写完整有效的同步凭据。");
        byte[] plain=new JSONObject().put("key",key).put("secret",secret).put("session",session)
            .toString().getBytes(StandardCharsets.UTF_8);
        try {
            Cipher enc=Cipher.getInstance("AES/GCM/NoPadding");
            enc.init(Cipher.ENCRYPT_MODE,key(true));enc.updateAAD(aad(binding));
            byte[] ct=enc.doFinal(plain);
            if(!prefs.edit().clear().putString("scope",binding.toString()).putString("iv",Base64.getEncoder().encodeToString(enc.getIV()))
                .putString("ciphertext",Base64.getEncoder().encodeToString(ct)).commit()) throw error("同步凭据未能保存。");
        } finally {Arrays.fill(plain,(byte)0);}
        return true;
    }
    synchronized JSONObject forAuto(JSONObject q) throws Exception {
        if (!Boolean.TRUE.equals(q.opt("useSavedSyncCredential"))) return q;
        String confirmedVault=q.optString("vaultId"), configured=q.optString("configuredVaultId").trim();
        if (!Boolean.TRUE.equals(q.opt("acknowledged")) || !MobileSyncV4.id(confirmedVault)
                || !q.optString("stamp").matches("[0-9a-f]{64}") || (!configured.isEmpty() && !configured.equals(confirmedVault)))
            throw error("请先检测并明确确认同一个同步目标。");
        // Decrypt under the original configured scope. Auto still independently checks
        // the detected current remote stamp and persists its own bound authorization.
        return request(new JSONObject(q.toString()).put("vaultId",configured)).put("vaultId",confirmedVault);
    }
    synchronized JSONObject request(JSONObject request) throws Exception {
        if(!Boolean.TRUE.equals(request.opt("useSavedSyncCredential")))return request;
        if(!request.optString("key").isEmpty()||!request.optString("secret").isEmpty()||!request.optString("session").isEmpty())
            throw error("请只选择已保存的凭据或本次输入，不混合使用。");
        JSONObject binding=scope(request),stored=new JSONObject(prefs.getString("scope","{}"));
        for(String f:FIELDS)if(!binding.getString(f).equals(stored.optString(f)))throw error("此同步目标与已保存的凭据不匹配。");
        try {
            Cipher dec=Cipher.getInstance("AES/GCM/NoPadding");
            dec.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.getDecoder().decode(prefs.getString("iv",""))));
            dec.updateAAD(aad(binding));
            byte[] plain=dec.doFinal(Base64.getDecoder().decode(prefs.getString("ciphertext","")));
            JSONObject c;
            try {c=new JSONObject(new String(plain,StandardCharsets.UTF_8));} finally {Arrays.fill(plain,(byte)0);}
            return new JSONObject(request.toString()).put("key",c.getString("key")).put("secret",c.getString("secret")).put("session",c.getString("session"));
        }catch(Exception e){throw error("本机无法解锁同步凭据，请清除后重新保存。");}
    }
    private static SecretKey key(boolean create) throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS,null);
        if (!create) throw new IllegalStateException();
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
             .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
             .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
}
