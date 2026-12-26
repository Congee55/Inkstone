// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/** Per-device consent. The renderer can only see a random local handle;
 * no long-lived grant enters a connection profile, a backup or a WorkRequest. */
final class CloudDeviceGrant {
    private static final String ALIAS="Inkstone.OAuth.DeviceGrant.AES256.v1";
    private static final int MAX=128*1024;
    private static final SecureRandom rng=new SecureRandom();
    private CloudDeviceGrant(){}
    static boolean matches(String h){return h!=null&&h.matches("local-oauth-[0-9a-f]{48}");}
    static String create(){
        byte[] b=new byte[24];rng.nextBytes(b);char[] alphabet="0123456789abcdef".toCharArray(),s=new char[48];
        for(int i=0;i<b.length;i++){int v=b[i]&255;s[2*i]=alphabet[v>>>4];s[2*i+1]=alphabet[v&15];}
        return "local-oauth-"+new String(s);
    }
    static boolean bound(JSONObject g,String local,JSONObject target){
        String p=target.optString("Provider");
        if(g==null||local.isEmpty()||!local.equals(g.optString("Local"))||!p.equals(g.optString("Provider"))||
            !target.optString("Endpoint").equals(g.optString("Namespace"))||!g.optString("Namespace").matches("[a-z][a-z0-9-]{2,47}"))return false;
        if(p.equals("googledrive"))return g.optString("Method").equals("play-services")
            &&validAccount(g.optString("Account"))&&!g.has("Refresh")&&!g.has("Access");
        return (p.equals("onedrive")||p.equals("dropbox"))&&!g.optString("ClientID").isEmpty()&&g.optString("ClientID").length()<=512&&!g.optString("Refresh").isEmpty()&&g.optString("Refresh").length()<=16384;
    }
    static boolean validAccount(String n){return n!=null&&!n.trim().isEmpty()&&n.length()<=254&&n.indexOf('@')>0&&n.indexOf('@')==n.lastIndexOf('@')&&n.indexOf('@')<n.length()-1&&!n.contains(" ")&&!n.contains("<")&&!n.contains(">")&&n.indexOf('\n')<0&&n.indexOf('\r')<0&&n.indexOf(0)<0;}
    private static File dir(Context c,String local)throws Exception{return new File(new File(c.getNoBackupFilesDir(),"cloud-device-grants-v1"),SyncAutoProfile.slot(local));}
    private static AtomicFile file(Context c,String local,String h)throws Exception{
        if(!matches(h))throw new IOException("无效本机授权。");return new AtomicFile(new File(dir(c,local),h+".sealed"));
    }
    private static SecretKey key(boolean create)throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(ks.containsAlias(ALIAS))return (SecretKey)ks.getKey(ALIAS,null);
        if(!create)throw new IOException("本机授权已失效。");
        KeyGenerator g=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT).setKeySize(256)
           .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    private static byte[] aad(String local,String h){return ("Inkstone/cloud-device/1/"+local+"/"+h).getBytes(StandardCharsets.UTF_8);}
    static synchronized void save(Context c,String local,String h,JSONObject grant)throws Exception{
        if(!bound(grant,local,new JSONObject().put("Provider",grant.optString("Provider")).put("Endpoint",grant.optString("Namespace"))))throw new IOException("授权范围无效。");
        File d=dir(c,local);if(!d.isDirectory()&&!d.mkdirs())throw new IOException("不能保存本机授权。");
        AtomicFile f=file(c,local,h);if(!f.getBaseFile().exists()){
            String[] entries=d.list((parent,name)->name.matches("local-oauth-[0-9a-f]{48}\\.sealed"));
            if(entries==null||entries.length>=64)throw new IOException("请先清理不用的网盘授权。");
        }
        Cipher a=Cipher.getInstance("AES/GCM/NoPadding");a.init(Cipher.ENCRYPT_MODE,key(true));a.updateAAD(aad(local,h));
        byte[] source=grant.toString().getBytes(StandardCharsets.UTF_8),sealed,iv=a.getIV();
        try{if(source.length>MAX-64||iv.length!=12)throw new IOException("本机授权无效。");sealed=a.doFinal(source);}finally{Arrays.fill(source,(byte)0);}
        FileOutputStream out=f.startWrite();try{out.write(iv);out.write(sealed);f.finishWrite(out);}catch(Throwable e){f.failWrite(out);throw e;}
    }
    static synchronized JSONObject read(Context c,String local,String h)throws Exception{
        AtomicFile f=file(c,local,h);byte[] data;
        try(FileInputStream in=f.openRead();ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
            byte[] buf=new byte[4096];for(int n;(n=in.read(buf))!=-1;){if(bytes.size()+n>MAX)throw new IOException("本机授权无效。");bytes.write(buf,0,n);}data=bytes.toByteArray();
        }catch(FileNotFoundException e){return null;}
        if(data.length<28)throw new IOException("本机授权无效。");Cipher a=Cipher.getInstance("AES/GCM/NoPadding");
        a.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,data,0,12));a.updateAAD(aad(local,h));byte[] plain=a.doFinal(data,12,data.length-12);
        try{JSONObject g=new JSONObject(new String(plain,StandardCharsets.UTF_8));if(!local.equals(g.optString("Local")))throw new IOException("本机授权无效。");return g;}finally{Arrays.fill(plain,(byte)0);}
    }
    static synchronized void remove(Context c,String local,String h)throws Exception{
        AtomicFile f=file(c,local,h);f.delete();File b=f.getBaseFile();
        if(b.exists()||new File(b.getPath()+".bak").exists()||new File(b.getPath()+".new").exists())throw new IOException("未能删除本机授权。");
    }
    static synchronized void clearLocal(Context c,String local)throws Exception{
        File d=dir(c,local);if(!d.exists())return;String[] names=d.list();if(names==null)throw new IOException("未能清除全部本机授权。");
        java.util.Set<String> handles=new java.util.HashSet<>();
        for(String name:names){int n=name.indexOf(".sealed");if(n<0)continue;String h=name.substring(0,n),tail=name.substring(n);if(matches(h)&&(tail.equals(".sealed")||tail.equals(".sealed.bak")||tail.equals(".sealed.new")))handles.add(h);}
        for(String h:handles)remove(c,local,h);
    }
}
