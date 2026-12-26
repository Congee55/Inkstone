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

/** One explicitly saved publishing credential, never returned to the renderer. */
final class MobileShareCredential {
    private static final String ALIAS="inkstone-mobile-share-publisher-v1";
    private final SharedPreferences prefs;
    MobileShareCredential(Context context) {
        prefs=context.getApplicationContext().getSharedPreferences(ALIAS,Context.MODE_PRIVATE);
    }
    synchronized Object handle(String op, JSONObject q) throws Exception {
        if ("shareCredentialState".equals(op))
            return new JSONObject().put("origin",prefs.getString("origin","")).put("saved",prefs.contains("ciphertext"));
        if ("shareCredentialErase".equals(op)) {
            KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
            if (store.containsAlias(ALIAS)) store.deleteEntry(ALIAS);
            if (!prefs.edit().clear().commit()) throw MobileShare.err("发布密钥已经无法读取，但清除记录失败。");
            return true;
        }
        if ("shareCredentialSave".equals(op)) {
            if (!Boolean.TRUE.equals(q.opt("confirmed"))) throw MobileShare.err("请主动确认保存。");
            String origin=MobileShare.server(MobileShare.asString(q,"server")),secret=MobileShare.asString(q,"secret");
            if (!MobileShare.token(secret,64)) throw MobileShare.err("请输入正确格式的发布密钥。");
            byte[] plain=secret.getBytes(StandardCharsets.UTF_8);
            try {
                Cipher enc=Cipher.getInstance("AES/GCM/NoPadding");
                enc.init(Cipher.ENCRYPT_MODE,key(true));enc.updateAAD(aad(origin));
                byte[] ct=enc.doFinal(plain);
                if (!prefs.edit().clear().putString("origin",origin).putString("iv",Base64.getEncoder().encodeToString(enc.getIV()))
                        .putString("ciphertext",Base64.getEncoder().encodeToString(ct)).commit())
                    throw MobileShare.err("本机没有保存发布密钥。");
            } finally {Arrays.fill(plain,(byte)0);}
            return true;
        }
        throw MobileShare.err("此分享设置操作不可用。");
    }
    synchronized JSONObject request(JSONObject request) throws Exception {
        String supplied=MobileShare.asString(request,"secret");
        if (!supplied.isEmpty()) return request;
        String origin=MobileShare.server(MobileShare.asString(request,"server"));
        if (!origin.equals(prefs.getString("origin","")) || !prefs.contains("ciphertext"))
            throw MobileShare.err("此分享服务没有保存的发布密钥。");
        String token;
        try {
            Cipher dec=Cipher.getInstance("AES/GCM/NoPadding");
            dec.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.getDecoder().decode(prefs.getString("iv",""))));
            dec.updateAAD(aad(origin));
            byte[] plain=dec.doFinal(Base64.getDecoder().decode(prefs.getString("ciphertext","")));
            try {token=new String(plain,StandardCharsets.UTF_8);} finally {Arrays.fill(plain,(byte)0);}
            if (!MobileShare.token(token,64)) throw new IllegalStateException();
        } catch (Exception e) {throw MobileShare.err("无法解锁本机发布密钥，请清除后重新保存或手动输入。");}
        return new JSONObject(request.toString()).put("secret",token);
    }
    private static byte[] aad(String origin) {return (ALIAS+"\n"+origin+MobileShare.PATH).getBytes(StandardCharsets.UTF_8);}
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
