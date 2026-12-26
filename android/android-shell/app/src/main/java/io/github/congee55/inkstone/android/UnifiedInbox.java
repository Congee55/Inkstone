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

// A bounded cache of verified incoming bodies. Never stores credentials or
// editor data. Only usable for a revision selected by the next verified scan.
final class UnifiedInbox {
    private static final String ALIAS="Inkstone.UnifiedInbox.AES.v1";
    private static final int LIMIT=8*1024*1024, TOTAL=24*1024*1024;
    private final File directory;
    private final String scope;
    UnifiedInbox(Context context,JSONObject q)throws Exception{
        directory=new File(context.getNoBackupFilesDir(),"verified-inbox-v1");
        if(!directory.isDirectory()&&!directory.mkdirs())throw new IOException();
        JSONArray fields=new JSONArray();
        for(String k:new String[]{"Local","Provider","Endpoint","Vault","Prefix","User","Region","Key"})
            fields.put(q.optString(k));
        scope=digest(fields.toString());
    }
    private static String digest(String v)throws Exception{
        byte[] raw=MessageDigest.getInstance("SHA-256").digest(v.getBytes(StandardCharsets.UTF_8));
        return android.util.Base64.encodeToString(raw,android.util.Base64.URL_SAFE|android.util.Base64.NO_WRAP|android.util.Base64.NO_PADDING);
    }
    private static synchronized SecretKey secret()throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(store.containsAlias(ALIAS))return (SecretKey)store.getKey(ALIAS,null);
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    private File file(String id)throws Exception{return new File(directory,digest(scope+"/"+id)+".sealed");}
    private byte[] aad(String id){return ("verified-v1/"+scope+"/"+id).getBytes(StandardCharsets.UTF_8);}
    private void trim(int incoming)throws Exception{
        File[] files=directory.listFiles(f->f.isFile()&&f.getName().matches("[A-Za-z0-9_-]{43}[.]sealed"));
        if(files==null)throw new IOException();
        long size=incoming;
        for(File f:files)size+=f.length();
        Arrays.sort(files,Comparator.comparingLong(File::lastModified));
        for(int i=0;i<files.length&&(size>TOTAL||files.length-i>=256);i++){
            long old=files[i].length();
            if(!files[i].delete())throw new IOException();
            size-=old;
        }
    }
    synchronized boolean put(String id,JSONObject response)throws Exception{
        if(response.has("Error")||response.optJSONObject("Body")==null)throw new IOException();
        byte[] plain=response.toString().getBytes(StandardCharsets.UTF_8);
        if(plain.length>LIMIT)return false;
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,secret());c.updateAAD(aad(id));
        byte[] iv=c.getIV(),sealed=c.doFinal(plain);
        if(iv.length!=12)throw new IOException();
        trim(iv.length+sealed.length);
        AtomicFile af=new AtomicFile(file(id));
        FileOutputStream out=af.startWrite();
        try{
            out.write(iv);out.write(sealed);out.getFD().sync();
            af.finishWrite(out);
        }catch(Exception e){af.failWrite(out);throw e;}
        if(!Arrays.equals(readBytes(id),plain))throw new IOException();
        return true;
    }
    private byte[] readBytes(String id)throws Exception{
        File f=file(id);
        if(!f.isFile()||f.length()<28||f.length()>LIMIT+28)throw new IOException();
        byte[] data=new AtomicFile(f).readFully();
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,secret(),new GCMParameterSpec(128,data,0,12));
        c.updateAAD(aad(id));return c.doFinal(data,12,data.length-12);
    }
    synchronized JSONObject peek(String id){
        try{return new JSONObject(new String(readBytes(id),StandardCharsets.UTF_8));}
        catch(Exception ignored){return null;} // Safe fallback to a verified remote fetch.
    }
    synchronized JSONObject take(String id){
        JSONObject r=peek(id);
        if(r!=null)try{new AtomicFile(file(id)).delete();}catch(Exception ignored){}
        return r;
    }
}
